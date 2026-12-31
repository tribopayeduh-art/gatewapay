import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const origin='https://fuego.test',id='a'.repeat(64),token='b'.repeat(64)
function setup(t){
 const db=new Map([['accounts/'+id,{}],['sessions/'+sha(token),{id,expires:Date.now()+60000}]])
 const env={FUEGO_PIXUP_CONFIG_KEY:'3'.repeat(64),FUEGO_PIXUP_WEBHOOK_SECRET:'4'.repeat(64),FUEGO_PIXUP_CLIENT_ID:'demo',FUEGO_PIXUP_CLIENT_SECRET:'demo',KYC_BUCKET:{
 async get(k){return db.has(k)?{json:async()=>db.get(k),text:async()=>String(db.get(k)),etag:k}:null},async head(k){return db.has(k)},
 async put(k,v,opts){if(opts?.onlyIf?.etagDoesNotMatch==='*'&&db.has(k))return null;db.set(k,JSON.parse(v));return {etag:k}},
 async list(){return {objects:[]}}
 }}
 const admin='c'.repeat(64),merchant='__Host-fuego_session='+token
 db.set('admin/sessions/'+sha(admin),{expires:Date.now()+60000})
 env.KYC_BUCKET.list=async({prefix})=>({objects:[...db.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key,etag:key}))})
 async function call(view,cookie='__Host-fuego_admin='+admin){
  return app.fetch(new Request(origin+'/api/admin/insights?view='+view,{headers:{Cookie:cookie}}),env)
 }
 return {db,env,merchant,call}
}
test('Administrative network history excludes guests and rejects merchant requests',async t=>{
 const {db,env,merchant,call}=setup(t)
 for(const ip of ['203.0.113.9','203.0.113.9','2001:db8::1','']){
  const req=new Request(origin+'/painel',{headers:{Cookie:ip?merchant:'','CF-Connecting-IP':ip||'192.0.2.12'}})
  if(ip==='203.0.113.9')Object.defineProperty(req,'cf',{value:{city:'Teresina',regionCode:'PI',country:'BR'}})
  const tasks=[]
  await app.fetch(req,env,{waitUntil:p=>tasks.push(p)})
  await Promise.all(tasks)
 }
 assert.equal((await call('networks',merchant)).status,401)
 assert.equal((await call('network&id='+id,'')).status,401)
 const res=await call('network&id='+id),data=await res.json()
 assert.equal(res.status,200)
 assert.equal(res.headers.get('Cache-Control'),'no-store')
 assert.deepEqual(data.items.map(r=>r.ip),['2001:db8::1','203.0.113.9'])
 assert.equal(data.items[0].place,'')
 assert.equal(data.items[1].place,'Teresina · Piauí (PI)')
 assert.equal((await (await call('networks')).json()).items.length,2)
 assert.ok(!JSON.stringify(db.get('merchant-access/v1/'+id)).includes('203.0.113.9'))
})
test('Ledger attributes credits to paid sales only, flags duplicate IDs, never exposes QR data',async t=>{
 const {db,call,merchant}=setup(t)
 db.set('accounts/'+id,{name:'Demo'})
 for(const status of ['paid','pending']){
  db.set('pix-orders/'+id+'/'+status,{id:status,status,provider_id:'test',amount_cents:20000,gateway_fee_cents:2400,split:[{amount_cents:600}],pix_code:'not-public'})
 }
 const res=await call('orders'),data=await res.json()
 assert.equal(res.status,200,JSON.stringify(data))
 assert.equal(data.items.find(r=>r.local==='paid').credit,17000)
 assert.equal(data.items.find(r=>r.local==='pending').credit,null)
 assert.equal(data.items[0].name,'Demo')
 assert.ok(!JSON.stringify(data).includes('not-public'))
 assert.equal((await (await call('reconcile')).json()).items.length,2)
 for(const k of ['orders','adjustments','med','splits','plugins','notifications','checkouts','deliveries','refunds'])assert.equal((await call(k,merchant)).status,401)
})

test('Successful logins from the same network create separate encrypted alerts and push jobs',async t=>{
 const {db,env}=setup(t)
 const email='demo@example.org',owner=sha(email)
 const sign=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
 env.FUEGO_PUSH_PRIVATE_KEY=JSON.stringify(await crypto.subtle.exportKey('jwk',sign.privateKey))
 env.FUEGO_PUSH_PULL_ENABLED='1'
 const keys=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits'])
 const endpoint='https://fcm.googleapis.com/test-only',hash=sha(endpoint)
 db.set('push-devices/'+owner+'/'+hash,{endpoint,keys:{p256dh:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('base64url'),auth:Buffer.alloc(16,1).toString('base64url')}})
 db.set('push-owners/'+hash,owner)
 async function access(action,password='demo-pass-123456',geo={city:'Teresina',regionCode:'PI',country:'BR'},ip='203.0.113.9',lookupIp){
  const req=new Request(origin+'/api/onboarding/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':ip,'User-Agent':'iPhone Safari'},body:JSON.stringify({name:'Demo',email,password,lookupIp})})
  Object.defineProperty(req,'cf',{value:geo})
  return app.fetch(req,env)
 }
 assert.equal((await access('signup')).status,200)
 assert.equal((await access('login','wrong-pass-1234')).status,401)
 assert.equal(db.has('login-alerts/v1/'+owner),false)
 assert.equal((await access('login')).status,200)
 const res=await access('login',undefined,{city:'Teresina',country:'BR'})
 const headers={'X-Fuego-Account':owner,Cookie:res.headers.get('Set-Cookie').split(';')[0]}
 const history=await app.fetch(new Request(origin+'/api/onboarding/logins',{headers}),env)
 const data=await history.json()
 assert.equal(data.items.length,2)
 assert.equal(data.items[0].device,'iPhone · Safari')
 assert.ok(data.items.every(r=>r.place==='Teresina · Piauí (PI)'&&r.uf==='PI'&&r.city==='Teresina'))
 assert.equal(data.items[0].ip,'203.0.113.9')
 assert.notEqual(data.items[0].id,data.items[1].id)
 assert.ok(!JSON.stringify(db.get('login-alerts/v1/'+owner)).includes('Teresina'))
 assert.equal([...db.keys()].filter(k=>k.startsWith('push-outbox/')).length,2)
 const original=globalThis.fetch,seen=[]
 t.after(()=>{globalThis.fetch=original})
 globalThis.fetch=async (url,opts)=>{
  if(opts.redirect!=="manual")throw Error("Unsupported worker redirect")
  seen.push(url)
  if(seen.length>1)throw Error('offline')
  return Response.json({ip:'45.12.13.99',location:{country_code:'BR',city:'Teresina',state:'Piaui'}})
 }
 for(const ip of ['45.12.13.99','45.12.13.98','2804:abcd:1234:55::8']){
  assert.equal((await access('login',undefined,{country:'BR'},ip)).status,200)
 }
 assert.deepEqual(seen,['https://api.ipquery.io/45.12.13.99','https://api.ipquery.io/45.12.13.98','https://api.ipquery.io/2804:abcd:1234:55::8'])
 const logs=await (await app.fetch(new Request(origin+'/api/onboarding/logins',{headers}),env)).json()
 assert.equal(logs.items.find(r=>r.ip==='45.12.13.99').place,'Teresina · Piauí (PI)')
 assert.equal(logs.items.find(r=>r.ip.includes(':')).place,'Brasil')
 assert.equal([...db.keys()].filter(k=>k.startsWith('push-outbox/')).length,5)
 const broadcast={id:crypto.randomUUID(),title:'Alerta interno',body:'Teste',confirm:true}
 const send=async resume=>app.fetch(new Request(origin+'/api/admin/bulletins',{method:'POST',headers:{Origin:origin,Cookie:'__Host-fuego_admin='+'c'.repeat(64)},body:JSON.stringify({...broadcast,resume})}),env)
 assert.equal((await (await send(false)).json()).done,false)
 assert.equal((await (await send(true)).json()).ok,1)
 assert.equal((await (await send(true)).json()).done,true)
 assert.equal([...db.keys()].filter(k=>k.startsWith('push-outbox/')).length,6)
 globalThis.fetch=async url=>{
  seen.push(url)
  const ip=url.split('/').pop()
  return Response.json({ip,location:{country_code:'BR',city:ip.endsWith('.99')?'Teresina':'São Paulo',state:ip.endsWith('.99')?'PI':'SP'}})
 }
 for(const ip of ['45.12.13.98','45.12.13.99']){
  assert.equal((await access('login',undefined,{country:'BR'},ip,'no')).status,200)
 }
 assert.deepEqual(seen.slice(-2),['https://api.ipquery.io/45.12.13.98','https://api.ipquery.io/45.12.13.99'])
 const exact=(await (await app.fetch(new Request(origin+'/api/onboarding/logins',{headers}),env)).json()).items.filter(r=>r.source==='ip')
 assert.equal(exact.find(r=>r.ip.endsWith('.99')).place,'Teresina · Piauí (PI)')
 assert.equal(exact.find(r=>r.ip.endsWith('.98')).uf,'SP')
})
test('KYC packet is scoped, received until admin approval and tied to exact protocol',async t=>{
 const {db,env,merchant}=setup(t)
 const protocol='sample',key='kyc/'+id,admin='__Host-fuego_admin='+'c'.repeat(64)
 const form=new FormData()
 form.set('front',new Blob([new Uint8Array([255,216,255,1])],{type:'image/jpeg'}),'front')
 const packed=new Response(form),body=await packed.arrayBuffer()
 const meta={customMetadata:{record:JSON.stringify({files:['front','back','selfie'],status:'received',protocol})},body,httpMetadata:{contentType:packed.headers.get('content-type')}}
 const old=env.KYC_BUCKET.get
 env.KYC_BUCKET.head=env.KYC_BUCKET.get=async k=>k===key?meta:old(k)
 const get=(path,scope=id)=>app.fetch(new Request(origin+'/api/onboarding/'+path,{headers:{Cookie:merchant,'X-Fuego-Account':scope}}),env)
 const approve=(cookie,ref)=>app.fetch(new Request(origin+'/api/admin/accounts/'+id+'/kyc',{method:'POST',headers:{Origin:origin,Cookie:cookie},body:JSON.stringify({protocol:ref,confirmed:true})}),env)
 assert.equal((await (await get('verification')).json()).verification.status,'received')
 assert.equal((await get('kyc-file?file=front&protocol=sample','other')).status,403)
 assert.equal((await get('kyc-file?file=identity&protocol=sample')).status,404)
 const image=await get('kyc-file?file=front&protocol=sample')
 assert.equal(image.headers.get('Content-Type'),'image/jpeg')
 assert.equal((await approve(merchant,protocol)).status,401)
 assert.equal((await approve(admin,'old')).status,409)
 assert.equal((await approve(admin,protocol)).status,200)
 assert.equal((await (await get('verification')).json()).verification.status,'approved')
 assert.equal([...db.keys()].filter(k=>k.startsWith('admin/audit/')).length,1)
})

test('Reconciles distinct ledger identities and refuses ambiguous or inconsistent movements',async t=>{
 const {attributeProviderItems}=await import('../dist/server/index.js')
 const {db,env}=setup(t)
 const other='e'.repeat(64),ref=sha(id+'|sale')
 db.set('accounts/'+id,{name:'Alpha',email:'alpha@example.org'})
 db.set('accounts/'+other,{name:'Beta',email:'beta@example.org'})
 db.set('pix-orders/'+id+'/sale',{id:'sale',provider_id:'tx1',external_id:ref,amount_cents:2500})
 db.set('pix-orders/'+other+'/sale',{id:'sale',provider_id:'tx2',external_id:'ref2',amount_cents:2500})
 db.set('pix-withdrawals/'+other,[{id:'wd',provider_id:'wd1',external_id:'out',amount_cents:2600,net_cents:2500}])
 const items=[{id:'tx1',reference:ref},{id:'tx2'},{reference:ref},{id:'tx2',reference:ref},{id:'tx1',amount:26},{id:'wd1',reference:'out',type:'cash_out'},{id:'tx1',reference:ref},{id:'na'}].map(x=>({amount:'25.00',currency:'BRL',type:'CASH_IN',...x}))
 await attributeProviderItems(env,items)
 assert.deepEqual(items.map(x=>x.merchant_name),['Alpha','Beta','Alpha',undefined,undefined,'Beta','Alpha',undefined])
 db.set('pix-orders/'+other+'/duplicate',{id:'duplicate',provider_id:'tx1',amount_cents:2500})
 const dup={id:'tx1',type:'cashin',amount:25,currency:'BRL'}
 await attributeProviderItems(env,[dup])
 assert.equal(dup.link,'conflict')
 assert.equal(dup.merchant_id,undefined)
})

test('Broadcast requires admin and confirmation, remains unique and reaches the merchant feed',async t=>{
 const {env,merchant,db}=setup(t)
 const post=(cookie,data)=>app.fetch(new Request(origin+'/api/admin/bulletins',{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(data)}),env)
 const admin='__Host-fuego_admin='+'c'.repeat(64)
 const data={title:'Aviso',body:'Teste interno',id:crypto.randomUUID(),confirm:true}
 assert.equal((await post(merchant,data)).status,401)
 assert.equal((await post(admin,{...data,confirm:false})).status,400)
 assert.equal((await post(admin,data)).status,200)
 assert.equal((await post(admin,data)).status,200)
 const inbox=await app.fetch(new Request(origin+'/api/onboarding/logins',{headers:{Cookie:merchant,'X-Fuego-Account':id}}),env)
 const result=await inbox.json()
 assert.equal(result.notices.length,1)
 assert.equal(result.notices[0].body,data.body)
 assert.ok([...db.keys()].some(k=>k.startsWith('admin/audit/')))
})

test('First statement paint skips ledger scans, then attributes only the authenticated, unchanged page',async t=>{
 const {env,db,merchant}=setup(t)
 const prior=globalThis.fetch
 t.after(()=>{globalThis.fetch=prior})
 let calls=0,scans=0
 const list=env.KYC_BUCKET.list
 env.KYC_BUCKET.list=async opts=>{scans++;return list(opts)}
 globalThis.fetch=async url=>{
  if(String(url).includes('oauth'))return Response.json({access_token:'demo',expires_in:3600})
  calls++
  return Response.json({data:{items:Array.from({length:25},(_,i)=>({transaction_id:'provider'+i,external_id:'ext'+i,source:'cashin',status:'confirmed',amount:15,currency:'BRL'})),pagination:{has_more:false}}})
 }
 for(let i=0;i<500;i++)db.set('pix-orders/'+id+'/batch'+i,{id:'batch'+i,provider_id:'provider'+i,external_id:'ext'+i,amount_cents:1500})
 const admin='__Host-fuego_admin='+'c'.repeat(64)
 const run=(data,Cookie=admin)=>app.fetch(new Request(origin+'/api/admin/operations?view=fast',{headers:{Cookie,Origin:origin,'Content-Type':'application/json'},method:data?'POST':'GET',body:data?JSON.stringify(data):undefined}),env)
 const page=await (await run()).json()
 assert.equal(page.items.length,25)
 assert.equal(page.next,false)
 assert.equal(scans,0)
 assert.equal((await run(page,merchant)).status,403)
 const bad=structuredClone(page)
 bad.items[0].amount=16
 assert.equal((await run(bad)).status,403)
 assert.equal(scans,0)
 assert.equal((await run({batches:[page,bad]})).status,403)
 assert.equal(scans,0)
 const second=await (await run({batches:[page]})).json()
 assert.ok(scans>0)
 assert.equal(calls,1)
 assert.equal(second.items.filter(x=>x.merchant_id===id).length,25)
})

test('Payment routes: administrator only, real historical totals, planned Asaas cannot change live routing',async t=>{
 const {db,env,merchant}=setup(t)
 const other='d'.repeat(64),admin='__Host-fuego_admin='+'c'.repeat(64)
 db.set('accounts/'+id,{name:'Alpha',email:'alpha@example.test'})
 db.set('accounts/'+other,{name:'Beta',email:'beta@example.test'})
 const now=new Date().toISOString()
 db.set('pix-orders/'+id+'/paid',{id:'paid',provider_id:'provider-a',status:'paid',created_at:now,amount_cents:1000})
 db.set('pix-orders/'+other+'/pending',{id:'pending',payment_route:'pixup',provider_id:'provider-b',status:'pending',created_at:now,amount_cents:2000})
 db.set('pix-orders/'+other+'/creating',{id:'creating',payment_route:'pixup',status:'creating',created_at:now,amount_cents:9000})
 const call=(path,cookie=admin,data)=>app.fetch(new Request(origin+'/api/admin/'+path,{method:data?'POST':'GET',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined}),env)
 assert.equal((await call('payment-routes?days=7',merchant)).status,401)
 assert.equal((await call('accounts/'+other+'/payment-route',merchant,{route:'asaas'})).status,401)
 assert.equal((await call('accounts/'+other+'/payment-route',admin,{route:'bad'})).status,400)
 const r=await call('accounts/'+other+'/payment-route',admin,{route:'asaas'})
 assert.equal(r.status,200)
 assert.equal((await r.json()).planned_route,'asaas')
 const data=await (await call('payment-routes?days=7')).json()
 assert.equal(data.routes[0].name,'SHILDREM ROUT1')
 assert.equal(data.routes[0].assigned,2)
 assert.equal(data.routes[0].generated,2)
 assert.equal(data.routes[0].approved,1)
 assert.equal(data.routes[0].issued_cents,3000)
 assert.equal(data.routes[0].amount_cents,1000)
 assert.equal(data.routes[0].conversion,.5)
 assert.equal(data.routes[1].name,'XGATE ROUTE 2')
 assert.equal(data.routes[1].planned,1)
 assert.equal(data.routes[1].assigned,0)
 assert.equal(data.routes[1].generated,0)
 assert.equal(data.unissued,1)
 assert.equal(data.sellers.find(s=>s.id===other).active_route,'pixup')
 assert.equal((await call('payment-routes?days=8')).status,400)
 assert.equal((await call('accounts/'+other+'/payment-route',admin,{route:'pixup'})).status,200)
 assert.equal((await (await call('accounts/'+other+'/payment-route')).json()).planned_route,null)
})

test('Individual notification is isolated by seller, requires administrator confirmation, and can be retried without duplication',async t=>{
 const {db,env,merchant}=setup(t)
 const other='d'.repeat(64),otherToken='e'.repeat(64),admin='__Host-fuego_admin='+'c'.repeat(64)
 db.set('accounts/'+id,{name:'Alpha'})
 db.set('accounts/'+other,{name:'Beta'})
 db.set('sessions/'+sha(otherToken),{id:other,expires:Date.now()+60000})
 const call=(path,data,cookie=admin)=>app.fetch(new Request(origin+'/api/admin/'+path,{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(data)}),env)
 const feed=(seller,cookie)=>app.fetch(new Request(origin+'/api/onboarding/logins',{headers:{Cookie:cookie,'X-Fuego-Account':seller}}),env).then(r=>r.json())
 const data={id:crypto.randomUUID(),title:'Individual',body:'Somente Alpha',confirm:true}
 assert.equal((await call('accounts/'+id+'/bulletins',data,merchant)).status,401)
 assert.equal((await call('accounts/'+id+'/bulletins',{...data,confirm:false})).status,400)
 assert.equal((await call('accounts/'+id+'/bulletins',data)).status,200)
 assert.equal((await call('accounts/'+id+'/bulletins',data)).status,200)
 assert.equal((await call('bulletins',{id:crypto.randomUUID(),title:'Geral',body:'Todos',confirm:true})).status,200)
 const alpha=await feed(id,merchant),beta=await feed(other,'__Host-fuego_session='+otherToken)
 assert.equal(alpha.notices.length,2)
 assert.equal(alpha.notices.filter(n=>n.body===data.body).length,1)
 assert.equal(beta.notices.length,1)
 assert.equal(beta.notices[0].body,'Todos')
 assert.ok([...db.keys()].some(k=>k.startsWith('admin/audit/')))
})


test('Fast mirror lookup verifies current ledger rows without scanning unrelated old orders',async t=>{
 const {attributeProviderItems}=await import('../dist/server/index.js')
 const {db,env}=setup(t)
 const sale='1234567890123-12345678-1234-1234-1234-123456789012'
 const key='pix-orders/'+id+'/'+sale,ref=sha(id+'|'+sale)
 db.set('accounts/'+id,{name:'Verificado',email:'seller@example.test'})
 db.set(key,{id:sale,provider_id:'abcdef0123456789',external_id:ref,amount_cents:2500,gateway_fee_cents:425,status:'paid'})
 env.FUEGO_SUPABASE_PROJECT_REF='abcdefghijklmnopqrst'
 env.FUEGO_MIGRATION_URL='https://abcdefghijklmnopqrst.supabase.co/functions/v1/fuego-stage'
 env.FUEGO_MIGRATION_KEY='f'.repeat(64)
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  assert.equal(url,'https://abcdefghijklmnopqrst.supabase.co/functions/v1/fuego-transaction-lookup')
  assert.ok(JSON.parse(opts.body).ids.includes(ref))
  return Response.json({keys:[key]})
 })
 env.KYC_BUCKET.list=async()=>{throw Error('Slow full scan should not be needed')}
 const item={id:'abcdef0123456789',reference:ref,type:'cashin',amount:25,currency:'BRL'}
 await attributeProviderItems(env,[item])
 assert.equal(item.merchant_name,'Verificado')
 assert.equal(item.local_sale_id,sale)
 const wrong={...item,amount:26}
 await attributeProviderItems(env,[wrong])
 assert.equal(wrong.link,'conflict')
})

test('Explicit administrative review changes net balance once without changing actual Pix state',async t=>{
 const {db,env,merchant}=setup(t)
 const sale='1234567890123-12345678-1234-1234-1234-123456789012',key='pix-orders/'+id+'/'+sale
 const originalGet=env.KYC_BUCKET.get.bind(env.KYC_BUCKET),originalList=env.KYC_BUCKET.list.bind(env.KYC_BUCKET)
 env.KYC_BUCKET.get=async k=>{const r=await originalGet(k);return r&&{...r,etag:sha(JSON.stringify(db.get(k)))}}
 env.KYC_BUCKET.list=async o=>{const page=await originalList(o);return {...page,objects:page.objects.map(m=>({...m,etag:sha(JSON.stringify(db.get(m.key)))}))}}
 const order={id:sale,provider_id:'test-provider',external_id:sha(id+'|'+sale),description:'Venda de teste',amount_cents:10000,gateway_fee_cents:1700,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),status:'pending'}
 db.set(key,order)
 const base=origin+'/api/admin/accounts/'+id+'/finance'
 const cookie='__Host-fuego_admin='+'c'.repeat(64)
 const get=async()=>{const r=await app.fetch(new Request(base+'?summary=1',{headers:{Cookie:cookie}}),env);assert.equal(r.status,200,await r.clone().text());return r.json()}
 const post=(status,operation_id=crypto.randomUUID(),financial_effect=true,auth=cookie)=>app.fetch(new Request(base,{method:'POST',headers:{Origin:origin,Cookie:auth,'Content-Type':'application/json'},body:JSON.stringify({action:'sale_review',reason:'Ajuste de teste',sale_id:sale,status,operation_id,financial_effect})}),env)
 assert.equal((await get()).available_cents,0)
 assert.equal((await post('paid',crypto.randomUUID(),true,merchant)).status,401)
 assert.equal((await post('paid',crypto.randomUUID(),false)).status,200)
 assert.equal((await get()).available_cents,0) // annotation alone stays non-financial
 const op=crypto.randomUUID()
 assert.equal((await post('paid',op)).status,200)
 assert.equal((await post('paid',op)).status,200)
 assert.equal((await get()).available_cents,8300)
 assert.equal(db.get(key).status,'pending')
 db.set(key,{...order,status:'paid',approved_at:new Date().toISOString()})
 assert.equal((await get()).available_cents,8300) // provider payment does not double credit
 assert.equal((await post('pending')).status,200)
 assert.equal((await get()).available_cents,0)
 assert.equal(db.get(key).status,'paid')
 assert.equal((await post('paid',crypto.randomUUID(),false)).status,200)
 assert.equal((await get()).available_cents,0) // old annotation cannot release a financial hold
 assert.equal((await post('clear')).status,200)
 assert.equal((await get()).available_cents,8300)
})
