import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {opsObserve,opsCategory} from '../server/ops-monitor.mjs'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const id='a'.repeat(64),other='b'.repeat(64),admin='c'.repeat(64),merchant='d'.repeat(64)
const start=Date.now()
function fixture(){
 const rows=new Map(), tasks=[]
 let revision=0
 const b={
  async get(key){const r=rows.get(key);return r?{...r,json:async()=>JSON.parse(r.value),text:async()=>r.value}:null},
  async head(key){return rows.has(key)},
  async put(key,value,opts={}){
    const old=rows.get(key)
    if(opts.onlyIf?.etagDoesNotMatch==='*'&&old||opts.onlyIf?.etagMatches&&old?.etag!==opts.onlyIf.etagMatches)return null
    const r={value,etag:String(++revision),customMetadata:opts.customMetadata};rows.set(key,r);return r
  },
  async list({prefix}){return {objects:[...rows].filter(([k])=>k.startsWith(prefix)).map(([key,r])=>({key,etag:r.etag,customMetadata:r.customMetadata})),truncated:false}}
 }
 const env={KYC_BUCKET:b,opsContext:{waitUntil:p=>tasks.push(p)}}
 const request=(path,cookie='__Host-fuego_admin='+admin)=>app.fetch(new Request('https://fuego.test/api/admin/'+path,{headers:{Cookie:cookie}}),env,{waitUntil:p=>tasks.push(p)})
 return {b,env,rows,tasks,request}
}
async function seed(f){
 await f.b.put('admin/sessions/'+sha(admin),JSON.stringify({expires:Date.now()+60000}))
 await f.b.put('accounts/'+id,JSON.stringify({name:'Loja A'}))
 await f.b.put('sessions/'+sha(merchant),JSON.stringify({id,expires:Date.now()+60000}))
}
test('Monitor: bounded hourly sampling, no secrets, admin only',async()=>{
 const f=fixture();await seed(f)
 assert.equal(opsCategory('/v2/transactions/cashout'),'pixup_cashout')
 assert.equal(opsCategory('/v2/account/infractions/detail?id=secret'),'pixup_med')
 opsObserve(f.env,'pixup_cashout','error',403,350,start-16000)
 opsObserve(f.env,'pixup_cashout','error',403,800,start-15900)
 opsObserve(f.env,'pixup_cashout','ok','sensitive example',120,start-100)
 opsObserve(f.env,'push','queued','QUEUED',1,start-100)
 await Promise.all(f.tasks)
 const result=await f.request('health')
 assert.equal(result.status,200)
 const data=await result.json(),cashout=data.items.find(x=>x.service==='pixup_cashout')
 assert.equal(cashout.samples,2);assert.equal(cashout.error,1);assert.equal(cashout.last_error.code,'HTTP_403')
 assert.equal(data.items.find(x=>x.service==='push').queued,1)
 assert.ok(!JSON.stringify(data).includes('sensitive example'))
 assert.equal((await f.request('health','')).status,401)
 assert.equal((await f.request('health','__Host-fuego_session='+merchant)).status,401)
})
test('Wallet audit: exact filters, no PIX keys, historical missing values, no changes',async()=>{
 const f=fixture();await seed(f)
 const at='2026-12-22T01:30:00Z'
 const wallet=[{id:'adjust',kind:'adjustment',delta_cents:-123,reason:'Correção',created_at:at,audit_before_cents:500,audit_after_cents:377},
 {id:'deposit',kind:'manual_deposit',delta_cents:200,created_at:at},
 {id:'withdraw',status:'confirmed',amount_cents:300,fee_cents:6,net_cents:294,key:'private-pix',created_at:at},
 {id:'policy',kind:'desk_auto_policy_v1',enabled:true,created_at:at}]
 await f.b.put('pix-withdrawals/'+id,JSON.stringify(wallet))
 await f.b.put('pix-withdrawals/'+other,JSON.stringify([{id:'second',kind:'adjustment',delta_cents:5,created_at:at}]))
 const res=await f.request('finance-audit?merchant='+id+'&from=2026-12-21&to=2026-12-21')
 assert.equal(res.status,200)
 const d=await res.json()
 assert.equal(d.count,3);assert.equal(d.totals.adjustment,1)
 assert.equal(d.items.find(x=>x.id==='adjust').after_cents,377)
 assert.equal(d.items.find(x=>x.id==='deposit').before_cents,null)
 assert.equal(d.items.find(x=>x.id==='withdraw').fee_cents,6)
 assert.ok(!JSON.stringify(d).includes('private-pix'))
 assert.equal(d.items[0].name,'Loja A')
 assert.deepEqual(await (await f.b.get('pix-withdrawals/'+id)).json(),wallet)
 assert.equal((await f.request('finance-audit?kind=invalid')).status,400)
 assert.equal((await f.request('finance-audit','__Host-fuego_session='+merchant)).status,401)
 assert.equal((await (await f.request('finance-audit?kind=adjustment')).json()).count,2)
})

test('Error center: real observations grouped by fixed dimensions, no private fields, recent service state and period filters',async()=>{
 const {incidentObservation,readErrorMonitor}=await import('../server/ops-monitor.mjs')
 const f=fixture();await seed(f)
 const now=Date.now()
 await incidentObservation(f.b,'api_pix_create','error','RATE_LIMIT',429,150,now-30000)
 await incidentObservation(f.b,'api_pix_create','error','RATE_LIMIT',429,600,now-29000) // sampled
 await incidentObservation(f.b,'api_pix_create','error','CHARGE_SERVICE_UNAVAILABLE',503,1100,now-22000)
 await incidentObservation(f.b,'api_pix_create','error','INVALID_TOKEN',401,20,now-10000)
 await incidentObservation(f.b,'pixup_cashin','error','TIMEOUT',0,15000,now-10000)
 await incidentObservation(f.b,'api_admin','ok','OK',200,6000,now-10000)
 await incidentObservation(f.b,'api_merchant','error','private-CPF-secret-token',422,5,now-10000)
 await incidentObservation(f.b,'private-user-id','error','private-token',500,900,now)
 await incidentObservation(f.b,'api_cashout','ok','OK',200,11,now-7200000)
 const data=await readErrorMonitor(f.b,60,now)
 assert.equal(data.sampled,true);assert.equal(data.totals.samples,6);assert.equal(data.totals.errors,5)
 assert.equal(data.totals.critical,2);assert.equal(data.totals.warnings,2);assert.equal(data.totals.slow,2);assert.equal(data.totals.warning_errors,1)
 assert.equal(data.events.find(r=>r.code==='RATE_LIMIT').count,1)
 assert.equal(data.services.find(x=>x.service==='api_pix_create').state,'critical') // 401 does not prove recovery
 assert.equal(data.services.find(x=>x.service==='api_cashout').state,'unknown')
 assert.equal((await readErrorMonitor(f.b,360,now)).totals.samples,7)
 assert.equal((await readErrorMonitor(f.b,15,now)).totals.samples,6)
 assert.ok(!JSON.stringify([...f.rows].filter(([k])=>k.startsWith('error-monitor/'))).includes('private-'))
 assert.equal((await f.request('error-monitor?minutes=60')).status,200)
 assert.equal((await f.request('error-monitor?minutes=17')).status,400)
 assert.equal((await f.request('error-monitor','')).status,401)
 assert.equal((await f.request('error-monitor','__Host-fuego_session='+merchant)).status,401)
 await incidentObservation(f.b,'api_pix_create','ok','OK',200,50,now)
 assert.equal((await readErrorMonitor(f.b,60,now)).services.find(x=>x.service==='api_pix_create').state,'recovering')
})
test('Error center: API observation does not change response or record credentials, integration reporter preserves existing monitor',async()=>{
 const f=fixture();await seed(f)
 const req=new Request('https://fuego.test/api/v1/pix/charges?private_query=secret',{method:'POST',headers:{Authorization:'Bearer private-secret-token','Content-Type':'application/json'},body:JSON.stringify({external_id:'private-order',amount:20})})
 const result=await app.fetch(req,f.env,{waitUntil:p=>f.tasks.push(p)})
 assert.equal(result.status,401)
 assert.equal((await result.json()).error,'INVALID_TOKEN')
 opsObserve(f.env,'pixup_query','error','TIMEOUT',15000,Date.now())
 await Promise.all(f.tasks)
 const data=await (await f.request('error-monitor?minutes=15')).json()
 assert.equal(data.events.find(e=>e.service==='api_pix_create').code,'INVALID_TOKEN')
 assert.equal(data.events.find(e=>e.service==='api_pix_create').severity,'info')
 assert.equal(data.events.find(e=>e.service==='pixup_query').severity,'critical')
 assert.ok(!JSON.stringify(data).includes('private-'))
 const health=await (await f.request('health')).json()
 assert.equal(health.items.find(x=>x.service==='pixup_query').error,1)
})

test('Detailed monitoring records actual OAuth stage, canonical route and individual samples, but no private identifiers',async()=>{
 const {incidentObservation,readErrorMonitor,pixupIncidentDetail}=await import('../server/ops-monitor.mjs')
 const f=fixture(),now=Date.now(),detail=pixupIncidentDetail('/v2/transactions/cashin?private-secret=1','POST',{provider_stage:'oauth',provider_code:'IP_BLOCKED_TEMPORARILY',request_id:'private-upstream-id'})
 await incidentObservation(f.b,'pixup_cashin','error',403,403,250,now-10000,detail)
 await incidentObservation(f.b,'pixup_cashin','error',403,403,750,now-5000,detail)
 await incidentObservation(f.b,'api_admin','error','SERVICE_UNAVAILABLE',503,6000,now-1000,{method:'private-auth',route:'/api/admin/accounts/private-id/finance',stage:'private-stage',provider_code:'private-code'})
 const data=await readErrorMonitor(f.b,15,now),e=data.events.find(r=>r.service==='pixup_cashin')
 assert.equal(e.route,'/v2/oauth/token');assert.equal(e.method,'POST');assert.equal(e.stage,'oauth');assert.equal(e.provider_code,'IP_BLOCKED_TEMPORARILY')
 assert.equal(e.count,2);assert.equal(e.average_ms,500);assert.equal(e.min_ms,250);assert.equal(e.peak_ms,750)
 assert.equal(e.observations.length,2);assert.match(e.observations[0].id,/^[a-f0-9-]{36}$/)
 assert.equal(data.http_statuses.find(r=>r.status===403).count,2)
 assert.equal(data.stages.find(r=>r.stage==='oauth').count,2)
 assert.ok(!JSON.stringify([...f.rows]).includes('private-'))
 const observed=data.events.find(r=>r.service==='api_admin')
 assert.equal(observed.route,null);assert.equal(observed.provider_code,null);assert.equal(observed.stage,'gateway')
})
