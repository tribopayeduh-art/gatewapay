import test from 'node:test'
import assert from 'node:assert/strict'
import {request as httpRequest} from 'node:http'
import {once} from 'node:events'
import {createStudioServer,readStudioConfig} from '../server/ai-studio.mjs'
import {wlCustom} from '../server/white-label-proxy.mjs'

const fixtureKey='ab'.repeat(32) // strictly a test value
const config={FUEGO_NODE_MODE:'authorized',FUEGO_PUBLIC_ORIGIN:wlCustom,FUEGO_SAFIRION_BRIDGE_KEY:fixtureKey}
async function withServer(options,run){
 const server=createStudioServer(options)
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const port=server.address().port
 try{await run((path,options)=>fetch('http://127.0.0.1:'+port+path,options),port)}
 finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
function sendRaw(port,path,{method='GET',headers={},body}={}){
 return new Promise((resolve,reject)=>{
  const req=httpRequest({hostname:'127.0.0.1',port,path,method,headers},res=>{
   const chunks=[];res.on('data',b=>chunks.push(b));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(chunks).toString('utf8')}))
  })
  req.on('error',reject);req.end(body)
 })
}
test('preview is the default and dev mode ignores even configured real-mode environment',()=>{
 assert.deepEqual(readStudioConfig({}),{mode:'preview'})
 assert.deepEqual(readStudioConfig(config,{forcePreview:true}),{mode:'preview'})
 assert.throws(()=>readStudioConfig({...config,FUEGO_PUBLIC_ORIGIN:'https://new-preview.example.test'}),/Origem não autorizada/)
 assert.throws(()=>readStudioConfig({...config,FUEGO_SAFIRION_BRIDGE_KEY:''}),/segredo/)
})
test('isolated AI Studio preview serves public branding and disables login, framing only public pages',async()=>{
 let calls=0;const app={fetch(){calls++;throw Error('Must never contact the worker in preview')}}
 await withServer({env:config,forcePreview:true,app},async get=>{
  const root=await get('/')
  assert.equal(root.status,200)
  assert.match(await root.text(),/Prévia de desenvolvimento/)
  assert.match(root.headers.get('content-security-policy'),/connect-src 'none'/)
  assert.match(root.headers.get('content-security-policy'),/form-action 'none'/)
  const login=await get('/acesso?modo=cadastro')
  assert.equal(login.status,200)
  const markup=await login.text()
  assert.match(markup,/type="password" disabled/)
  assert.match(markup,/Acesso desativado na prévia/)
  assert.doesNotMatch(markup,/<script[^>]*src="\/(?:acesso|passkeys)\.js/)
  const logo=await get('/fuego-logo.png');assert.equal(logo.status,200);assert.equal(logo.headers.get('content-type'),'image/png')
  const health=await get('/healthz');assert.deepEqual(await health.json(),{ok:true,mode:'preview',financial_backend:'disabled'})
  assert.equal(calls,0)
 })
})
test('preview blocks all account routes, financial API requests, protected assets and arbitrary server files',async()=>{
 await withServer({env:{}},async get=>{
  for(const path of ['/painel','/admin','/admin.html','/desk','/index.html']){
   const r=await get(path);assert.equal(r.status,503,path);assert.doesNotMatch(await r.text(),/data-account-scope=|data-command=/)
  }
  for(const path of ['/api/merchant/pix','/api/admin/operations','/api/v1/pix/charges','/api/onboarding/login']){
   const r=await get(path,{method:'POST',headers:{Authorization:'Bearer fixture',Cookie:'__Host-safirion_session=fixture','Content-Type':'application/json'},body:'{}'});assert.equal(r.status,503);assert.equal((await r.json()).error,'PREVIEW_FINANCIAL_OPERATIONS_DISABLED')
  }
  for(const path of ['/admin.js','/server/index.js','/.env','/__fuego_bridge/v1/api/merchant/pix']){
   assert.equal((await get(path)).status,404,path)
  }
 })
})
test('authorized Node host refuses unknown hostname and preserves original Worker guardrails',async()=>{
 const seen=[]
 const app={async fetch(req,env){
  seen.push({url:req.url,method:req.method,headers:req.headers,env,body:await req.text()})
  const h=new Headers({'Content-Type':'application/json','Cache-Control':'no-store'})
  h.append('Set-Cookie','first=fixture; Secure; HttpOnly')
  h.append('Set-Cookie','second=fixture; Secure; HttpOnly')
  return new Response('{"test":true}',{status:200,headers:h})
 }}
 await withServer({env:config,app},async(_get,port)=>{
  const wrong=await sendRaw(port,'/api/merchant/pix',{headers:{host:'new-preview.example.test'}})
  assert.equal(wrong.status,421);assert.equal(seen.length,0)
  const raw=await sendRaw(port,'/api/merchant/pix',{method:'POST',headers:{host:new URL(wlCustom).host,origin:wlCustom,'Content-Type':'application/json','Content-Length':'2',Cookie:'fixture=1','X-Fuego-Account':'fixture','CF-Connecting-IP':'1.2.3.4','X-Forwarded-Host':'evil.test','X-Forwarded-For':'1.2.3.4'},body:'{}'})
  assert.equal(raw.status,200);assert.equal(seen.length,1)
  assert.equal(seen[0].url,wlCustom+'/api/merchant/pix')
  assert.equal(seen[0].headers.get('origin'),wlCustom)
  assert.equal(seen[0].headers.get('cookie'),'fixture=1')
  assert.equal(seen[0].headers.get('cf-connecting-ip'),null)
  assert.equal(seen[0].headers.get('x-forwarded-for'),null)
  assert.equal(seen[0].body,'{}')
  assert.equal(seen[0].env.FUEGO_SAFIRION_BRIDGE_KEY,fixtureKey)
  assert.equal(raw.headers['set-cookie'].length,2)
  const traversal=await sendRaw(port,'/%2e%2e/admin',{headers:{host:new URL(wlCustom).host}})
  assert.equal(traversal.status,400);assert.equal(seen.length,1)
 })
})
test('actual Worker in authorized mode rejects cross-origin admin POST before any upstream request',async()=>{
 await withServer({env:config},async(_get,port)=>{
  const r=await sendRaw(port,'/api/admin/accounts/fixture',{method:'POST',headers:{host:new URL(wlCustom).host,origin:'https://evil.example.test','sec-fetch-site':'cross-site','Content-Length':'2'},body:'{}'})
  assert.equal(r.status,403);assert.equal(JSON.parse(r.text).error,'ORIGIN_NOT_ALLOWED')
 })
})
