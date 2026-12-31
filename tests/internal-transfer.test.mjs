import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID,pbkdf2Sync} from 'node:crypto'
import app from '../dist/server/index.js'
import {ensureTransferCode,incomingInternalTransfers} from '../dist/server/index.js'
const a='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64),origin='https://fuego.test'
const sha=v=>createHash('sha256').update(v).digest('hex')
const password='fixture-password',salt='d'.repeat(32),hash=pbkdf2Sync(password,salt,100000,32,'sha256').toString('hex')
function fixture(){
 const db=new Map();let seq=0
 const set=(key,value)=>db.set(key,{value:typeof value==='string'?value:JSON.stringify(value),etag:String(++seq)})
 for(const [id,name] of [[a,'Loja A'],[b,'Loja B'],[c,'Loja C']]){
  set('accounts/'+id,{name,salt,hash})
  set('sessions/'+sha(id),{id,expires:Date.now()+100000})
 }
 set('pix-withdrawals/'+a,[{id:randomUUID(),kind:'manual_deposit',delta_cents:10000,created_at:new Date().toISOString()}])
 const bucket={
  async get(key){const row=db.get(key);return row?{...row,json:async()=>JSON.parse(row.value),text:async()=>row.value}:null},
  async head(key){return db.get(key)??null},
  async list({prefix='',cursor,limit=1000}){const keys=[...db.keys()].filter(k=>k.startsWith(prefix)).sort();const start=Number(cursor??0),end=start+limit;return{objects:keys.slice(start,end).map(key=>({key,etag:db.get(key).etag})),truncated:end<keys.length,cursor:String(end)}},
  async put(key,value,{onlyIf}={}){if(onlyIf?.etagMatches&&db.get(key)?.etag!==onlyIf.etagMatches||onlyIf?.etagDoesNotMatch==='*'&&db.has(key))return null;set(key,value);return db.get(key)}
 }
 const env={KYC_BUCKET:bucket,FUEGO_PIXUP_CLIENT_ID:'test-client',FUEGO_PIXUP_CLIENT_SECRET:'test-secret',FUEGO_PIXUP_WEBHOOK_SECRET:'1'.repeat(64)}
 async function request(id,path,body,headers={}){
  const res=await app.fetch(new Request(origin+path,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:'__Host-fuego_session='+id,'Content-Type':'application/json','X-Fuego-Account':id,...headers},...(body?{body:JSON.stringify(body)}:{})}),env)
  return {status:res.status,body:await res.json()}
 }
 async function code(id){return (await request(id,'/api/merchant/transfers')).body.code}
 async function payload(id=b,amount=3000){return {operation_id:randomUUID(),code:await code(id),name:id===b?'Loja B':'Loja C',amount_cents:amount,password}}
 return {bucket,db,set,request,code,payload}
}
test('codes are unique, stable and canonical during concurrent initialization',async()=>{
 const f=fixture()
 const codes=await Promise.all([ensureTransferCode(f.bucket,a),ensureTransferCode(f.bucket,a),ensureTransferCode(f.bucket,b)])
 assert.match(codes[0],/^\d{6}$/);assert.equal(codes[0],codes[1]);assert.notEqual(codes[0],codes[2])
})
test('transfer conserves cents, recipient can spend immediately, and retry is idempotent',async t=>{
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('No real payment')})
 const f=fixture(),body=await f.payload()
 const lookup=await f.request(a,'/api/merchant/transfers?recipient='+body.code)
 assert.deepEqual(lookup.body,{name:'Loja B'})
 const first=await f.request(a,'/api/merchant/transfers',body)
 assert.equal(first.status,201,JSON.stringify(first.body));assert.equal(first.body.available_cents,7000)
 assert.equal((await f.request(a,'/api/merchant/transfers',body)).status,200)
 const credit=await incomingInternalTransfers(f.bucket,b);assert.equal(credit.total,3000)
 const wallet=await f.request(b,'/api/merchant/pix/withdrawals',{id:randomUUID(),amount_cents:3000,key_type:'email',key:'fixture@example.com',fee_bps:200})
 assert.equal(wallet.status,202,JSON.stringify(wallet.body));assert.equal(wallet.body.available_cents,0)
 assert.equal(fetch.mock.callCount(),0)
 const receiver=await f.request(b,'/api/merchant/transfers');assert.equal(receiver.body.history[0].amount_cents,3000)
})
test('concurrent transfers and withdrawal cannot overspend, uncommitted pointers are not credits',async()=>{
 const f=fixture(),first=await f.payload(b,8000),second=await f.payload(c,8000)
 const results=await Promise.all([f.request(a,'/api/merchant/transfers',first),f.request(a,'/api/merchant/transfers',second),f.request(a,'/api/merchant/pix/withdrawals',{id:randomUUID(),amount_cents:8000,key_type:'email',key:'test@example.com',fee_bps:200})])
 assert.equal(results.filter(r=>r.status===201||r.status===202).length,1,JSON.stringify(results))
 const credit=(await incomingInternalTransfers(f.bucket,b)).total+(await incomingInternalTransfers(f.bucket,c)).total
 assert.equal(credit,results.some(r=>r.status===201)?8000:0)
})
test('wrong password, changed destination, self, suspended and insufficient funds do not debit',async()=>{
 const f=fixture(),body=await f.payload()
 for(const [input,status] of [[{...body,password:'bad'},401],[{...body,name:'Other name'},404],[{...body,code:await f.code(a),name:'Loja A'},404],[{...body,amount_cents:10001},422]]){
  assert.equal((await f.request(a,'/api/merchant/transfers',input)).status,status)
 }
 f.set('suspended/'+b,'1')
 assert.equal((await f.request(a,'/api/merchant/transfers',body)).status,404)
 assert.equal((await incomingInternalTransfers(f.bucket,b)).total,0)
})

test('Administrative overdraft requires explicit consent, retains signed balance and blocks spend; later credits amortize debt',async t=>{
 const provider=t.mock.method(globalThis,'fetch',()=>{throw Error('No real payment')})
 const f=fixture(),admin='f'.repeat(64),adminHeaders={Cookie:'__Host-fuego_admin='+admin}
 f.set('admin/sessions/'+sha(admin),{expires:Date.now()+100000})
 const path='/api/admin/accounts/'+a+'/finance'
 const adjust=(body)=>f.request(a,path,body,adminHeaders)
 const debit={operation_id:randomUUID(),action:'adjustment',delta_cents:-15000,expected_balance:10000,reason:'Ajuste autorizado'}
 assert.equal((await adjust(debit)).body.error,'NEGATIVE_BALANCE_CONFIRMATION_REQUIRED')
 assert.equal((await f.request(a,path,{...debit,allow_negative:true})).status,401)
 assert.equal((await adjust({...debit,allow_negative:true,expected_balance:9999})).body.error,'BALANCE_CHANGED')
 const accepted=await adjust({...debit,allow_negative:true})
 assert.equal(accepted.status,200,JSON.stringify(accepted.body))
 assert.equal(accepted.body.finance.balance,-5000)
 assert.equal(accepted.body.finance.available_cents,0)
 assert.equal(accepted.body.history[0].audit_before_cents,10000)
 assert.equal(accepted.body.history[0].audit_after_cents,-5000)
 assert.equal(accepted.body.history[0].allow_negative,true)
 assert.equal((await adjust({...debit,allow_negative:true})).status,200)
 assert.equal(JSON.parse(f.db.get('pix-withdrawals/'+a).value).length,2)
 assert.equal((await adjust(debit)).body.error,'REFERENCE_CONFLICT')
 const summary=await f.request(a,path+'?summary=1',undefined,adminHeaders)
 assert.equal(summary.body.balance_cents,-5000);assert.equal(summary.body.available_cents,0)
 const seller=await f.request(a,'/api/merchant/pix?fresh=1')
 assert.equal(seller.body.financials.balance_cents,-5000);assert.equal(seller.body.financials.available_cents,0)
 const denied=await f.request(a,'/api/merchant/pix/withdrawals',{id:randomUUID(),amount_cents:1,key_type:'email',key:'fixture@example.com',fee_bps:200})
 assert.equal(denied.body.error,'INSUFFICIENT_BALANCE')
 assert.equal((await f.request(a,'/api/merchant/transfers',await f.payload(b,1))).body.error,'INSUFFICIENT_BALANCE')
 // Credit (manual deposit) reduces the outstanding negative balance.
 const credit=(amount,before)=>adjust({operation_id:randomUUID(),action:'manual_deposit',delta_cents:amount,expected_balance:before,reason:'Crédito confirmado'})
 assert.equal((await credit(2000,-5000)).body.finance.balance,-3000)
 assert.equal((await credit(4000,-3000)).body.finance.balance,1000)
 const wallet=await f.request(a,'/api/merchant/pix?fresh=1')
 assert.equal(wallet.body.financials.balance_cents,1000);assert.equal(wallet.body.financials.available_cents,1000)
 assert.equal(provider.mock.callCount(),0)
})
test('Two concurrent admin overdrafts use the same ledger CAS and cannot both apply to the same expected balance',async()=>{
 const f=fixture(),admin='f'.repeat(64),headers={Cookie:'__Host-fuego_admin='+admin}
 f.set('admin/sessions/'+sha(admin),{expires:Date.now()+100000})
 const action=()=>f.request(a,'/api/admin/accounts/'+a+'/finance',{operation_id:randomUUID(),action:'adjustment',delta_cents:-15000,expected_balance:10000,reason:'Ajuste concorrente',allow_negative:true},headers)
 const results=await Promise.all([action(),action()])
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
 const rows=JSON.parse(f.db.get('pix-withdrawals/'+a).value)
 assert.equal(rows.length,2)
 assert.equal(rows[0].audit_after_cents,-5000)
})

test('Pending Pix does not amortize a deficit; confirmed net Pix does and excess becomes available',async()=>{
 const f=fixture()
 f.set('pix-withdrawals/'+a,[{id:randomUUID(),kind:'adjustment',delta_cents:-5000,allow_negative:true,created_at:new Date().toISOString()}])
 const row={id:'sale-test',provider_id:'fixture',status:'pending',amount_cents:10000,gateway_fee_cents:1700,split:[],created_at:new Date().toISOString()}
 const key='pix-orders/'+a+'/sale-test'
 f.set(key,row)
 const pending=await f.request(a,'/api/merchant/pix?fresh=1')
 assert.equal(pending.body.financials.balance_cents,-5000);assert.equal(pending.body.financials.available_cents,0)
 f.set(key,{...row,status:'paid',approved_at:new Date().toISOString()})
 const confirmed=await f.request(a,'/api/merchant/pix?fresh=1')
 assert.equal(confirmed.body.financials.balance_cents,3300)
 assert.equal(confirmed.body.financials.available_cents,3300)
})
