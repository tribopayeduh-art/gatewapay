import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import app from '../dist/server/index.js'
const hash=x=>createHash('sha256').update(x).digest()
const rp='fuego-pay.eduhhotmart.chatgpt.site',origin='https://'+rp
const b=x=>Buffer.from(x).toString('base64url')
test('merchant passkey registration, login, replay, 2FA, removal',async()=>{
 const db=new Map(),env={FUEGO_PIXUP_CONFIG_KEY:'3'.repeat(64),KYC_BUCKET:{
  async get(k){const v=db.get(k);return v?{json:async()=>JSON.parse(v),text:async()=>v,etag:v}:null},
  async head(k){return db.has(k)},
  async put(k,v,{onlyIf:c}={}){if(c&&(c.etagMatches&&db.get(k)!==c.etagMatches||c.etagDoesNotMatch&&db.has(k)))return null;db.set(k,v);return {etag:v}}
 }}
 const email='passkey@example.org',password='demo-test-123456',id=hash(email).toString('hex')
 let cookie=''
 const post=(body,path='passkey')=>app.fetch(new Request(origin+'/api/onboarding/'+path,{method:'POST',headers:{Origin:origin,Cookie:cookie,'X-Fuego-Account':id,'Content-Type':'application/json'},body:JSON.stringify(body)}),env)
 const signup=await post({email,password,name:'Teste'},'signup')
 cookie=signup.headers.get('set-cookie').split(';')[0]
 assert.equal((await post({action:'register',password:'incorrect'})).status,401)
 const reg=await (await post({action:'register',password})).json()
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
 const {x,y}=publicKey.export({format:'jwk'})
 const raw=Buffer.alloc(32,7),cid=b(raw)
 const client=(type,r)=>Buffer.from(JSON.stringify({type:'webauthn.'+type,challenge:r.options.challenge,origin}))
 const key=Buffer.concat([Buffer.from('a5010203262001215820','hex'),Buffer.from(x,'base64url'),Buffer.from('225820','hex'),Buffer.from(y,'base64url')])
 const auth=Buffer.concat([hash(rp),Buffer.from([69,0,0,0,0]),Buffer.alloc(16),Buffer.from([0,32]),raw,key])
 const att=Buffer.concat([Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158','hex'),Buffer.from([auth.length]),auth])
 const cred={id:cid,rawId:cid,type:'public-key',clientExtensionResults:{}}
 const save=await post({action:'save',ticket:reg.ticket,response:{...cred,response:{attestationObject:b(att),clientDataJSON:b(client('create',reg))}}})
 assert.equal(save.status,200,await save.text())
 const login=async count=>{
  const o=await (await post({action:'options'})).json()
  const c=client('get',o),a=Buffer.concat([hash(rp),Buffer.from([5,0,0,0,count])])
  return {action:'verify',ticket:o.ticket,response:{...cred,response:{authenticatorData:b(a),clientDataJSON:b(c),signature:b(sign('sha256',Buffer.concat([a,hash(c)]),privateKey)),userHandle:b(id)}}}
 }
 const keep=cookie;cookie=''
 const first=await login(1)
 const r=await post(first)
 assert.ok(r.headers.get('set-cookie'),await r.text())
 assert.equal((await post(first)).status,401)
 db.set('security/totp/v1/'+id,JSON.stringify({secret:'test'}))
 assert.equal((await (await post(await login(2))).json()).error,'FACTOR_REQUIRED')
 db.delete('security/totp/v1/'+id)
 db.set('suspended/'+id,'{}')
 assert.equal((await post(await login(2))).status,401)
 db.delete('suspended/'+id)
 cookie=keep
 assert.equal((await post({action:'remove',password})).status,200)
 cookie=''
 assert.equal((await post(await login(2))).status,401)
})
