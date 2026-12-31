import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app,{hosted,hardenedJSON,canonicalIP,authClientIP,safeDigestEqual,browserWriteRejected,reserveAttempt} from '../dist/server/index.js'

const origin='https://fuego-pay.eduhhotmart.chatgpt.site'
const request=(path,options={})=>new Request(origin+path,options)
function fixture(){
 const map=new Map()
 const bucket={async get(k){const v=map.get(k);return v===undefined?null:{etag:v,text:async()=>v,json:async()=>JSON.parse(v)}},async head(k){return map.has(k)},async put(k,v,{onlyIf:c}={}){if(c&&(c.etagMatches&&map.get(k)!==c.etagMatches||c.etagDoesNotMatch&&map.has(k)))return null;map.set(k,v);return {etag:v}}}
 return {map,env:{KYC_BUCKET:bucket}}
}
test('untrusted JSON rejects nested prototype poisoning including escaped property names',()=>{
 for(const body of [
  '{"payload":{"__proto__":{"admin":true}}}',
  '{"payload":[{"constructor":{"prototype":{"admin":true}}}]}',
  '{"\\u005f\\u005fproto\\u005f\\u005f":{"admin":true}}',
  'null','[]', '42',
  '{"a":'.repeat(52)+'0'+'}'.repeat(52)
 ])assert.throws(()=>hardenedJSON(body),SyntaxError)
 assert.deepEqual(hardenedJSON('{"customer":{"name":"Cliente"},"amount":1200}'),{customer:{name:'Cliente'},amount:1200})
 assert.equal({}.admin,undefined)
})
test('IP canonicalization prevents equivalent IP bypass and ignores client-supplied forwarded headers',()=>{
 assert.equal(canonicalIP('::FFFF:C000:0201'),'192.0.2.1')
 assert.equal(canonicalIP('2001:0DB8:0000:0000:0000:0000:0000:0001'),'2001:db8::1')
 for(const raw of ['0177.0.0.1','0x7f000001','127.1','127.000.0.1','1.2.3.4, 5.6.7.8','::1%eth0','0.0.0.0/0'])assert.equal(canonicalIP(raw),'')
 const ip=raw=>authClientIP(request('/',{headers:{'CF-Connecting-IP':raw,'X-Forwarded-For':'8.8.8.8'}}))
 assert.equal(ip('2001:db8:abcd:1::1'),ip('2001:db8:abcd:1:ffff::2'))
 assert.notEqual(ip('2001:db8:abcd:1::1'),ip('2001:db8:abcd:2::1'))
 assert.equal(authClientIP(request('/',{headers:{'X-Forwarded-For':'8.8.8.8'}})),'site')
})
test('digest comparison accepts only exact byte matches',()=>{
 for(const a of ['abc','aabb','0'.repeat(64)]){assert.equal(safeDigestEqual(a,a),true);assert.equal(safeDigestEqual(a,a.slice(0,-1)+'z'),false)}
 assert.equal(safeDigestEqual(undefined,'abc'),false)
 assert.equal(safeDigestEqual('a','aa'),false)
})
test('origin gate rejects browser writes but retains public integrations and machine paths',async()=>{
 const paths=['/api/admin/withdrawal-review','/api/merchant/checkout','/api/onboarding/login']
 for(const path of paths){
  const hostile=request(path,{method:'POST',headers:{Origin:'https://untrusted.test','Sec-Fetch-Site':'cross-site'},body:'{}'})
  assert.equal((await hosted({}).fetch(hostile,{})).status,403)
  assert.equal(browserWriteRejected(request(path,{method:'POST',headers:{Origin:origin,'Sec-Fetch-Site':'same-origin'},body:'{}'}),path),false)
  assert.equal(browserWriteRejected(request(path,{method:'POST',body:'{}'}),path),true)
 }
 for(const path of ['/api/v1/pix/charges','/api/webhooks/vega','/api/radar/visit','/api/merchant/push/outbox','/api/admin/desk/worker/report']){
  assert.equal(browserWriteRejected(request(path,{method:'POST',body:'{}'}),path),false)
 }
})
test('HTML security policy covers exact existing inline scripts without unsafe-inline',async()=>{
 for(const path of ['/','/acesso','/termos','/ajuda','/p','/radar','/api-documentacao.html']){
  const result=await app.fetch(request(path),{})
  assert.equal(result.status,200,path)
  const csp=result.headers.get('Content-Security-Policy')
  assert.ok(csp?.includes("script-src 'self'"),path)
  assert.ok(!csp.includes("'unsafe-inline'"),path)
  assert.ok(csp.includes("object-src 'none'"))
  assert.equal(result.headers.get('x-content-type-options'),'nosniff')
  assert.equal(result.headers.get('strict-transport-security'),'max-age=31536000')
  const body=(await result.text()).replace(/\r\n?/g,'\n')
  for(const m of body.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)){
   assert.ok(csp.includes("'sha256-"+createHash('sha256').update(m[1]).digest('base64')+"'"),path)
  }
  assert.doesNotMatch(body,/\sonclick\s*=/i)
 }
})
test('JSON protection is enforced on the actual unauthenticated signup route',async()=>{
 const {env}=fixture()
 const response=await app.fetch(request('/api/onboarding/signup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:'{"name":"Teste","email":"a@example.test","password":"not-real-password","nested":{"__proto__":{"staff":true}}}'}),env)
 assert.equal(response.status,400)
 assert.equal(response.headers.get('cache-control'),'no-store')
 assert.equal(response.headers.get('referrer-policy'),'no-referrer')
 assert.equal((await response.json()).error,'INVALID_REQUEST')
})
test('shared rate window preserves existing operation limits and account-level limits',async()=>{
 const {env}=fixture()
 for(let n=0;n<12;n++)assert.equal(await reserveAttempt(env.KYC_BUCKET,'existing-operation'),true)
 assert.equal(await reserveAttempt(env.KYC_BUCKET,'existing-operation'),false)
 for(let n=0;n<24;n++)assert.equal(await reserveAttempt(env.KYC_BUCKET,'login-account|test',24),true)
 assert.equal(await reserveAttempt(env.KYC_BUCKET,'login-account|test',24),false)
})
test('oversized announced bodies are rejected without reading or writing credentials',async()=>{
 const {env,map}=fixture()
 const result=await app.fetch(request('/api/onboarding/signup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Content-Length':'99999999','CF-Connecting-IP':'192.0.2.2'},body:'{}'}),env)
 assert.equal(result.status,413)
 assert.equal(map.size,0)
})
test('account-level login throttling survives rotation of connecting IP without blocking other accounts',async()=>{
 const {env}=fixture()
 const tryLogin=(email,ip)=>app.fetch(request('/api/onboarding/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':ip},body:JSON.stringify({email,password:'not-a-real-password-123'})}),env)
 for(let n=1;n<=24;n++)assert.equal((await tryLogin('nonexistent@example.test','192.0.2.'+n)).status,401)
 assert.equal((await tryLogin('nonexistent@example.test','198.51.100.1')).status,429)
 assert.equal((await tryLogin('another@example.test','198.51.100.2')).status,401)
})
