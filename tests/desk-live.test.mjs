import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const origin='https://fuego.test',merchant='a'.repeat(64),admin='c'.repeat(64),user='b'.repeat(64)
const ledger='pix-withdrawals/'+merchant,account='accounts/'+merchant
function fixture(){
 const db=new Map(),tasks=[],writes=[];let seq=0
 const set=(k,v,customMetadata={})=>{const obj={row:structuredClone(v),etag:'v'+(++seq),customMetadata};db.set(k,obj);return obj}
 set(account,{name:'Real test account',email:'merchant@example.test'})
 set('admin/sessions/'+sha(admin),{expires:Date.now()+100000})
 set('sessions/'+sha(user),{id:merchant,expires:Date.now()+100000})
 set('merchant-pix-keys/'+merchant,{keys:[{type:'E-mail',value:'test@example.com'}]})
 set('pix-orders/'+merchant+'/sale',{id:'sale',amount_cents:1000000,gateway_fee_cents:170000,status:'paid',created_at:new Date().toISOString()})
 const bucket={async get(k){const o=db.get(k);return o?{...o,json:async()=>structuredClone(o.row),text:async()=>String(o.row)}:null},async head(k){return db.get(k)??null},async list({prefix='',cursor,limit=1000}){const keys=[...db.keys()].filter(k=>k.startsWith(prefix)).sort(),start=Number(cursor??0);return {objects:keys.slice(start,start+limit).map(key=>({key,etag:db.get(key).etag,customMetadata:db.get(key).customMetadata})),truncated:start+limit<keys.length,cursor:String(start+limit)}},async put(k,v,{onlyIf}={}){const prior=db.get(k);if(onlyIf?.etagMatches&&prior?.etag!==onlyIf.etagMatches||onlyIf?.etagDoesNotMatch==='*'&&prior)return null;writes.push(k);return set(k,JSON.parse(v))},async delete(k){db.delete(k)}}
 const env={KYC_BUCKET:bucket,FUEGO_PIXUP_CLIENT_ID:'mock',FUEGO_PIXUP_CLIENT_SECRET:'mock',FUEGO_PIXUP_WEBHOOK_SECRET:'1'.repeat(64)}
 const ac='__Host-fuego_admin='+admin,uc='__Host-fuego_session='+user
 const req=(path,body,cookie=ac,context,requestOrigin=origin,authorization='')=>app.fetch(new Request(origin+path,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:requestOrigin,Authorization:authorization,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,context)
 const config=(enabled=true,max_cents=10000,daily_cents=15000,confirm=true)=>({merchant,enabled,max_cents,daily_cents,confirm})
 const submit=(cents=5000,key='test@example.com')=>req('/api/merchant/pix/withdrawals',{id:randomUUID(),amount_cents:cents,key,key_type:'email',fee_bps:200},uc,{waitUntil:p=>tasks.push(p)})
 const drain=async()=>{while(tasks.length)await Promise.allSettled(tasks.splice(0))}
 return {db,set,req,config,submit,drain,writes,ac,uc}
}
test('Desk and real merchant data require admin session, not merchant session',async()=>{
 const f=fixture()
 for(const cookie of ['',f.uc]){
  const page=await f.req('/desk',undefined,cookie);assert.equal(page.status,303);assert.equal(page.headers.get('Location'),'/acesso?next=desk')
  assert.equal((await f.req('/desk.js',undefined,cookie)).status,404)
  assert.equal((await f.req('/api/admin/desk/rules',undefined,cookie)).status,401)
  assert.equal((await f.req('/api/admin/gateway-operations?type=withdrawals&status=all&desk=1',undefined,cookie)).status,401)
 }
 assert.equal((await f.req('/desk')).status,200)
 assert.equal((await f.req('/desk.js')).status,200)
 const result=await f.req('/api/admin/desk/rules');assert.equal(result.status,200)
 assert.equal((await result.json()).items[0].enabled,false)
 assert.equal((await f.req('/api/admin/desk/rules',f.config(true,10000,15000,false))).status,400)
 assert.equal((await f.req('/api/admin/desk/rules',f.config(),f.ac,undefined,'https://else.test')).status,403)
 assert.equal(f.writes.length,0)
})
test('Real ledger shows correct statuses and never approves a pending request retroactively',async t=>{
 const f=fixture();const network=t.mock.method(globalThis,'fetch',()=>{throw Error('No real network')})
 const r=await f.submit();assert.equal(r.status,202);await f.drain()
 const p=await r.json();assert.equal(f.db.get(ledger).row[0].status,'awaiting_approval')
 const list=await f.req('/api/admin/gateway-operations?type=withdrawals&status=all&desk=1');const data=await list.json()
 assert.equal(data.items[0].id,p.id);assert.equal(data.items[0].merchant_name,'Real test account');assert.equal(data.items[0].amount_cents,5000);assert.equal(data.items[0].status,'awaiting_approval')
 assert.equal((await f.req('/api/admin/desk/rules',f.config())).status,200)
 assert.ok(f.db.get(ledger).row.some(r=>r.id===p.id&&r.status==='awaiting_approval'))
 const denied=await f.req('/api/admin/withdrawal-review',{merchant,id:p.id,decision:'reject',reason:'Conferir destino'})
 assert.equal(denied.status,200);assert.equal((await denied.json()).rejection_reason,'Conferir destino')
 assert.equal(network.mock.callCount(),0)
})
test('Only explicitly opted-in registered destinations use automatic approval; cap is enforced',async t=>{
 const f=fixture();let sends=0
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const path=new URL(url).pathname
  if(path==='/v2/oauth/token')return Response.json({access_token:'FAKE',expires_in:900})
  assert.equal(path,'/v2/transactions/cashout');sends++
  const body=JSON.parse(options.body)
  return Response.json({success:true,data:{external_id:body.external_id,transaction_id:'mock-provider-'+sends,currency:'BRL',amount:body.amount,status:'pending'}},{status:202})
 })
 assert.equal((await f.req('/api/admin/desk/rules',f.config())).status,200)
 const r=await f.submit(9000);assert.equal(r.status,202);const id=(await r.json()).id;await f.drain()
 let rows=f.db.get(ledger).row
 assert.equal(rows.find(x=>x.id===id).status,'pending');assert.equal(rows.find(x=>x.id===id).review_mode,'automatic');assert.equal(sends,1)
 // Simulate a confirmed provider settlement in the fake ledger; no real transfer.
 f.set(ledger,rows.map(x=>x.id===id?{...x,status:'confirmed'}:x))
 const r2=await f.submit(8000);assert.equal(r2.status,202);const id2=(await r2.json()).id;await f.drain()
 rows=f.db.get(ledger).row;assert.equal(rows.find(x=>x.id===id2).status,'awaiting_approval');assert.equal(sends,1)
 await f.req('/api/admin/withdrawal-review',{merchant,id:id2,decision:'reject'})
 const r3=await f.submit(1000,'unregistered@example.com');assert.equal(r3.status,202);const id3=(await r3.json()).id;await f.drain()
 assert.equal(f.db.get(ledger).row.find(x=>x.id===id3).status,'awaiting_approval');assert.equal(sends,1)
})
test('desktop locks before sending, never calls Pixup on gateway and only records a matching receipt',async t=>{
 const f=fixture();const net=t.mock.method(globalThis,'fetch',()=>{throw Error('No provider calls from gateway')})
 const r=await f.submit(5000),id=(await r.json()).id;await f.drain()
 const body={merchant,id,mode:'manual',expected_cents:4900}
 assert.equal((await f.req('/api/admin/desk/claim',body,f.uc)).status,401)
 const [a,b]=await Promise.all([f.req('/api/admin/desk/claim',body),f.req('/api/admin/desk/claim',body)])
 assert.deepEqual([a.status,b.status].sort(),[200,409])
 const claim=await (a.status===200?a:b).json();assert.equal(claim.key,'test@example.com')
 assert.equal((await f.req('/api/admin/withdrawal-review',{merchant,id,decision:'approve'})).status,409)
 const report={merchant,id,claim:claim.claim,external_id:claim.external_id,amount_cents:4900,provider_id:'mock-provider'}
 assert.equal((await f.req('/api/admin/desk/report',{...report,status:'confirmed',source:'receipt'})).status,400)
 assert.equal((await f.req('/api/admin/desk/report',{...report,amount_cents:99,status:'pending',source:'receipt'})).status,409)
 assert.equal((await f.req('/api/admin/desk/report',{...report,status:'pending',source:'receipt'})).status,200)
 assert.equal(f.db.get(ledger).row.find(x=>x.id===id).status,'pending')
 assert.equal((await f.req('/api/admin/desk/report',{...report,status:'confirmed',source:'lookup'})).status,200)
 assert.equal(f.db.get(ledger).row.find(x=>x.id===id).status,'confirmed')
 assert.equal((await f.req('/api/admin/desk/report',{...report,status:'pending',source:'receipt'})).status,200)
 assert.equal(f.db.get(ledger).row.find(x=>x.id===id).status,'confirmed')
 assert.equal(net.mock.callCount(),0)
})
test('desktop auto policy never executes on server and validates caps',async t=>{
 const f=fixture();const net=t.mock.method(globalThis,'fetch',()=>{throw Error('No provider calls from gateway')})
 assert.equal((await f.req('/api/admin/desk/rules',{...f.config(),execution:'desktop'})).status,200)
 const r=await f.submit(5000),id=(await r.json()).id;await f.drain()
 assert.equal(f.db.get(ledger).row.find(x=>x.id===id).status,'awaiting_approval')
 const list=await f.req('/api/admin/gateway-operations?type=withdrawals&desk=1')
 assert.equal((await list.json()).items[0].auto_desktop,true)
 const claimRes=await f.req('/api/admin/desk/claim',{merchant,id,mode:'automatic',expected_cents:4900})
 assert.equal(claimRes.status,200);assert.equal(net.mock.callCount(),0)
})

test('continuous worker token is revocable, restricted, and only locks opted-in desktop payouts',async t=>{
 const f=fixture();const net=t.mock.method(globalThis,'fetch',()=>{throw Error('No provider calls from gateway')})
 const base='/api/admin/desk/worker/',tokenPath='/api/admin/desk/worker-token'
 assert.equal((await f.req(tokenPath,{action:'issue',mode:'monitor',confirm:true},f.uc)).status,401)
 const monitor=await (await f.req(tokenPath,{action:'issue',mode:'monitor',confirm:true})).json()
 assert.match(monitor.token,/^sf_worker_[a-f0-9]{64}$/)
 const worker=(path,body,token=monitor.token)=>f.req(path,body,'',undefined,origin,'Bearer '+token)
 assert.equal((await worker(base+'queue')).status,200)
 assert.equal((await worker('/api/admin/accounts')).status,401)
 await f.req('/api/admin/desk/rules',{...f.config(),execution:'desktop'})
 const r=await f.submit(5000),id=(await r.json()).id;await f.drain()
 const body={merchant,id,mode:'automatic',expected_cents:4900}
 assert.equal((await worker(base+'claim',body)).status,403)
 const auto=await (await f.req(tokenPath,{action:'issue',mode:'automatic',confirm:true})).json()
 assert.equal((await worker(base+'queue')).status,401)
 const q=await (await worker(base+'queue',undefined,auto.token)).json()
 assert.equal(q.items[0].auto_desktop,true)
 assert.equal(q.items[0].destination,'test@example.com')
 assert.equal((await worker(base+'claim',{...body,mode:'manual'},auto.token)).status,403)
 const claimRes=await worker(base+'claim',body,auto.token);assert.equal(claimRes.status,200)
 const claim=await claimRes.json()
 assert.equal((await worker(base+'claim',body,auto.token)).status,409)
 const report={merchant,id,claim:claim.claim,external_id:claim.external_id,amount_cents:4900,provider_id:'mock-worker-provider'}
 assert.equal((await worker(base+'report',{...report,status:'confirmed',source:'receipt'},auto.token)).status,400)
 assert.equal((await worker(base+'report',{...report,status:'pending',source:'receipt'},auto.token)).status,200)
 assert.equal((await worker(base+'report',{...report,status:'confirmed',source:'lookup'},auto.token)).status,200)
 await f.req(tokenPath,{action:'revoke'})
 assert.equal((await worker(base+'queue',undefined,auto.token)).status,401)
 assert.equal(net.mock.callCount(),0)
})

test('one-time explicit worker operator scope permits single manual claim, not auto or arbitrary admin routes',async t=>{
 const f=fixture();const net=t.mock.method(globalThis,'fetch',()=>{throw Error('No provider calls from gateway')})
 const base='/api/admin/desk/worker/',tokenPath='/api/admin/desk/worker-token'
 const r=await f.submit(5000),id=(await r.json()).id;await f.drain()
 const monitor=await (await f.req(tokenPath,{action:'issue',mode:'monitor',confirm:true})).json()
 const worker=(path,body,token=monitor.token)=>f.req(path,body,'',undefined,origin,'Bearer '+token)
 const before=await (await worker(base+'queue')).json()
 assert.equal(before.worker_manual_approve,false);assert.equal(before.items[0].destination,null)
 const body={merchant,id,mode:'manual',expected_cents:4900}
 assert.equal((await worker(base+'claim',body)).status,403)
 const explicit=await (await f.req(tokenPath,{action:'issue',mode:'monitor',manual_approve:true,confirm:true})).json()
 assert.equal(explicit.manual_approve,true)
 assert.equal((await worker(base+'queue',undefined,monitor.token)).status,401)
 const q=await (await worker(base+'queue',undefined,explicit.token)).json()
 assert.equal(q.worker_manual_approve,true);assert.equal(q.items[0].manual_approve,true)
 assert.equal(q.items[0].destination,'test@example.com');assert.equal(q.items[0].auto_desktop,false)
 assert.equal((await worker(base+'claim',{...body,mode:'automatic'},explicit.token)).status,403)
 assert.equal((await worker('/api/admin/accounts',undefined,explicit.token)).status,401)
 const [a,b]=await Promise.all([worker(base+'claim',body,explicit.token),worker(base+'claim',body,explicit.token)])
 assert.deepEqual([a.status,b.status].sort(),[200,409])
 const claim=await (a.status===200?a:b).json()
 assert.equal(f.db.get(ledger).row.find(x=>x.id===id).review_mode,'manual')
 const report={merchant,id,claim:claim.claim,external_id:claim.external_id,amount_cents:4900,provider_id:'mock-operator'}
 assert.equal((await worker(base+'report',{...report,status:'confirmed',source:'receipt'},explicit.token)).status,400)
 assert.equal((await worker(base+'report',{...report,status:'pending',source:'receipt'},explicit.token)).status,200)
 assert.equal((await worker(base+'report',{...report,status:'confirmed',source:'lookup'},explicit.token)).status,200)
 assert.equal(net.mock.callCount(),0)
})

test('Manual administrative approval closes the queue without provider calls or releasing the reservation',async t=>{
 const f=fixture(),net=t.mock.method(globalThis,'fetch',()=>{throw Error('No real network')})
 const request=await f.submit(5000);assert.equal(request.status,202)
 const id=(await request.json()).id;await f.drain()
 const url='/api/admin/accounts/'+merchant+'/finance?summary=1'
 const before=(await (await f.req(url)).json()).balance_cents
 const body={merchant,id,decision:'approve',mode:'manual'}
 assert.equal((await f.req('/api/admin/withdrawal-review',body,f.uc)).status,401)
 const [a,b]=await Promise.all([f.req('/api/admin/withdrawal-review',body),f.req('/api/admin/withdrawal-review',body)])
 assert.deepEqual([a.status,b.status].sort(),[200,409])
 const receipt=await (a.status===200?a:b).json()
 assert.equal(receipt.status,'manual_approved');assert.equal(receipt.execution,'manual_record')
 const row=f.db.get(ledger).row.find(r=>r.id===id)
 assert.equal(row.provider_id,undefined);assert.equal(row.confirmed_at,undefined);assert.equal(row.review_mode,'manual')
 const open=await (await f.req('/api/admin/gateway-operations?type=withdrawals&status=pending&desk=1')).json()
 assert.equal(open.items.length,0);assert.equal(open.counts.manual_approved,1);assert.equal(open.counts.confirmed,0);assert.equal(open.pending_cents,0)
 const history=await (await f.req('/api/admin/gateway-operations?type=withdrawals&status=all')).json()
 assert.equal(history.items[0].status,'manual_approved')
 const after=await (await f.req(url)).json()
 assert.equal(after.balance_cents,before);assert.equal(after.withdrawal_counts.manual_approved,1)
 assert.equal(after.withdrawal_counts.pending,0);assert.equal(after.withdrawal_counts.confirmed,0)
 assert.equal((await f.req('/api/admin/desk/claim',{merchant,id,mode:'manual',expected_cents:4900})).status,409)
 assert.equal((await f.req('/api/admin/withdrawal-review',{merchant,id,decision:'approve',mode:'automatic'})).status,409)
 assert.equal(net.mock.callCount(),0)
 assert.equal((await f.submit(1000)).status,202)
})
test('Explicit automatic review dispatches one cashout but never enables future automatic approvals',async t=>{
 const f=fixture();let sends=0
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const path=new URL(url).pathname
  if(path==='/v2/oauth/token')return Response.json({access_token:'MOCK',expires_in:900})
  assert.equal(path,'/v2/transactions/cashout');sends++
  const body=JSON.parse(options.body)
  return Response.json({success:true,data:{external_id:body.external_id,transaction_id:'mock-only',currency:'BRL',amount:body.amount,status:'pending'}},{status:202})
 })
 const receipt=await f.submit(5000),id=(await receipt.json()).id;await f.drain()
 const body={merchant,id,decision:'approve',mode:'automatic'}
 const [a,b]=await Promise.all([f.req('/api/admin/withdrawal-review',body),f.req('/api/admin/withdrawal-review',body)])
 assert.deepEqual([a.status,b.status].sort(),[202,409])
 assert.equal(sends,1)
 const row=f.db.get(ledger).row.find(r=>r.id===id)
 assert.equal(row.status,'pending');assert.equal(row.review_mode,'automatic');assert.equal(row.review_origin,'admin')
 const rules=await (await f.req('/api/admin/desk/rules')).json()
 assert.equal(rules.items[0].enabled,false)
})
