import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {wlHosted,wlFront,wlBackend,wlPrefix} from '../server/white-label-proxy.mjs'
import app from '../dist/server/index.js'
const env={FUEGO_SAFIRION_BRIDGE_KEY:'ab'.repeat(32),KYC_BUCKET:new Proxy({}, {get(){assert.fail('Fuego must never access a local financial store')}})}
const request=(path,options={})=>new Request(wlFront+path,options)
const verified={'x-fuego-bridge-verified':'v1'}
const scope='a'.repeat(64),cookie='__Host-safirion_session='+'b'.repeat(64)
const toAsset=(type,text)=>[type,Buffer.from(text).toString('base64'),[]]
const assets={'index.html':toAsset('text/html','<body data-account-scope="">Fuego Pay</body>'),'admin.html':toAsset('text/html','<body>Admin Fuego</body>'),'landing.html':toAsset('text/html','<body>Fuego Pay</body>'),'radar.html':toAsset('text/html','<main><!--demo-start-->Gallery<!--demo-end-->Radar</main>')}
test('native build contains only the white-label layer and all requests to ledger go to fixed Safirion origin',async()=>{
 const source=readFileSync('dist/server/index.js','utf8')
 assert.doesNotMatch(source,/function (createLiveSale|requestWithdrawal|fuegoDatabaseHealth|merchantPolicy|cashinWebhookSignature)\(/)
 const calls=[]
 const front=wlHosted(assets,async req=>{calls.push(req);return Response.json({account_id:scope},{headers:verified})})
 const res=await front.fetch(request('/api/merchant/pix',{headers:{Cookie:cookie,'X-Fuego-Account':scope}}),env)
 assert.equal(res.status,200);assert.equal((await res.json()).account_id,scope)
 assert.equal(calls.length,1);assert.equal(calls[0].url,wlBackend+wlPrefix+'/api/merchant/pix')
 assert.equal(calls[0].headers.get('x-safirion-account'),scope)
 assert.equal(calls[0].headers.get('cookie'),cookie)
 assert.equal(res.headers.get('x-fuego-bridge-verified'),null)
 assert.equal(res.headers.get('cache-control'),'no-store')
})
test('unverified upstream never falls back to another database, and private pages are gated by Safirion',async()=>{
 const unavailable=wlHosted(assets,async()=>Response.json({balance_cents:123}))
 assert.equal((await unavailable.fetch(request('/api/merchant/pix'),env)).status,502)
 const denied=wlHosted(assets,async()=>new Response(null,{status:303,headers:{...verified,Location:'/acesso'}}))
 assert.equal((await denied.fetch(request('/painel'),env)).headers.get('location'),'/acesso')
 const accepted=wlHosted(assets,async()=>new Response('<body data-account-scope="'+scope+'">Safirion</body>',{headers:verified}))
 const page=await accepted.fetch(request('/painel',{headers:{Cookie:cookie}}),env)
 assert.equal(page.status,200);assert.match(await page.text(),new RegExp('data-account-scope="'+scope+'">Fuego Pay'))
 assert.equal(page.headers.get('cache-control'),'private, no-store')
 const missingScope=wlHosted(assets,async()=>new Response('<body>No session</body>',{headers:verified}))
 assert.equal((await missingScope.fetch(request('/painel'),env)).status,503)
})
test('CSRF, internal endpoints, redirects, session cookie handling and webhook route',async()=>{
 let calls=0
 const front=wlHosted(assets,async req=>{calls++;return Response.json({ok:true},{headers:{...verified,'Set-Cookie':cookie+'; Path=/; Secure; HttpOnly; SameSite=Lax'}})})
 const evil=await front.fetch(request('/api/merchant/pix',{method:'POST',headers:{Origin:'https://evil.test','Sec-Fetch-Site':'cross-site'},body:'{}'}),env)
 assert.equal(evil.status,403);assert.equal(calls,0)
 for(const path of ['/api/internal/supabase-migration','/api/webhooks/pixup/no','/__fuego_bridge/v1/api/merchant/pix','/api/merchant/push/outbox']){
  assert.equal((await front.fetch(request(path),env)).status,404)
 }
 assert.equal(calls,0)
 const good=await front.fetch(request('/api/onboarding/login',{method:'POST',headers:{Origin:wlFront,'Content-Type':'application/json'},body:'{}'}),env)
 assert.equal(good.status,200);assert.match(good.headers.get('set-cookie'),/^__Host-safirion_session=/)
 assert.equal((await front.fetch(request('/api/webhooks/vega?key=test',{method:'POST',body:'{}'}),env)).status,200)
 const redirect=wlHosted(assets,async()=>new Response(null,{status:303,headers:{...verified,Location:'https://evil.test'}}))
 assert.equal((await redirect.fetch(request('/painel'),env)).status,502)
})
test('unconfigured production worker fails closed but login page retains branding',async()=>{
 const page=await app.fetch(request('/acesso'),{})
 assert.equal(page.status,200);assert.match(await page.text(),/Fuego Pay/)
 assert.equal((await app.fetch(request('/api/white-label/health'),{})).status,503)
})

test('custom Fuego domain serves its brand and preserves the original bridge and CSRF checks',async()=>{
 const custom='https://fuegopay.space', calls=[]
 const front=wlHosted(assets,async req=>{calls.push(req);return Response.json({ok:true},{headers:verified})})
 for(const origin of [custom,wlFront]){
  const page=await front.fetch(new Request(origin+'/'),env)
  assert.equal(page.status,200);assert.match(await page.text(),/Fuego Pay/)
  const res=await front.fetch(new Request(origin+'/api/onboarding/login',{method:'POST',headers:{Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json'},body:'{}'}),env)
  assert.equal(res.status,200)
  const req=calls.at(-1)
  assert.equal(req.url,wlBackend+wlPrefix+'/api/onboarding/login')
  assert.equal(JSON.parse(Buffer.from(req.headers.get('x-fuego-bridge-meta'),'base64url').toString()).origin,wlFront)
 }
 for(const origin of ['https://unrelated.example',wlFront]){
  const denied=await front.fetch(new Request(custom+'/api/merchant/pix',{method:'POST',headers:{Origin:origin},body:'{}'}),env)
  assert.equal(denied.status,403)
 }
 assert.equal((await front.fetch(new Request('https://bad.fuegopay.space/'),env)).status,421)
 assert.equal(calls.length,2)
})
