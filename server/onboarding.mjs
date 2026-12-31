import { hardenedJSON, hardenedIP, authClientIP, safeDigestEqual } from './security-hardening.mjs'
import { readSellerRoute, changeSellerRoute } from './payment-routes.mjs'
import { adminPaymentRoutes, merchantRevision, merchantFinanceAdmin, merchantSaleReview, gatewayOperations, reviewWithdrawal, treasurySnapshot, merchantListPreview, adminMerchantReport, validWithdrawalKey, deskWithdrawalRules, desktopClaim, desktopReport } from './live-pix.mjs'
import { pixupConfigurationStatus, savePixupCredentials, PixupCredentialConfigurationError } from './pixup-credentials.mjs'
const enc = new TextEncoder()
const sessionCookie = '__Host-fuego_session'
const maxFile = 5 * 1024 * 1024
const slots = ['front', 'back', 'selfie', 'company']
const json = (data, status = 200, headers = {}) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', ...headers }
})
const err = (code, status) => json({ error: code }, status)
const random = size => Array.from(crypto.getRandomValues(new Uint8Array(size)), n => n.toString(16).padStart(2,'0')).join('')
const sha = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(text))), n=>n.toString(16).padStart(2,'0')).join('')
async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const result = await crypto.subtle.deriveBits({ name:'PBKDF2', hash:'SHA-256', salt:enc.encode(salt), iterations:100000 }, key, 256)
  return Array.from(new Uint8Array(result), n=>n.toString(16).padStart(2,'0')).join('')
}
export async function readObject(bucket,key) {
  const entry=await bucket.get(key)
  return entry ? entry.json() : null
}
export async function bounded(request,max) {
  const announced=request.headers.get('Content-Length')
  if(announced!==null&&(!/^\d+$/.test(announced)||Number(announced)>max))throw new RangeError()
  const reader=request.body?.getReader()
  if(!reader) throw new RangeError()
  const parts=[]
  let size=0
  for (;;) {
    const {value,done}=await reader.read()
    if(done)break
    size+=value.byteLength
    if(size>max){await reader.cancel();throw new RangeError()}
    parts.push(value)
  }
  return new Blob(parts)
}
// Authenticator enrollment and single-use recovery codes.
const factorKey=id=>'security/totp/v1/'+id
const factorHex=bytes=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
const factorBytes=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16))
function factorBase32(bytes){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
 let value=0,bits=0,out=''
 for(const byte of bytes){
  value=(value<<8)|byte
  bits+=8
  while(bits>=5){bits-=5;out+=alphabet[(value>>>bits)&31]}
 }
 return out
}
async function factorCrypt(env,id,value,seal){
 const k=env.FUEGO_2FA_KEY
 if(!/^[a-f0-9]{64}$/.test(k??''))throw Error('FACTOR_KEY_UNAVAILABLE')
 const key=await crypto.subtle.importKey('raw',factorBytes(k),'AES-GCM',false,['encrypt','decrypt'])
 const iv=seal?random(12):value.iv
 const params={name:'AES-GCM',iv:factorBytes(iv),additionalData:enc.encode(factorKey(id))}
 if(seal)return {iv,box:factorHex(new Uint8Array(await crypto.subtle.encrypt(params,key,value)))}
 return new Uint8Array(await crypto.subtle.decrypt(params,key,factorBytes(value.box)))
}
async function factorPin(secret,step){
 const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-1'},false,['sign'])
 const counter=new DataView(new ArrayBuffer(8))
 counter.setUint32(4,step)
 const mac=new Uint8Array(await crypto.subtle.sign('HMAC',key,counter.buffer))
 const pos=mac[19]&15
 return String((new DataView(mac.buffer).getUint32(pos)&0x7fffffff)%1000000).padStart(6,'0')
}
async function factorCheck(env,id,record,code){
 const pin=String(code??'').trim().toLowerCase().replace(/[ -]/g,'')
 if(/^[a-f0-9]{20}$/.test(pin)){
  const digest=await sha(id+'|'+pin)
  if(record.recovery.includes(digest))return {...record,recovery:record.recovery.filter(v=>v!==digest)}
 }
 if(!/^\d{6}$/.test(pin))return null
 const step=Math.floor(Date.now()/30000)
 const secret=await factorCrypt(env,id,record.secret,false)
 for(const n of [step,step-1,step+1]){
  if(n<=(record.last??-1))continue
  const expected=await factorPin(secret,n)
  let diff=0
  for(let i=0;i<6;i++)diff|=pin.charCodeAt(i)^expected.charCodeAt(i)
  if(diff===0)return {...record,last:n}
 }
 return null
}
async function loginFactor(env,id,code){
 const bucket=env.KYC_BUCKET,key=factorKey(id)
 const obj=await bucket.get(key)
 const record=obj?await obj.json():{}
 if(!record.secret)return {version:record.version??''}
 if(!code)return {error:err('FACTOR_REQUIRED',401)}
 if(!await reserveAttempt(bucket,'factor|'+id))return {error:err('TOO_MANY_ATTEMPTS',429)}
 const next=await factorCheck(env,id,record,code)
 if(!next||!await bucket.put(key,JSON.stringify(next),{onlyIf:{etagMatches:obj.etag}}))return {error:err('FACTOR_INVALID',401)}
 return {version:record.version}
}
// Re-authentication for internal wallet transfers; never log credentials.
export async function authorizeWalletTransfer(env,id,password,code){
 const user=await readObject(env.KYC_BUCKET,'accounts/'+id)
 if(!user||typeof password!=='string'||password.length>256||!password||!safeDigestEqual(await derive(password,user.salt),user.hash))return {error:err('TRANSFER_AUTH_INVALID',401)}
 return loginFactor(env,id,code)
}
async function manageFactor(request,env,session,admin){
 const bucket=env.KYC_BUCKET,id=admin?'admin':session.id,key=factorKey(id)
 if(!admin&&request.headers.get('X-Fuego-Account')!==id)return err('ACCOUNT_CHANGED',409)
 const obj=await bucket.get(key)
 const record=obj?await obj.json():{}
 if((session.factorVersion??'')!==(record.version??''))return err('NOT_SIGNED_IN',401)
 if(request.method==='GET')return json({enabled:!!record.secret,remaining:record.recovery?.length??0})
 if(request.method!=='POST')return err('METHOD_NOT_ALLOWED',405)
 const data=hardenedJSON(await (await bounded(request,4096)).text())
 const pendingKey='security/setup/'+id
 const condition=obj?{etagMatches:obj.etag}:{etagDoesNotMatch:'*'}
 if(!await reserveAttempt(bucket,'security|'+id))return err('TOO_MANY_ATTEMPTS',429)
 if(data.action==='begin'||data.action==='disable'){
  const user=await readObject(bucket,admin?adminCredential(env):'accounts/'+id)
  if(!user||typeof data.password!=='string'||data.password.length>128||!safeDigestEqual(await derive(data.password,user.salt),user.hash))return err('INVALID_LOGIN',401)
  if(data.action==='begin'){
   if(record.secret)return err('ALREADY_ENABLED',409)
   const raw=crypto.getRandomValues(new Uint8Array(20))
   const codes=Array.from({length:6},()=>random(10))
   const setup={secret:await factorCrypt(env,id,raw,true),recovery:await Promise.all(codes.map(v=>sha(id+'|'+v))),expires:Date.now()+600000,session:session.key,version:record.version??''}
   await bucket.put(pendingKey,JSON.stringify(setup))
   return json({secret:factorBase32(raw),codes,label:admin?'Admin':user.email})
  }
  if(!record.secret||!await factorCheck(env,id,record,data.code))return err('FACTOR_INVALID',401)
 }else if(data.action!=='confirm')return err('INVALID_REQUEST',400)
 const version=random(16)
 let updated={version}
 if(data.action==='confirm'){
  const pending=await readObject(bucket,pendingKey)
  if(record.secret||pending?.session!==session.key||pending.expires<Date.now()||pending.version!==(record.version??''))return err('SETUP_EXPIRED',409)
  if(!/^\d{6}$/.test(data.code??''))return err('FACTOR_INVALID',401)
  const verified=await factorCheck(env,id,pending,data.code)
  if(!verified)return err('FACTOR_INVALID',401)
  updated={version,secret:verified.secret,recovery:verified.recovery,last:verified.last}
 }
 if(!await bucket.put(key,JSON.stringify(updated),{onlyIf:condition}))return err('SETUP_EXPIRED',409)
 await bucket.delete(pendingKey).catch(()=>{})
 const live=await bucket.get(session.key)
 if(live)await bucket.put(session.key,JSON.stringify({...await live.json(),factorVersion:version}),{onlyIf:{etagMatches:live.etag}})
 return json({enabled:!!updated.secret,remaining:updated.recovery?.length??0})
}

export async function current(request,bucket) {
  const token=(request.headers.get('Cookie')??'').split(';').map(v=>v.trim()).find(v=>v.startsWith(sessionCookie+'='))?.split('=')[1]
  if(!/^[a-f0-9]{64}$/.test(token??''))return null
  const key='sessions/'+await sha(token)
  const value=await readObject(bucket,key)
  if(!value||value.expires<=Date.now())return null
  const [user,suspended,factor]=await Promise.all([
    readObject(bucket,'accounts/'+value.id),bucket.head('suspended/'+value.id),readObject(bucket,factorKey(value.id))
  ])
  return user&&!suspended&&(value.factorVersion??'')===(factor?.version??'')&&(value.passwordVersion??'')===(user.passwordVersion??'')?{...value,key}:null
}
const merchantSessionSeconds=7*24*60*60
function cookie(token,age){return sessionCookie+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age}
async function start(bucket,id,passwordVersion,factorVersion=''){
  const token=random(32)
  await bucket.put('sessions/'+await sha(token),JSON.stringify({id,passwordVersion,factorVersion,expires:Date.now()+merchantSessionSeconds*1000}))
  return json({signed_in:true},200,{'Set-Cookie':cookie(token,merchantSessionSeconds)})
}
export async function reserveAttempt(bucket,identity,limit=12) {
  const key='attempts/'+await sha(identity+'|'+Math.floor(Date.now()/600000))
  for(let retry=0;retry<3;retry++){
    const entry=await bucket.get(key)
    const count=entry?Number(await entry.text()):0
    if(!Number.isSafeInteger(count)||count<0||count>=limit)return false
    const saved=await bucket.put(key,String(count+1),{onlyIf:entry?{etagMatches:entry.etag}:{etagDoesNotMatch:'*'}})
    if(saved)return true
  }
  return false
}
async function account(request,bucket,signup,env,context) {
  if(!request.headers.get('content-type')?.startsWith('application/json'))return err('INVALID_FORMAT',415)
  const data=hardenedJSON(await (await bounded(request,8192)).text())
  const email=typeof data.email==='string'?data.email.trim().toLowerCase():''
  if(!signup&&email&&email===env.FUEGO_ADMIN_EMAIL?.toLowerCase())return verifyAdminLogin(request,env,bucket,data)
  const ip=authClientIP(request)
  if(!await reserveAttempt(bucket,ip))return err('TOO_MANY_ATTEMPTS',429)
  const password=data.password
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof password!=='string'||password.length<12||password.length>128)return err('INVALID_ACCOUNT',400)
  const id=await sha(email)
  if(!signup&&!await reserveAttempt(bucket,'login-account|'+id,24))return err('TOO_MANY_ATTEMPTS',429)
  if(email===env.FUEGO_ADMIN_EMAIL?.toLowerCase())return err('ADMIN_ACCOUNT_RESERVED',400)
  if(await bucket.head('suspended/'+id))return err('ACCOUNT_SUSPENDED',403)
  const key='accounts/'+id
  if(signup){
    const name=typeof data.name==='string'?data.name.trim():''
    if(name.length<3||name.length>100)return err('INVALID_ACCOUNT',400)
    const salt=random(16)
    const hash=await derive(password,salt)
    const stored=await bucket.put(key,JSON.stringify({name,email,salt,hash}),{onlyIf:{etagDoesNotMatch:'*'}})
    if(!stored)return err('ACCOUNT_EXISTS',409)
    const response=await start(bucket,id)
    const log=recordNetwork(request,env,id,'Cadastro')
    if(context?.waitUntil)context.waitUntil(log)
    else await log
    return response
  }
  const user=await readObject(bucket,key)
  const hash=await derive(password,user?.salt??'00'.repeat(16))
  if(!user||!safeDigestEqual(hash,user.hash))return err('INVALID_LOGIN',401)
  const factor=await loginFactor(env,id,data.code)
  if(factor.error)return factor.error
  const response=await start(bucket,id,user.passwordVersion,factor.version)
  const log=notifyLogin(request,env,id)
  if(context?.waitUntil)context.waitUntil(log)
  else await log
  return response
}
async function detect(file) {
  const b=new Uint8Array(await file.slice(0,12).arrayBuffer())
  if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg'
  if([137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v))return 'image/png'
  if(String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP')return 'image/webp'
  if(String.fromCharCode(...b.slice(0,5))==='%PDF-')return 'application/pdf'
  return ''
}
async function submit(request,bucket,session) {
  const type=request.headers.get('content-type')??''
  if(!type.startsWith('multipart/form-data;'))return err('INVALID_FORMAT',415)
  const data=await new Response(await bounded(request,4*maxFile+65536),{headers:{'Content-Type':type}}).formData()
  const person=data.get('person'), document=data.get('document'), company=data.get('companyName')
  const docType=data.get('documentType')
  if(!['individual','company'].includes(person)||!['RG','CNH'].includes(docType)||
     typeof document!=='string'||!(person==='company'?/^\d{14}$/:/^\d{11}$/).test(document)||
     /^([0-9])\1+$/.test(document)||
     (person==='company'&&(typeof company!=='string'||company.trim().length<3||company.length>150)))return err('INVALID_IDENTITY',400)
  const required=slots.filter(slot=>slot!=='company'||person==='company')
  const archive=new FormData()
  const files=[]
  for(const slot of required){
    const file=data.get(slot)
    if(!(file instanceof File)||!file.size||file.size>maxFile)return err('INVALID_FILE_'+slot.toUpperCase(),400)
    const mime=await detect(file)
    if(!mime||(mime==='application/pdf'&&slot!=='company'))return err('INVALID_FILE_'+slot.toUpperCase(),400)
    archive.set(slot,new Blob([file],{type:mime}),slot)
    files.push(slot)
  }
  archive.set('identity',JSON.stringify({person,document,company:person==='company'?company.trim():null,documentType:docType}))
  const record={protocol:crypto.randomUUID(),status:'received',files,submitted_at:new Date().toISOString()}
  const packed=new Response(archive)
  const stored=await bucket.put('kyc/'+session.id,await packed.arrayBuffer(),{
    onlyIf:{etagDoesNotMatch:'*'},
    httpMetadata:{contentType:packed.headers.get('Content-Type')},
    customMetadata:{record:JSON.stringify(record)}
  })
  if(!stored)return err('ALREADY_SUBMITTED',409)
  return json(record,201)
}
export function productionTokens(record){
  return Array.isArray(record?.tokens)?record.tokens:record?.digest?[{...record,id:'legacy'}]:[]
}
function publicProductionTokens(tokens){
  return {limit:10,tokens:tokens.map(({id,suffix,created_at})=>({id,suffix,created_at}))}
}
async function manageProductionTokens(request,bucket,merchant,admin=false){
  const key='pix-api-keys/'+merchant
  const object=await bucket.get(key)
  const tokens=productionTokens(object?await object.json():null)
  if(request.method==='GET')return json(publicProductionTokens(tokens))
  if(request.method!=='POST')return err('METHOD_NOT_ALLOWED',405)
  const {action,token_id}=hardenedJSON(await (await bounded(request,1024)).text())
  if(admin&&action!=='create')return err('INVALID_ACTION',400)
  let updated,token
  if(action==='create'){
    if(tokens.length>=10)return err('TOKEN_LIMIT_REACHED',409)
    const secret=random(32)
    token='sf_pix_'+merchant+'.'+secret
    updated=[{id:crypto.randomUUID(),digest:await sha(token),suffix:secret.slice(-6),created_at:new Date().toISOString()},...tokens]
  }else if(action==='revoke'){
    if(!tokens.some(row=>row.id===token_id))return err('TOKEN_CHANGED',409)
    updated=tokens.filter(row=>row.id!==token_id)
  }else return err('INVALID_ACTION',400)
  const saved=await bucket.put(key,JSON.stringify({tokens:updated}),{onlyIf:object?{etagMatches:object.etag}:{etagDoesNotMatch:'*'}})
  if(!saved)return err('TOKEN_CHANGED',409)
  if(admin&&token){try{await writeAdminAudit(bucket,'merchant_token_created',merchant+' · '+updated[0].id)}catch{}}
  return json({...publicProductionTokens(updated),...(token?{token}:{})},token?201:200)
}
export const pixKeyTypes={'E-mail':'email','Telefone':'phone','CPF':'cpf','CNPJ':'cnpj','Chave aleatória':'random'}
export const merchantPixKeyPath=id=>'merchant-pix-keys/'+id

function cleanMerchantPixKey(item){
  if(!item||typeof item.id!=='string'||!/^[a-f0-9-]{36}$/i.test(item.id)||
    typeof item.label!=='string'||!item.label.trim()||item.label.trim().length>32||
    !Object.hasOwn(pixKeyTypes,item.type)||!validWithdrawalKey(pixKeyTypes[item.type],item.value))return null
  return {id:item.id,type:item.type,value:item.value,label:item.label.trim(),primary:item.primary===true}
}

async function manageMerchantPixKeys(request,bucket,id){
  const path=merchantPixKeyPath(id)
  if(request.method==='GET'){
    const stored=await readObject(bucket,path)
    return json({keys:stored?.keys??[]})
  }
  if(request.method!=='POST')return err('METHOD_NOT_ALLOWED',405)
  const input=hardenedJSON(await (await bounded(request,65536)).text())
  const {action}=input??{}
  if(!['create','import','remove','primary'].includes(action))return err('INVALID_ACTION',400)
  const incoming=action==='import'?input.keys:action==='create'?[input.key]:[]
  if(!Array.isArray(incoming)||incoming.length>100)return err('INVALID_PIX_KEY',400)
  const valid=incoming.map(cleanMerchantPixKey)
  if(action==='create'&&!valid[0])return err('INVALID_PIX_KEY',400)
  for(let attempt=0;attempt<4;attempt++){
    const object=await bucket.get(path)
    const record=object?await object.json():{keys:[],removed:[]}
    let keys=record.keys??[]
    const removed=new Set(record.removed??[])
    const initiallyEmpty=keys.length===0&&!object
    if(action==='create'||action==='import'){
      for(const item of valid.filter(Boolean)){
        if(keys.some(key=>key.id===item.id||key.value===item.value)){
          if(action==='create')return err('PIX_KEY_EXISTS',409)
          continue
        }
        if(action==='import'&&(removed.has(item.id)||removed.has(await sha(item.value))))continue
        if(keys.length>=100)return err('PIX_KEY_LIMIT',400)
        keys.push({...item,primary:keys.length===0,created_at:new Date().toISOString()})
      }
      if(action==='import'&&initiallyEmpty){
        const preferred=valid.find(item=>item?.primary)
        if(preferred&&keys.some(key=>key.id===preferred.id))keys=keys.map(key=>({...key,primary:key.id===preferred.id}))
      }
    }else{
      if(!keys.some(key=>key.id===input.id))return err('PIX_KEY_NOT_FOUND',404)
      if(action==='remove'){
        removed.add(input.id)
        removed.add(await sha(keys.find(key=>key.id===input.id).value))
        keys=keys.filter(key=>key.id!==input.id)
        if(keys.length&&!keys.some(key=>key.primary))keys[0].primary=true
      }else keys=keys.map(key=>({...key,primary:key.id===input.id}))
    }
    if(await bucket.put(path,JSON.stringify({keys,removed:[...removed]}),{onlyIf:object?{etagMatches:object.etag}:{etagDoesNotMatch:'*'}}))return json({keys,rejected:valid.filter(item=>!item).length})
  }
  return err('PIX_KEYS_CHANGED',409)
}

// Password recovery: use existing account records; no financial or 2FA state changes.
const resetTokenKey=digest=>'security/password-reset/v1/'+digest
const resetLifetime=20*60*1000
function recoveryConfigured(env){
 return typeof env.FUEGO_RECOVERY_RESEND_KEY==='string'&&env.FUEGO_RECOVERY_RESEND_KEY.length>10&&typeof env.FUEGO_RECOVERY_FROM==='string'&&env.FUEGO_RECOVERY_FROM.includes('@')
}
async function mailReset(bucket,env,id,email){
 const [user,suspended,factor]=await Promise.all([readObject(bucket,'accounts/'+id),bucket.head('suspended/'+id),readObject(bucket,factorKey(id))])
 // Legacy accounts were created without verification of the mailbox. Require an
 // already enrolled authenticator OR a separately verified email; otherwise
 // the existing manager-assisted identity verification remains the recovery path.
 if(!user||user.email!==email||suspended||!(user.emailVerified===true||factor?.secret))return
 const token=random(32),digest=await sha(token),key=resetTokenKey(digest)
 const expires=Date.now()+resetLifetime
 if(!await bucket.put(key,JSON.stringify({id,expires,passwordVersion:user.passwordVersion??'',factorVersion:factor?.version??'',requiresFactor:!!factor?.secret}),{onlyIf:{etagDoesNotMatch:'*'}}))return
 const link='https://fuego-pay.eduhhotmart.chatgpt.site/acesso?modo=redefinir#token='+token
 try{
  const mail=await fetch('https://api.resend.com/emails',{
   method:'POST',headers:{Authorization:'Bearer '+env.FUEGO_RECOVERY_RESEND_KEY,'Content-Type':'application/json','Idempotency-Key':'fuego-reset-'+digest},
   body:JSON.stringify({from:env.FUEGO_RECOVERY_FROM,to:[user.email],subject:'Redefinição de senha · Fuego Pay',text:'Foi solicitada a redefinição da sua senha Fuego Pay. Para continuar, abra '+link+' em até 20 minutos. Se não solicitou, ignore esta mensagem. Nunca compartilhe este link.'}),
   signal:AbortSignal.timeout(10000)
  })
  if(!mail.ok)await bucket.delete(key)
 }catch{await bucket.delete(key).catch(()=>{})}
}
async function requestPasswordRecovery(request,env,bucket,context){
 if(!recoveryConfigured(env))return err('RECOVERY_UNAVAILABLE',503)
 if(!request.headers.get('content-type')?.startsWith('application/json'))return err('INVALID_FORMAT',415)
 const data=hardenedJSON(await (await bounded(request,4096)).text())
 const email=typeof data.email==='string'?data.email.trim().toLowerCase():''
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return err('INVALID_ACCOUNT',400)
 const ip=authClientIP(request)
 if(!await reserveAttempt(bucket,'reset-request-ip|'+ip))return err('TOO_MANY_ATTEMPTS',429)
 const id=await sha(email)
 // The account-level limiter uses a hashed identity and the same generic
 // response for accounts that exist, do not exist, are blocked or throttled.
 const allowed=await reserveAttempt(bucket,'reset-request-account|'+id)
 if(allowed&&email!==env.FUEGO_ADMIN_EMAIL?.trim().toLowerCase()){
  const task=mailReset(bucket,env,id,email).catch(()=>{})
  if(context?.waitUntil)context.waitUntil(task)
  else await task
 }
 return json({accepted:true},202)
}
async function completePasswordRecovery(request,env,bucket){
 if(!recoveryConfigured(env))return err('RECOVERY_UNAVAILABLE',503)
 if(!request.headers.get('content-type')?.startsWith('application/json'))return err('INVALID_FORMAT',415)
 const data=hardenedJSON(await (await bounded(request,4096)).text())
 const password=data.password,token=data.token
 if(typeof password!=='string'||password.length<12||password.length>128||!password.trim())return err('INVALID_PASSWORD',400)
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return err('RESET_INVALID',400)
 const ip=authClientIP(request)
 if(!await reserveAttempt(bucket,'reset-complete-ip|'+ip))return err('TOO_MANY_ATTEMPTS',429)
 const key=resetTokenKey(await sha(token)),record=await readObject(bucket,key)
 if(!record||!Number.isFinite(record.expires)||record.expires<=Date.now()||!/^[a-f0-9]{64}$/.test(record.id??''))return err('RESET_INVALID',400)
 const id=record.id,accountKey='accounts/'+id
 const [entry,suspended,factor]=await Promise.all([bucket.get(accountKey),bucket.head('suspended/'+id),readObject(bucket,factorKey(id))])
 if(!entry||suspended)return err('RESET_INVALID',400)
 const user=await entry.json()
 if(user.email===env.FUEGO_ADMIN_EMAIL?.trim().toLowerCase()||(user.passwordVersion??'')!==record.passwordVersion||(factor?.version??'')!==record.factorVersion||(!user.emailVerified&&!factor?.secret))return err('RESET_INVALID',400)
 if(safeDigestEqual(await derive(password,user.salt),user.hash))return err('PASSWORD_UNCHANGED',409)
 if(record.requiresFactor||factor?.secret){
  if(!factor?.secret)return err('RESET_INVALID',400)
  const challenge=await loginFactor(env,id,data.code)
  if(challenge.error)return challenge.error
  if(challenge.version!==record.factorVersion)return err('RESET_INVALID',400)
 }
 const salt=random(16),hash=await derive(password,salt)
 // This CAS ensures concurrent completions and replay cannot change the
 // password twice; passwordVersion also invalidates existing sessions.
 const updated=await bucket.put(accountKey,JSON.stringify({...user,salt,hash,passwordVersion:random(16)}),{onlyIf:{etagMatches:entry.etag}})
 if(!updated)return err('RESET_INVALID',409)
 await bucket.delete(key).catch(()=>{})
 try{await writeAdminAudit(bucket,'merchant_password_recovery',id)}catch{}
 return json({updated:true},200,{'Set-Cookie':cookie('',0)})
}

export async function onboarding(request,env,path,context){
  const bucket=env.KYC_BUCKET
  if(!bucket)return err('STORAGE_NOT_CONFIGURED',503)
  if(request.method==='POST'&&request.headers.get('Origin')!==new URL(request.url).origin)return err('ORIGIN_NOT_ALLOWED',403)
  try{
    if(request.method==='POST'&&path==='/api/onboarding/passkey')return await merchantPasskey(request,env,context)
    if(request.method==='POST'&&path==='/api/onboarding/signup')return await account(request,bucket,true,env,context)
    if(request.method==='POST'&&path==='/api/onboarding/login')return await account(request,bucket,false,env,context)
    if(request.method==='POST'&&path==='/api/onboarding/recover')return await requestPasswordRecovery(request,env,bucket,context)
    if(request.method==='POST'&&path==='/api/onboarding/reset-password')return await completePasswordRecovery(request,env,bucket)
    if(request.method==='GET'&&path==='/api/onboarding/token/validate'){
      const token=(request.headers.get('Authorization')??'').match(/^Bearer (sf_test_([a-f0-9]{64})\.([a-f0-9]{64}))$/)
      if(!token)return err('INVALID_TOKEN',401)
      const record=await readObject(bucket,'api-keys/'+token[2])
      if(!record||await bucket.head('suspended/'+token[2])||!safeDigestEqual(record.digest,await sha(token[1])))return err('INVALID_TOKEN',401)
      return json({valid:true,environment:'test',scope:['token:validate']})
    }
    const session=await current(request,bucket)
    if(!session)return err('NOT_SIGNED_IN',401)
    if(request.method==='GET'&&['/api/onboarding/logins','/api/onboarding/kyc-file','/api/onboarding/verification'].includes(path)){
      if(request.headers.get('X-Fuego-Account')!==session.id)return err('ACCOUNT_CHANGED',403)
      if(path.endsWith('/logins'))return json({items:await loginHistory(env,session.id),notices:await bulletinFeed(bucket,session.id)})
      const params=new URL(request.url).searchParams
      if(path.endsWith('/kyc-file'))return await packetFile(bucket,session.id,params.get('file'),params.get('protocol'))
      const meta=await bucket.head('kyc/'+session.id)
      return json({verification:meta?await verifiedPacket(bucket,session.id,JSON.parse(meta.customMetadata.record)):null})
    }
    if(path==='/api/onboarding/2fa')return await manageFactor(request,env,session,false)
    if(request.method==='POST'&&path==='/api/onboarding/logout'){
      await bucket.delete(session.key)
      return json({signed_in:false},200,{'Set-Cookie':cookie('',0)})
    }
    if(path==='/api/onboarding/pix-keys'){
      if(request.headers.get('X-Fuego-Account')!==session.id)return err('ACCOUNT_CHANGED',409)
      return await manageMerchantPixKeys(request,bucket,session.id)
    }
    if(path==='/api/onboarding/token'||path==='/api/onboarding/pix-token'){
      const expectedAccount=request.headers.get('X-Fuego-Account')
      if(expectedAccount&&expectedAccount!==session.id)return err('ACCOUNT_CHANGED',409)
      if(path.endsWith('/pix-token'))return await manageProductionTokens(request,bucket,session.id)
      const key='api-keys/'+session.id
      if(request.method==='GET'){
        const record=await readObject(bucket,key)
        return json({active:!!record,suffix:record?.suffix,created_at:record?.created_at})
      }
      if(request.method==='POST'){
        const {action}=hardenedJSON(await (await bounded(request,1024)).text())
        if(action==='revoke'){await bucket.delete(key);return json({active:false})}
        if(action==='create'){
          const secret=random(32)
          const token='sf_test_'+session.id+'.'+secret
          const record={digest:await sha(token),suffix:secret.slice(-6),created_at:new Date().toISOString()}
          await bucket.put(key,JSON.stringify(record))
          return json({active:true,token,suffix:record.suffix,created_at:record.created_at},201)
        }
      }
      return err('INVALID_ACTION',400)
    }
    if(request.method==='POST'&&path==='/api/onboarding/kyc')return await submit(request,bucket,session)
    if(request.method==='GET'&&path==='/api/onboarding/status'){
      const user=await readObject(bucket,'accounts/'+session.id)
      const kyc=await bucket.head('kyc/'+session.id)
      return json({name:user?.name,verification:kyc?JSON.parse(kyc.customMetadata.record):null})
    }
    return err('NOT_FOUND',404)
  }catch(failure){
    if(failure instanceof RangeError)return err('UPLOAD_TOO_LARGE',413)
    if(failure instanceof SyntaxError||failure instanceof TypeError)return err('INVALID_REQUEST',400)
    return err('ONBOARDING_UNAVAILABLE',503)
  }
}

const adminCookie='__Host-fuego_admin'
const adminGeneration=env=>env.FUEGO_ADMIN_PASSWORD_GENERATION??''
const adminCredential=env=>adminGeneration(env)?'admin/password/'+adminGeneration(env):'admin/password'

function adminSessionCookie(token,age){
  return adminCookie+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age
}

export async function adminCurrent(request,bucket,env){
  const token=(request.headers.get('Cookie')??'').split(';').map(v=>v.trim()).find(v=>v.startsWith(adminCookie+'='))?.slice(adminCookie.length+1)
  if(!/^[a-f0-9]{64}$/.test(token??''))return null
  const key='admin/sessions/'+await sha(token)
  const [session,factor]=await Promise.all([readObject(bucket,key),readObject(bucket,factorKey('admin'))])
  return session&&(session.factorVersion??'')===(factor?.version??'')&&session.expires>Date.now()&&(session.generation??'')===adminGeneration(env)?{...session,key}:null
}

async function newAdminSession(bucket,bootstrap,env,oldKey,factorVersion=''){
  const token=random(32)
  const maxAge=bootstrap?300:3600
  await bucket.put('admin/sessions/'+await sha(token),JSON.stringify({bootstrap,factorVersion,generation:adminGeneration(env),expires:Date.now()+maxAge*1000}))
  if(oldKey)await bucket.delete(oldKey)
  return json({signed_in:true,setup_required:bootstrap,redirect_to:'/admin'},200,{'Set-Cookie':adminSessionCookie(token,maxAge)})
}

async function adminLogin(request,env,bucket){
  const data=hardenedJSON(await (await bounded(request,4096)).text())
  return verifyAdminLogin(request,env,bucket,data)
}

async function verifyAdminLogin(request,env,bucket,data){
  if(!env.FUEGO_ADMIN_EMAIL||!env.FUEGO_ADMIN_BOOTSTRAP_PASSWORD)return err('ADMIN_NOT_CONFIGURED',503)
  if(!await reserveAttempt(bucket,'admin|'+adminGeneration(env)+'|'+(authClientIP(request))))return err('TOO_MANY_ATTEMPTS',429)
  const email=typeof data.email==='string'?data.email.trim().toLowerCase():''
  const password=typeof data.password==='string'?data.password:''
  if(!password||password.length>128)return err('INVALID_LOGIN',401)
  const saved=await readObject(bucket,adminCredential(env))
  if(email===env.FUEGO_ADMIN_EMAIL.toLowerCase()&&!await reserveAttempt(bucket,'admin-account|'+adminGeneration(env),24))return err('TOO_MANY_ATTEMPTS',429)
  const valid=saved?safeDigestEqual(await derive(password,saved.salt),saved.hash):safeDigestEqual(await sha(password),await sha(env.FUEGO_ADMIN_BOOTSTRAP_PASSWORD))
  if(email!==env.FUEGO_ADMIN_EMAIL.toLowerCase()||!valid)return err('INVALID_LOGIN',401)
  const factor=await loginFactor(env,'admin',data.code)
  if(factor.error)return factor.error
  return newAdminSession(bucket,!saved,env,null,factor.version)
}

export const DEFAULT_PIX_RATE_BPS=1700
const merchantPolicyKey=id=>'admin/merchant-settings/'+id
const validSplitProviderUsername=value=>typeof value==='string'&&/^[a-zA-Z0-9_.@-]{1,80}$/.test(value)
export async function merchantPolicy(bucket,id){
  const saved=await readObject(bucket,merchantPolicyKey(id))
  return {rate_bps:DEFAULT_PIX_RATE_BPS,pix_enabled:true,max_cents:null,note:'',updated_at:null,...saved}
}

async function listAdminAccounts(bucket,url,context,env){
  const cursor=url.searchParams.get('cursor')||undefined
  const mode=url.searchParams.get('finance')
  const requestedIds=url.searchParams.get('ids')
  if(mode==='only'&&requestedIds){
    const ids=[...new Set(requestedIds.split(','))]
    if(ids.length>8||ids.some(id=>!/^[a-f0-9]{64}$/.test(id)))return {accounts:[],cursor:null}
    const accounts=await Promise.all(ids.map(async id=>({id,finance:await merchantListPreview(bucket,id,context,url.searchParams.get('fresh')==='1').catch(()=>null)})))
    return {accounts,cursor:null}
  }
  const page=await bucket.list({prefix:'accounts/',limit:url.searchParams.get('all')==='1'?24:8,cursor})
  if(mode==='only'){
    const accounts=await Promise.all(page.objects.map(async ({key})=>{
      const id=key.slice('accounts/'.length)
      return {id,finance:await merchantListPreview(bucket,id,context).catch(()=>null)}
    }))
    return {accounts,cursor:page.truncated?page.cursor:null}
  }
  // Fetch status metadata in bulk. Fall back to exact lookups for truncated listings.
  async function metadata(prefix){
    if(page.objects.length<5)return key=>bucket.head(prefix+key)
    const result=await bucket.list({prefix,limit:250,...(prefix==='kyc/'?{include:['customMetadata']}:{})}).catch(()=>null)
    const records=new Map(result?.objects.map(item=>[item.key,item]))
    return id=>records.get(prefix+id)??(!result||result.truncated?bucket.head(prefix+id):null)
  }
  const docsIndex=metadata('kyc/'),suspendedIndex=metadata('suspended/'),testIndex=metadata('api-keys/')
  const items=await Promise.all(page.objects.map(async ({key})=>{
    const id=key.slice('accounts/'.length)
    const [access,account,docs,suspension,token,payment_route]=await Promise.all([
      netRows(env,id).then(rows=>rows[0]||null).catch(()=>({error:true})),
      readObject(bucket,key),docsIndex.then(get=>get(id)),suspendedIndex.then(get=>get(id)),Promise.all([testIndex.then(get=>get(id)),readObject(bucket,'pix-api-keys/'+id)]).then(([test,production])=>Boolean(test||productionTokens(production).length)),readSellerRoute(bucket,id).catch(()=>null)
    ])
    if(!account)return null
    const finance=url.searchParams.get('finance')==='1'?await merchantListPreview(bucket,id,context).catch(()=>null):undefined
    const record=docs?JSON.parse(docs.customMetadata.record):null
    return {id,name:account.name,email:account.email,access,finance,payment_route,suspended:!!suspension,token_active:!!token,documents:await verifiedPacket(bucket,id,record)}
  }))
  return {accounts:items.filter(Boolean),cursor:page.truncated?page.cursor:null}
}

export async function writeAdminAudit(bucket, action, target) {
  const time=Date.now()
  const order=String(9999999999999-time).padStart(13,'0')
  await bucket.put('admin/audit/'+order+'-'+random(8),JSON.stringify({action,target,created_at:new Date(time).toISOString()}))
}

// One revocable, restricted credential for the continuously running PC worker.
const deskWorkerKey='admin/desk-worker/v1'
async function deskWorkerToken(request,env,bucket,session){
  if(request.method==='GET'){
    const current=await readObject(bucket,deskWorkerKey)
    return json({configured:!!current,mode:current?.mode??null,expires:current?.expires??null,manual_approve:current?.manual_approve===true})
  }
  if(request.method!=='POST')return err('METHOD_NOT_ALLOWED',405)
  const body=hardenedJSON(await (await bounded(request,1024)).text())
  if(body.action==='revoke'){
    await bucket.delete(deskWorkerKey)
    await writeAdminAudit(bucket,'desk_worker_revoked','terminal')
    return json({revoked:true})
  }
  if(body.action!=='issue'||!['monitor','automatic'].includes(body.mode)||body.confirm!==true||(body.manual_approve!==undefined&&typeof body.manual_approve!=='boolean'))return err('INVALID_WORKER_MODE',400)
  const token='sf_worker_'+random(32),expires=Date.now()+30*86400000,manual_approve=body.manual_approve===true
  await bucket.put(deskWorkerKey,JSON.stringify({hash:await sha(token),mode:body.mode,manual_approve,expires,generation:adminGeneration(env),factorVersion:session.factorVersion??''}))
  await writeAdminAudit(bucket,'desk_worker_issued',body.mode+(manual_approve?' · aprovação manual':'') )
  return json({token,mode:body.mode,expires,manual_approve})
}
async function deskWorkerApi(request,env,path,bucket){
  const token=/^Bearer (sf_worker_[a-f0-9]{64})$/.exec(request.headers.get('Authorization')??'')?.[1]
  if(!token)return err('WORKER_UNAUTHORIZED',401)
  const [worker,factor]=await Promise.all([readObject(bucket,deskWorkerKey),readObject(bucket,factorKey('admin'))])
  if(!worker||worker.expires<=Date.now()||worker.generation!==adminGeneration(env)||worker.factorVersion!==(factor?.version??'')||worker.hash!==await sha(token))return err('WORKER_UNAUTHORIZED',401)
  const operator=worker.manual_approve===true,auto=worker.mode==='automatic'
  if(path==='/api/admin/desk/worker/queue'&&request.method==='GET'){
    const url=new URL(request.url),cursor=url.searchParams.get('cursor')
    url.search='?type=withdrawals&status=pending&desk=1'
    if(cursor)url.searchParams.set('cursor',cursor)
    const response=await gatewayOperations(new Request(url),env,undefined)
    if(!response.ok)return response
    const data=await response.json()
    return json({...data,worker_mode:worker.mode,worker_manual_approve:operator,worker_expires:worker.expires,items:data.items.map(row=>{
      const eligible=auto&&row.auto_desktop&&row.status==='awaiting_approval'
      const manual=operator&&row.status==='awaiting_approval'&&row.destination_complete===true
      const owned=(auto||operator)&&row.desktop_worker
      return {...row,merchant_email:undefined,description:undefined,rejection_reason:undefined,destination:(eligible||manual)?row.destination:null,destination_complete:(eligible||manual)&&row.destination_complete,desktop_claim:owned?row.desktop_claim:null,external_id:owned?row.external_id:undefined,provider_id:owned?row.provider_id:undefined,auto_desktop:eligible,manual_approve:manual}
    })})
  }
  if(!auto&&!operator)return err('WORKER_READ_ONLY',403)
  if(path==='/api/admin/desk/worker/claim'&&request.method==='POST')return desktopClaim(request,env,true,{automatic:auto,manual:operator})
  if(path==='/api/admin/desk/worker/report'&&request.method==='POST')return desktopReport(request,env,true)
  return err('NOT_FOUND',404)
}

export async function adminApi(request,env,path,context){
  const bucket=env.KYC_BUCKET
  if(!bucket)return err('STORAGE_NOT_CONFIGURED',503)
  if(request.method==='POST'&&request.headers.get('Origin')!==new URL(request.url).origin)return err('ORIGIN_NOT_ALLOWED',403)
  try{
    if(path==='/api/admin/login'&&request.method==='POST')return await adminLogin(request,env,bucket)
    if(path.startsWith('/api/admin/desk/worker/'))return await deskWorkerApi(request,env,path,bucket)
    const session=await adminCurrent(request,bucket,env)
    if(!session)return err('NOT_SIGNED_IN',401)
    if(path==='/api/admin/session'&&request.method==='GET')return json({signed_in:true,setup_required:session.bootstrap})
    if(path==='/api/admin/logout'&&request.method==='POST'){
      await bucket.delete(session.key)
      return json({signed_in:false},200,{'Set-Cookie':adminSessionCookie('',0)})
    }
    if(path==='/api/admin/setup'&&request.method==='POST'&&session.bootstrap){
      const {password}=hardenedJSON(await (await bounded(request,4096)).text())
      if(typeof password!=='string'||password.length<12||password.length>128||password===env.FUEGO_ADMIN_BOOTSTRAP_PASSWORD)return err('INVALID_PASSWORD',400)
      const salt=random(16)
      const hash=await derive(password,salt)
      if(!await bucket.put(adminCredential(env),JSON.stringify({salt,hash}),{onlyIf:{etagDoesNotMatch:'*'}}))return err('ADMIN_ALREADY_CONFIGURED',409)
      await writeAdminAudit(bucket,'admin_password_set','admin')
      return newAdminSession(bucket,false,env,session.key,session.factorVersion)
    }
    if(session.bootstrap)return err('PASSWORD_SETUP_REQUIRED',403)
    if(path==='/api/admin/desk/worker-token')return await deskWorkerToken(request,env,bucket,session)
    if(path==='/api/admin/bulletins')return await bulletinAdmin(request,env)
    if(path==='/api/admin/ip-blocks')return await manageIP(request,bucket)
    const docsRoute=path.match(/^[/]api[/]admin[/]accounts[/]([a-f0-9]{64})[/]kyc$/)
    if(docsRoute){
      const params=new URL(request.url).searchParams
      if(request.method==='GET')return await packetFile(bucket,docsRoute[1],params.get('file'),params.get('protocol'))
      if(request.method==='POST')return await reviewPacket(request,bucket,docsRoute[1])
    }
    if(path==='/api/admin/insights'&&request.method==='GET')return await readInsights(request,env)
    if(path==='/api/admin/2fa')return await manageFactor(request,env,session,true)
    if(path==='/api/admin/events'&&request.method==='GET')return adminEventStream(request,bucket)
    if(path==='/api/admin/health'&&request.method==='GET')return json(await readOpsMonitor(bucket))
    if(path==='/api/admin/performance'&&request.method==='GET'){
      const raw=env.cacheIdentity?.KYC_BUCKET??bucket
      const d=await readErrorMonitor(raw,60)
      return json({sampled:true,partial:d.partial,period_minutes:d.period_minutes,updated_at:d.updated_at,totals:d.totals,services:d.services,endpoints:d.endpoints})
    }
    if(path==='/api/admin/error-monitor'&&request.method==='GET'){
      const minutes=Number(new URL(request.url).searchParams.get('minutes')??60)
      if(![15,60,360,1440].includes(minutes))return err('INVALID_MONITOR_PERIOD',400)
      // Read raw monitoring objects; never scan seller or financial data.
      return json(await readErrorMonitor(env.cacheIdentity?.KYC_BUCKET??bucket,minutes))
    }
    if(path==='/api/admin/finance-audit'&&request.method==='GET')return await financeAudit(request,bucket)
    if(path==='/api/admin/audit'&&request.method==='GET'){
      const cursor=new URL(request.url).searchParams.get('cursor')||undefined
      const listing=await bucket.list({prefix:'admin/audit/',limit:25,cursor})
      const items=await Promise.all(listing.objects.map(({key})=>readObject(bucket,key)))
      return json({items:items.filter(Boolean),cursor:listing.truncated?listing.cursor:null})
    }
    if(path==='/api/admin/withdrawal-review'&&request.method==='POST')return await reviewWithdrawal(request,env)
    if(path==='/api/admin/merchant-report'&&request.method==='GET')return await adminMerchantReport(request,bucket)
    if(path==='/api/admin/treasury'&&request.method==='GET')return context?.waitUntil?json(await panelSnapshot(bucket,'panel-snapshots/admin-treasury/v1',20000,context,async()=>await(await treasurySnapshot(env)).json())):await treasurySnapshot(env)
    if(path==='/api/admin/payment-routes'&&request.method==='GET')return await adminPaymentRoutes(request,bucket,context,env)
    const routeConfigMatch=/^\/api\/admin\/payment-routes\/(asaas|pingou)$/.exec(path)
    if(routeConfigMatch)return await adminRouteConfiguration(request,env,routeConfigMatch[1],writeAdminAudit,bounded)
    const sellerRouteMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/payment-route$/.exec(path)
    if(sellerRouteMatch)return await changeSellerRoute(request,bucket,sellerRouteMatch[1],writeAdminAudit,bounded,env)
    const sellerNoticeMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/bulletins$/.exec(path)
    if(sellerNoticeMatch)return await bulletinAdmin(request,env,sellerNoticeMatch[1])
    if(path==='/api/admin/gateway-operations'&&request.method==='GET')return await gatewayOperations(request,env,context)
    if(path==='/api/admin/desk/claim'&&request.method==='POST')return await desktopClaim(request,env)
    if(path==='/api/admin/desk/report'&&request.method==='POST')return await desktopReport(request,env)
    if(path==='/api/admin/desk/rules')return await deskWithdrawalRules(request,env)
    if(path==='/api/admin/accounts'&&request.method==='GET')return json(await listAdminAccounts(bucket,new URL(request.url),context,env))
    if(path==='/api/admin/accounts'&&request.method==='POST'){
      const {id,action}=hardenedJSON(await (await bounded(request,4096)).text())
      if(!/^[a-f0-9]{64}$/.test(id??'')||!['suspend','restore','revoke_token'].includes(action))return err('INVALID_ACTION',400)
      if(!await bucket.head('accounts/'+id))return err('ACCOUNT_NOT_FOUND',404)
      if(action==='suspend')await bucket.put('suspended/'+id,new Date().toISOString())
      if(action==='restore')await bucket.delete('suspended/'+id)
      if(action==='revoke_token')await bucket.delete(['api-keys/'+id,'pix-api-keys/'+id])
      await writeAdminAudit(bucket,action,id)
      return json({updated:true})
    }
    const passwordMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/password$/.exec(path)
    if(passwordMatch&&request.method==='POST'){
      const id=passwordMatch[1]
      const {password}=hardenedJSON(await (await bounded(request,4096)).text())
      if(typeof password!=='string'||password.length<12||password.length>128||!password.trim())return err('INVALID_PASSWORD',400)
      const key='accounts/'+id
      const entry=await bucket.get(key)
      if(!entry)return err('ACCOUNT_NOT_FOUND',404)
      const user=await entry.json()
      if(safeDigestEqual(await derive(password,user.salt),user.hash))return err('PASSWORD_UNCHANGED',409)
      const salt=random(16)
      const hash=await derive(password,salt)
      const saved=await bucket.put(key,JSON.stringify({...user,salt,hash,passwordVersion:random(16)}),{onlyIf:{etagMatches:entry.etag}})
      if(!saved)return err('ACCOUNT_CHANGED',409)
      await writeAdminAudit(bucket,'merchant_password_reset',id)
      return json({updated:true})
    }
    const tokenMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/tokens$/.exec(path)
    if(tokenMatch){
      if(!await bucket.head('accounts/'+tokenMatch[1]))return err('ACCOUNT_NOT_FOUND',404)
      return await manageProductionTokens(request,bucket,tokenMatch[1],true)
    }
    const saleReviewMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/sale-review$/.exec(path)
    if(saleReviewMatch&&request.method==='GET'){
      if(!await bucket.head('accounts/'+saleReviewMatch[1]))return err('ACCOUNT_NOT_FOUND',404)
      return merchantSaleReview(request,bucket,saleReviewMatch[1])
    }
    const financeRevisionMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/finance\/revision$/.exec(path)
    if(financeRevisionMatch&&request.method==='GET'){
      const id=financeRevisionMatch[1]
      if(!await bucket.head('accounts/'+id))return err('ACCOUNT_NOT_FOUND',404)
      return json({revision:await merchantRevision(bucket,id)})
    }
    const financeMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/finance$/.exec(path)
    if(financeMatch){
      const id=financeMatch[1]
      if(!await bucket.head('accounts/'+id))return err('ACCOUNT_NOT_FOUND',404)
      return await merchantFinanceAdmin(request,env,id,context)
    }
    const merchantKeysMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/pix-keys$/.exec(path)
    if(merchantKeysMatch&&request.method==='GET'){
      if(!await bucket.head('accounts/'+merchantKeysMatch[1]))return err('ACCOUNT_NOT_FOUND',404)
      return await manageMerchantPixKeys(request,bucket,merchantKeysMatch[1])
    }
    const merchantSettingsMatch=/^\/api\/admin\/accounts\/([a-f0-9]{64})\/settings$/.exec(path)
    if(merchantSettingsMatch){
      const id=merchantSettingsMatch[1]
      if(!await bucket.head('accounts/'+id))return err('ACCOUNT_NOT_FOUND',404)
      if(request.method==='GET')return json({settings:await merchantPolicy(bucket,id)})
      if(request.method==='POST'){
        const {rate_bps,pix_enabled,max_cents,note,split_provider_username}=hardenedJSON(await (await bounded(request,4096)).text())
        if(!Number.isInteger(rate_bps)||rate_bps<700||rate_bps>10000||
          typeof pix_enabled!=='boolean'||
          (max_cents!==null&&(!Number.isSafeInteger(max_cents)||max_cents<1||max_cents>100000000))||
          typeof note!=='string'||note.length>600)return err('INVALID_MERCHANT_SETTINGS',400)
        if(split_provider_username!==undefined&&(typeof split_provider_username!=='string'||
          (split_provider_username.trim()&&!validSplitProviderUsername(split_provider_username.trim()))))return err('INVALID_SPLIT_USERNAME',400)
        const prior=split_provider_username===undefined?await merchantPolicy(bucket,id):null
        const settings={rate_bps,pix_enabled,max_cents,note:note.trim(),updated_at:new Date().toISOString(),
          split_provider_username:split_provider_username?.trim()??prior?.split_provider_username??''}
        await bucket.put(merchantPolicyKey(id),JSON.stringify(settings))
        await writeAdminAudit(bucket,'merchant_settings_updated',id+' · '+(rate_bps/100)+'% · '+(pix_enabled?'Pix habilitado':'Pix pausado'))
        return json({settings})
      }
    }
    if(path==='/api/admin/payment-policy'){
      const key='admin/payment-policy'
      if(request.method==='GET'){
        const policy=await readObject(bucket,key)
        return json({fee_percent:DEFAULT_PIX_RATE_BPS/100,metric:policy??{enabled:false,group:10,count:10,effective_at:null}})
      }
      if(request.method==='POST'){
        const {enabled,group,count}=hardenedJSON(await (await bounded(request,1024)).text())
        if(typeof enabled!=='boolean'||!Number.isInteger(group)||group<1||group>32||
          !Number.isInteger(count)||count<1||count>group)return err('INVALID_METRIC_RULE',400)
        const metric={enabled,group,count,effective_at:new Date().toISOString()}
        await bucket.put(key,JSON.stringify(metric))
        await writeAdminAudit(bucket,'paid_metric_updated',enabled?count+' de '+group:'desativado')
        return json({fee_percent:17,metric})
      }
    }
    if(path==='/api/admin/pixup'&&request.method==='GET'){
      const settings=await readObject(bucket,'admin/pixup')
      return json({...await pixupConfigurationStatus(env),test_enabled:settings?.test_enabled!==false})
    }
    if(path==='/api/admin/pixup/credentials'&&request.method==='POST'){
      const {client_id,client_secret}=hardenedJSON(await (await bounded(request,4096)).text())
      let saved
      try{saved=await savePixupCredentials(env,client_id,client_secret)}
      catch(error){
        if(error instanceof PixupCredentialConfigurationError)return err('PIXUP_VAULT_UNAVAILABLE',503)
        throw error
      }
      if(!saved)return err('INVALID_PIXUP_CREDENTIALS',400)
      try{await writeAdminAudit(bucket,'pixup_credentials_updated','pixup')}catch{}
      return json(await pixupConfigurationStatus(env))
    }
    if(path==='/api/admin/pixup'&&request.method==='POST'){
      const {test_enabled}=hardenedJSON(await (await bounded(request,1024)).text())
      if(typeof test_enabled!=='boolean')return err('INVALID_ACTION',400)
      await bucket.put('admin/pixup',JSON.stringify({test_enabled}))
      await writeAdminAudit(bucket,test_enabled?'pixup_diagnostics_enabled':'pixup_diagnostics_disabled','pixup')
      return json({test_enabled})
    }
    return err('NOT_FOUND',404)
  }catch(failure){
    return err(failure instanceof SyntaxError?'INVALID_REQUEST':'ADMIN_UNAVAILABLE',failure instanceof SyntaxError?400:503)
  }
}

export async function adminCanTest(request,env) {
  if(!env.KYC_BUCKET)return false
  const session=await adminCurrent(request,env.KYC_BUCKET,env)
  if(!session||session.bootstrap)return false
  return true
}

function adminEventStream(request,bucket){
 let stopped=false, timer, wake
 const stream=new ReadableStream({
  async start(controller){
   const encoder=new TextEncoder()
   try{
    controller.enqueue(encoder.encode('retry: 1200\n\n'))
    let previous=''
    for(let n=0;n<16&&!stopped&&!request.signal.aborted;n++){
     const result=await bucket.list({prefix:'admin-revisions/',limit:10})
     if(stopped||request.signal.aborted)break
     const revisions={}
     for(const item of result.objects){
      const topic=item.key.slice('admin-revisions/'.length)
      if(['pix','wallet','support','audit','merchant'].includes(topic))revisions[topic]=item.etag
     }
     const payload=JSON.stringify(revisions)
     controller.enqueue(encoder.encode(previous===payload?': ping\n\n':'data: '+payload+'\n\n'))
     previous=payload
     await new Promise(resolve=>{wake=resolve;timer=setTimeout(resolve,1500)})
    }
    if(!stopped)controller.close()
   }catch(error){if(!stopped)controller.error(error)}
  },
  cancel(){stopped=true;clearTimeout(timer);wake?.()}
 })
 return new Response(stream,{headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store, no-transform','X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff'}})
}

const ipPrefix='admin/ip-deny/'
export function canonicalIP(raw){return hardenedIP(raw)}
export async function manageIP(request,bucket){
 const currentIP=canonicalIP(request.headers.get('CF-Connecting-IP'))
 if(request.method==='GET'){
  const cursor=new URL(request.url).searchParams.get('cursor')||undefined
  const page=await bucket.list({prefix:ipPrefix,limit:50,cursor})
  return json({currentIP,items:page.objects.map(o=>o.key.slice(ipPrefix.length)),next:page.truncated?page.cursor:null})
 }
 if(request.method!=='POST')return err('METHOD_NOT_ALLOWED',405)
 let body
 try{body=hardenedJSON(await (await bounded(request,2048)).text())}catch{return err('INVALID_IP',400)}
 const ip=canonicalIP(body?.ip)
 if(!ip||!['block','unblock'].includes(body.action))return err('INVALID_IP',422)
 if(body.action==='block'){
  if(!currentIP||ip===currentIP)return err('SELF_BLOCK',409)
  await bucket.put(ipPrefix+ip,JSON.stringify({at:Date.now()}))
 }else await bucket.delete(ipPrefix+ip)
 await writeAdminAudit(bucket,'ip_'+body.action,ip)
 return json({ok:true})
}
export async function deniedIP(request,bucket){
 const ip=canonicalIP(request.headers.get('CF-Connecting-IP'))
 return !!(ip&&bucket&&await bucket.head(ipPrefix+ip))
}
