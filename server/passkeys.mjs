// SimpleWebAuthn/server 13.3.3, browser 13.2.2. One active discoverable credential per merchant.
const pkRP='fuego-pay.eduhhotmart.chatgpt.site'
async function merchantPasskey(request,env,context){
 const origin='https://'+pkRP,b=env.KYC_BUCKET
 if(new URL(request.url).origin!==origin||request.headers.get('Origin')!==origin)return err('ORIGIN_NOT_ALLOWED',403)
 const data=hardenedJSON(await (await bounded(request,32768)).text())
 const {action}=data,denied=()=>err('PASSKEY_INVALID',401)
 const managing=['status','register','save','remove'].includes(action)
 const session=managing?await current(request,b):null
 if(managing&&(!session||session.id!==request.headers.get('X-Fuego-Account')))return denied()
 const key=id=>'security/passkey/'+id
 const version=user=>user.passwordVersion??''
 const user=session?await readObject(b,'accounts/'+session.id):null
 if(action==='status'){
  const row=await readObject(b,key(session.id))
  return json({enabled:!!row?.credential&&row.version===version(user)})
 }
 if(!await reserveAttempt(b,'passkey|'+(session?.id||authClientIP(request))+'|'+action))return err('TOO_MANY_ATTEMPTS',429)
 if(action==='register'||action==='remove'){
  if(typeof data.password!=='string'||data.password.length>128||!safeDigestEqual(await derive(data.password,user.salt),user.hash))return err('INVALID_LOGIN',401)
  const factor=await loginFactor(env,session.id,data.code)
  if(factor.error)return factor.error
  if(action==='remove'){
   await b.put(key(session.id),JSON.stringify({removed:true}))
   return json({enabled:false})
  }
 }
 if(action==='register'||action==='options'){
  const options=session?await SafPass.generateRegistrationOptions({
   rpName:'Fuego Pay',rpID:pkRP,userName:user.email,userDisplayName:user.name,
   userID:enc.encode(session.id),attestationType:'none',supportedAlgorithmIDs:[-7,-257],
   authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'}
  }):await SafPass.generateAuthenticationOptions({rpID:pkRP,userVerification:'required'})
  const ticket=random(32)
  await b.put('attempts/passkeys/'+await sha(ticket),JSON.stringify({challenge:options.challenge,expires:Date.now()+120000,session:session?.key||'',action:session?'save':'verify'}))
  return json({options,ticket})
 }
 if(!['save','verify'].includes(action)||typeof data.ticket!=='string'||typeof data.response?.id!=='string'||!/^[a-f0-9]{64}$/.test(data.ticket)||!data.response?.id)return denied()
 const path='attempts/passkeys/'+await sha(data.ticket),obj=await b.get(path)
 if(!obj)return denied()
 const state=await obj.json()
 if(state.action!==action||state.session!==(session?.key||'')||!(state.expires>Date.now()))return denied()
 if(!await b.put(path,'{}',{onlyIf:{etagMatches:obj.etag}}))return denied()
 const args={response:data.response,expectedOrigin:origin,expectedRPID:pkRP,expectedChallenge:state.challenge,requireUserVerification:true}
 const index='security/passkey-owner/'+await sha(data.response.id)
 if(session){
  const registration=await SafPass.verifyRegistrationResponse(args).catch(()=>null)
  if(!registration?.verified)return denied()
  const {credential}=registration.registrationInfo
  if(credential.id!==data.response.id)return denied()
  if(!await b.put(index,JSON.stringify({id:session.id}),{onlyIf:{etagDoesNotMatch:'*'}}))return denied()
  await b.put(key(session.id),JSON.stringify({credential:{...credential,publicKey:Array.from(credential.publicKey)},version:version(user)}))
  return json({enabled:true})
 }
 const owner=await readObject(b,index)
 if(!owner)return denied()
 const id=owner.id,stored=await b.get(key(id)),row=stored?await stored.json():null
 if(row?.credential?.id!==data.response.id)return denied()
 const account=await readObject(b,'accounts/'+id)
 if(!account||version(account)!==row.version||await b.head('suspended/'+id))return denied()
 const verified=await SafPass.verifyAuthenticationResponse({...args,credential:{...row.credential,publicKey:Uint8Array.from(row.credential.publicKey)}}).catch(()=>null)
 if(!verified?.verified)return denied()
 const factor=await loginFactor(env,id,data.code)
 if(factor.error)return factor.error
 row.credential.counter=verified.authenticationInfo.newCounter
 if(!await b.put(key(id),JSON.stringify(row),{onlyIf:{etagMatches:stored.etag}}))return denied()
 const response=await start(b,id,account.passwordVersion,factor.version)
 const log=notifyLogin(request,env,id)
 if(context?.waitUntil)context.waitUntil(log)
 else await log
 return response
}
