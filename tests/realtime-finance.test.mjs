import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import app from '../dist/server/index.js'
const id='a'.repeat(64),other='b'.repeat(64),token='c'.repeat(64)
const sha=s=>createHash('sha256').update(s).digest('hex')
const origin='https://fuego.test'
function fixture(){
 const db=new Map()
 let n=0
 const set=(key,data)=>{const etag=String(++n);db.set(key,{etag,data});return {etag}}
 set('accounts/'+id,{})
 set('sessions/'+sha(token),{id,expires:Date.now()+600000})
 const bucket={
  async head(key){return db.get(key)??null},
  async get(key){const obj=db.get(key);return obj?{etag:obj.etag,json:async()=>structuredClone(obj.data),text:async()=>String(obj.data)}:null},
  async put(key,body,opts={}){const prev=db.get(key);if(opts.onlyIf?.etagMatches&&prev?.etag!==opts.onlyIf.etagMatches||opts.onlyIf?.etagDoesNotMatch==='*'&&prev)return null;let value;try{value=JSON.parse(body)}catch{value=body}return set(key,value)},
  async list({prefix=''}){return {objects:[...db.entries()].filter(([key])=>key.startsWith(prefix)).map(([key,obj])=>({key,etag:obj.etag})),truncated:false}},
  async delete(key){db.delete(key)}
 }
 return {db,set,bucket}
}
const testUrl='/api/merchant/pix/revision'
test('Merchant revision is scoped to an authenticated account and changes immediately after wallet writes',async()=>{
 const f=fixture(),env={KYC_BUCKET:f.bucket}
 const req=(account=id,cookie=true)=>app.fetch(new Request(origin+testUrl,{headers:{...(cookie?{Cookie:'__Host-fuego_session='+token}:{}),'X-Fuego-Account':account}}),env)
 assert.equal((await req(id,false)).status,401)
 assert.equal((await req(other)).status,403)
 const before=await (await req()).json()
 f.set('pix-withdrawals/'+other,[{delta_cents:100}])
 assert.deepEqual(await (await req()).json(),before)
 f.set('pix-withdrawals/'+id,[{delta_cents:100}])
 const after=await (await req()).json()
 assert.notEqual(after.revision,before.revision)
 f.set('merchant-revisions/'+id,'new')
 assert.notEqual((await (await req()).json()).revision,after.revision)
})
test('Stale read models cannot survive a newer wallet revision',async()=>{
 const f=fixture()
 f.set('pix-withdrawals/'+id,[])
 let reads=0
 const c=vm.createContext({Date,JSON,Promise,console,readObject:async(b,k)=>(await b.get(k))?.json(),
   merchantPanelStore:async()=>null,buildLiveSales:async()=>({account_id:id,sales:[],financials:{available_cents:++reads,balance_cents:reads}}),
   liveJson:d=>d,env:{KYC_BUCKET:f.bucket},id})
 const server=readFileSync('server/hosted.mjs','utf8'),live=readFileSync('server/live-pix.mjs','utf8')
 vm.runInContext(server.slice(server.indexOf('async function panelSnapshot('),server.indexOf('async function pixupSummary('))+
  live.slice(live.indexOf('export async function merchantRevision('),live.indexOf('export async function merchantListPreview(')).replace('export ','')+
  live.slice(live.indexOf('async function pollLiveSales('),live.indexOf('async function buildLiveSales(')),c)
 const call=()=>vm.runInContext('pollLiveSales(env,{id},null)',c)
 const first=await call()
 assert.equal(first.financials.available_cents,1)
 assert.equal((await call()).financials.available_cents,1)
 f.set('pix-withdrawals/'+id,[{kind:'adjustment',delta_cents:100}])
 const updated=await call()
 assert.equal(updated.financials.available_cents,2)
 assert.notEqual(updated.revision,first.revision)
})
test('Confirmed split produces an independent revision for sender and recipient; pending checks do not',async()=>{
 const f=fixture(),jobs=[]
 const c=vm.createContext({bucket:f.bucket,ctx:{waitUntil:p=>jobs.push(p)},id,other,crypto,Promise,Set,JSON})
 const src=readFileSync('server/supabase-migration.mjs','utf8')
 vm.runInContext(src.slice(src.indexOf('function signalAdminChange(')),c)
 vm.runInContext('signalAdminChange(bucket,ctx,"pix-orders/"+id+"/x",JSON.stringify({status:"pending",last_checked:123}))',c)
 assert.equal(jobs.length,0)
 vm.runInContext('signalAdminChange(bucket,ctx,"pix-orders/"+id+"/x",JSON.stringify({status:"paid",split:[{recipient:other}]}))',c)
 await Promise.all(jobs)
 assert.ok(f.db.has('merchant-revisions/'+id))
 assert.ok(f.db.has('merchant-revisions/'+other))
 assert.ok(f.db.has('admin-revisions/pix'))
})
test('New stylesheet and journal are mounted in the hosted app',()=>{
 const html=readFileSync('dist/admin.html','utf8'),merchant=readFileSync('dist/index.html','utf8')
 for(const page of [html,merchant])assert.match(page,/fuego-v2\.css\?v=\d+/)
 assert.match(readFileSync('dist/admin.js','utf8'),/Diário de recebimentos · Supabase/)
})

test('Cache local atual não aguarda nem consulta o espelho remoto',async()=>{
 const f=fixture()
 const revision=JSON.stringify([null,null])
 const snapshot={generated_at:Date.now(),data:{account_id:id,revision,sales:[],financials:{available_cents:12345,balance_cents:12345}}}
 f.set('panel-snapshots/merchant/v3/'+id,snapshot)
 const jobs=[]
 let remoteReads=0,builds=0
 const c=vm.createContext({Date,JSON,Promise,Number,console,
  readObject:async(b,k)=>(await b.get(k))?.json(),
  merchantPanelStore:async()=>{remoteReads++;throw Error('REMOTE_OFFLINE')},
  buildLiveSales:async()=>{builds++;return {account_id:id,sales:[],financials:{available_cents:0,balance_cents:0}}},
  liveJson:d=>d,env:{KYC_BUCKET:f.bucket},id,context:{waitUntil:p=>jobs.push(p)}})
 const server=readFileSync('server/hosted.mjs','utf8'),live=readFileSync('server/live-pix.mjs','utf8')
 vm.runInContext(server.slice(server.indexOf('async function panelSnapshot('),server.indexOf('async function pixupSummary('))+
  live.slice(live.indexOf('export async function merchantRevision('),live.indexOf('async function readMerchantListPreview(')).replaceAll('export ','')+
  live.slice(live.indexOf('async function pollLiveSales('),live.indexOf('async function buildLiveSales(')),c)
 const result=await vm.runInContext('pollLiveSales(env,{id},context)',c)
 assert.equal(result.financials.available_cents,12345)
 assert.equal(remoteReads,0)
 assert.equal(builds,0)
 assert.equal(jobs.length,0)
 // A revision change cannot expose the stale balance, even when Supabase is down.
 f.set('pix-withdrawals/'+id,[{delta_cents:-12345}])
 const updated=await vm.runInContext('pollLiveSales(env,{id},context)',c)
 assert.equal(updated.financials.available_cents,0)
 assert.equal(builds,1)
 await Promise.all(jobs)
})

test('Admin reutiliza resumo financeiro recente do lojista sem listar cobranças',async()=>{
 const f=fixture()
 const rev=JSON.stringify([null,null])
 f.set('panel-snapshots/merchant/v3/'+id,{generated_at:Date.now(),data:{account_id:id,revision:rev,financials:{available_cents:2500,balance_cents:2500,order_count:74,paid_count:20,pending_count:54}}})
 let scans=0
 const c=vm.createContext({Date,JSON,Promise,Number,console,readObject:async(b,k)=>(await b.get(k))?.json(),
  readMerchantListPreview:async()=>{scans++;throw Error('UNNECESSARY_SCAN')},bucket:f.bucket,id})
 const server=readFileSync('server/hosted.mjs','utf8'),live=readFileSync('server/live-pix.mjs','utf8')
 vm.runInContext(server.slice(server.indexOf('async function panelSnapshot('),server.indexOf('async function pixupSummary('))+
  live.slice(live.indexOf('export async function merchantRevision('),live.indexOf('async function readMerchantListPreview(')).replaceAll('export ',''),c)
 const result=await vm.runInContext('merchantListPreview(bucket,id,null)',c)
 assert.equal(result.balance,2500);assert.equal(result.count,74);assert.equal(result.approved,20);assert.equal(result.pending,54)
 assert.equal(scans,0)
})

test('Persistência lenta do cache não bloqueia a resposta lida',async()=>{
 let release
 const pending=new Promise(resolve=>{release=resolve})
 const jobs=[]
 const c=vm.createContext({Date,JSON,Promise,console,readObject:async()=>null,
  bucket:{get:async()=>pending},context:{waitUntil:p=>jobs.push(p)},build:async()=>({balance:123})})
 const server=readFileSync('server/hosted.mjs','utf8')
 vm.runInContext(server.slice(server.indexOf('async function panelSnapshot('),server.indexOf('async function pixupSummary(')),c)
 const result=await Promise.race([vm.runInContext('panelSnapshot(bucket,"key",8000,context,build)',c),
  new Promise((_,reject)=>setTimeout(()=>reject(Error('CACHE_BLOCKED')),150))])
 assert.equal(result.balance,123);assert.equal(jobs.length,1)
 release(null)
 await Promise.all(jobs)
})

test('Atualização do painel não fica presa ao serviço de notificações',()=>{
 const src=readFileSync('dist/live-pix.js','utf8')
 const pull=src.slice(src.indexOf('async function pullLiveSales('),src.indexOf('let announcements'))
 assert.match(pull,/dispatchSaleAlerts\(data\.sales/)
 assert.doesNotMatch(pull,/await updateSaleAlerts/)
 assert.doesNotMatch(pull,/60000/)
})
