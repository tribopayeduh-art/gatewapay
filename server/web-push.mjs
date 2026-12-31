import { current, bounded, sha, readObject } from './onboarding.mjs'

const pushEncoder=new TextEncoder()
const pushBytes=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0))
const pushBase64=value=>btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const pushConfigurationError=()=>new Error('PUSH_CONFIGURATION')
const pushJson=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}})
const pushDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
const pushMoney=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})

function validPushEndpoint(endpoint){
  if(typeof endpoint!=='string'||endpoint.length>2048)return false
  try{
    const url=new URL(endpoint)
    const host=url.hostname
    return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&!url.hash&&
      (['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].includes(host)||
        host.endsWith('.notify.windows.com')||host.endsWith('.push.apple.com'))
  }catch{return false}
}
function validPushKey(value,length){
  try{return typeof value==='string'&&/^[A-Za-z0-9_-]+$/.test(value)&&pushBytes(value).length===length}
  catch{return false}
}

export async function merchantPushRoutes(request,env){
  try{
    const bucket=env.KYC_BUCKET
    const session=bucket&&await current(request,bucket)
    if(!session)return pushJson({error:'NOT_SIGNED_IN'},401)
    const scope=request.headers.get('X-Fuego-Account')
    if(scope&&scope!==session.id)return pushJson({error:'ACCOUNT_CHANGED'},409)
    if(request.method==='GET'){
      const config=await pushSigningConfig(env)
      return pushJson({key:config.publicKey})
    }
    if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin)return pushJson({error:'FORBIDDEN'},403)
    const input=hardenedJSON(await (await bounded(request,4096)).text())
    const {endpoint,keys}=input?.subscription??{}
    if(!validPushEndpoint(endpoint))return pushJson({error:'INVALID_SUBSCRIPTION'},400)
    const id=await sha(endpoint), key='push-devices/'+session.id+'/'+id
    const index='push-owners/'+id
    if(input.action==='remove'){
      await bucket.delete(key)
      return pushJson({active:false})
    }
    if(input.action==='test'){
      const [owner,record]=await Promise.all([bucket.get(index),readObject(bucket,key)])
      if(!owner||await owner.text()!==session.id||!record)return pushJson({error:'PUSH_DEVICE_INACTIVE'},409)
      const result=await sendDevicePush(env,bucket,{key,record},{title:'Notificações da Fuego',body:'Seu dispositivo está recebendo notificações.',tag:'fuego-push-test'})
      return result.ok?pushJson({accepted:!result.queued,queued:Boolean(result.queued)}):pushJson({error:result.error,provider_status:result.status},result.expired?409:502)
    }
    if(input.action!=='save'||!validPushKey(keys?.p256dh,65)||!validPushKey(keys?.auth,16))return pushJson({error:'INVALID_SUBSCRIPTION'},400)
    await pushSigningConfig(env)
    await bucket.put(index,session.id)
    await bucket.put(key,JSON.stringify({endpoint,keys,pending:input.pending===true,paid:input.paid===true,login:input.login!==false}))
    return pushJson({active:true})
  }catch(error){return pushJson({error:error?.message==='PUSH_CONFIGURATION'?'PUSH_CONFIGURATION':'PUSH_UNAVAILABLE'},503)}
}

function joinPushBytes(...parts){
  const bytes=new Uint8Array(parts.reduce((n,p)=>n+p.length,0))
  let offset=0
  for(const part of parts){bytes.set(part,offset);offset+=part.length}
  return bytes
}
async function pushHkdf(key,salt,info,bits){
  const material=await crypto.subtle.importKey('raw',key,'HKDF',false,['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},material,bits))
}

async function encryptPush(subscription,payload){
  const client=pushBytes(subscription.keys.p256dh)
  const auth=pushBytes(subscription.keys.auth)
  const peer=await crypto.subtle.importKey('raw',client,{name:'ECDH',namedCurve:'P-256'},false,[])
  const sender=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits'])
  const publicKey=new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey))
  const shared=await crypto.subtle.deriveBits({name:'ECDH',public:peer},sender.privateKey,256)
  const info=joinPushBytes(pushEncoder.encode('WebPush: info\0'),client,publicKey)
  const ikm=await pushHkdf(shared,auth,info,256)
  const salt=crypto.getRandomValues(new Uint8Array(16))
  const key=await pushHkdf(ikm,salt,pushEncoder.encode('Content-Encoding: aes128gcm\0'),128)
  const iv=await pushHkdf(ikm,salt,pushEncoder.encode('Content-Encoding: nonce\0'),96)
  const cipher=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt'])
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},cipher,joinPushBytes(pushEncoder.encode(JSON.stringify(payload)),new Uint8Array([2])))
  return joinPushBytes(salt,new Uint8Array([0,0,16,0,publicKey.length]),publicKey,new Uint8Array(encrypted))
}

async function pushSigningConfig(env){
  try{
    const jwk=JSON.parse(env.FUEGO_PUSH_PRIVATE_KEY)
    if(jwk.kty!=='EC'||jwk.crv!=='P-256'||!validPushKey(jwk.x,32)||!validPushKey(jwk.y,32))throw pushConfigurationError()
    // Publish and sign with the same key pair, even when an older public
    // environment value survives a private-key rotation.
    const publicKey=pushBase64(joinPushBytes(new Uint8Array([4]),pushBytes(jwk.x),pushBytes(jwk.y)))
    const signingKey=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
    return {publicKey,signingKey}
  }catch{throw pushConfigurationError()}
}

async function deliverPush(env,subscription,message,merchant){
  const started=Date.now()
  try{
    const result=await deliverPushCore(env,subscription,message,merchant)
    const queued=result.headers.get('X-Fuego-Push-Queued')==='1'
    opsObserve(env,'push',queued?'queued':result.ok?'ok':'error',queued?'QUEUED':result.ok?'OK':result.status,Date.now()-started)
    return result
  }catch(error){
    opsObserve(env,'push','error','TRANSPORT',Date.now()-started)
    throw error
  }
}
async function deliverPushCore(env,subscription,message,merchant){
  const {publicKey,signingKey}=await pushSigningConfig(env)
  const encoded=value=>pushBase64(pushEncoder.encode(JSON.stringify(value)))
  const jwt=encoded({typ:'JWT',alg:'ES256'})+'.'+encoded({aud:new URL(subscription.endpoint).origin,exp:Math.floor(Date.now()/1000)+43200,sub:'https://fuego-pay.eduhhotmart.chatgpt.site/'})
  const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},signingKey,pushEncoder.encode(jwt))
  const body=await encryptPush(subscription,message)
  const authorization='vapid t='+jwt+'.'+pushBase64(signature)+', k='+publicKey
  const digest=await crypto.subtle.digest('SHA-256',pushEncoder.encode(message.tag))
  const topic=pushBase64(new Uint8Array(digest).slice(0,24))
  const payload={endpoint:subscription.endpoint,authorization,body:pushBase64(body),topic}
  if(env.FUEGO_PUSH_PULL_ENABLED==='1'){
    const endpointId=await sha(payload.endpoint)
    const owner=await env.KYC_BUCKET.get('push-owners/'+endpointId)
    if(!owner||await owner.text()!==merchant)return new Response(null,{status:410})
    const key='push-outbox/'+await sha(payload.endpoint+'|'+payload.topic)
    await env.KYC_BUCKET.put(key,JSON.stringify({payload,endpointId,owner:merchant,expires:Date.now()+3600000}),{onlyIf:{etagDoesNotMatch:'*'}})
    return new Response(null,{status:202,headers:{'X-Fuego-Push-Queued':'1'}})
  }
  const relayed=await requestPushRelay(env,payload)
  if(relayed){
    return [204,205,304].includes(relayed.status)?new Response(null,{status:relayed.status}):Response.json({reason:relayed.reason},{status:relayed.status})
  }
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),8000)
  try{
    return await fetch(subscription.endpoint,{method:'POST',redirect:'manual',signal:controller.signal,headers:{
      Authorization:authorization,Topic:topic,
      'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:'3600',Urgency:'high'
    },body})
  }catch{throw new Error('PUSH_TRANSPORT')}
  finally{clearTimeout(timer)}
}

async function requestPushRelay(env,payload){
  const relay=fuegoSupabaseEndpoint(env,env.FUEGO_PUSH_RELAY_URL,'fuego-push-relay-v2')
  const secret=env.FUEGO_PUSH_RELAY_KEY_V2
  if(!relay||
     !/^[a-f0-9]{64}$/.test(secret??''))return null
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),16000)
  try{
    const response=await fetch(relay,{method:'POST',redirect:'manual',signal:controller.signal,
      headers:{'Content-Type':'application/json','X-Fuego-Push-Relay':secret},
      body:JSON.stringify(payload)})
    const data=await response.json().catch(()=>null)
    const status=data?.provider_status
    if(response.ok&&Number.isInteger(status)&&status>=200&&status<=599)return {status,reason:data.reason}
    console.warn(JSON.stringify({event:'fuego_push_relay_failed',status:response.status,stage:data?.error==='PROVIDER_TRANSPORT'?'provider':'relay'}))
  }catch{
    console.warn(JSON.stringify({event:'fuego_push_relay_failed',status:'transport',stage:'relay'}))
  }finally{clearTimeout(timer)}
  return null
}

// Infrastructure probe: fixed invalid endpoints, with no account or device data.
async function pushTransportCheck(request,env){
  if(request.method!=='POST')return pushJson({error:'METHOD_NOT_ALLOWED'},405)
  const secret=env.FUEGO_PUSH_RELAY_KEY_V2
  const provided=request.headers.get('X-Fuego-Push-Relay')??''
  if(!/^[a-f0-9]{64}$/.test(secret??'')||!(/^[a-f0-9]{64}$/.test(provided)))return pushJson({error:'FORBIDDEN'},403)
  let diff=0
  for(let i=0;i<64;i++)diff|=secret.charCodeAt(i)^provided.charCodeAt(i)
  if(diff)return pushJson({error:'FORBIDDEN'},403)
  const config=await pushSigningConfig(env).catch(()=>null)
  if(!config)return pushJson({error:'PUSH_CONFIGURATION'},503)
  const probe=async endpoint=>{
    const encoded=value=>pushBase64(pushEncoder.encode(JSON.stringify(value)))
    const jwt=encoded({typ:'JWT',alg:'ES256'})+'.'+encoded({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+300,sub:'https://fuego-pay.eduhhotmart.chatgpt.site/'})
    const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},config.signingKey,pushEncoder.encode(jwt))
    const result=await requestPushRelay(env,{endpoint,authorization:'vapid t='+jwt+'.'+pushBase64(sig)+', k='+config.publicKey,
      body:pushBase64(crypto.getRandomValues(new Uint8Array(130))),topic:pushBase64(crypto.getRandomValues(new Uint8Array(24)))})
    return result?.status??null
  }
  const [apple,google]=await Promise.all([
    probe('https://web.push.apple.com/QAFixtureInvalidEndpoint'),
    probe('https://fcm.googleapis.com/fcm/send/QAFixtureInvalidEndpoint')
  ])
  return pushJson({apple,google},apple&&google?200:502)
}

async function pushOutbox(request,env){
  const secret=env.FUEGO_PUSH_RELAY_KEY_V2
  const provided=request.headers.get('X-Fuego-Push-Relay')??''
  if(!/^[a-f0-9]{64}$/.test(secret??'')||!/^[a-f0-9]{64}$/.test(provided))return pushJson({error:'FORBIDDEN'},403)
  let diff=0
  for(let i=0;i<64;i++)diff|=secret.charCodeAt(i)^provided.charCodeAt(i)
  if(diff)return pushJson({error:'FORBIDDEN'},403)
  const bucket=env.KYC_BUCKET
  if(request.method==='GET'){
    const listing=await bucket.list({prefix:'push-outbox/',limit:60})
    const ready=await Promise.all(listing.objects.map(async ({key})=>{
      const object=await bucket.get(key)
      if(!object)return null
      const row=await object.json()
      return row.dispatch_until>Date.now()?null:{key,etag:object.etag,row}
    }))
    const items=await Promise.all(ready.filter(Boolean).slice(0,20).map(async ({key,etag,row})=>{
      const [owner,device]=await Promise.all([bucket.get('push-owners/'+row.endpointId),bucket.head('push-devices/'+row.owner+'/'+row.endpointId)])
      if(row.expires<Date.now()||!owner||!device||await owner.text()!==row.owner){await bucket.delete(key);return null}
      const claim=await bucket.put(key,JSON.stringify({...row,dispatch_until:Date.now()+60000}),{onlyIf:{etagMatches:etag}})
      return claim?{id:key.slice('push-outbox/'.length),...row.payload}:null
    }))
    return pushJson({items:items.filter(Boolean)})
  }
  if(request.method==='POST'){
    const {ids}=hardenedJSON(await (await bounded(request,2048)).text())
    if(!Array.isArray(ids)||ids.length>20||!ids.every(id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)))return pushJson({error:'INVALID_IDS'},400)
    await Promise.all(ids.map(id=>bucket.delete('push-outbox/'+id)))
    return pushJson({deleted:ids.length})
  }
  return pushJson({error:'METHOD_NOT_ALLOWED'},405)
}

async function deliverPaidPush(env,bucket,device,message){
  const receipt=device.key.replace('push-devices/','push-receipts/')+'/'+message.tag
  const previous=await bucket.get(receipt)
  if(previous){
    const saved=await previous.json()
    if(saved.accepted)return {ok:true,alreadySent:true}
    if(Date.now()-saved.started<25000)return {retry:true}
  }
  const claim=await bucket.put(receipt,JSON.stringify({started:Date.now()}),{
    onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'}
  })
  if(!claim)return {retry:true}
  const result=await sendDevicePush(env,bucket,device,message)
  if(result.ok){
    await bucket.put(receipt,JSON.stringify({accepted:true}),{onlyIf:{etagMatches:claim.etag}})
  }else{
    await bucket.put(receipt,JSON.stringify({started:0}),{onlyIf:{etagMatches:claim.etag}})
  }
  return {...result,retry:['PUSH_RATE_LIMIT','PUSH_PROVIDER_UNAVAILABLE','PUSH_TRANSPORT'].includes(result.error)}
}

async function registeredPushDevices(bucket,merchant){
  const prefix='push-devices/'+merchant+'/'
  const listing=await bucket.list({prefix,limit:25})
  if(!listing.objects.length)return []
  return (await Promise.all(listing.objects.map(async({key})=>{
    const owner=await bucket.get('push-owners/'+key.slice(prefix.length))
    if(!owner||await owner.text()!==merchant)return null
    const record=await readObject(bucket,key)
    return record&&validPushEndpoint(record.endpoint)?{key,record}:null
  }))).filter(Boolean)
}

export async function sendSalePush(env,merchant,row,context){
  if(!['pending','paid'].includes(row.status)||!env.FUEGO_PUSH_PRIVATE_KEY)return
  const jobs=[sendMerchantSalePush(env,merchant,row,context)]
  if(row.status==='paid'){
    for(const {recipient,amount_cents} of row.split??[]){
      if(!recipient)continue
      jobs.push(sendSplitReceivedPush(env,merchant,row.id,recipient,amount_cents))
    }
  }
  const results=await Promise.allSettled(jobs)
  return {retry:results.some(result=>result.status==='rejected'||result.value?.retry)}
}

async function sendSplitReceivedPush(env,sender,id,recipient,cents){
  const bucket=env.KYC_BUCKET
  const devices=(await registeredPushDevices(bucket,recipient)).filter(({record})=>record.paid)
  const message={title:'SPLIT RECEBIDO',body:'Sua comissão: '+pushMoney.format(cents/100),
    tag:'fuego-split-'+await sha(sender+'/'+id+'/'+recipient)}
  const results=await Promise.all(devices.map(device=>deliverPaidPush(env,bucket,device,message)))
  return {retry:results.some(result=>result.retry)}
}

async function sendMerchantSalePush(env,merchant,row,context){
  const bucket=env.KYC_BUCKET
  const entries=await registeredPushDevices(bucket,merchant)
  const sale=publicSale(row)
  const message={title:row.status==='paid'?'Venda aprovada 💰':'Pix gerado',
    body:'Sua comissão: '+(sale.commission_cents===null?'a calcular':pushMoney.format(sale.commission_cents/100)),
    tag:'fuego-'+row.id+'-'+row.status}
  const devices=entries.filter(({record})=>record[row.status])
  const results=await Promise.all(devices.map(device=>row.status==='paid'
    ? deliverPaidPush(env,bucket,device,message)
    : sendDevicePush(env,bucket,device,message)))
  if(row.status==='paid'&&results.some(result=>result.ok&&!result.alreadySent)){
    const goal=sendDailyGoal(env,bucket,merchant,devices.filter((_,i)=>results[i].ok&&!results[i].alreadySent))
    if(context?.waitUntil)context.waitUntil(goal)
    else await goal
  }
  return {retry:results.some(result=>result.retry)}
}

async function sendDailyGoal(env,bucket,merchant,devices){
  try{
    const today=pushDay.format(new Date())
    const orderPrefix='pix-orders/'+merchant+'/'
    const totals=await merchantFinancials(bucket,orderPrefix,await bucket.list({prefix:orderPrefix,limit:50}))
    if((totals.days[today]??0)>=100000&&await bucket.put('push-goals/'+merchant+'/'+today,'1',{onlyIf:{etagDoesNotMatch:'*'}})){
      await Promise.all(devices.map(device=>sendDevicePush(env,bucket,device,{
        title:'Meta diária batida',body:'Que satisfação aspira 🎩',tag:'fuego-goal-'+today
      })))
    }
  }catch{console.warn('fuego_push_goal_unavailable')}
}

async function sendDevicePush(env,bucket,{key,record},message){
  try{
    if(!validPushEndpoint(record.endpoint))return {ok:false,expired:true,error:'PUSH_DEVICE_INACTIVE'}
    const response=await deliverPush(env,record,message,key.split("/")[1])
    let reason
    if(!response.ok&&response.headers.get('Content-Type')?.includes('application/json')){
      const body=await response.json().catch(()=>null)
      if(typeof body?.reason==='string'&&/^[A-Za-z_]{1,48}$/.test(body.reason))reason=body.reason
    }
    const keyMismatch=reason==='VapidPkHashMismatch'
    const expired=[404,410].includes(response.status)||keyMismatch
    if(expired)await bucket.delete(key)
    const queued=response.headers.has('X-Fuego-Push-Queued')
    if(response.ok&&!queued)console.info(JSON.stringify({event:'fuego_push_accepted',status:response.status}))
    else if(!response.ok)console.warn(JSON.stringify({event:'fuego_push_rejected',status:response.status,reason}))
    const error=expired?'PUSH_DEVICE_INACTIVE':response.status===429?'PUSH_RATE_LIMIT':
      [401,403].includes(response.status)?'PUSH_PROVIDER_AUTH':response.status>=500?'PUSH_PROVIDER_UNAVAILABLE':'PUSH_DELIVERY_FAILED'
    return {ok:response.ok,queued,expired,error,status:response.status}
  }catch(error){
    const code=['PUSH_CONFIGURATION','PUSH_TRANSPORT'].includes(error?.message)?error.message:'PUSH_ENCODING'
    console.warn(JSON.stringify({event:'fuego_push_failed',code}))
    return {ok:false,expired:false,error:code}
  }
}
