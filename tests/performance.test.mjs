import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import vm from 'node:vm'
import { incidentObservation, readErrorMonitor } from '../server/ops-monitor.mjs'
import app from '../dist/server/index.js'

const hosted=readFileSync('server/hosted.mjs','utf8')
const panelSource=hosted.slice(hosted.indexOf('async function panelSnapshot('),hosted.indexOf('async function pixupSummary('))
const sha=v=>createHash('sha256').update(v).digest('hex')
function fixture(){
 const map=new Map(),tasks=[];let n=0
 const b={
  async get(key){const r=map.get(key);return r?{...r,json:async()=>JSON.parse(r.value),text:async()=>r.value,arrayBuffer:async()=>new TextEncoder().encode(r.value).buffer}:null},
  async head(key){const r=map.get(key);return r??null},
  async put(key,value,opts={}){const old=map.get(key);if(opts.onlyIf?.etagDoesNotMatch==='*'&&old||opts.onlyIf?.etagMatches&&old?.etag!==opts.onlyIf.etagMatches)return null;const item={key,value,etag:String(++n),uploaded:new Date(),customMetadata:opts.customMetadata};map.set(key,item);return item},
  async list({prefix=''}){return {objects:[...map.values()].filter(o=>o.key.startsWith(prefix)),truncated:false}},
  async delete(key){map.delete(key)}
 }
 return {b,map,tasks,context:{waitUntil:p=>tasks.push(p)}}
}
test('Cold reads coalesce only within same bucket, model and exact revision',async()=>{
 const f=fixture();let builds=0,release
 const gate=new Promise(r=>{release=r})
 const scope=f.b,first={...scope,cacheIdentity:scope},second={...scope,cacheIdentity:scope}
 const c=vm.createContext({Date,JSON,Promise,WeakMap,Map,console,
  readObject:async()=>null,first,second,other:fixture().b,
  ctx:f.context,build:async()=>{const serial=++builds;await gate;return {serial}},
  store:revision=>({revision,read:async()=>null,write:async()=>{}})})
 vm.runInContext(panelSource,c)
 const result=vm.runInContext(`Promise.all([
   panelSnapshot(first,'seller/A',8000,ctx,build,false,store('r1')),
   panelSnapshot(second,'seller/A',8000,ctx,build,false,store('r1')),
   panelSnapshot(first,'seller/A',8000,ctx,build,false,store('r2')),
   panelSnapshot(first,'seller/B',8000,ctx,build,false,store('r1')),
   panelSnapshot(other,'seller/A',8000,ctx,build,false,store('r1'))
 ])`,c)
 await new Promise(r=>setImmediate(r));assert.equal(builds,4)
 release();const x=await result
 assert.equal(x[0].serial,x[1].serial)
 assert.notEqual(x[0].serial,x[2].serial)
 assert.notEqual(x[0].serial,x[3].serial)
 assert.notEqual(x[0].serial,x[4].serial)
 await Promise.all(f.tasks)
})
test('Mirror batches writes of the current version without delaying authoritative storage',async()=>{
 const f=fixture(),sent=[]
 const env={KYC_BUCKET:f.b,FUEGO_MIGRATION_KEY:'a'.repeat(64),FUEGO_SUPABASE_PROJECT_REF:'abcdefghijklmnopqrst',FUEGO_MIGRATION_URL:'https://abcdefghijklmnopqrst.supabase.co/functions/v1/fuego-stage'}
 const c=vm.createContext({Request,Response,URL,Date,JSON,Promise,Map,Set,Uint8Array,TextEncoder,crypto,btoa,AbortSignal,console,setTimeout,clearTimeout,env,context:f.context,fetch:async(url,options)=>{sent.push(JSON.parse(options.body));return new Response('{}')}})
 vm.runInContext(readFileSync('server/supabase-migration.mjs','utf8'),c)
 await vm.runInContext(`(async()=>{
 const b=mirrorGatewayWrites(env,context).KYC_BUCKET
 await b.put('accounts/'+('b'.repeat(64)),JSON.stringify({version:1}))
 await b.put('accounts/'+('b'.repeat(64)),JSON.stringify({version:2}))
 await b.put('accounts/'+('c'.repeat(64)),JSON.stringify({version:1}))
 })()`,c)
 assert.equal(sent.length,0)
 assert.equal(JSON.parse(f.map.get('accounts/'+'b'.repeat(64)).value).version,2)
 await Promise.all(f.tasks)
 assert.equal(sent.length,1)
 assert.equal(sent[0].p_items.length,2)
 const body=sent[0].p_items.find(x=>x.p_key==='accounts/'+'b'.repeat(64)).p_body
 assert.equal(JSON.parse(Buffer.from(body,'base64').toString()).version,2)
})
test('Failed mirror persists a retry marker and replays current canonical version only',async()=>{
 const f=fixture(),sent=[]
 let unavailable=true
 const env={KYC_BUCKET:f.b,FUEGO_MIGRATION_KEY:'a'.repeat(64),FUEGO_SUPABASE_PROJECT_REF:'abcdefghijklmnopqrst',FUEGO_MIGRATION_URL:'https://abcdefghijklmnopqrst.supabase.co/functions/v1/fuego-stage'}
 const c=vm.createContext({Request,Response,URL,Date,JSON,Promise,Map,Set,Uint8Array,TextEncoder,crypto,btoa,AbortSignal,console,setTimeout,clearTimeout,env,context:f.context,fetch:async(url,options)=>{sent.push(JSON.parse(options.body));return new Response('{}',{status:unavailable?502:200})}})
 vm.runInContext(readFileSync('server/supabase-migration.mjs','utf8'),c)
 const key='accounts/'+'b'.repeat(64)
 await vm.runInContext(`mirrorGatewayWrites(env,context).KYC_BUCKET.put('${key}',JSON.stringify({version:1}))`,c)
 await Promise.all(f.tasks)
 const retry=[...f.map.keys()].find(k=>k.startsWith('migration-control/mirror-retry/v1/'))
 assert.ok(retry);assert.equal(JSON.parse(f.map.get(key).value).version,1)
 await f.b.put(key,JSON.stringify({version:2}))
 unavailable=false
 await vm.runInContext('advanceFuegoMirrorRetries(env)',c)
 assert.ok(!f.map.has(retry))
 assert.equal(JSON.parse(f.map.get(key).value).version,2)
 assert.equal(sent.length,2)
 assert.equal(JSON.parse(Buffer.from(sent[1].p_items[0].p_body,'base64').toString()).version,2)
})
test('Performance histogram provides actual bucket upper bounds and excludes old samples',async()=>{
 const f=fixture(),now=Date.now(),details={method:'GET',route:'/api/merchant/pix',stage:'gateway'}
 await incidentObservation(f.b,'api_merchant','ok','OK',200,220,now-50000,details)
 await incidentObservation(f.b,'api_merchant','ok','OK',200,740,now-34000,details)
 await incidentObservation(f.b,'api_merchant','ok','OK',200,1600,now-18000,details)
 const d=await readErrorMonitor(f.b,60,now)
 assert.equal(d.totals.latency_samples,3)
 assert.equal(d.totals.p95_upper_ms,2000)
 assert.equal(d.totals.p99_upper_ms,2000)
 assert.equal(d.endpoints.length,1)
 assert.equal(d.endpoints[0].route,'/api/merchant/pix')
 // Pre-upgrade records have no histogram; no made-up quantile.
 for(const [key,obj] of f.map){if(!key.startsWith('error-monitor/'))continue;const data=JSON.parse(obj.value);for(const g of Object.values(data.groups))delete g.latency_hist;await f.b.put(key,JSON.stringify(data))}
 const prior=await readErrorMonitor(f.b,60,now)
 assert.equal(prior.totals.samples,3)
 assert.equal(prior.totals.latency_samples,0)
 assert.equal(prior.totals.p95_upper_ms,null)
})
test('Performance API: admin only and no production financial mutation',async()=>{
 const f=fixture(),token='a'.repeat(64)
 await f.b.put('admin/sessions/'+sha(token),JSON.stringify({expires:Date.now()+60000}))
 const req=cookie=>app.fetch(new Request('https://fuego.test/api/admin/performance',{headers:{Cookie:cookie}}),{KYC_BUCKET:f.b},f.context)
 assert.equal((await req('')).status,401)
 const response=await req('__Host-fuego_admin='+token)
 assert.equal(response.status,200)
 const data=await response.json()
 assert.equal(data.sampled,true);assert.equal(data.totals.p95_upper_ms,null)
 assert.equal(data.endpoints.length,0)
 assert.ok(!JSON.stringify(data).includes(token))
})

test('Admin summary uses same-revision seller projection and never uses it to authorize a debit',async()=>{
 const f=fixture(),token='a'.repeat(64),id='b'.repeat(64)
 await f.b.put('admin/sessions/'+sha(token),JSON.stringify({expires:Date.now()+60000}))
 await f.b.put('accounts/'+id,JSON.stringify({name:'Test'}))
 const wallet=await f.b.put('pix-withdrawals/'+id,JSON.stringify([]))
 const revision=JSON.stringify([wallet.etag,null])
 const financials={paid_cents:1000,fee_cents:170,net_cents:830,review_adjustment_cents:0,pending_cents:0,pending_gross_cents:0,pending_count:0,paid_count:1,order_count:1,split_received_cents:0,transfer_received_cents:0,balance_cents:830,available_cents:830,days:{}}
 await f.b.put('panel-snapshots/merchant/v3/'+id,JSON.stringify({generated_at:Date.now(),data:{account_id:id,revision,financials,withdrawal_counts:{pending:0,confirmed:0,manual_approved:0}}}))
 let orderScans=0
 const list=f.b.list
 f.b.list=async options=>{if(options.prefix?.startsWith('pix-orders/'))orderScans++;return list(options)}
 const req=()=>app.fetch(new Request('https://fuego.test/api/admin/accounts/'+id+'/finance?summary=1',{headers:{Cookie:'__Host-fuego_admin='+token}}),{KYC_BUCKET:f.b},f.context)
 const result=await req()
 assert.equal(result.status,200)
 const data=await result.json()
 assert.equal(data.balance_cents,830);assert.equal(data.revision,revision);assert.equal(orderScans,0)
 await f.b.put('pix-withdrawals/'+id,JSON.stringify([{id:'adjust',kind:'adjustment',delta_cents:-100}]))
 const next=await (await req()).json()
 assert.notEqual(next.revision,revision);assert.equal(next.balance_cents,-100);assert.ok(orderScans>0)
})
