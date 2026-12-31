import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import app from '../dist/server/index.js'

const sha=value=>createHash('sha256').update(value).digest('hex')
const origin='https://fuego.test'
const token='e'.repeat(64)
const merchant='a'.repeat(64)
const date='2026-12-22T12:00:00Z'
const ledger='pix-withdrawals/'+merchant
const prefix='pix-orders/'+merchant+'/'
const order=(id,status='paid',split=[])=>({id,status,amount_cents:10000,gateway_fee_cents:1700,created_at:date,approved_at:date,split})
const projection=row=>({status:row.status,amount_cents:row.amount_cents,fee_cents:row.gateway_fee_cents,commission_cents:row.amount_cents-row.gateway_fee_cents-row.split.reduce((a,b)=>a+b.amount_cents,0),created_at:date,approved_at:date})

function fixture(){
 const db=new Map(),reads=[],lists=[],writes=[]
 let seq=0
 const set=(key,row,meta={})=>db.set(key,{row,customMetadata:meta,etag:'v'+(++seq)})
 set('accounts/'+merchant,{})
 set('sessions/'+sha(token),{id:merchant,expires:Date.now()+100000})
 const bucket={
  async get(key){reads.push(key);const value=db.get(key);return value?{...value,json:async()=>structuredClone(value.row)}:null},
  async head(key){return db.get(key)??null},
  async list({prefix='',cursor,limit=1000,include=[]}){
   lists.push({prefix,limit})
   const keys=[...db.keys()].filter(k=>k.startsWith(prefix)).sort()
   const start=Number(cursor??0),end=start+limit
   return {objects:keys.slice(start,end).map(key=>({key,etag:db.get(key).etag,...(include.includes('customMetadata')?{customMetadata:db.get(key).customMetadata}:{})})),truncated:end<keys.length,cursor:String(end)}
  },
  async put(key,value,{onlyIf}={}){
   const old=db.get(key)
   if(onlyIf?.etagMatches&&old?.etag!==onlyIf.etagMatches||onlyIf?.etagDoesNotMatch==='*'&&old)return null
   writes.push(key);set(key,JSON.parse(value));return db.get(key)
  }
 }
 const env={KYC_BUCKET:bucket,FUEGO_PIXUP_CLIENT_ID:'test-client',FUEGO_PIXUP_CLIENT_SECRET:'test-secret',FUEGO_PIXUP_WEBHOOK_SECRET:'1'.repeat(64)}
 const payload=(amount_cents,id=randomUUID())=>({id,amount_cents,key:'test@example.com',key_type:'email',fee_bps:200})
 async function submit(body){
  const response=await app.fetch(new Request(origin+'/api/merchant/pix/withdrawals',{method:'POST',headers:{Origin:origin,Cookie:'__Host-fuego_session='+token,'Content-Type':'application/json','X-Fuego-Account':merchant},body:JSON.stringify(body)}),env)
  return {status:response.status,body:await response.json()}
 }
 return {db,reads,lists,writes,set,submit,payload}
}

test('1.500 cobranças: usa projeções de versões atuais, reserva uma única vez e responde com saldo',async t=>{
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('External provider must not be contacted')})
 const f=fixture()
 for(let i=0;i<1500;i++){
  const row=order(String(i),i<100?'paid':'pending')
  f.set(prefix+i,row,{financeV1:JSON.stringify(projection(row))})
 }
 const sender='b'.repeat(64),split=order('s','paid',[{recipient:merchant,amount_cents:500}])
 f.set('pix-orders/'+sender+'/s',split)
 f.set('split-incoming/'+merchant+'/'+sender+'/s',1)
 f.set(ledger,[{kind:'manual_deposit',delta_cents:1000},{status:'confirmed',amount_cents:2000}])
 const body=f.payload(50000)
 const result=await f.submit(body)
 assert.equal(result.status,202,JSON.stringify(result.body))
 assert.equal(result.body.status,'awaiting_approval')
 assert.equal(result.body.fee_cents,1000)
 assert.equal(result.body.net_cents,49000)
 assert.equal(result.body.available_cents,779500)
 assert.ok(Number.isSafeInteger(result.body.wallet_changed_at))
 assert.equal(f.reads.filter(k=>k.startsWith(prefix)).length,0)
 assert.equal(f.lists.filter(p=>p.prefix===prefix).length,2)
 assert.deepEqual(f.writes,[ledger])
 assert.equal(f.db.get(ledger).row[0].destination,'•••• .com')
 assert.equal(f.db.get(ledger).row[0].key,undefined)
 const retry=await f.submit(body)
 assert.equal(retry.status,200)
 assert.equal(retry.body.id,body.id)
 assert.equal((await f.submit(f.payload(1))).body.error,'WITHDRAWAL_PENDING')
 assert.equal(f.writes.length,1)
 assert.equal(fetch.mock.callCount(),0)
})

test('índice antigo não autoriza retirada; venda pendente e split pendente não são saldo',async()=>{
 const f=fixture()
 const key=prefix+'pending'
 const row=order('pending','pending')
 f.set(key,row) // legacy, absent projection
 f.set('panel-finance-index/v1/'+merchant,{entries:{[key]:{etag:'stale',row:projection(order('pending'))}}})
 const sender='b'.repeat(64)
 f.set('pix-orders/'+sender+'/p',order('p','pending',[{recipient:merchant,amount_cents:500}]))
 f.set('split-incoming/'+merchant+'/'+sender+'/p',1)
 const result=await f.submit(f.payload(1))
 assert.equal(result.status,422)
 assert.equal(result.body.error,'INSUFFICIENT_BALANCE')
 assert.ok(f.reads.includes(key))
 assert.equal(f.writes.length,0)
})

test('carteira legada: lê somente transação sem projeção ou ETag válido',async()=>{
 const f=fixture()
 const a=order('a','paid'),b=order('b','paid')
 f.set(prefix+'a',a)
 f.set(prefix+'b',b)
 f.set('panel-finance-index/v1/'+merchant,{entries:{[prefix+'a']:{etag:f.db.get(prefix+'a').etag,row:projection(a)}}})
 const result=await f.submit(f.payload(10000))
 assert.equal(result.status,202)
 assert.equal(result.body.available_cents,6600)
 assert.deepEqual(f.reads.filter(k=>k.startsWith(prefix)),[prefix+'b'])
})

test('dois pedidos concorrentes não reservam saldo em duplicidade',async()=>{
 const f=fixture(),row=order('a')
 f.set(prefix+'a',row,{financeV1:JSON.stringify(projection(row))})
 const results=await Promise.all([f.submit(f.payload(8000)),f.submit(f.payload(8000))])
 assert.deepEqual(results.map(r=>r.status).sort(),[202,409])
 assert.equal(f.db.get(ledger).row.length,1)
 assert.equal(f.writes.length,1)
})
