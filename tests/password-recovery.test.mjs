import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app from '../dist/server/index.js'
const origin='https://fuego-pay.eduhhotmart.chatgpt.site'
const sha=value=>createHash('sha256').update(value).digest('hex')
function fixture(){
 const data=new Map()
 const bucket={async get(k){const v=data.get(k);return v!==undefined?{json:async()=>JSON.parse(v),text:async()=>v,etag:v}:null},async head(k){return data.has(k)},async put(k,v,{onlyIf:c}={}){if(c&&(c.etagMatches&&data.get(k)!==c.etagMatches||c.etagDoesNotMatch&&data.has(k)))return null;data.set(k,v);return {etag:v}},async delete(k){data.delete(k)}}
 const env={KYC_BUCKET:bucket,FUEGO_ADMIN_EMAIL:'admin@example.test'}
 const request=(path,body,cookie='')=>app.fetch(new Request(origin+'/api/onboarding/'+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie,'CF-Connecting-IP':'8.8.4.4'},...(body?{body:JSON.stringify(body)}:{})}),env)
 return {env,data,request}
}
test('recovery is unavailable safely without a configured sender',async()=>{
 const {request}=fixture()
 const result=await request('recover',{email:'a@example.test'})
 assert.equal(result.status,503)
 assert.equal((await result.json()).error,'RECOVERY_UNAVAILABLE')
})
test('recovery is generic, hashed, expiring, single-use and invalidates existing sessions',async()=>{
 const {env,data,request}=fixture()
 const email='seller@example.test',password='safe-old-password-012',id=sha(email)
 const oldFetch=globalThis.fetch
 const sent=[]
 globalThis.fetch=async(url,options)=>{
  if(url==='https://api.resend.com/emails'){sent.push(JSON.parse(options.body));return Response.json({id:'test-only'})}
  return new Response(null,{status:404})
 }
 try{
  const signup=await request('signup',{email,password,name:'Seller Teste'})
  assert.equal(signup.status,200,await signup.clone().text())
  const oldCookie=signup.headers.get('set-cookie').split(';')[0]
  env.FUEGO_RECOVERY_RESEND_KEY='re_test_only_fake'
  env.FUEGO_RECOVERY_FROM='Fuego <security@example.test>'
  const unverified=await request('recover',{email})
  assert.equal(unverified.status,202)
  assert.deepEqual(await unverified.json(),{accepted:true})
  assert.equal(sent.length,0)
  const item=JSON.parse(data.get('accounts/'+id))
  data.set('accounts/'+id,JSON.stringify({...item,emailVerified:true}))
  assert.equal((await request('recover',{email:'unknown@example.test'})).status,202)
  assert.equal((await request('recover',{email:'admin@example.test'})).status,202)
  assert.equal(sent.length,0)
  assert.equal((await request('recover',{email})).status,202)
  assert.equal(sent.length,1)
  const token=sent[0].text.match(/#token=([a-f0-9]{64})/)[1]
  const recordKey='security/password-reset/v1/'+sha(token)
  assert.ok(data.has(recordKey))
  assert.ok(![...data.values()].some(v=>typeof v==='string'&&v.includes(token)))
  const r=JSON.parse(data.get(recordKey))
  data.set(recordKey,JSON.stringify({...r,expires:Date.now()-1}))
  assert.equal((await request('reset-password',{token,password:'safe-new-password-012'})).status,400)
  data.set(recordKey,JSON.stringify(r))
  const done=await request('reset-password',{token,password:'safe-new-password-012'})
  assert.equal(done.status,200,await done.clone().text())
  assert.equal((await request('reset-password',{token,password:'another-password-123'})).status,400)
  assert.equal((await request('status',null,oldCookie)).status,401)
  assert.equal((await request('login',{email,password})).status,401)
  assert.equal((await request('login',{email,password:'safe-new-password-012'})).status,200)
 }finally{globalThis.fetch=oldFetch}
})
test('access recovery renders when a browser has an existing merchant cookie',async()=>{
 const html=await app.fetch(new Request(origin+'/acesso?modo=redefinir',{headers:{Cookie:'example=1'}}),fixture().env)
 assert.equal(html.status,200)
 assert.match(await html.text(),/acesso\.css\?v=19/)
 assert.equal(html.headers.get('referrer-policy'),'no-referrer')
})
