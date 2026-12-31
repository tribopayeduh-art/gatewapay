import { PAYMENT_ROUTES, readSellerRoute, orderPaymentRoute, reservedPaymentRoute, calculateRouteStats, listRouteSellers } from './payment-routes.mjs'
import { transferRoutes, incomingInternalTransfers, validInternalTransfer } from './internal-transfer.mjs'
import { resolveBrazil } from './radar-geo.mjs'
import { pixupIsConfigured, pixupConfigurationStatus } from './pixup-credentials.mjs'
import { pixup, ProviderError, providerDiagnostic } from './pixup.mjs'
import { current, adminCanTest, bounded, reserveAttempt, readObject, sha, DEFAULT_PIX_RATE_BPS, merchantPolicy, writeAdminAudit, productionTokens, merchantPixKeyPath, pixKeyTypes } from './onboarding.mjs'

const liveJson=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}})
const liveError=(error,status)=>liveJson({error},status)
const pixGatewayFee=(cents,rateBps)=>Math.floor((cents*rateBps+5000)/10000)
const newOrderId=()=>String(9999999999999-Date.now())+'-'+crypto.randomUUID()

async function providerSnapshot(request,env,context){
  if(request.method!=='GET')return liveError('METHOD_NOT_ALLOWED',405)
  if(!await adminCanTest(request,env))return liveError('ADMIN_REQUIRED',403)
  const databaseTask=(async()=>{
    const database=await fuegoDatabaseHealth(env)
    if(database.status==='online'){
      const refresh=syncPixHistory(env).catch(()=>({status:'pending'}))
      if(context?.waitUntil){
        context.waitUntil(refresh)
        database.history={status:'pending'}
      }else database.history=await refresh
    }
    return database
  })()
  const credentials=await pixupConfigurationStatus(env)
  if(!credentials.configured)return liveJson({credentials,database:await databaseTask,connection:'offline',data:{},updated_at:new Date().toISOString()})
  const sections={
    profile:'/v2/account/info/profile',
    balance:'/v2/account/balance',
    limits:'/v2/account/limits',
    fees:'/v2/account/fees',
    operations:'/v2/account/transactions/list'
  }
  const entries=await Promise.all(Object.entries(sections).map(async([key,path])=>{
    try{
      const data=await pixup(env,path,key==='operations'?{currency:'BRL',page:1,page_size:10}:undefined)
      if(key==='operations'&&!Array.isArray(data.items))return [key,{error:'SOURCE_UNAVAILABLE',provider_stage:'resource',provider_code:'INVALID_RESPONSE'}]
      if(key==='operations')return [key,{items:data.items.map(row=>({
        id:row.transaction_id,reference:row.external_id,amount:row.amount,fee:row.fee_amount,status:row.status,type:row.source,created_at:row.created_at
      }))}]
      return [key,data]
    }catch(failure){return [key,{error:'SOURCE_UNAVAILABLE',...providerDiagnostic(failure)}]}
  }))
  const data=Object.fromEntries(entries)
  const count=entries.filter(([,value])=>!value.error).length
  const problems=entries.filter(([,value])=>value.error).map(([section,value])=>({
    section,http:value.provider_status,stage:value.provider_stage,code:value.provider_code,request_id:value.request_id
  }))
  if(problems.length)console.warn(JSON.stringify({event:'pixup_diagnostic',problems}))
  const cashinFailure=await readObject(env.KYC_BUCKET,'admin/last-cashin-failure').catch(()=>null)
  return liveJson({credentials,database:await databaseTask,cashin_failure:cashinFailure,connection:count===entries.length?'online':count?'partial':'offline',data,updated_at:new Date().toISOString()})
}

function liveCents(value){
  const raw=String(value??'')
  if(!/^\d+(\.\d{1,2}0*)?$/.test(raw))return null
  const [whole,fraction='']=raw.split('.')
  const cents=Number(whole)*100+Number(fraction.slice(0,2).padEnd(2,'0'))
  return Number.isSafeInteger(cents)?cents:null
}
// Convert percentage allocations to exact cent amounts before calling Pixup.
function normalizeSaleSplit(value,amount){
  if(value===undefined)return []
  if(!Array.isArray(value)||value.length<1||value.length>10)return null
  const names=new Set()
  const result=[]
  for(const item of value){
    const username=typeof item?.username==='string'?item.username.trim():''
    const email=typeof item?.email==='string'?item.email.trim().toLowerCase():''
    if(Object.hasOwn(item??{},'email')){
      if(Object.hasOwn(item,'username')||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return null
    }else if(!/^[a-zA-Z0-9_.@-]{1,80}$/.test(username))return null
    const name=(email?'email:':'username:')+(email||username.toLowerCase())
    if(names.has(name))return null
    const fixed=Object.hasOwn(item,'amount_cents')
    const percent=Object.hasOwn(item,'percentage')
    if(fixed===percent)return null
    let cents=item.amount_cents
    if(percent){
      const percentage=item.percentage
      if(typeof percentage!=='number'||percentage<0.1||percentage>95||
         !/^\d+(\.\d{1,2})?$/.test(String(percentage)))return null
      const bps=Math.round(percentage*100)
      cents=Math.floor(amount*bps/10000)
    }
    if(!Number.isSafeInteger(cents)||cents<1||cents>amount)return null
    names.add(name)
    result.push({...email?{email}:{username},amount_cents:cents})
  }
  result.sort((a,b)=>(a.email??a.username).localeCompare(b.email??b.username,'en'))
  return result
}
const splitTotal=split=>(split??[]).reduce((total,item)=>total+item.amount_cents,0)
const publicSplit=split=>(split??[]).map(({email,username,amount_cents})=>({...email?{email}:{username},amount_cents}))
const sameSplit=(first,second)=>JSON.stringify(publicSplit(first))===JSON.stringify(publicSplit(second))

async function resolveSaleSplit(bucket,split,sender){
 const resolved=await Promise.all(split.map(async item=>{
   if(!item.email)return item
   const recipient=await sha(item.email)
   if(recipient===sender)return null
   const [account,suspended]=await Promise.all([readObject(bucket,'accounts/'+recipient),bucket.head('suspended/'+recipient)])
   return account?.email===item.email&&!suspended?{...item,recipient}:null
 }))
 return resolved.some(item=>!item)?null:resolved
}

async function indexSplitRecipients(bucket,sender,row){
 await Promise.all((row.split??[]).filter(item=>item.recipient).map(item=>
   bucket.put('split-incoming/'+item.recipient+'/'+sender+'/'+row.id,'1',{onlyIf:{etagDoesNotMatch:'*'}})))
}

async function ledgerSplitCredits(bucket,recipient,projection=false){
 let cursor
 let total=0
 const recent=[]
 const prefix='split-incoming/'+recipient+'/'
 const indexKey='panel-finance-index/splits-v1/'+recipient
 const cached=projection?await readObject(bucket,indexKey).catch(()=>null):null
 // Confirmed credits are terminal in the Pix ledger. Refresh the display
 // index periodically and only reuse credits still present in the split listing.
 const old=cached?.entries??null
 const started=Date.now()
 let reads=0
 const index=Object.create(null)
 let changed=false
 do{
  const page=await bucket.list({prefix,cursor,limit:64})
  const credits=await Promise.all(page.objects.map(async ({key})=>{
   const saved=old?.[key]
   if(saved&&started-(saved.checked_at??cached.generated_at)<3600000){
    index[key]=saved
    const {checked_at,...credit}=saved
    return credit
   }
   reads++
   const [sender,id]=key.slice(prefix.length).split('/')
   const row=await readObject(bucket,orderKey(sender,id))
   if(row?.status!=='paid')return null
   const item=row.split?.find(entry=>entry.recipient===recipient)
   if(!item)return null
   const credit={id:sender+'/'+id,amount_cents:item.amount_cents,created_at:row.approved_at??row.created_at,kind:'split_received'}
   if(projection){index[key]={...credit,checked_at:started};changed=true}
   return credit
  }))
  for(const credit of credits)if(credit){total+=credit.amount_cents;recent.push(credit)}
  if(recent.length>20){recent.sort((a,b)=>b.created_at.localeCompare(a.created_at));recent.length=20}
  cursor=page.truncated?page.cursor:undefined
  if(projection&&cursor&&changed&&reads>=128){
   await bucket.put(indexKey,JSON.stringify({entries:{...old,...index},generated_at:cached?.generated_at??0})).catch(()=>{})
   reads=0
  }
 }while(cursor)
 if(projection&&(changed||!old||Object.keys(old).length!==Object.keys(index).length)){
  await bucket.put(indexKey,JSON.stringify({entries:index,generated_at:cached?.generated_at??started})).catch(()=>{})
 }
 return {total,recent}
}
async function incomingSplitCredits(bucket,recipient,projection=false,persistIndex=true){
 if(!projection)return ledgerSplitCredits(bucket,recipient)
 let cursor
 let total=0
 const recent=[]
 const prefix='split-incoming/'+recipient+'/'
 const indexKey='panel-finance-index/splits-v2/'+recipient
 const cached=projection?await readObject(bucket,indexKey).catch(()=>null):null
 const old=cached?.entries??{}
 const index=Object.create(null)
 const groups=new Map()
 do{
  const page=await bucket.list({prefix,cursor,limit:projection?1000:250})
  for(const {key} of page.objects){
   const [sender,id]=key.slice(prefix.length).split('/')
   if(!groups.has(sender))groups.set(sender,new Set())
   groups.get(sender).add(orderKey(sender,id))
  }
  cursor=page.truncated?page.cursor:undefined
 }while(cursor)
 let changed=false
 function add(credit){
  if(!credit)return
  total+=credit.amount_cents
  recent.push(credit)
 }
 for(const [sender,keys] of groups){
  const unread=[]
  if(projection&&keys.size>=12){
   const source='pix-orders/'+sender+'/'
   let next
   do{
    const page=await bucket.list({prefix:source,cursor:next,limit:750,include:['customMetadata']})
    for(const meta of page.objects){
     if(!keys.has(meta.key))continue
     const prior=old[meta.key]
     if(meta.etag&&prior?.etag===meta.etag){
      index[meta.key]=prior
      add(prior.credit)
      continue
     }
     let status
     try{status=JSON.parse(meta.customMetadata?.financeV1??'{}').status}catch{}
     if(status&&status!=='paid'&&meta.etag){
      index[meta.key]={etag:meta.etag,credit:null}
      changed=true
     }else unread.push(meta.key)
    }
    next=page.truncated?page.cursor:undefined
   }while(next)
  }else unread.push(...keys)
  for(let start=0;start<unread.length;start+=32){
   await Promise.all(unread.slice(start,start+32).map(async key=>{
    const object=await bucket.get(key)
    if(!object)return
    const row=await object.json()
    const item=row?.status==='paid'?row.split?.find(entry=>entry.recipient===recipient):null
    const credit=item?{id:sender+'/'+key.split('/').pop(),amount_cents:item.amount_cents,created_at:row.approved_at??row.created_at,kind:'split_received'}:null
    add(credit)
    if(projection&&object.etag){
     index[key]={etag:object.etag,credit}
     changed=true
    }
   }))
   if(projection&&persistIndex&&start%96===64&&start+32<unread.length)
    await bucket.put(indexKey,JSON.stringify({entries:{...old,...index}})).catch(()=>{})
  }
 }
 if(projection&&persistIndex&&(changed||Object.keys(old).length!==Object.keys(index).length)){
  await bucket.put(indexKey,JSON.stringify({entries:index})).catch(()=>{})
 }
 recent.sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id))
 if(recent.length>20)recent.length=20
 return {total,recent}
}

function publicSale(row){
  const {id,description,amount_cents,status,created_at,approved_at,expires_at,pix_code,reference}=row
  const fee_cents=row.gateway_fee_cents??row.fee_cents??null
  return {id,reference,description,currency:'BRL',amount_cents,fee_cents,status,created_at,approved_at,expires_at,pix_code,
    fee_percent:row.gateway_fee_cents===undefined?null:(row.gateway_rate_bps??DEFAULT_PIX_RATE_BPS)/100,
    commission_cents:fee_cents===null?null:Math.max(0,amount_cents-fee_cents-splitTotal(row.split)),
    ...(row.split?.length?{split:publicSplit(row.split),split_amount_cents:splitTotal(row.split)}:{})}
}
function financeProjection(row){
  const sale=publicSale(row)
  return {status:row.status,amount_cents:row.amount_cents,expires_at:row.expires_at,
    fee_cents:sale.fee_cents,commission_cents:sale.commission_cents,approved_at:row.approved_at,created_at:row.created_at}
}

// Keep a small projection with each order so balance reads can use the listing.
function putLedgerOrder(bucket,key,row,options){
  return bucket.put(key,JSON.stringify(row),{...options,customMetadata:{financeV1:JSON.stringify(financeProjection(row)),...(row.payment_route?{routeV1:row.payment_route}:{}),...(row.provider_id&&row.external_id?{providerV1:JSON.stringify([row.provider_id,row.external_id])}:{})}})
}

const orderKey=(merchant,id)=>'pix-orders/'+merchant+'/'+id

const cashinStates={pending:'pending',confirmed:'paid',cancelled:'cancelled',failed:'failed'}
function normalizeCashin(payment,external,amount){
  if(payment?.external_id!==external||payment.currency!=='BRL'||liveCents(payment.amount)!==amount||
     typeof payment.transaction_id!=='string'||!payment.transaction_id)return null
  const status=cashinStates[payment.status]
  const code=payment.payment_info?.qrcode??payment.pix_code??null
  if(!status||status==='pending'&&(typeof code!=='string'||!code))return null
  return {provider_id:payment.transaction_id,external_id:external,status,pix_code:typeof code==='string'?code:null,
    fee_cents:liveCents(payment.fee??payment.fee_amount),expires_at:payment.payment_info?.expires_at??payment.expires_at??null,
    approved_at:status==='paid'?payment.confirmed_at??new Date().toISOString():null}
}

async function recordCashinFailure(env,failure,override,pending){
  const diagnostic=override??providerDiagnostic(failure)
  const entry={...diagnostic,occurred_at:new Date().toISOString()}
  console.warn(JSON.stringify({event:'pixup_cashin_failed',...entry}))
  try{await env.KYC_BUCKET.put('admin/last-cashin-failure',JSON.stringify(entry))}catch{}
  if(pending)return liveJson(publicSale(pending),202)
  if(diagnostic.provider_stage==='oauth'&&['TRANSPORT_TIMEOUT','TRANSPORT_FAILURE'].includes(diagnostic.provider_code)){
    return liveError('ACQUIRER_CONNECTION_TIMEOUT',503)
  }
  switch(diagnostic.provider_code){
    case 'CREDENTIAL_PERMISSION_DENIED':
    case 'PERMISSION_DENIED':
    case 'UNAUTHORIZED':
    case 'UNAUTHORIZED_IP':
    case 'CREDENTIAL_PENDING_ADMIN_ACTIVATION':
    case 'ACCOUNT_UNDER_REVIEW':
    case 'KYC_REQUIRED':
      return liveError('ACQUIRER_CASHIN_NOT_AUTHORIZED',503)
    case 'INVALID_AMOUNT':
    case 'BELOW_MIN_LIMIT':
    case 'EXCEEDS_MAX_LIMIT':
      return liveError('ACQUIRER_AMOUNT_LIMIT',422)
    case 'LIMIT_EXCEEDED':
      return liveError('ACQUIRER_DAILY_LIMIT',429)
    default:
      return liveError('CHARGE_NOT_CONFIRMED',502)
  }
}

async function lookupCashinReference(env,external,amount){
  try{
    const result=await pixup(env,'/v2/account/transactions/list',{currency:'BRL',external_id:external,type:'cashin',page_size:5})
    for(const item of result.items??[]){
      if(item.source!=='cashin')continue
      const match=normalizeCashin(item,external,amount)
      if(match)return match
    }
  }catch{}
  return null
}


const invoiceCheckInterval=8000
const pixupWebhookOrigin='https://fuego-pay.eduhhotmart.chatgpt.site'
const pixupWebhookPrefix='/api/webhooks/pixup/'
const pixupWebhookAddresses=new Set(['185.193.127.186','2a0a:3840:1337:127::b9c1:7fba:1337'])
const merchantChargeId=/^\d{13}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

async function cashinWebhookSignature(env,merchant,id){
  const secret=env.FUEGO_PIXUP_WEBHOOK_SECRET
  if(!/^[a-f0-9]{64}$/.test(secret??''))return null
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  const mac=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(merchant+'/'+id))
  return Array.from(new Uint8Array(mac),byte=>byte.toString(16).padStart(2,'0')).join('')
}

async function receiveCashinWebhook(request,env,path,context){
  if(request.method!=='POST')return liveError('METHOD_NOT_ALLOWED',405)
  if(!pixupWebhookAddresses.has(request.headers.get('CF-Connecting-IP')?.toLowerCase()))return liveError('NOT_AUTHORIZED',403)
  const [merchant,id,signature,...extra]=path.slice(pixupWebhookPrefix.length).split('/')
  if(extra.length||!/^[a-f0-9]{64}$/.test(merchant??'')||!merchantChargeId.test(id??'')||!/^[a-f0-9]{64}$/.test(signature??'')){
    return liveError('NOT_AUTHORIZED',403)
  }
  const expected=await cashinWebhookSignature(env,merchant,id)
  if(!expected)return liveError('WEBHOOK_UNAVAILABLE',503)
  let difference=0
  for(let i=0;i<expected.length;i++)difference|=signature.charCodeAt(i)^expected.charCodeAt(i)
  if(difference)return liveError('NOT_AUTHORIZED',403)
  if(request.headers.get('X-Sandbox')==='1')return liveJson({ignored:true})
  const payload=hardenedJSON(await (await bounded(request,16384)).text())
  if(payload?.event!=='cashin.confirmed')return liveJson({ignored:true})
  const data=payload.data??payload
  const key=orderKey(merchant,id)
  const bucket=env.KYC_BUCKET
  for(let attempt=0;attempt<3;attempt++){
    const object=await bucket.get(key)
    if(!object)return liveError('CHARGE_NOT_FOUND',404)
    const row=await object.json()
    if(reservedPaymentRoute(row)!=='pixup')return liveError('ROUTE_MISMATCH',409)
    if(reservedPaymentRoute(row)!=='pixup')return liveError('INVALID_WEBHOOK',403)
    if(!row.provider_id)return liveError('CHARGE_NOT_READY',503)
    if(!['confirmed','paid'].includes(data?.status)||data.external_id!==row.external_id||data.transaction_id!==row.provider_id||
      data.currency!=='BRL'||liveCents(data.amount)!==row.amount_cents)return liveError('PAYMENT_MISMATCH',422)
    if(row.status==='paid'){
      const receipt=bucket.put('sale-route-confirmations/'+merchant+'/'+id,JSON.stringify({at:Date.now()}),{onlyIf:{etagDoesNotMatch:'*'}}).catch(()=>{})
      if(context?.waitUntil)context.waitUntil(receipt);else await receipt
      if(Date.now()-Date.parse(row.approved_at??row.created_at)>86400000)return liveJson({received:true})
      // Provider retries can repair missed mirror writes, without another credit.
      const mirror=mirrorPixRecord(env,merchant,row).catch(()=>false)
      if(context?.waitUntil)context.waitUntil(mirror)
      else await mirror
      const delivery=await sendSalePush(env,merchant,row,context)
      return delivery?.retry?liveError('PUSH_RETRY',503):liveJson({received:true})
    }
    const approved=Date.parse(data.confirmed_at)
    const paid={...row,status:'paid',confirmation_source:'webhook',webhook_received_at:Date.now(),approved_at:Number.isFinite(approved)?new Date(approved).toISOString():new Date().toISOString(),
      last_checked:Date.now(),fee_cents:liveCents(data.fee??data.fee_amount)??row.fee_cents}
    if(!await putLedgerOrder(bucket,key,paid,{onlyIf:{etagMatches:object.etag}}))continue
    const mirror=Promise.allSettled([cxEvent(env,merchant,paid),mirrorPixRecord(env,merchant,paid),radarSale(env,merchant,paid)])
    if(context?.waitUntil)context.waitUntil(mirror)
    else await mirror
    const delivery=await sendSalePush(env,merchant,paid,context)
    return delivery?.retry?liveError('PUSH_RETRY',503):liveJson({received:true})
  }
  return liveError('RETRY_CONFIRMATION',503)
}

async function createLiveSale(input,env,session,context,channel='panel'){
  const id=input?.id, amount=input?.amount_cents
  const description=typeof input?.description==='string'?input.description.trim():''
  if(!/^\d{13}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id??'')||
     !Number.isSafeInteger(amount)||amount<1||amount>100000000||!description||description.length>100)return liveError('INVALID_CHARGE',400)
  const split=normalizeSaleSplit(input.split,amount)
  if(!split)return liveError('INVALID_SPLIT',400)
  const key=orderKey(session.id,id)
  let row=await readObject(env.KYC_BUCKET,key)
  if(row&&(row.description!==description||row.amount_cents!==amount||!sameSplit(row.split,split)))return liveError('REFERENCE_CONFLICT',409)
  if(row?.provider_id)return liveJson(publicSale(row))
  const policy=await merchantPolicy(env.KYC_BUCKET,session.id)
  let selection
  try{selection=row?{route:reservedPaymentRoute(row),version:row.route_config_version}:await selectChargeRoute(env,session.id)}catch{return liveError('PAYMENT_ROUTE_UNAVAILABLE',503)}
  const paymentRoute=selection.route
  const payer=routePayer(input.customer)
  if(paymentRoute==='asaas'&&!row?.submit_started&&!payer)return liveError('ROUTE_PAYER_REQUIRED',422)
  if(paymentRoute==='pixup'&&!await pixupIsConfigured(env))return liveError('CHARGE_SERVICE_UNAVAILABLE',503)
  if(!policy.pix_enabled)return liveError('MERCHANT_PIX_PAUSED',403)
  if(!row&&policy.max_cents!==null&&amount>policy.max_cents)return liveError('MERCHANT_CHARGE_LIMIT',422)
  if(!row){
    const gatewayFee=pixGatewayFee(amount,policy.rate_bps)
    const total=splitTotal(split)
    if(total>0&&(total>Math.floor(amount*95/100)||total>amount-gatewayFee))return liveError('SPLIT_LIMIT_EXCEEDED',422)
    const recipients=await resolveSaleSplit(env.KYC_BUCKET,split,session.id)
    if(!recipients)return liveError('SPLIT_RECIPIENT_UNAVAILABLE',422)
    if(paymentRoute!=='pixup'&&recipients.some(item=>!item.recipient))return liveError('ROUTE_EXTERNAL_SPLIT_UNSUPPORTED',422)
    let campaign
    try{campaign=await cxBuyer(env,session.id,id,paymentRoute==='asaas'&&payer&&!payer.email?{...input,customer:undefined}:input)}catch(e){return liveError(e.message==='INVALID_BUYER'?'INVALID_BUYER':'TRACKING_UNAVAILABLE',422)}
    row={id,description,channel,payment_route:paymentRoute,...(selection.version?{route_config_version:selection.version,external_id:await sha(session.id+'|'+id)}:{}),...(radarID(input.radar_id)?{radar_id:input.radar_id}:{}),...(campaign?{campaign}:{}),reference:input.reference,amount_cents:amount,status:'creating',created_at:new Date().toISOString(),
      fee_cents:null,gateway_rate_bps:policy.rate_bps,gateway_fee_cents:gatewayFee,...(recipients.length?{split:recipients}:{})}
    const reserved=await putLedgerOrder(env.KYC_BUCKET,key,row,{onlyIf:{etagDoesNotMatch:'*'}})
    if(!reserved){
      row=await readObject(env.KYC_BUCKET,key)
      if(!row||row.description!==description||row.amount_cents!==amount||!sameSplit(row.split,split))return liveError('REFERENCE_CONFLICT',409)
      if(row.provider_id)return liveJson(publicSale(row))
    }
  }
  const claim=await env.KYC_BUCKET.get(key)
  if(!claim)return liveError('RETRY_SAME_REFERENCE',503)
  row=await claim.json()
  if(reservedPaymentRoute(row)!=='pixup')return submitAlternateRoute(env,session.id,key,claim,row,payer,context)
  if(row.provider_id)return liveJson(publicSale(row))
  if(Date.now()-(row.submit_started??0)<20000)return liveJson(publicSale(row),202)
  // Only public checkout creation uses the fixed anti-abuse counter.
  // Authenticated sellers retain reference reservation and the atomic submit lock.
  if(channel==='checkout'&&!await reserveAttempt(env.KYC_BUCKET,'pix-create|'+session.id))return liveError('RATE_LIMIT',429)
  row={...row,payment_route:'pixup',submit_started:Date.now()}
  if(!await putLedgerOrder(env.KYC_BUCKET,key,row,{onlyIf:{etagMatches:claim.etag}}))return liveJson(publicSale(row),202)
  await indexSplitRecipients(env.KYC_BUCKET,session.id,row)
  const external=await sha(session.id+'|'+id)
  let normalized
  try{
    const signature=await cashinWebhookSignature(env,session.id,id)
    const payment=await pixup(env,'/v2/transactions/cashin',{
      external_id:external,currency:'BRL',amount:amount/100,
      ...(row.split?.some(item=>!item.recipient)?{split:row.split.filter(item=>!item.recipient).map(item=>({username:item.username,type:'fixed',amount:item.amount_cents/100}))}:{}),
      ...(signature?{postback_url:pixupWebhookOrigin+pixupWebhookPrefix+session.id+'/'+id+'/'+signature}:{})
    })
    normalized=normalizeCashin(payment,external,amount)
  }catch(error){
    const diagnostic=providerDiagnostic(error)
    if(row.split?.length&&diagnostic.provider_stage==='resource'&&
      ['INVALID_SPLIT_CONFIG','SPLIT_EXCEEDS_MAX','SPLIT_BELOW_MIN','USER_NOT_FOUND','USER_INACTIVE'].includes(diagnostic.provider_code)){
      return liveError('SPLIT_RECIPIENT_REJECTED',422)
    }
    const uncertain=diagnostic.provider_stage==='resource'&&
      (diagnostic.provider_code==='DUPLICATE_EXTERNAL_ID'||diagnostic.provider_status>=500||
        ['TRANSPORT_TIMEOUT','TRANSPORT_FAILURE'].includes(diagnostic.provider_code))
    return recordCashinFailure(env,error,null,uncertain?row:null)
  }
  if(!normalized)return recordCashinFailure(env,null,{provider_stage:'resource',provider_code:'CASHIN_RESPONSE_INVALID'},row)
  const original=await env.KYC_BUCKET.get(key)
  const originalRow=original&&await original.json()
  if(originalRow?.provider_id)return liveJson(publicSale(originalRow))
  if(!original)return liveError('RETRY_SAME_REFERENCE',503)
  row={...row,...normalized,...(normalized.status==='paid'?{confirmation_source:'provider_response'}:{})}
  const stored=await putLedgerOrder(env.KYC_BUCKET,key,row,{onlyIf:{etagMatches:original.etag}})
  if(!stored){
    const concurrent=await readObject(env.KYC_BUCKET,key)
    return concurrent?.provider_id?liveJson(publicSale(concurrent)):liveError('RETRY_SAME_REFERENCE',503)
  }
  const mirror=Promise.allSettled([radarSale(env,session.id,row),cxEvent(env,session.id,row),mirrorPixRecord(env,session.id,row),sendSalePush(env,session.id,row)])
  if(context?.waitUntil)context.waitUntil(mirror)
  else await mirror
  return liveJson(publicSale(row),201)
}

async function reconcileSale(env,entry,now,context){
  const row=entry.row
  if(reservedPaymentRoute(row)!=='pixup')return reconcileAlternateRoute(env,entry,now,context)
  if(row.status!=='pending'||now-(row.last_checked??0)<invoiceCheckInterval)return
  const bucket=env.KYC_BUCKET
  const checked={...row,last_checked:now}
  const claim=await putLedgerOrder(bucket,entry.key,checked,{onlyIf:{etagMatches:entry.etag}})
  if(!claim){
    entry.row=await readObject(bucket,entry.key)??row
    return
  }
  const response=await pixup(env,'/v2/account/transactions/list',{
    currency:'BRL',transaction_id:row.provider_id,external_id:row.external_id,page_size:5
  },fetch,true,6500)
  const upstream=response.items?.find(item=>item.transaction_id===row.provider_id&&item.external_id===row.external_id&&item.currency==='BRL'&&liveCents(item.amount)===row.amount_cents)
  const status={confirmed:'paid',cancelled:'cancelled',failed:'failed'}[upstream?.status]
  if(!status){
    entry.row=await readObject(bucket,entry.key)??checked
    return
  }
  const saved={...checked,status,...(status==='paid'?{confirmation_source:'provider_query'}:{}),approved_at:status==='paid'?upstream.confirmed_at||new Date().toISOString():null,
    fee_cents:liveCents(upstream.fee_amount)??row.fee_cents}
  if(!await putLedgerOrder(bucket,entry.key,saved,{onlyIf:{etagMatches:claim.etag}})){
    entry.row=await readObject(bucket,entry.key)??row
    return
  }
  entry.row=saved
  const merchant=entry.key.split('/')[1]
  const mirror=Promise.allSettled([cxEvent(env,merchant,saved),radarSale(env,merchant,saved),mirrorPixRecord(env,merchant,saved),sendSalePush(env,merchant,saved)])
  if(context?.waitUntil)context.waitUntil(mirror)
  else await mirror
}

async function recoverReservedSale(env,entry,merchant,now,context){
  if(reservedPaymentRoute(entry.row)!=='pixup')return reconcileAlternateRoute(env,entry,now,context)
  if(now-(entry.row.last_checked??0)<12000||now-(entry.row.submit_started??0)<12000)return
  const bucket=env.KYC_BUCKET
  const claimed={...entry.row,last_checked:now}
  const claim=await putLedgerOrder(bucket,entry.key,claimed,{onlyIf:{etagMatches:entry.etag}})
  if(!claim)return
  const external=await sha(merchant+'|'+entry.row.id)
  const recovered=await lookupCashinReference(env,external,entry.row.amount_cents)
  if(!recovered)return
  const saved={...claimed,...recovered,...(recovered.status==='paid'?{confirmation_source:'provider_query'}:{})}
  if(await putLedgerOrder(bucket,entry.key,saved,{onlyIf:{etagMatches:claim.etag}})){
    entry.row=saved
    const effects=Promise.allSettled([cxEvent(env,merchant,saved),radarSale(env,merchant,saved),mirrorPixRecord(env,merchant,saved),sendSalePush(env,merchant,saved)])
    if(context?.waitUntil)context.waitUntil(effects)
    else await effects
  }
}

async function merchantChargeStatus(env,id,session,context){
  if(!/^\d{13}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id??''))return liveError('NOT_FOUND',404)
  const key=orderKey(session.id,id)
  const object=await env.KYC_BUCKET.get(key)
  if(!object)return liveError('NOT_FOUND',404)
  const entry={key,etag:object.etag,row:await object.json()}
  const now=Date.now()
  if(['creating','pending'].includes(entry.row.status)&&now-(entry.row.last_checked??0)>=invoiceCheckInterval&&(reservedPaymentRoute(entry.row)!=='pixup'||await pixupIsConfigured(env))){
    try{
      if(entry.row.status==='creating')await recoverReservedSale(env,entry,session.id,now)
      else await reconcileSale(env,entry,now,context)
    }catch{
      entry.row=await readObject(env.KYC_BUCKET,key)??entry.row
    }
  }
  return liveJson(publicSale(entry.row))
}

function isOpenCharge(row){
  return row.status==='pending'&&(!row.expires_at||Date.parse(row.expires_at)>Date.now())
}

export async function gatewayOperations(request,env,context){
  const bucket=env.KYC_BUCKET
  const resolveDestination=adminWithdrawalDestination(env)
  const query=new URL(request.url).searchParams
  const type=query.get('type')??'charges'
  const status=query.get('status')??'pending'
  const cursor=query.get('cursor')||undefined
  if(!['charges','withdrawals'].includes(type)||!['pending','all'].includes(status)||cursor?.length>2048){
    return liveError('INVALID_FILTERS',400)
  }
  const charges=type==='charges'
  const prefix=charges?'pix-orders/':'pix-withdrawals/'
  const page=await bucket.list({prefix,cursor,limit:charges?36:query.get('desk')==='1'?24:6})
  const records=await Promise.all(page.objects.map(async({key})=>({key,value:await readObject(bucket,key)})))
  const rows=[]
  const reconcile=[]
  const counts={pending:0,review:0,confirmed:0,closed:0,...(!charges?{manual_approved:0}:{})}
  let pendingCents=0
  for(const {key,value} of records){
    if(!value)continue
    const merchant=key.slice(prefix.length).split('/')[0]
    const entries=charges?[value]:value.filter(row=>!row.kind)
    if(!charges&&query.get('desk')==='1'&&entries.some(row=>withdrawalPending(row)&&row.execution!=='desktop'&&row.status!=='awaiting_approval'&&Date.now()-(row.last_checked??Date.parse(row.created_at))>=30000))reconcile.push({merchant,entries})
    for(const row of entries){
      let state=row.status
      if(charges&&state==='pending'&&!isOpenCharge(row))state='expired'
      const group=['pending','awaiting_approval'].includes(state)?'pending':['creating','submitting','checking'].includes(state)?'review':
        ['paid','confirmed'].includes(state)?'confirmed':!charges&&state==='manual_approved'?'manual_approved':'closed'
      counts[group]++
      const open=group==='pending'||group==='review'
      if(open)pendingCents+=row.amount_cents
      if(status==='pending'&&!open)continue
      rows.push({id:row.id,merchant,amount_cents:row.amount_cents,status:state,
        reference:charges?row.reference??row.description:null,created_at:row.created_at,
        description:row.description,provider_id:row.provider_id,external_id:row.external_id,...(charges?{payment_route:orderPaymentRoute(row)}:{}),
        confirmed_at:row.approved_at??row.confirmed_at,reviewed_at:row.reviewed_at,review_mode:row.review_mode??null,rejection_reason:row.rejection_reason??null,
        ...(charges?{fee_cents:publicSale(row).fee_cents,net_cents:publicSale(row).commission_cents,split:publicSplit(row.split)}:{}),
        ...(!charges?{fee_cents:row.fee_cents??0,net_cents:row.net_cents??row.amount_cents,execution:row.execution??'server',desktop_claim:row.desktop_claim??null,desktop_worker:row.desktop_worker===true,diagnostic:row.diagnostic??null,auto_desktop:deskPolicy(value)?.execution==='desktop'&&deskAutoEligible(value,row,deskPolicy(value)?.id),...await resolveDestination(merchant,row)}:{})})
    }
  }
  if(context?.waitUntil&&reconcile.length)context.waitUntil(Promise.allSettled(reconcile.slice(0,5).map(({merchant,entries})=>reconcileWithdrawal(env,merchant,entries))))
  rows.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))
  const accounts=new Map(await Promise.all([...new Set(rows.map(row=>row.merchant))].map(async id=>{
    const account=await readObject(bucket,'accounts/'+id)
    return [id,account??null]
  })))
  return liveJson({items:rows.map(row=>({...row,merchant_name:accounts.get(row.merchant)?.name,merchant_email:accounts.get(row.merchant)?.email})),
    counts,pending_cents:pendingCents,next_cursor:page.truncated?page.cursor:null})
}

// The R2 listing supplies a version for each key. Reuse decoded rows only
// when that version still matches, including immediately after a payment.
const ledgerRows=new WeakMap()
async function listedLedgerRow(bucket,{key,etag},useCache=true){
  const scope=bucket.cacheIdentity??bucket
  let cache=ledgerRows.get(scope)
  if(!cache){cache=new Map();ledgerRows.set(scope,cache)}
  const cached=useCache&&etag?cache.get(key):null
  if(cached&&cached.etag===etag)return cached
  const object=await bucket.get(key)
  if(!object)return null
  const entry={key,etag:object.etag,row:await object.json()}
  if(object.etag){
    cache.delete(key)
    cache.set(key,entry)
    if(cache.size>2048)cache.delete(cache.keys().next().value)
  }
  return entry
}

// Read only Pix ledger, using current listing metadata and legacy row fallback.
async function routeLedger(bucket,days){
 const records=[],cutoff=Date.now()-(days+1)*86400000
 let cursor,partial=false
 for(let pageNo=0;pageNo<100;pageNo++){
  const page=await bucket.list({prefix:'pix-orders/',limit:1000,cursor,include:['customMetadata']})
  const unread=[]
  for(const item of page.objects){
   try{
    const meta=item.customMetadata,f=JSON.parse(meta.financeV1),stamp=Date.parse(f.created_at)
    if(!Number.isFinite(stamp))throw Error()
    if(stamp<cutoff)continue
    if(!meta.providerV1){unread.push(item);continue}
    const [provider_id]=JSON.parse(meta.providerV1)
    if(!provider_id)throw Error()
    records.push({row:{...f,provider_id,payment_route:meta.routeV1}})
   }catch{unread.push(item)}
  }
  for(let offset=0;offset<unread.length;offset+=32){
   const entries=await Promise.all(unread.slice(offset,offset+32).map(meta=>listedLedgerRow(bucket,meta)))
   for(const entry of entries){if(!entry)partial=true;else records.push({row:entry.row})}
  }
  if(!page.truncated)break
  cursor=page.cursor
  if(pageNo===99||!cursor){partial=true;break}
 }
 return {records,partial}
}
export async function adminPaymentRoutes(request,bucket,context,env){
 const days=Number(new URL(request.url).searchParams.get('days')||30)
 if(![7,30,90].includes(days))return liveError('INVALID_FILTERS',400)
 const build=async()=>{
  const {records,partial}=await routeLedger(bucket,days)
  return calculateRouteStats(records,[],days,Date.now(),partial)
 }
 // Keep route settings current; cache only the expensive historical statistics.
 const populationTask=async()=>{
  if(!context?.waitUntil)return listRouteSellers(bucket)
  const key='panel-snapshots/admin-routes/directory-v1'
  const revision=(await bucket.head('admin-revisions/merchant'))?.etag??null
  return panelSnapshot(bucket,key,10000,context,async()=>({...await listRouteSellers(bucket),revision}),false,{
   revision,
   async read(){
    const snapshot=await readObject(bucket,key).catch(()=>null)
    return snapshot?.data?.revision===revision&&!snapshot?.data?.partial?snapshot:null
   },
   async write(){}
  })
 }
 const [stats,population]=await Promise.all([
  context?.waitUntil?panelSnapshot(bucket,'panel-snapshots/admin-routes/v2/'+days,15000,context,build):build(),
  populationTask()
 ])
 const routes=await Promise.all(Object.values(PAYMENT_ROUTES).map(async definition=>{
  const r=stats.routes.find(r=>r.id===definition.id)??calculateRouteStats([],[],days).routes.find(r=>r.id===definition.id)
  const config=await routePublicConfig(env,r.id)
  return {...r,enabled:config.enabled,config,assigned:population.sellers.filter(s=>s.active_route===r.id).length,planned:population.sellers.filter(s=>s.planned_route===r.id).length}
 }))
 return liveJson({...stats,routes,sellers:population.sellers,partial:stats.partial||population.partial})
}
const adminLedgerCache=new WeakMap()
const adminOrderIndexKey='panel-finance-index/admin-v2'
function compactAdminOrder(row){
  const {id,provider_id,external_id,payment_route,reference,description,status,amount_cents,fee_cents,gateway_fee_cents,
    gateway_rate_bps,split,created_at,approved_at,expires_at}=row
  return {id,provider_id,external_id,payment_route,reference,description,status,amount_cents,fee_cents,gateway_fee_cents,
    gateway_rate_bps,split,created_at,approved_at,expires_at}
}
function adminLedger(bucket,fresh=false){
  const scope=bucket.cacheIdentity??bucket
  const cached=adminLedgerCache.get(scope)
  if(!fresh&&cached&&cached.until>Date.now())return cached.task
  const task=(async()=>{
    const records=[]
    let partial=false
    const oldIndex=await readObject(bucket,adminOrderIndexKey).catch(()=>null)
    const index=Object.create(null)
    let changed=false
    for(const prefix of ['pix-orders/','pix-withdrawals/']){
      let cursor
      const cashout=prefix==='pix-withdrawals/'
      for(let batch=0;batch<100;batch++){
        const page=await bucket.list({prefix,cursor,limit:1000})
        const unread=[]
        for(const meta of page.objects){
          const prior=!cashout&&oldIndex?.entries?.[meta.key]
          if(meta.etag&&prior?.etag===meta.etag){
            const merchant=meta.key.slice(prefix.length).split('/')[0]
            records.push({merchant,cashout:false,row:prior.row})
            index[meta.key]=prior
          }else unread.push(meta)
        }
        for(let offset=0;offset<unread.length;offset+=24){
          const entries=await Promise.all(unread.slice(offset,offset+24).map(meta=>listedLedgerRow(bucket,meta)))
          for(const entry of entries){
            if(!entry){partial=true;continue}
            const merchant=entry.key.slice(prefix.length).split('/')[0]
            if(cashout){
              for(const row of entry.row)records.push({merchant,cashout:true,row})
            }else{
              const row=compactAdminOrder(entry.row)
              records.push({merchant,cashout:false,row})
              if(entry.etag){index[entry.key]={etag:entry.etag,row};changed=true}
            }
          }
        }
        if(!page.truncated)break
        cursor=page.cursor
        if(batch===99||!cursor){partial=true;break}
      }
    }
    if(changed||Object.keys(oldIndex?.entries??{}).length!==Object.keys(index).length)
      await bucket.put(adminOrderIndexKey,JSON.stringify({entries:partial?{...oldIndex?.entries,...index}:index})).catch(()=>{})
    return {records,partial}
  })()
  // Fresh treasury reads must never populate a shared display cache while a
  // financial operation is in flight. Cache is strictly for display.
  if(!fresh){
    adminLedgerCache.set(scope,{task,until:Date.now()+8000})
    const clear=()=>{if(adminLedgerCache.get(scope)?.task===task)adminLedgerCache.delete(scope)}
    task.then(result=>{if(result.partial)clear()},clear)
  }
  return task
}

const ledgerIdentifier=value=>{
 const s=String(value??'').trim()
 return /^[a-f0-9-]{16,128}$/i.test(s)?s.toLowerCase():s
}
function providerDirection(value){
 const raw=String(value??'').trim().toLowerCase()
 return ({cash_in:'cashin',cash_out:'cashout','cash-in':'cashin','cash-out':'cashout'})[raw]||raw
}
async function operationMirrorKeys(env,wanted){
 const url=fuegoMigrationTarget(env),secret=env.FUEGO_MIGRATION_KEY
 if(!url)return null
 try{
  const reply=await fetch(url.replace(/fuego-stage$/,'fuego-transaction-lookup'),{method:'POST',redirect:'error',
   headers:{'Content-Type':'application/json','X-Fuego-Migration':secret},
   body:JSON.stringify({ids:[...wanted]}),signal:AbortSignal.timeout(6500)})
  if(!reply.ok)return null
  const result=await reply.json()
  return Array.isArray(result.keys)&&result.keys.length<=400?result.keys.filter(key=>/^pix-orders\/[a-f0-9]{64}\/[^/]+$/.test(key)):null
 }catch{return null}
}
export async function attributeProviderItems(env,items){
 const bucket=env.KYC_BUCKET,resolveDestination=adminWithdrawalDestination(env)
 if(!items.length)return false
 const wanted=new Set(items.flatMap(item=>[item.id,item.reference].map(ledgerIdentifier)).filter(Boolean))
 const candidates=[],visited=new Set()
 let partial=false
 const started=Date.now()
 async function add(key,row,cashout){
  const merchant=key.split('/')[1]
  if(!/^[a-f0-9]{64}$/.test(merchant)||!row||!cashout&&reservedPaymentRoute(row)!=='pixup')return
  const id=ledgerIdentifier(row.provider_id)
  const ref=ledgerIdentifier(row.external_id)||(!cashout&&row.id?await sha(merchant+'|'+row.id):'')
  const identity=key+'|'+row.id
  if(!visited.has(identity)&&(wanted.has(id)||wanted.has(ref))){
   visited.add(identity);candidates.push({merchant,row,cashout,id,ref})
  }
 }
 // The mirrored index only suggests keys; seller, values and identifiers are
 // always verified in the current authoritative R2 ledger.
 const keys=await operationMirrorKeys(env,wanted)
 if(keys){
  for(let i=0;i<keys.length;i+=20){
   await Promise.all([...new Set(keys.slice(i,i+20))].map(async key=>{
    try{const row=await readObject(bucket,key);if(row)await add(key,row,false)}
    catch{partial=true}
   }))
  }
 }
 const cashin=items.filter(item=>!item.type||providerDirection(item.type)==='cashin')
 const cashout=items.some(item=>!item.type||providerDirection(item.type)==='cashout')
 // An exact canonical reference identifies a single order; avoid reading every
 // legacy order again when the mirror has already found its current record.
 const missing=cashin.filter(item=>{
  const id=ledgerIdentifier(item.id),ref=ledgerIdentifier(item.reference)
  return !candidates.some(c=>!c.cashout&&id&&ref&&c.id===id&&c.ref===ref)
 })
 const needCashin=missing.length>0
 const missingIDs=new Set(missing.flatMap(item=>[item.id,item.reference].map(ledgerIdentifier)).filter(Boolean))
 const missingRefs=new Set(missing.map(item=>ledgerIdentifier(item.reference)).filter(ref=>/^[a-f0-9]{64}$/.test(ref)))
 const needsLegacyBodies=missing.some(item=>!missingRefs.has(ledgerIdentifier(item.reference)))
 let legacyReads=0
 for(const prefix of [...(needCashin?['pix-orders/']:[]),...(cashout?['pix-withdrawals/']:[])]){
  const isOut=prefix==='pix-withdrawals/'
  let cursor
  do{
   if(Date.now()-started>16000){partial=true;break}
   let page
   try{page=await bucket.list({prefix,cursor,limit:1000,include:['customMetadata']})}
   catch{partial=true;break}
   for(let i=0;i<page.objects.length;i+=32){
    if(Date.now()-started>16000){partial=true;break}
    await Promise.all(page.objects.slice(i,i+32).map(async meta=>{
     try{
      if(!isOut){
       const ids=meta.customMetadata?.providerV1
       if(ids){if(!JSON.parse(ids).some(value=>missingIDs.has(ledgerIdentifier(value))))return}
       else{
        const [,owner,sale]=meta.key.split('/')
        // Old orders share a deterministic external ID, derived from their
        // immutable key. No expensive body read for unrelated legacy orders.
        if(!missingRefs.has(await sha(owner+'|'+sale))){
         if(!needsLegacyBodies)return
         if(++legacyReads>256){partial=true;return}
        }
       }
      }
      const value=(await listedLedgerRow(bucket,meta))?.row
      if(!value){partial=true;return}
      for(const row of isOut?value:[value])await add(meta.key,row,isOut)
     }catch{partial=true}
    }))
   }
   if(!page.truncated)break
   if(!page.cursor||page.cursor===cursor){partial=true;break}
   cursor=page.cursor
  }while(cursor)
 }
 const byIdentifier=new Map()
 for(const candidate of candidates){
  for(const key of new Set([candidate.id,candidate.ref].filter(Boolean))){
   if(!byIdentifier.has(key))byIdentifier.set(key,[])
   byIdentifier.get(key).push(candidate)
  }
 }
 const owners=[...new Set(candidates.map(c=>c.merchant))]
 const accounts=new Map()
 for(let i=0;i<owners.length;i+=12){
  await Promise.all(owners.slice(i,i+12).map(async owner=>{
   try{accounts.set(owner,await readObject(bucket,'accounts/'+owner))}
   catch{partial=true}
  }))
 }
 for(const item of items){
  for(const field of ['merchant_name','merchant_email','merchant_id','local_reference','local_sale_id','destination','destination_complete','net_cents','split'])delete item[field]
  const id=ledgerIdentifier(item.id),ref=ledgerIdentifier(item.reference)
  item.type=providerDirection(item.type)
  if(item.type&&!['cashin','cashout'].includes(item.type)){item.link='other';continue}
  if(!id&&!ref){item.link='missing';continue}
  const hits=[...new Set([...(byIdentifier.get(id)??[]),...(byIdentifier.get(ref)??[])])]
  if(!hits.length){item.link=partial?'partial':'unknown';continue}
  if(hits.length!==1){item.link='conflict';continue}
  const {merchant,row,cashout,id:pid,ref:external}=hits[0]
  const direction=cashout?'cashout':'cashin'
  const amount=cashout?(row.net_cents??row.amount_cents):row.amount_cents
  const pair=!!(id&&ref&&pid&&external)
  if((id&&pid&&id!==pid)||(ref&&external&&ref!==external)||(item.type&&item.type!==direction)||
     (item.currency&&item.currency!=='BRL')||liveCents(item.amount)!==amount){item.link='conflict';continue}
  if(!pair&&(partial||!item.type||item.currency!=='BRL'||(!(id&&pid)&&!(/^[a-f0-9]{64}$/.test(ref)&&ref===await sha((cashout?'cashout|':'')+merchant+'|'+row.id))))){
   item.link=partial?'partial':'missing';continue
  }
  if(!accounts.has(merchant)){item.link='partial';continue}
  const account=accounts.get(merchant)
  if(!account){item.link='account';continue}
  Object.assign(item,{
   type:direction,link:pair?'pair':id&&pid?'provider':'external',
   merchant_name:account.name,merchant_email:account.email,merchant_id:merchant,
   ...(cashout?await resolveDestination(merchant,row).catch(()=>({destination_complete:false})):{destination:account.email}),
   local_reference:row.reference??row.id,
   ...(!cashout?{local_sale_id:row.id}:{}),
   net_cents:cashout?amount:publicSale(row).commission_cents,
   split:cashout?[]:publicSplit(row.split)
  })
 }
 return partial
}
export async function merchantRevision(bucket,id){
  const [wallet,orders]=await Promise.all([
    bucket.head('pix-withdrawals/'+id),bucket.head('merchant-revisions/'+id)
  ])
  return JSON.stringify([wallet?.etag??null,orders?.etag??null])
}
// Reuse a recent, account-scoped dashboard or wallet projection. Only matching
// ledger revisions qualify; a wallet adjustment invalidates both read models.
function matchingMerchantSnapshot(record,id,revision,age=Infinity){
  return record?.data?.account_id===id&&record.data.revision===revision&&Number.isSafeInteger(record.data.financials?.balance_cents)&&
    Number.isSafeInteger(record.generated_at)&&record.generated_at<=Date.now()&&
    Date.now()-record.generated_at<=age
}
export async function merchantListPreview(bucket,id,context,fresh=false){
  const key='panel-snapshots/admin-wallet/v2/'+id
  const revision=await merchantRevision(bucket,id)
  return panelSnapshot(bucket,key,30000,context,async()=>({
    ...await readMerchantListPreview(bucket,id),revision
  }),fresh,{
    revision,
    async read(){
      const cached=await readObject(bucket,key).catch(()=>null)
      if(cached?.data?.revision===revision&&Number.isSafeInteger(cached.data.available_cents))return cached
      const dashboard=await readObject(bucket,'panel-snapshots/merchant/v3/'+id).catch(()=>null)
      if(!matchingMerchantSnapshot(dashboard,id,revision,30000))return null
      const f=dashboard.data.financials
      if(!f||![f.balance_cents,f.available_cents,f.order_count,f.paid_count,f.pending_count].every(Number.isSafeInteger))return null
      return {generated_at:dashboard.generated_at,data:{balance:f.balance_cents,available_cents:f.available_cents,
        count:f.order_count,approved:f.paid_count,pending:f.pending_count,revision}}
    },
    async write(){}
  })
}

async function readMerchantListPreview(bucket,id){
  const prefix='pix-orders/'+id+'/'
  const [part,state]=await Promise.all([bucket.list({prefix,limit:1000,include:['customMetadata']}),withdrawalState(bucket,id)])
  const funds=await merchantFinancials(bucket,prefix,part,{projection:true,walletRows:state.rows})
  const balance=funds.net_cents+(funds.review_adjustment_cents??0)+(funds.transfer_received_cents??0)+balanceAdjustment(state.rows)-withdrawalDebit(state.rows)
  return {balance,available_cents:Math.max(0,balance),
    count:funds.order_count,approved:funds.paid_count,pending:funds.pending_count}
}

const adminReportDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
export async function adminMerchantReport(request,bucket){
  const query=new URL(request.url).searchParams
  const today=adminReportDay.format(new Date())
  const from=query.get('from')||adminReportDay.format(new Date(Date.now()-29*86400000))
  const to=query.get('to')||today
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return liveError('INVALID_FILTERS',400)
  const {records,partial}=await adminLedger(bucket)
  const summary=new Map()
  const totals={approved:0,pending:0,closed:0,gross:0,fees:0,net:0,split_sent:0,split_received:0,withdrawals:0,withdrawal_fees:0,adjustments:0,transfer_sent:0,transfer_received:0}
  let incomplete=partial
  const group=id=>{
    if(!summary.has(id))summary.set(id,{...totals,merchant_id:id})
    return summary.get(id)
  }
  const add=(id,field,value)=>{
    if(!Number.isSafeInteger(value)){incomplete=true;return}
    group(id)[field]+=value
  }
  for(const {merchant,cashout,row} of records){
    const stamp=Date.parse(row.created_at)
    if(!Number.isFinite(stamp)){incomplete=true;continue}
    const day=adminReportDay.format(stamp)
    if(day<from||day>to)continue
    if(cashout){
      if(row.kind==='internal_transfer'){
        if(!validInternalTransfer(row,merchant)){incomplete=true;continue}
        add(merchant,'transfer_sent',row.amount_cents)
        add(row.recipient,'transfer_received',row.amount_cents)
      }else if(['manual_deposit','adjustment'].includes(row.kind))add(merchant,'adjustments',row.delta_cents)
      else if(!row.kind&&row.status==='confirmed'){
        add(merchant,'withdrawals',row.net_cents??row.amount_cents)
        add(merchant,'withdrawal_fees',row.fee_cents??0)
      }
      continue
    }
    if(row.status!=='paid'){
      add(merchant,isOpenCharge(row)?'pending':'closed',1)
      continue
    }
    const sale=publicSale(row)
    add(merchant,'approved',1)
    add(merchant,'gross',row.amount_cents)
    add(merchant,'fees',sale.fee_cents)
    add(merchant,'net',sale.commission_cents)
    add(merchant,'split_sent',splitTotal(row.split))
    for(const item of row.split??[])if(item.recipient)add(item.recipient,'split_received',item.amount_cents)
  }
  const names=await Promise.all([...summary.values()].map(async row=>{
    const account=await readObject(bucket,'accounts/'+row.merchant_id)
    for(const key of Object.keys(totals))totals[key]+=row[key]
    return {...row,name:account?.name,email:account?.email}
  }))
  return liveJson({from,to,partial:incomplete,totals,items:names.sort((a,b)=>b.gross-a.gross)})
}

// Reconcile the BRL float against merchant liabilities across the entire ledger.
function checkOrders(records){
 const seen=new Set()
 const report={approved:0,open:0,open_cents:0,duplicates:0,incomplete:0}
 for(const {cashout,row} of records){
  if(cashout)continue
  if(row.status==='pending'&&isOpenCharge(row)){
   report.open++
   report.open_cents+=row.amount_cents
  }
  if(row.status!=='paid')continue
  report.approved++
  if(!row.provider_id||!Number.isFinite(Date.parse(row.approved_at))||!Number.isSafeInteger(row.amount_cents)||row.amount_cents<=0)report.incomplete++
  if(row.provider_id){
   const identity=(row.payment_route??'pixup')+'|'+row.provider_id
   if(seen.has(identity))report.duplicates++
   seen.add(identity)
  }
 }
 return report
}

// Aggregate the authoritative internal ledger once. Signed balances are kept
// for comparison; the displayed available total uses the existing wallet rule.
const blankFinance=()=>Object.fromEntries(shadowFinanceFields.map(key=>[key,0]))
function summarizeTreasuryLedger(ledger){
 const wallets=new Map(), get=id=>{
   if(!wallets.has(id))wallets.set(id,blankFinance())
   return wallets.get(id)
 }
 let partial=ledger.partial, splitCount=0, manualApproved=0, manualApprovedCount=0
 const reviewRows=new Map()
 for(const {merchant,cashout,row} of ledger.records)if(cashout&&row.kind==='sale_review'){if(!reviewRows.has(merchant))reviewRows.set(merchant,[]);reviewRows.get(merchant).push(row)}
 const reviews=new Map([...reviewRows].map(([merchant,rows])=>[merchant,financialReviews(rows)]))
 for(const {merchant,cashout,row} of ledger.records){
   if(!cashout){
     const delta=saleReviewDelta(row,reviews.get(merchant)?.get(row.id))
     if(delta)get(merchant).adjustments+=delta
     if(row.status!=='paid')continue
     const target=get(merchant),sale=publicSale(row),split=row.split??[]
     if(!Number.isSafeInteger(row.amount_cents)||row.amount_cents<=0||!Number.isSafeInteger(sale.fee_cents)||sale.fee_cents<0||
        !Number.isSafeInteger(sale.commission_cents)||sale.fee_cents+splitTotal(split)>row.amount_cents){partial=true;continue}
     target.paid++
     target.gross+=row.amount_cents
     target.fee+=sale.fee_cents
     target.commission+=sale.commission_cents
     target.sent+=splitTotal(split)
     const recipients=new Set()
     for(const item of split){
       splitCount++
       if(!/^[a-f0-9]{64}$/.test(item.recipient??'')||item.recipient===merchant||recipients.has(item.recipient)||!Number.isSafeInteger(item.amount_cents)||item.amount_cents<=0){partial=true;continue}
       recipients.add(item.recipient)
       get(item.recipient).received+=item.amount_cents
     }
   }else{
     if(['sale_review','desk_auto_policy_v1'].includes(row.kind))continue
     const target=get(merchant)
     if(row.kind==='internal_transfer'){
       if(!validInternalTransfer(row,merchant)){partial=true;continue}
       target.adjustments-=row.amount_cents
       get(row.recipient).adjustments+=row.amount_cents
     }else if(['adjustment','manual_deposit'].includes(row.kind)){
       if(Number.isSafeInteger(row.delta_cents))target.adjustments+=row.delta_cents
       else partial=true
     }else if(withdrawalPending(row)||withdrawalManualApproved(row)||!row.kind&&row.status==='confirmed'){
       if(!Number.isSafeInteger(row.amount_cents)||row.amount_cents<=0){partial=true;continue}
       if(withdrawalPending(row)){target.reserved+=row.amount_cents;target.open_withdrawals++}
       else if(withdrawalManualApproved(row)){target.reserved+=row.amount_cents;manualApproved+=row.amount_cents;manualApprovedCount++}
       else{
         target.withdrawn+=row.amount_cents;target.confirmed_withdrawals++
         if(!Number.isSafeInteger(row.fee_cents)||!Number.isSafeInteger(row.net_cents)||row.fee_cents<0||row.net_cents<0||row.net_cents+row.fee_cents!==row.amount_cents)partial=true
         else target.withdrawal_fee+=row.fee_cents
       }
     }else if(row.kind||!['failed','rejected'].includes(row.status))partial=true
   }
 }
 let available=0, reserve=0
 for(const target of wallets.values()){
   target.balance=target.commission+target.received+target.adjustments-target.reserved-target.withdrawn
   available+=Math.max(0,target.balance);reserve+=target.reserved
   if(!shadowFinanceFields.every(k=>Number.isSafeInteger(target[k])))partial=true
 }
 return {wallets,available,reserve,partial,splitCount,manualApproved,manualApprovedCount}
}
function compareTreasuryShadow(live,shadow){
 if(!shadow)return null
 const totals=rows=>{
   const sum=blankFinance()
   for(const row of rows)for(const key of shadowFinanceFields)sum[key]+=row[key]
   return sum
 }
 const remote=new Map(shadow.rows.map(row=>[row.merchant,row]))
 const mismatches=[]
 for(const id of new Set([...live.wallets.keys(),...remote.keys()])){
   const a=live.wallets.get(id)??blankFinance(),b=remote.get(id)??blankFinance()
   const fields=shadowFinanceFields.filter(key=>a[key]!==b[key])
   if(fields.length)mismatches.push({merchant_id:id,fields})
 }
 const invalid=shadow.invalid_objects+shadow.invalid_orders+shadow.invalid_wallet_rows
 const actual=totals(live.wallets.values()),mirror=totals(remote.values())
 const partial=live.partial||invalid>0
 return {checked_at:shadow.checked_at,objects:shadow.objects,invalid,partial,
   status:partial?'partial':mismatches.length||shadow.paid!==actual.paid||shadow.split_count!==live.splitCount?'different':'matched',
   mismatched_accounts:mismatches.length,live:actual,mirror,split_count:shadow.split_count}
}
export async function treasurySnapshot(env){
 const bucket=env.KYC_BUCKET
 const providerTask=pixup(env,'/v2/account/balance',undefined,fetch,true,8000).then(data=>{
   const brl=data.balances?.find(row=>row.currency==='BRL')
   return brl?{available:liveCents(brl.available),blocked:liveCents(brl.blocked),pending:liveCents(brl.pending)}:null
 }).catch(()=>null)
 const journalTask=fuegoJournalHealth(env).catch(()=>null)
 const shadowTask=fuegoFinanceShadow(env).catch(()=>null)
 const ledger=await adminLedger(bucket,true)
 const live=summarizeTreasuryLedger(ledger)
 const provider=await providerTask
 const difference=live.partial||provider?.available==null||ledger.records.some(r=>!r.cashout&&reservedPaymentRoute(r.row)!=='pixup'&&r.row.status==='paid')?null:provider.available-live.available-live.reserve
 const journal=await journalTask, shadow=compareTreasuryShadow(live,await shadowTask)
 if(shadow)shadow.journal_gap=journal?shadow.mirror.paid-journal.mirrored_paid:null
 return liveJson({checks:checkOrders(ledger.records),journal,
   shadow,available:live.available,reserve:live.reserve,manual_approved_cents:live.manualApproved,manual_approved_count:live.manualApprovedCount,provider,
   partial:live.partial,difference,updated_at:new Date().toISOString()})
}

async function merchantFinancials(bucket,prefix,part,{metricSince=Infinity,latest=null,useCache=true,projection=false,walletRows=[]}={}){
  const reviews=financialReviews(walletRows)
  const received=incomingSplitCredits(bucket,prefix.split('/')[1],projection)
  const transfers=incomingInternalTransfers(bucket,prefix.split('/')[1])
  transfers.catch(()=>{})
  received.catch(()=>{})
  // The persistent index is keyed by each order's ETag. A modified order is
  // always re-read, and deleted orders are excluded by the fresh listing.
  const indexKey='panel-finance-index/v1/'+prefix.split('/')[1]
  const oldIndex=projection?await readObject(bucket,indexKey).catch(()=>null):null
  const index=Object.create(null)
  let indexChanged=false
  const recentMeta=[]
  const recentKey='panel-finance-index/recent-v1/'+prefix.split('/')[1]
  const previousRecent=latest&&projection?readObject(bucket,recentKey).catch(()=>null):null
  function remember(meta,row){
    if(!latest)return
    recentMeta.push({key:meta.key,etag:meta.etag,created_at:row.created_at})
  }
  const totals={paid_cents:0,fee_cents:0,net_cents:0,review_adjustment_cents:0,pending_cents:0,pending_gross_cents:0,pending_count:0,paid_count:0,order_count:0,days:{}}
  const cutoff=Date.now()-181*86400000
  const dateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
  function include(row,sale=publicSale(row),key){
    totals.review_adjustment_cents+=saleReviewDelta({...row,commission_cents:sale.commission_cents},reviews.get(key?.split('/').at(-1)??row.id))
    totals.order_count++
    if(row.status==='pending'){
      if(isOpenCharge(row)){
        totals.pending_count++
        totals.pending_gross_cents+=row.amount_cents
        totals.pending_cents+=sale.commission_cents??0
      }
      return
    }
    if(row.status!=='paid')return
    const fee=sale.fee_cents??0
    totals.paid_cents+=row.amount_cents
    totals.fee_cents+=fee
    totals.net_cents+=sale.commission_cents??0
    totals.paid_count++
    const date=Date.parse(row.approved_at??row.created_at)
    if(date>=metricSince)totals.metric_count=(totals.metric_count??0)+1
    if(date>=cutoff){
      const day=dateFormatter.format(date)
      totals.days[day]=(totals.days[day]??0)+row.amount_cents
    }
  }
  for(;;){
    const unread=[]
    for(const meta of part.objects){
      if(!projection){unread.push(meta);continue}
      const saved=meta.customMetadata?.financeV1
      try{
        const prior=oldIndex?.entries?.[meta.key]
        const indexed=meta.etag&&prior?.etag===meta.etag?prior.row:null
        const row=saved?JSON.parse(saved):indexed
        if(!row?.status||!Number.isSafeInteger(row.amount_cents))throw Error('INVALID_PROJECTION')
        include(row,row,meta.key)
        remember(meta,row)
        if(!saved&&meta.etag)index[meta.key]=prior
      }catch{unread.push(meta)}
    }
    const batchSize=projection?24:96
    for(let offset=0;offset<unread.length;offset+=batchSize){
      const page=unread.slice(offset,offset+batchSize)
      const entries=await Promise.all(page.map(meta=>listedLedgerRow(bucket,meta,useCache)))
      for(const entry of entries){
        if(!entry)continue
        include(entry.row,publicSale(entry.row),entry.key)
        if(projection){
          remember(entry,entry.row)
          if(entry.etag){
            index[entry.key]={etag:entry.etag,row:financeProjection(entry.row)}
            indexChanged=true
          }
        }else if(latest)latest.push(entry)
      }
      if(latest&&!projection){
        latest.sort((a,b)=>String(b.row.created_at).localeCompare(String(a.row.created_at)))
        latest.splice(64)
      }
    }
    if(!part.truncated){
      if(projection){
        if(indexChanged||Object.keys(oldIndex?.entries??{}).length!==Object.keys(index).length){
          await bucket.put(indexKey,JSON.stringify({entries:index})).catch(()=>{})
        }
        if(latest){
          recentMeta.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))
          const selected=recentMeta.slice(0,64)
          const prior=new Map(((await previousRecent)?.entries??[]).map(entry=>[entry.key,entry]))
          let changed=prior.size!==selected.length
          for(let offset=0;offset<selected.length;offset+=24){
            const rows=await Promise.all(selected.slice(offset,offset+24).map(meta=>{
              const saved=prior.get(meta.key)
              if(meta.etag&&saved?.etag===meta.etag&&saved.row)return saved
              changed=true
              return listedLedgerRow(bucket,meta)
            }))
            latest.push(...rows.filter(Boolean))
          }
          if(changed)await bucket.put(recentKey,JSON.stringify({entries:latest})).catch(()=>{})
        }
      }
      const credits=await received
      totals.net_cents+=credits.total
      totals.split_received_cents=credits.total
      totals.transfer_received_cents=(await transfers).total
      if(latest)totals.transfer_received=(await transfers).recent
      if(latest)totals.split_received=credits.recent
      return totals
    }
    part=await bucket.list({prefix,cursor:part.cursor,limit:projection?1000:250,...(projection?{include:['customMetadata']}:{})})
  }
}

// Withdrawal authorization uses current ledger versions, never the dashboard
// snapshot. Each projection is written atomically with its order; legacy orders
// fall back to the original body (or an index entry with the exact listed ETag).
// This path only needs confirmed credits, not charts, pending totals or cache writes.
async function withdrawalFunds(bucket,merchant,walletRows=[]){
  const reviews=financialReviews(walletRows)
  const prefix='pix-orders/'+merchant+'/'
  const [first,oldIndex,received]=await Promise.all([
    bucket.list({prefix,limit:1000,include:['customMetadata']}),
    readObject(bucket,'panel-finance-index/v1/'+merchant).catch(()=>null),
    incomingSplitCredits(bucket,merchant,true,false)
  ])
  let total=received.total+(await incomingInternalTransfers(bucket,merchant)).total
  const validProjection=row=>row&&['creating','pending','paid','cancelled','failed'].includes(row.status)&&
    Number.isSafeInteger(row.amount_cents)&&row.amount_cents>0&&
    (row.commission_cents===null||Number.isSafeInteger(row.commission_cents)&&row.commission_cents>=0&&row.commission_cents<=row.amount_cents)
  function add(row,key){
    if(row.status==='paid')total+=row.commission_cents??0
    total+=saleReviewDelta(row,reviews.get(key.split('/').at(-1)))
  }
  let part=first
  for(;;){
    const unread=[]
    for(const meta of part.objects){
      let projection
      try{projection=JSON.parse(meta.customMetadata?.financeV1??'null')}catch{}
      const prior=oldIndex?.entries?.[meta.key]
      if(!validProjection(projection)&&meta.etag&&prior?.etag===meta.etag)projection=prior.row
      if(validProjection(projection))add(projection,meta.key)
      else unread.push(meta)
    }
    for(let start=0;start<unread.length;start+=32){
      const rows=await Promise.all(unread.slice(start,start+32).map(meta=>listedLedgerRow(bucket,meta,false)))
      for(const entry of rows){
        if(!entry)continue
        const row=financeProjection(entry.row)
        if(!validProjection(row))throw Error('WITHDRAWAL_LEDGER_INVALID')
        add(row,entry.key)
      }
    }
    if(!part.truncated)break
    part=await bucket.list({prefix,cursor:part.cursor,limit:1000,include:['customMetadata']})
  }
  if(!Number.isSafeInteger(total))throw Error('WITHDRAWAL_LEDGER_INVALID')
  return total
}

const withdrawalPath='/api/merchant/pix/withdrawals'
const withdrawalKey=id=>'pix-withdrawals/'+id
export const withdrawalPending=row=>!row.kind&&['awaiting_approval','submitting','pending','checking'].includes(row.status)
const withdrawalManualApproved=row=>!row.kind&&row.status==='manual_approved'
const withdrawalDebit=rows=>rows.reduce((total,row)=>total+(withdrawalPending(row)||withdrawalManualApproved(row)||!row.kind&&row.status==='confirmed'||row.kind==='internal_transfer'&&row.status==='confirmed'?row.amount_cents:0),0)
const withdrawalView=({id,status,amount_cents,fee_cents=0,net_cents=amount_cents,created_at,destination,rejection_reason,reviewed_at})=>({id,status,amount_cents,fee_cents,net_cents,created_at,destination,...(status==='manual_approved'?{review_mode:'manual',reviewed_at,execution:'manual_record'}:{}),...(rejection_reason?{rejection_reason}:{})})

async function withdrawalState(bucket,merchant){
  const key=withdrawalKey(merchant)
  const object=await bucket.get(key)
  return {key,rows:object?await object.json():[],condition:object?{etagMatches:object.etag}:{etagDoesNotMatch:'*'}}
}

const balanceAdjustment=rows=>rows.reduce((sum,row)=>sum+(['adjustment','manual_deposit'].includes(row.kind)?row.delta_cents:0),0)

function financialReviews(rows=[]){
 const map=new Map()
 for(const entry of rows)if(entry.kind==='sale_review'&&entry.financial_effect===true&&!map.has(entry.sale_id)){
  map.set(entry.sale_id,entry)
 }
 return map
}
function saleReviewDelta(row,review){
 if(!review||!['paid','pending'].includes(row.status))return 0
 const net=Object.hasOwn(row,'commission_cents')?row.commission_cents:publicSale(row).commission_cents
 if(!Number.isSafeInteger(net)||net<0||net>row.amount_cents)return 0
 if(review.status==='pending'&&row.status==='paid')return -net
 if(review.status==='paid'&&row.status==='pending')return net
 return 0
}
const validReviewSaleId=id=>typeof id==='string'&&/^\d{13}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)

export async function merchantSaleReview(request,bucket,id){
  const sale=new URL(request.url).searchParams.get('sale_id')
  if(!validReviewSaleId(sale))return liveError('INVALID_FINANCE_ACTION',400)
  const [exists,state]=await Promise.all([readObject(bucket,orderKey(id,sale)),withdrawalState(bucket,id)])
  if(!exists)return liveError('SALE_NOT_FOUND',404)
  const review=financialReviews(state.rows).get(sale)??state.rows.find(row=>row.kind==='sale_review'&&row.sale_id===sale)
  return liveJson({status:review?.status??'clear',reason:review?.reason??'',updated_at:review?.created_at??null,provider_status:exists.status,net_cents:publicSale(exists).commission_cents,financial_effect:review?.financial_effect===true,delta_cents:saleReviewDelta(exists,review?.financial_effect===true?review:null),eligible:!!exists.provider_id&&['paid','pending'].includes(exists.status)&&Number.isSafeInteger(publicSale(exists).commission_cents)})
}

// An explicit accounting review creates an audited advance or hold without
// rewriting the provider's payment status. Older reviews remain annotations.
async function saveMerchantSaleReview(bucket,id,data){
  const {operation_id,sale_id,status}=data
  const reason=typeof data.reason==='string'?data.reason.trim():''
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(operation_id??'')||
     !validReviewSaleId(sale_id)||!['pending','paid','clear'].includes(status)||!reason||reason.length>300)
    return liveError('INVALID_FINANCE_ACTION',400)
  const [exists,state]=await Promise.all([readObject(bucket,orderKey(id,sale_id)),withdrawalState(bucket,id)])
  if(!exists)return liveError('SALE_NOT_FOUND',404)
  const financial_effect=data.financial_effect===true
  const net=publicSale(exists).commission_cents
  if(financial_effect&&status!=='clear'&&(!exists.provider_id||!['paid','pending'].includes(exists.status)||!Number.isSafeInteger(net)||net<0))return liveError('SALE_REVIEW_NOT_ELIGIBLE',422)
  const entry={id:operation_id,kind:'sale_review',sale_id,status,reason,financial_effect,provider_status:exists.status,net_cents:net,review_delta_cents:saleReviewDelta(exists,financial_effect?{status}:null),created_at:new Date().toISOString()}
  const existing=state.rows.find(row=>row.id===operation_id)
  if(existing){
    const same=['kind','reason','sale_id','status'].every(key=>existing[key]===entry[key])&&(existing.financial_effect===true)===financial_effect
    return same?liveJson({updated:true}):liveError('REFERENCE_CONFLICT',409)
  }
  if(!await bucket.put(state.key,JSON.stringify([entry,...state.rows]),{onlyIf:state.condition}))
    return liveError('RETRY_SAME_REFERENCE',409)
  try{await writeAdminAudit(bucket,'merchant_sale_reviewed',id+' · '+sale_id+' · '+status+' · '+(financial_effect?'efeito financeiro':'anotação')+' · '+reason)}catch{}
  return liveJson({updated:true,financial_effect,delta_cents:saleReviewDelta(exists,financial_effect?entry:null)})
}

export async function merchantFinanceAdmin(request,env,id,context,uncached=false){
  const started=Date.now()
  const bucket=env.KYC_BUCKET
  if(request.method!=='GET'&&request.method!=='POST')return liveError('METHOD_NOT_ALLOWED',405)
  if(!uncached&&context?.waitUntil&&request.method==='GET'&&new URL(request.url).searchParams.get('summary')==='1'){
    const revision=await merchantRevision(bucket,id),key='panel-snapshots/admin-finance/v1/'+id
    const snapshot=await panelSnapshot(bucket,key,8000,context,async()=>{
      const result=await merchantFinanceAdmin(request,env,id,context,true)
      if(!result.ok)throw Error('ADMIN_FINANCE_READ_FAILED')
      return result.json()
    },false,{
      revision,
      async read(){
        const prior=await readObject(bucket,key).catch(()=>null)
        if(prior?.data?.revision===revision&&Number.isSafeInteger(prior?.data?.balance_cents))return prior
        const dashboard=await readObject(bucket,'panel-snapshots/merchant/v3/'+id).catch(()=>null)
        if(!matchingMerchantSnapshot(dashboard,id,revision,8000))return null
        const {financials:f,withdrawal_counts:counts}=dashboard.data
        if(!counts||!['pending','confirmed','manual_approved'].every(k=>Number.isSafeInteger(counts[k])&&counts[k]>=0))return null
        const fields=['paid_cents','fee_cents','net_cents','review_adjustment_cents','pending_cents','pending_gross_cents','pending_count','paid_count','order_count','split_received_cents','transfer_received_cents']
        if(!fields.every(k=>Number.isSafeInteger(f[k])))return null
        // Reuse the exact same revision and cents, never an older balance.
        const financials=Object.fromEntries(fields.map(k=>[k,f[k]]))
        financials.days=f.days
        return {generated_at:dashboard.generated_at,data:{revision,balance_cents:f.balance_cents,available_cents:Math.max(0,f.balance_cents),financials,withdrawal_counts:counts}}
      },
      async write(){}
    })
    return liveJson(snapshot)
  }
  const data=request.method==='POST'?hardenedJSON(await (await bounded(request,4096)).text()):null
  if(data?.action==='sale_review')return saveMerchantSaleReview(bucket,id,data)
  const prefix='pix-orders/'+id+'/'
  const revision=request.method==='GET'?await merchantRevision(bucket,id):null
  const summaryOnly=request.method==='GET'&&new URL(request.url).searchParams.get('summary')==='1'
  const historyCursor=request.method==='GET'&&!summaryOnly?new URL(request.url).searchParams.get('cursor'):null
  const historyPage=request.method==='GET'&&!summaryOnly?bucket.list({prefix,limit:32,cursor:historyCursor||undefined}):null
  historyPage?.catch(()=>{})
  const [state,part]=await Promise.all([withdrawalState(bucket,id),bucket.list({prefix,limit:1000,include:['customMetadata']})])
  const rows=state.rows
  let page,sales
  const jobs=[merchantFinancials(bucket,prefix,part,{useCache:request.method==='GET',projection:true,walletRows:rows})]
  if(request.method==='GET'&&!summaryOnly){
    if(context?.waitUntil)context.waitUntil(reconcileWithdrawal(env,id,rows).catch(()=>{}))
    page=await historyPage
    jobs.push((async()=>{
      const prior=await readObject(bucket,'panel-finance-index/recent-v1/'+id).catch(()=>null)
      const byKey=new Map((prior?.entries??[]).map(item=>[item.key,item]))
      return Promise.all(page.objects.map(async meta=>{
        const cached=byKey.get(meta.key)
        if(meta.etag&&cached?.etag===meta.etag&&cached.row)return cached.row
        return (await listedLedgerRow(bucket,meta))?.row
      }))
    })())
  }
  const [funds,pagedSales]=await Promise.all(jobs)
  const available=funds.net_cents+(funds.review_adjustment_cents??0)+(funds.transfer_received_cents??0)+balanceAdjustment(rows)-withdrawalDebit(rows)
  if(summaryOnly)return liveJson({revision,balance_cents:available,available_cents:Math.max(0,available),financials:funds,
    withdrawal_counts:{pending:rows.filter(withdrawalPending).length,confirmed:rows.filter(row=>!row.kind&&row.status==='confirmed').length,manual_approved:rows.filter(withdrawalManualApproved).length}})
  if(request.method==='GET'){
    sales=pagedSales
    const resolveDestination=adminWithdrawalDestination(env)
    return liveJson({revision,balance_cents:available,available_cents:Math.max(0,available),financials:funds,
      adjustment_cents:balanceAdjustment(rows)+(funds.review_adjustment_cents??0),
      withdrawal_counts:{pending:rows.filter(withdrawalPending).length,confirmed:rows.filter(row=>!row.kind&&row.status==='confirmed').length,manual_approved:rows.filter(withdrawalManualApproved).length},
      next_cursor:page.truncated?page.cursor:null,
      withdrawals:await Promise.all(rows.filter(row=>!row.kind).slice(0,20).map(async row=>({...withdrawalView(row),...await resolveDestination(id,row),
        external_id:row.external_id,provider_id:row.provider_id,provider_error:row.provider_error,
        diagnostic:row.diagnostic,reconcile_diagnostic:row.reconcile_diagnostic,last_checked:row.last_checked}))),
      history:state.rows.filter(row=>row.kind&&row.kind!==deskPolicyKind).slice(0,20),
      sales:sales.filter(Boolean).map(row=>({...publicSale(row),review:state.rows.find(log=>log.kind==='sale_review'&&log.sale_id===row.id)?.status??null}))
    })
  }
  if(request.method!=='POST')return liveError('METHOD_NOT_ALLOWED',405)
  const {operation_id,action}=data??{}
  const reason=typeof data?.reason==='string'?data.reason.trim():''
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(operation_id??'')||!reason||reason.length>300){
    return liveError('INVALID_FINANCE_ACTION',400)
  }
  const entry={id:operation_id,kind:action,reason,created_at:new Date().toISOString()}
  if(action==='adjustment'||action==='manual_deposit'){
    const delta=data.delta_cents
    if(!Number.isSafeInteger(delta)||!delta||Math.abs(delta)>100000000||action==='manual_deposit'&&delta<0)return liveError('INVALID_FINANCE_ACTION',400)
    entry.delta_cents=delta
    if(action==='adjustment'&&delta<0)entry.allow_negative=data.allow_negative===true
  }else return liveError('INVALID_FINANCE_ACTION',400)
  function confirmed(updatedRows){
    const balance=funds.net_cents+(funds.review_adjustment_cents??0)+(funds.transfer_received_cents??0)+balanceAdjustment(updatedRows)-withdrawalDebit(updatedRows)
    const finance={balance,available_cents:Math.max(0,balance),
      count:funds.order_count,approved:funds.paid_count,pending:funds.pending_count,generated_at:started}
    // Do not overwrite a newer snapshot if two operators are working on the same account.
    if(context?.waitUntil)context.waitUntil((async()=>{
      const key='panel-snapshots/admin-wallet/v2/'+id
      const old=await bucket.get(key)
      if(old&&(await old.json()).generated_at>=started)return
      await bucket.put(key,JSON.stringify({data:finance,generated_at:started}),{
        onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}})
    })().catch(()=>console.warn('admin_wallet_refresh_failed')))
    return liveJson({updated:true,finance,history:updatedRows.filter(row=>row.kind&&row.kind!==deskPolicyKind).slice(0,20)})
  }
  const existing=state.rows.find(row=>row.id===operation_id)
  if(existing){
    const same=['kind','reason','delta_cents','sale_id','status'].every(key=>existing[key]===entry[key])&&(existing.allow_negative===true)===(entry.allow_negative===true)
    return same?confirmed(state.rows):liveError('REFERENCE_CONFLICT',409)
  }
  if(!Number.isSafeInteger(available)||!Number.isSafeInteger(available+entry.delta_cents))return liveError('WALLET_LEDGER_INVALID',503)
  if(data.expected_balance!==undefined&&data.expected_balance!==available)return liveError('BALANCE_CHANGED',409)
  // An overdraft is possible only through an explicitly authorized admin debit.
  // Credits can reduce a deficit even when they do not clear it in one step.
  if(action==='adjustment'&&entry.delta_cents<0&&available+entry.delta_cents<0){
    if(entry.allow_negative!==true)return liveError('NEGATIVE_BALANCE_CONFIRMATION_REQUIRED',422)
    if(data.expected_balance!==available)return liveError('BALANCE_CHANGED',409)
  }
  // Values observed at the time of the adjustment, not reconstructed later.
  entry.audit_before_cents=available
  entry.audit_after_cents=available+entry.delta_cents
  if(!await bucket.put(state.key,JSON.stringify([entry,...state.rows]),{onlyIf:state.condition})){
    return liveError('RETRY_SAME_REFERENCE',409)
  }
  try{
    await writeAdminAudit(bucket,action==='manual_deposit'?'merchant_manual_deposit':action==='adjustment'?'merchant_balance_adjusted':'merchant_sale_reviewed',
      id+' · '+entry.delta_cents+' centavos · saldo '+entry.audit_before_cents+' → '+entry.audit_after_cents+' · '+reason)
  }catch{ /* The financial record and its reason were already saved atomically. */ }
  return confirmed([entry,...state.rows])
}

async function updateWithdrawal(bucket,merchant,id,changes){
  for(let attempt=0;attempt<4;attempt++){
    const state=await withdrawalState(bucket,merchant)
    const row=state.rows.find(item=>item.id===id)
    if(!row||!withdrawalPending(row))return row
    const updated={...row,...changes}
    const rows=state.rows.map(item=>item.id===id?updated:item)
    if(await bucket.put(state.key,JSON.stringify(rows),{onlyIf:state.condition}))return updated
  }
  return null
}

async function reconcileWithdrawal(env,merchant,rows){
  const row=rows.find(row=>withdrawalPending(row)&&row.execution!=='desktop'&&row.status!=='awaiting_approval')
  if(!row||Date.now()-(row.last_checked??Date.parse(row.created_at))<30000||!await pixupIsConfigured(env))return rows
  const updated=await updateWithdrawal(env.KYC_BUCKET,merchant,row.id,{last_checked:Date.now()})
  if(!updated||!withdrawalPending(updated))return (await withdrawalState(env.KYC_BUCKET,merchant)).rows
  try{
    const result=await pixup(env,'/v2/account/transactions/list',{
      currency:'BRL',type:'cashout',external_id:row.external_id,page_size:5,
      ...(row.provider_id?{transaction_id:row.provider_id}:{})
    })
    const match=result.items?.find(item=>item.source==='cashout'&&item.external_id===row.external_id&&
      item.currency==='BRL'&&liveCents(item.amount)===(row.net_cents??row.amount_cents)&&(!row.provider_id||row.provider_id===item.transaction_id))
    const status={pending:'pending',confirmed:'confirmed',failed:'failed',cancelled:'failed',refunded:'failed'}[match?.status]
    if(status&&match.transaction_id){
      await updateWithdrawal(env.KYC_BUCKET,merchant,row.id,{status,provider_id:match.transaction_id,reconcile_diagnostic:null})
    }else{
      await updateWithdrawal(env.KYC_BUCKET,merchant,row.id,{reconcile_diagnostic:{provider_code:'NOT_FOUND_IN_PROVIDER_LEDGER'}})
    }
  }catch(error){
    await updateWithdrawal(env.KYC_BUCKET,merchant,row.id,{reconcile_diagnostic:providerDiagnostic(error)})
  }
  return (await withdrawalState(env.KYC_BUCKET,merchant)).rows
}

export function validWithdrawalKey(type,key){
  const patterns={cpf:/^\d{11}$/,cnpj:/^\d{14}$/,email:/^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    phone:/^\+55\d{10,11}$/,random:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i}
  return typeof key==='string'&&key.length<=120&&Object.hasOwn(patterns,type)&&patterns[type].test(key)
}

async function withdrawalEncryptionKey(env){
  const secret=env.FUEGO_PIXUP_WEBHOOK_SECRET
  if(!/^[a-f0-9]{64}$/.test(secret??''))return null
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('withdrawal-destination|'+secret))
  return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])
}

async function decryptWithdrawalDestination(row,cipher){
  if(!cipher||!row.iv||!row.sealed)return null
  try{
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:Uint8Array.from(atob(row.iv),c=>c.charCodeAt(0)),
      additionalData:new TextEncoder().encode(row.external_id)},cipher,Uint8Array.from(atob(row.sealed),c=>c.charCodeAt(0)))
    const payout=JSON.parse(new TextDecoder().decode(plain))
    return validWithdrawalKey(payout.key_type,payout.key)?payout:null
  }catch{return null}
}

// Only called by authenticated administrative routes. Legacy records can be
// recovered from registered keys solely when the original request hash matches.
function adminWithdrawalDestination(env){
  let cipher
  const registered=new Map()
  return async (merchant,row)=>{
    if(row.sealed){
      cipher??=withdrawalEncryptionKey(env)
      const payout=await decryptWithdrawalDestination(row,await cipher)
      if(payout)return {destination:payout.key,destination_type:payout.key_type,destination_complete:true}
    }
    if(row.fingerprint){
      if(!registered.has(merchant))registered.set(merchant,readObject(env.KYC_BUCKET,merchantPixKeyPath(merchant)).catch(()=>null))
      const record=await registered.get(merchant)
      for(const key of record?.keys??[]){
        const type=pixKeyTypes[key.type]
        if(!validWithdrawalKey(type,key.value))continue
        if(await sha(merchant+'|'+row.id+'|'+type+'|'+key.value)===row.fingerprint)
          return {destination:key.value,destination_type:type,destination_complete:true}
      }
    }
    return {destination:row.destination,destination_type:row.destination_type,destination_complete:false}
  }
}

export async function reviewWithdrawal(request,env){
  const {merchant,id,decision,reason,mode}=hardenedJSON(await (await bounded(request,2048)).text())
  if(!/^[a-f0-9]{64}$/.test(merchant??'')||!/^[a-f0-9-]{36}$/i.test(id??'')||!['approve','reject'].includes(decision)||mode!==undefined&&(decision!=='approve'||!['manual','automatic'].includes(mode))||reason!==undefined&&(typeof reason!=='string'||reason.trim().length<3||reason.trim().length>200)){
    return liveError('INVALID_WITHDRAWAL',400)
  }
  const bucket=env.KYC_BUCKET
  const state=await withdrawalState(bucket,merchant)
  const row=state.rows.find(item=>item.id===id&&!item.kind)
  if(!row)return liveError('NOT_FOUND',404)
  if(row.status!=='awaiting_approval')return liveError('WITHDRAWAL_ALREADY_REVIEWED',409)
  const manualRecord=decision==='approve'&&mode==='manual'
  let payout
  if(decision==='approve'&&!manualRecord){
    if(await bucket.head('suspended/'+merchant)||!await pixupIsConfigured(env))return liveError('WITHDRAWAL_UNAVAILABLE',503)
    payout=await decryptWithdrawalDestination(row,await withdrawalEncryptionKey(env))
    if(!payout)return liveError('WITHDRAWAL_UNAVAILABLE',503)
  }
  const reviewed={...row,status:manualRecord?'manual_approved':decision==='approve'?'submitting':'rejected',review_mode:mode==='automatic'?'automatic':'manual',review_origin:'admin',reviewed_at:new Date().toISOString(),...(manualRecord?{execution:'manual_record'}:{last_checked:Date.now()}),...(decision==='reject'&&reason?{rejection_reason:reason.trim()}:{})}
  if(!await bucket.put(state.key,JSON.stringify(state.rows.map(item=>item.id===id?reviewed:item)),{onlyIf:state.condition})){
    return liveError('RETRY_SAME_REFERENCE',409)
  }
  try{await writeAdminAudit(bucket,manualRecord?'withdrawal_approve_manual':mode==='automatic'?'withdrawal_approve_automatic':'withdrawal_'+decision,merchant+' · '+id)}catch{}
  if(decision==='reject'||manualRecord)return liveJson(withdrawalView(reviewed))
  return sendApprovedWithdrawal(env,merchant,reviewed,payout)
}

const deskPolicyKind='desk_auto_policy_v1'
const deskPolicy=rows=>rows.find(row=>row.kind===deskPolicyKind)??null
const deskPolicyView=policy=>({enabled:policy?.enabled===true,max_cents:policy?.max_cents??0,daily_cents:policy?.daily_cents??0,execution:policy?.execution??'server',updated_at:policy?.created_at??null})
const deskDay=timestamp=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(timestamp))
function deskAutoEligible(rows,row,expectedPolicy){
  const policy=deskPolicy(rows)
  if(!policy?.enabled||policy.id!==expectedPolicy||!Number.isSafeInteger(policy.max_cents)||!Number.isSafeInteger(policy.daily_cents)||policy.max_cents<1||policy.daily_cents<policy.max_cents||!Number.isFinite(Date.parse(policy.created_at))||row.status!=='awaiting_approval'||row.amount_cents>policy.max_cents||Date.parse(policy.created_at)>Date.parse(row.created_at))return false
  const today=deskDay(Date.now())
  const consumed=rows.filter(r=>!r.kind&&r.review_mode==='automatic'&&r.review_origin!=='admin'&&Number.isFinite(Date.parse(r.reviewed_at))&&deskDay(r.reviewed_at)===today).reduce((sum,r)=>sum+r.amount_cents,0)
  return Number.isSafeInteger(consumed)&&consumed+row.amount_cents<=policy.daily_cents
}

export async function deskWithdrawalRules(request,env){
  const bucket=env.KYC_BUCKET
  if(request.method==='GET'){
    const cursor=new URL(request.url).searchParams.get('cursor')||undefined
    if(cursor?.length>2048)return liveError('INVALID_FILTERS',400)
    const page=await bucket.list({prefix:'accounts/',limit:24,cursor})
    const items=await Promise.all(page.objects.map(async ({key})=>{
      const merchant=key.slice('accounts/'.length)
      if(!/^[a-f0-9]{64}$/.test(merchant))return null
      const [account,state,suspended]=await Promise.all([readObject(bucket,key),withdrawalState(bucket,merchant),bucket.head('suspended/'+merchant)])
      return account?{merchant,name:account.name,email:account.email,suspended:!!suspended,...deskPolicyView(deskPolicy(state.rows))}:null
    }))
    return liveJson({items:items.filter(Boolean),next_cursor:page.truncated?page.cursor:null})
  }
  if(request.method!=='POST')return liveError('METHOD_NOT_ALLOWED',405)
  const {merchant,enabled,max_cents,daily_cents,confirm,execution='server'}=hardenedJSON(await (await bounded(request,2048)).text())
  if(!/^[a-f0-9]{64}$/.test(merchant??'')||!['server','desktop'].includes(execution)||typeof enabled!=='boolean'||
    !Number.isSafeInteger(max_cents)||!Number.isSafeInteger(daily_cents)||max_cents<0||daily_cents<max_cents||daily_cents>100000000||
    enabled&&(confirm!==true||max_cents<1))return liveError('INVALID_RULE',400)
  const [account,state,suspended]=await Promise.all([readObject(bucket,'accounts/'+merchant),withdrawalState(bucket,merchant),bucket.head('suspended/'+merchant)])
  if(!account)return liveError('NOT_FOUND',404)
  if(enabled&&(suspended||execution==='server'&&!await pixupIsConfigured(env)||!await withdrawalEncryptionKey(env)))return liveError('WITHDRAWAL_UNAVAILABLE',503)
  const policy={id:crypto.randomUUID(),kind:deskPolicyKind,enabled,max_cents,daily_cents,execution,created_at:new Date().toISOString()}
  if(!await bucket.put(state.key,JSON.stringify([policy,...state.rows.filter(row=>row.kind!==deskPolicyKind)]),{onlyIf:state.condition}))return liveError('RETRY_SAME_REFERENCE',409)
  try{await writeAdminAudit(bucket,'withdrawal_rule_'+(enabled?'enabled':'disabled'),merchant+' · '+max_cents+' / '+daily_cents+' centavos')}catch{}
  return liveJson(deskPolicyView(policy))
}

// Called only for a NEW request, not historical pending requests. Policy,
// daily limit and the status claim are checked against the same ledger version.
// Failure before the claim leaves the request in the manual approval queue.
async function deskAutoReview(env,merchant,id,expectedPolicy){
  const bucket=env.KYC_BUCKET
  const state=await withdrawalState(bucket,merchant)
  const row=state.rows.find(item=>!item.kind&&item.id===id)
  if(!row||deskPolicy(state.rows)?.execution==='desktop'||!deskAutoEligible(state.rows,row,expectedPolicy))return
  const [suspended,configured,registered,cipher]=await Promise.all([
    bucket.head('suspended/'+merchant),pixupIsConfigured(env),readObject(bucket,merchantPixKeyPath(merchant)),withdrawalEncryptionKey(env)])
  if(suspended||!configured||!cipher)return
  const payout=await decryptWithdrawalDestination(row,cipher)
  // Only registered destinations qualify for automatic review.
  if(!payout||!registered?.keys?.some(item=>pixKeyTypes[item.type]===payout.key_type&&item.value===payout.key))return
  const reviewed={...row,status:'submitting',review_mode:'automatic',reviewed_at:new Date().toISOString(),last_checked:Date.now()}
  if(!await bucket.put(state.key,JSON.stringify(state.rows.map(item=>item.id===id?reviewed:item)),{onlyIf:state.condition}))return
  try{await writeAdminAudit(bucket,'withdrawal_auto_approve',merchant+' · '+id)}catch{}
  await sendApprovedWithdrawal(env,merchant,reviewed,payout)
}

// Desktop transport: the gateway locks the original reserve but never dispatches
// the cash-out. Only the authenticated desktop operator calls the PSP.
const desktopRef=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
const desktopProviderId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,96}$/.test(value)
const desktopCode=value=>typeof value==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(value)
const desktopRejected=new Set(['MISSING_REQUIRED_FIELD','INVALID_AMOUNT','INVALID_CURRENCY','INVALID_PIX_KEY','INVALID_CASHOUT_KEY','INVALID_EXTERNAL_ID','INSUFFICIENT_FUNDS','BELOW_MIN_LIMIT','EXCEEDS_MAX_LIMIT','LIMIT_EXCEEDED','EXCEEDS_PER_OPERATION_LIMIT','EXCEEDS_DAILY_LIMIT','EXCEEDS_DAILY_COUNT','ACCOUNT_UNDER_REVIEW','PIN_REQUIRED','LIMIT_NOT_CONFIGURED','OPERATION_BLOCKED_TIME','UNAUTHORIZED_IP','CREDENTIAL_PERMISSION_DENIED'])
export async function desktopClaim(request,env,worker=false,permissions={automatic:true,manual:false}){
  const {merchant,id,mode,expected_cents}=hardenedJSON(await (await bounded(request,2048)).text())
  if(!/^[a-f0-9]{64}$/.test(merchant??'')||!desktopRef(id)||!['manual','automatic'].includes(mode)||!Number.isSafeInteger(expected_cents))return liveError('INVALID_WITHDRAWAL',400)
  if(worker&&permissions[mode]!==true)return liveError(mode==='manual'?'WORKER_MANUAL_NOT_AUTHORIZED':'WORKER_AUTOMATIC_NOT_AUTHORIZED',403)
  const bucket=env.KYC_BUCKET,state=await withdrawalState(bucket,merchant)
  const row=state.rows.find(r=>!r.kind&&r.id===id)
  if(!row)return liveError('NOT_FOUND',404)
  if(row.status!=='awaiting_approval')return liveError('WITHDRAWAL_ALREADY_REVIEWED',409)
  if(row.net_cents!==expected_cents||expected_cents<1||!desktopProviderId(row.external_id))return liveError('INVALID_WITHDRAWAL',409)
  const policy=deskPolicy(state.rows)
  if(mode==='automatic'&&(policy?.execution!=='desktop'||!deskAutoEligible(state.rows,row,policy.id)))return liveError('AUTO_RULE_NOT_ELIGIBLE',409)
  if(await bucket.head('suspended/'+merchant))return liveError('WITHDRAWAL_UNAVAILABLE',403)
  const cipher=await withdrawalEncryptionKey(env),payout=await decryptWithdrawalDestination(row,cipher)
  if(!payout)return liveError('WITHDRAWAL_UNAVAILABLE',409)
  if(mode==='automatic'){
    const registered=await readObject(bucket,merchantPixKeyPath(merchant))
    if(!registered?.keys?.some(item=>pixKeyTypes[item.type]===payout.key_type&&item.value===payout.key))return liveError('AUTO_RULE_NOT_ELIGIBLE',409)
  }
  const claim=crypto.randomUUID(),reviewed={...row,status:'submitting',execution:'desktop',desktop_claim:claim,desktop_worker:worker,review_mode:mode,reviewed_at:new Date().toISOString(),last_checked:Date.now()}
  if(!await bucket.put(state.key,JSON.stringify(state.rows.map(r=>r.id===id?reviewed:r)),{onlyIf:state.condition}))return liveError('RETRY_SAME_REFERENCE',409)
  try{await writeAdminAudit(bucket,'withdrawal_desktop_claim',merchant+' · '+id)}catch{}
  return liveJson({id,merchant,claim,external_id:row.external_id,net_cents:row.net_cents,key:payout.key,key_type:payout.key_type})
}
export async function desktopReport(request,env,worker=false){
  const {merchant,id,claim,external_id,amount_cents,status,provider_id,source,code,http_status}=hardenedJSON(await (await bounded(request,2048)).text())
  if(!/^[a-f0-9]{64}$/.test(merchant??'')||!desktopRef(id)||!desktopRef(claim)||!desktopProviderId(external_id)||!Number.isSafeInteger(amount_cents)||!['pending','checking','confirmed','failed'].includes(status)||!['receipt','lookup','uncertain','rejected'].includes(source))return liveError('INVALID_DESKTOP_REPORT',400)
  // A receipt is only an acceptance, never a settlement. Terminal status
  // must be a matching transaction lookup or a documented pre-transfer rejection.
  if(source==='receipt'&&(status!=='pending'||!desktopProviderId(provider_id))||
     source==='lookup'&&(!desktopProviderId(provider_id)||!['pending','confirmed','failed'].includes(status))||
     source==='uncertain'&&status!=='checking'||
     source==='rejected'&&(status!=='failed'||!desktopRejected.has(code)||![400,403,409,422].includes(http_status))||
     provider_id!=null&&!desktopProviderId(provider_id))return liveError('INVALID_DESKTOP_REPORT',400)
  const bucket=env.KYC_BUCKET,state=await withdrawalState(bucket,merchant)
  const row=state.rows.find(r=>!r.kind&&r.id===id)
  if(!row||row.execution!=='desktop'||row.desktop_claim!==claim||row.external_id!==external_id||row.net_cents!==amount_cents||row.provider_id&&provider_id&&row.provider_id!==provider_id)return liveError('INVALID_DESKTOP_REPORT',409)
  if(worker&&row.desktop_worker!==true)return liveError('WORKER_REPORT_SCOPE',403)
  if(!withdrawalPending(row))return liveJson(withdrawalView(row))
  if(source==='rejected'&&row.provider_id)return liveError('INVALID_DESKTOP_REPORT',409)
  const updated={...row,status:row.status==='pending'&&status==='checking'?'pending':status,
    ...(provider_id?{provider_id}:{}),last_checked:Date.now(),
    diagnostic:desktopCode(code)?{provider_code:code,provider_status:Number.isInteger(http_status)&&http_status>=100&&http_status<=599?http_status:null,provider_stage:'desktop'}:null,
    ...(status==='confirmed'?{confirmed_at:new Date().toISOString()}:{})}
  if(!await bucket.put(state.key,JSON.stringify(state.rows.map(r=>r.id===id?updated:r)),{onlyIf:state.condition}))return liveError('RETRY_SAME_REFERENCE',409)
  try{await writeAdminAudit(bucket,'withdrawal_desktop_'+updated.status,merchant+' · '+id)}catch{}
  return liveJson(withdrawalView(updated))
}

async function submitWithdrawal(request,env,session,context){
  const bucket=env.KYC_BUCKET
  const input=hardenedJSON(await (await bounded(request,2048)).text())
  const {id,amount_cents,key,key_type}=input??{}
  if(typeof id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||
     !Number.isSafeInteger(amount_cents)||amount_cents<1||amount_cents>100000000||!validWithdrawalKey(key_type,key)){
    return liveError('INVALID_WITHDRAWAL',400)
  }
  const [state,fingerprint]=await Promise.all([withdrawalState(bucket,session.id),sha(session.id+'|'+id+'|'+key_type+'|'+key)])
  const existing=state.rows.find(row=>row.id===id)
  if(existing)return existing.amount_cents===amount_cents&&existing.fingerprint===fingerprint
    ?liveJson(withdrawalView(existing)):liveError('REFERENCE_CONFLICT',409)
  if(input.fee_bps!==200)return liveError('WITHDRAWAL_QUOTE_CHANGED',409)
  if(state.rows.some(withdrawalPending))return liveError('WITHDRAWAL_PENDING',409)
  const [configured,cipher,funds]=await Promise.all([
    pixupIsConfigured(env),withdrawalEncryptionKey(env),withdrawalFunds(bucket,session.id,state.rows)
  ])
  if(!configured||!cipher)return liveError('WITHDRAWAL_UNAVAILABLE',503)
  const available=funds+balanceAdjustment(state.rows)-withdrawalDebit(state.rows)
  if(!Number.isSafeInteger(available))throw Error('WITHDRAWAL_LEDGER_INVALID')
  if(amount_cents>available)return liveError('INSUFFICIENT_BALANCE',422)
  const fee_cents=Math.round(amount_cents*2/100)
  const external_id=await sha('cashout|'+session.id+'|'+id)
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(external_id)},cipher,
    new TextEncoder().encode(JSON.stringify({key,key_type})))
  const row={id,amount_cents,fee_cents,net_cents:amount_cents-fee_cents,status:'awaiting_approval',fingerprint,external_id,
    iv:btoa(String.fromCharCode(...iv)),sealed:btoa(String.fromCharCode(...new Uint8Array(sealed))),
    destination:'•••• '+key.slice(-4),destination_type:key_type,created_at:new Date().toISOString()}
  if(!await bucket.put(state.key,JSON.stringify([row,...state.rows]),{onlyIf:state.condition}))return liveError('RETRY_SAME_REFERENCE',409)
  const policy=deskPolicy(state.rows)
  if(context?.waitUntil&&policy?.enabled&&policy.execution!=='desktop'&&deskAutoEligible(state.rows,row,policy.id))context.waitUntil(deskAutoReview(env,session.id,id,policy.id).catch(()=>console.warn('desk_auto_review_pending')))
  // Acknowledge only after the conditional reservation is durably committed.
  return liveJson({...withdrawalView(row),available_cents:available-amount_cents,wallet_changed_at:Date.now()},202)
}

async function sendApprovedWithdrawal(env,merchant,row,{key,key_type}){
  const {id,net_cents}=row
  let changes
  try{
    const reply=await pixup(env,'/v2/transactions/cashout',{
      external_id:row.external_id,amount:net_cents/100,currency:'BRL',key,key_type,description:'Saque Fuego Pay'
    })
    const valid=reply.external_id===row.external_id&&reply.currency==='BRL'&&liveCents(reply.amount)===net_cents&&
      typeof reply.transaction_id==='string'&&reply.transaction_id
    changes=valid?{status:'pending',provider_id:reply.transaction_id}:{status:'checking',diagnostic:{provider_code:'CASHOUT_RESPONSE_INVALID',provider_stage:'resource'}}
  }catch(error){
    const rejected=error instanceof ProviderError&&error.stage==='resource'&&[
      'MISSING_REQUIRED_FIELD','INVALID_AMOUNT','INVALID_CURRENCY','INVALID_PIX_KEY','INVALID_CASHOUT_KEY',
      'INSUFFICIENT_FUNDS','BELOW_MIN_LIMIT','EXCEEDS_MAX_LIMIT','LIMIT_EXCEEDED','ACCOUNT_UNDER_REVIEW'
    ].includes(error.code)
    // Resource rejections explicitly documented as pre-transfer release the reservation.
    // Transport errors and duplicate references are reconciled against the provider ledger.
    const diagnostic=providerDiagnostic(error)
    const denied=error instanceof ProviderError&&[401,403].includes(error.status)
    changes={status:rejected||denied||diagnostic.provider_stage==='oauth'?'failed':'checking',
      provider_error:diagnostic.provider_code,diagnostic}
  }
  if(changes.diagnostic)console.warn(JSON.stringify({event:'pixup_cashout_diagnostic',protocol:id,status:changes.status,...changes.diagnostic}))
  const saved=await updateWithdrawal(env.KYC_BUCKET,merchant,id,changes)
  return liveJson(withdrawalView(saved??row),saved?.status==='failed'?200:202)
}

async function pollLiveSales(env,session,context,fresh=false){
  const started=Date.now()
  const key='panel-snapshots/merchant/v3/'+session.id
  // Read the revision and local snapshot in parallel. A slow mirror cannot
  // delay a usable local result, nor override a newer ledger revision.
  const [revision,local]=await Promise.all([
    merchantRevision(env.KYC_BUCKET,session.id),
    fresh?null:readObject(env.KYC_BUCKET,key).catch(()=>null)
  ])
  const store={
    revision,
    write:record=>merchantPanelStore(env,session.id,record),
    async read(){
      const valid=record=>matchingMerchantSnapshot(record,session.id,revision)
      if(valid(local))return local
      // When a local snapshot has been invalidated, rebuild from the ledger
      // immediately instead of waiting on a stale Supabase mirror.
      if(local)return null
      const remote=await merchantPanelStore(env,session.id).catch(()=>null)
      return valid(remote)?remote:null
    }
  }
  // The revision is captured before reading; a snapshot cannot masquerade as
  // the new revision if a payment or wallet movement arrives during the scan.
  const snapshot=await panelSnapshot(env.KYC_BUCKET,key,8000,context,async()=>({...await buildLiveSales(env,session,context),revision}),fresh,store)
  const ms=Date.now()-started
  if(ms>1500)console.info(JSON.stringify({event:'panel_read_slow',surface:'merchant',ms,refreshing:!!snapshot.refreshing}))
  return liveJson(snapshot)
}

async function buildLiveSales(env,session,context){
  const prefix='pix-orders/'+session.id+'/'
  const [part,policy,merchant,state]=await Promise.all([
    env.KYC_BUCKET.list({prefix,limit:1000,include:['customMetadata']}),
    readObject(env.KYC_BUCKET,'admin/payment-policy'),
    merchantPolicy(env.KYC_BUCKET,session.id),
    withdrawalState(env.KYC_BUCKET,session.id)
  ])
  const entries=[]
  const financials=await merchantFinancials(env.KYC_BUCKET,prefix,part,{
    metricSince:policy?.enabled?Date.parse(policy.effective_at):Infinity,latest:entries,projection:true,walletRows:state.rows
  })
  const now=Date.now()
  function nextPoll(entry){
    const {row}=entry
    const expires=Date.parse(row.expires_at??'')
    const delay=row.status==='creating'||Number.isFinite(expires)&&expires<now?120000:invoiceCheckInterval
    return Math.max((row.last_checked??0)+delay,0)
  }
  const overdue=entries.filter(({row})=>row.status==='pending'||row.status==='creating').sort((a,b)=>nextPoll(a)-nextPoll(b))
    .filter(entry=>nextPoll(entry)<=now).slice(0,5)
  const refresh=async()=>{
    if(overdue.length){
      const pixupReady=await pixupIsConfigured(env)
      await Promise.allSettled(overdue.filter(entry=>reservedPaymentRoute(entry.row)!=='pixup'||pixupReady).map(entry=>entry.row.status==='creating'
        ? recoverReservedSale(env,{...entry},session.id,now,context)
        : reconcileSale(env,{...entry},now,context)))
    }
  }
  if(context?.waitUntil){
    context.waitUntil(Promise.allSettled([refresh(),reconcileWithdrawal(env,session.id,state.rows)]))
  }
  const sales=entries.filter(({row})=>row.provider_id).map(({row})=>publicSale(row)).sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,50)
  let metric=null
  if(policy?.enabled){
    const total=financials.metric_count??0
    const included=Math.floor(total/policy.group)*policy.count+Math.min(total%policy.group,policy.count)
    metric={included,total,group:policy.group,count:policy.count}
  }
  delete financials.metric_count
  const withdrawals=state.rows
  financials.adjustment_cents=balanceAdjustment(withdrawals)+(financials.review_adjustment_cents??0)
  financials.balance_cents=financials.net_cents+(financials.transfer_received_cents??0)+financials.adjustment_cents-withdrawalDebit(withdrawals)
  financials.available_cents=Math.max(0,financials.balance_cents)
  const reviews=new Map()
  for(const entry of withdrawals){
    if(entry.kind==='sale_review'&&!reviews.has(entry.sale_id))reviews.set(entry.sale_id,entry)
  }
  const accountingReviews=financialReviews(withdrawals)
  for(const sale of sales){
    const review=accountingReviews.get(sale.id)??reviews.get(sale.id)
    if(review&&review.status!=='clear'){sale.manual_status=review.status;sale.manual_financial_effect=review.financial_effect===true}
  }
  return {account_id:session.id,sales,partial:part.truncated||entries.filter(({row})=>row.provider_id).length>sales.length,metric,financials,
    withdrawal_counts:{pending:withdrawals.filter(withdrawalPending).length,confirmed:withdrawals.filter(row=>!row.kind&&row.status==='confirmed').length,manual_approved:withdrawals.filter(withdrawalManualApproved).length},
    deposits:[...(financials.split_received??[]),...withdrawals.filter(row=>row.kind==='manual_deposit').slice(0,20).map(({id,delta_cents,created_at})=>({id,amount_cents:delta_cents,created_at}))].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,20),
    withdrawals:withdrawals.filter(row=>!row.kind).slice(0,50).map(withdrawalView),
    settings:{fee_percent:merchant.rate_bps/100,pix_enabled:merchant.pix_enabled,max_cents:merchant.max_cents,requires_payer:(await selectChargeRoute(env,session.id).catch(()=>null))?.route==='asaas'}
  }
}

async function chargesApi(request,env,path,context){
  const bucket=env.KYC_BUCKET
  if(!bucket)return liveError('CHARGE_SERVICE_UNAVAILABLE',503)
  const token=(request.headers.get('Authorization')??'').match(/^Bearer (sf_pix_([a-f0-9]{64})\.([a-f0-9]{64}))$/)
  if(!token)return liveError('INVALID_TOKEN',401)
  const merchant=token[2]
  const credentials=productionTokens(await readObject(bucket,'pix-api-keys/'+merchant))
  const digest=await sha(token[1])
  if(!credentials.some(credential=>safeDigestEqual(credential.digest,digest))||await bucket.head('suspended/'+merchant))return liveError('INVALID_TOKEN',401)
  const base='/api/v1/pix/charges'
  if(path==='/api/v1/pix/token/validate'){
    if(request.method!=='GET')return liveError('METHOD_NOT_ALLOWED',405)
    return liveJson({valid:true,scope:['pix:charges'],account_id:merchant})
  }
  const referencePattern=/^[a-zA-Z0-9_-]{1,100}$/
  const referenceKey=reference=>'pix-references/'+merchant+'/'+reference
  if(path===base&&request.method==='POST'){
    if(!request.headers.get('content-type')?.startsWith('application/json'))return liveError('INVALID_REQUEST',415)
    const input=hardenedJSON(await (await bounded(request,4096)).text())
    const {reference,amount_cents}=input??{}
    const description=typeof input?.description==='string'?input.description.trim():''
    if(typeof reference!=='string'||!referencePattern.test(reference)||!Number.isSafeInteger(amount_cents)||
      amount_cents<1||amount_cents>100000000||description.length>100)return liveError('INVALID_CHARGE',400)
    const split=normalizeSaleSplit(input.split,amount_cents)
    if(!split)return liveError('INVALID_SPLIT',400)
    const key=referenceKey(reference)
    const proposed={id:newOrderId(),amount_cents,description:description||reference,...(split.length?{split}:{})}
    const added=await bucket.put(key,JSON.stringify(proposed),{onlyIf:{etagDoesNotMatch:'*'}})
    const record=added?proposed:await readObject(bucket,key)
    if(!record||record.amount_cents!==amount_cents||record.description!==proposed.description||!sameSplit(record.split,split))return liveError('REFERENCE_CONFLICT',409)
    return await createLiveSale({...record,reference,radar_id:input.radar_id,customer:input.customer,trackingParameters:input.trackingParameters},env,{id:merchant},context,'api')
  }
  const reference=path.slice(base.length+1)
  if(request.method!=='GET'||!path.startsWith(base+'/')||!referencePattern.test(reference))return liveError('NOT_FOUND',404)
  const record=await readObject(bucket,referenceKey(reference))
  if(!record)return liveError('NOT_FOUND',404)
  const key=orderKey(merchant,record.id)
  const object=await bucket.get(key)
  if(!object)return liveError('CHARGE_NOT_CONFIRMED',503)
  const entry={key,etag:object.etag,row:await object.json()}
  const now=Date.now()
  const {status,last_checked=0}=entry.row
  const delay=invoiceCheckInterval
  if((status==='creating'||status==='pending')&&now-last_checked>=delay&&(reservedPaymentRoute(entry.row)!=='pixup'||await pixupIsConfigured(env))){
    if(status==='creating')await recoverReservedSale(env,entry,merchant,now)
    else await reconcileSale(env,entry,now,context)
  }
  return liveJson(publicSale(entry.row))
}

const medLists=new WeakMap()
const medStates=['awaiting_defense','legal_analysis','closed']
const medId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value)
const medDate=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(value)?value.slice(0,32):null
// Pixup dates without an explicit offset use Brasília time. Never use the
// Worker's local timezone, and never substitute a sale date for a dispute date.
function medTime(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)?$/i.test(value))return NaN
 const iso=value.replace(' ','T')
 return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(iso)?iso:iso+'-03:00')
}
function medWindow(items,period,key,now=Date.now()){
 const days={'24h':1,'7d':7,'30d':30,'90d':90}[period]
 const from=now-days*86400000
 const undated_count=items.filter(r=>!Number.isFinite(medTime(r[key]))).length
 return {items:period==='all'?items:items.filter(r=>{const at=medTime(r[key]);return Number.isFinite(at)&&at>=from&&at<=now}),undated_count,
  window_from:period==='all'?null:new Date(from).toISOString(),window_to:new Date(now).toISOString()}
}
async function merchantRefundList(bucket,owner,period){
 const prefix='pix-orders/'+owner+'/',items=[]
 let cursor
 do{
  const page=await bucket.list({prefix,cursor,limit:500,include:['customMetadata']})
  const candidates=page.objects.filter(m=>{
   if(!m.key.startsWith(prefix))return false
   let status
   try{status=JSON.parse(m.customMetadata?.financeV1??'{}').status}catch{}
   return !status||['refunded','reversed'].includes(status)
  })
  for(let i=0;i<candidates.length;i+=24){
   const entries=await Promise.all(candidates.slice(i,i+24).map(m=>listedLedgerRow(bucket,m)))
   for(const entry of entries){
    const r=entry?.row
    if(!medId(r?.id)||entry.key!==orderKey(owner,r.id)||!['refunded','reversed'].includes(r.status))continue
    // Only explicit refund fields may describe the date/amount actually refunded.
    const at=r.refunded_at??r.reversed_at
    const amount=r.refunded_cents??r.refund_amount_cents
    items.push({sale:r.id,reference:r.reference||r.id,description:r.description,status:r.status,original_cents:Number.isSafeInteger(r.amount_cents)?r.amount_cents:null,
     refund_cents:Number.isSafeInteger(amount)&&amount>=0?amount:null,created_at:medDate(r.created_at),approved_at:medDate(r.approved_at),
     refunded_at:Number.isFinite(medTime(at))?medDate(at):null,provider_id:medId(r.provider_id)?r.provider_id:null})
   }
  }
  cursor=page.truncated?page.cursor:null
  if(page.truncated&&!cursor)throw Error('REFUND_INCOMPLETE')
 }while(cursor)
 items.sort((a,b)=>(medTime(b.refunded_at)||0)-(medTime(a.refunded_at)||0)||String(a.sale).localeCompare(String(b.sale)))
 return medWindow(items,period,'refunded_at')
}

async function medRead(env,path){
 // Shared rolling limit for all stores using the same credential.
 const key='limits/med-reads-v1',bucket=env.KYC_BUCKET
 for(let i=0;i<5;i++){
  const prior=await bucket.get(key)
  const now=Date.now()
  const times=prior?(await prior.json()).filter(t=>t>now-60000):[]
  if(times.length>=58)break
  const saved=await bucket.put(key,JSON.stringify([...times,now]),{onlyIf:prior?{etagMatches:prior.etag}:{etagDoesNotMatch:'*'}})
  if(saved)return pixup(env,'/v2/account/infractions'+path,undefined,fetch,true,9000)
 }
 throw Object.assign(new Error('MED_LIMIT'),{status:429})
}
async function medList(env,period){
 const identity=env.cacheIdentity??env
 if(!medLists.has(identity))medLists.set(identity,new Map())
 const cache=medLists.get(identity),prior=cache.get(period)
 if(prior&&prior.until>Date.now())return prior.task
 const task=(async()=>{
  const items=new Map()
  for(let page=1;page<=58;page++){
   const d=await medRead(env,'?currency=BRL&period='+period+'&page_size=100&page='+page)
   if(!Array.isArray(d.items)||typeof d.pagination?.has_more!=='boolean'||Number(d.pagination.page)!==page)throw Error('MED_PAGE')
   for(const item of d.items){
    if(item.currency!=='BRL')continue
    if(!medId(item.id)||!medStates.includes(item.status)||liveCents(item.amount)===null)throw Error('MED_FORMAT')
    items.set(item.id,item)
   }
   if(!d.pagination.has_more)return items
  }
  throw Object.assign(Error('MED_LIMIT'),{status:429})
 })()
 cache.set(period,{task,until:Date.now()+20000})
 try{return await task}catch(e){if(cache.get(period)?.task===task)cache.delete(period);throw e}
}
async function medForStore(bucket,owner,disputes){
 if(!disputes.size)return []
 const prefix='pix-orders/'+owner+'/',found=new Map()
 const index=await readObject(bucket,adminOrderIndexKey).catch(()=>null)
 let cursor
 do{
  const page=await bucket.list({prefix,cursor,limit:500})
  const candidates=page.objects.filter(meta=>{
   if(!meta.key.startsWith(prefix))return false
   const saved=index?.entries?.[meta.key]
   return !meta.etag||saved?.etag!==meta.etag||!saved?.row?.provider_id||disputes.has(saved.row.provider_id)
  })
  for(let i=0;i<candidates.length;i+=24){
   const rows=await Promise.all(candidates.slice(i,i+24).map(m=>listedLedgerRow(bucket,m)))
   for(const entry of rows){
    const r=entry?.row
    if(!medId(r?.id)||entry.key!==orderKey(owner,r.id)||reservedPaymentRoute(r)!=='pixup')continue
    const item=disputes.get(r.provider_id)
    if(!item)continue
    found.set(item.id,{sale:r.id,reference:r.reference||r.id,description:r.description,
     status:item.status,amount_cents:liveCents(item.amount),created_at:medDate(item.created_at),
     original_cents:Number.isSafeInteger(r.amount_cents)?r.amount_cents:null,paid_at:medDate(r.approved_at),reason:String(item.description||'').slice(0,600),
     responded:item.has_response===true,can_contest:item.can_contest===true})
   }
  }
  cursor=page.truncated?page.cursor:null
  if(page.truncated&&!cursor)throw Error('MED_INCOMPLETE')
 }while(cursor)
 return [...found.values()].sort((a,b)=>medStates.indexOf(a.status)-medStates.indexOf(b.status)||String(b.created_at).localeCompare(String(a.created_at)))
}
async function merchantMed(request,env,owner){
 if(request.method!=='GET')return liveError('METHOD_NOT_ALLOWED',405)
 if(request.headers.get('X-Fuego-Account')!==owner)return liveError('ACCOUNT_CHANGED',403)
 const params=new URL(request.url).searchParams
 try{
  if(params.has('sale')){
   const sale=params.get('sale')
   const row=medId(sale)?await readObject(env.KYC_BUCKET,orderKey(owner,sale)):null
   if(!row||row.id!==sale||reservedPaymentRoute(row)!=='pixup'||!medId(row.provider_id))return liveError('MED_NOT_FOUND',404)
   const d=await medRead(env,'/detail?id='+encodeURIComponent(row.provider_id))
   if(d.id!==row.provider_id||(d.transaction?.external_id&&row.external_id&&d.transaction.external_id!==row.external_id))return liveError('MED_NOT_FOUND',404)
   if(liveCents(d.amount)===null)throw Error('MED_AMOUNT')
   return liveJson({sale,reference:row.reference||sale,status:d.status,amount_cents:liveCents(d.amount),
    original_cents:row.amount_cents,reason:String(d.description||'').slice(0,600),
    description:String(row.description||'').slice(0,600),
    provider_id:row.provider_id,external_id:typeof row.external_id==='string'?row.external_id.slice(0,128):null,
    end_to_end_id:typeof d.transaction?.end_to_end_id==='string'?d.transaction.end_to_end_id.slice(0,128):null,
    original_created_at:medDate(row.created_at),paid_at:medDate(row.approved_at),type:d.infraction_type==='REFUND_REQUEST'?'REFUND_REQUEST':null,
    opened:medDate(d.opened_at),updated:medDate(d.updated_at),deadline:medDate(d.response_deadline),automatic:medDate(d.auto_lost_at),
    timeline:(Array.isArray(d.timeline)?d.timeline:[]).map(t=>({previous:t.from_status,status:t.to_status,at:medDate(t.created_at)})),
    responses:(Array.isArray(d.responses)?d.responses:[]).map(r=>({at:medDate(r.created_at),files:Array.isArray(r.evidence)?r.evidence.length:0}))})
  }
  const period=params.get('period')||'30d'
  const view=params.get('view')||'med'
  if(!['med','refunds'].includes(view))return liveError('INVALID_VIEW',422)
  if(!['24h','7d','30d','90d',...(view==='refunds'?['all']:[])].includes(period))return liveError('INVALID_PERIOD',422)
  if(view==='refunds')return liveJson({...await merchantRefundList(env.KYC_BUCKET,owner,period),period,view})
  const items=await medForStore(env.KYC_BUCKET,owner,await medList(env,period==='24h'?'7d':period))
  // Upstream accepts day periods only. Use the 7-day buffer, then apply exact hours locally.
  if(period==='24h')return liveJson({...medWindow(items,period,'created_at'),period,view})
  return liveJson({items,period,view})
 }catch(e){
  if(e.status===429)return liveError('MED_LIMIT',429)
  if(e.status===404)return liveError('MED_NOT_FOUND',404)
  if(e.code==='CREDENTIAL_PERMISSION_DENIED')return liveError('MED_PERMISSION',403)
  return liveError('MED_UNAVAILABLE',503)
 }
}

function checkoutAppearance(value){
 const {name,color,theme='auto',shape='soft',qr='regular',copy='standard',thanks='standard',guide=true,timer=true,mark=false}=value??{}
 if(typeof name!=='string'||!name.trim()||name.length>48||typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color)||
    !['auto','night','day'].includes(theme)||!['soft','round','straight'].includes(shape)||
    !['regular','large'].includes(qr)||!['standard','short','pix'].includes(copy)||
    !['standard','order','thanks'].includes(thanks)||![guide,timer,mark].every(v=>typeof v==='boolean'))return null
 return {name:name.trim(),color,theme,shape,qr,copy,thanks,guide,timer,mark}
}
// Per-link merchant-facing display name, never a bank account or Pix destination.
function checkoutReceiverName(input,fallback){
 if(input===undefined)return fallback
 if(typeof input!=='string')return null
 const value=input.normalize('NFC').trim()
 if(!value||value.length>48||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value))return null
 return value
}
// A reusable checkout is a capability to create a cash-in only, not a
// payment or an authorization to access the merchant account.
const checkoutTokenPattern=/^(?:[a-f0-9]{64}|[A-Za-z0-9_-]{22})$/
const checkoutAttemptPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const checkoutMaxCents=100000000
const freshCheckoutToken=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
function checkoutValueConfig(input){
 const description=typeof input?.description==='string'?input.description.trim():''
 const min=input?.min_cents??1,max=input?.max_cents??checkoutMaxCents
 const days=input?.days??30
 if(!description||description.length>100||!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||
    min<1||max<min||max>checkoutMaxCents||![1,7,30].includes(days))return null
 return {description,min_cents:min,max_cents:max,days}
}
async function checkoutOpenRange(bucket,link){
 const [account,suspended,policy]=await Promise.all([
   bucket.head('accounts/'+link.owner),bucket.head('suspended/'+link.owner),merchantPolicy(bucket,link.owner)])
 if(!account||suspended||!policy.pix_enabled)return null
 const max=Math.min(link.max_cents,policy.max_cents??checkoutMaxCents,checkoutMaxCents)
 if(max<link.min_cents)return null
 return {min_cents:link.min_cents,max_cents:max}
}
function checkoutView(link,row){
 const open=isOpenCharge(row)
 return {appearance:link.appearance,name:link.name,receiver_name:link.receiver_name??link.name,color:link.color,amount:row.amount_cents,
   ...(link.kind==='variable_payment'?{description:link.description}:{}),
   expires:row.expires_at,paidAt:row.status==='paid'?row.approved_at:null,
   status:row.status==='pending'&&!open?'expired':row.status,code:open?row.pix_code:null}
}
async function variableCheckoutCharge(request,env,context){
 const input=hardenedJSON(await (await bounded(request,2048)).text())
 const {token,attempt,amount_cents}=input??{}
 if(typeof token!=='string'||!checkoutTokenPattern.test(token)||typeof attempt!=='string'||!checkoutAttemptPattern.test(attempt)||
    !Number.isSafeInteger(amount_cents)||amount_cents<1||amount_cents>checkoutMaxCents)return liveError('INVALID_CHARGE',400)
 const bucket=env.KYC_BUCKET,parent=await sha(token)
 const link=await readObject(bucket,'checkout-links/'+parent)
 if(!link||link.kind!=='variable'||link.until<Date.now())return liveError('INVALID_LINK',404)
 const range=await checkoutOpenRange(bucket,link)
 if(!range)return liveError('CHECKOUT_UNAVAILABLE',403)
 if(amount_cents<range.min_cents||amount_cents>range.max_cents)return liveError('CHECKOUT_AMOUNT_LIMIT',422)
 // A random browser attempt, bound to this parent token, produces the same
 // private child token on retries. It never picks or modifies an existing sale.
 const childToken=await sha('checkout-variable-payment-v1|'+token+'|'+attempt)
 const key='checkout-links/'+await sha(childToken)
 let child=await readObject(bucket,key)
 if(!child){
   const ip=authClientIP(request)
   if(!await reserveAttempt(bucket,'checkout-buyer|'+parent+'|'+ip))return liveError('RATE_LIMIT',429)
   const candidate={kind:'variable_payment',parent,owner:link.owner,sale:newOrderId(),amount_cents,
     description:link.description,name:link.name,receiver_name:link.receiver_name??link.name,color:link.color,appearance:link.appearance,until:Date.now()+86400000}
   const added=await bucket.put(key,JSON.stringify(candidate),{onlyIf:{etagDoesNotMatch:'*'}})
   child=added?candidate:await readObject(bucket,key)
 }
 if(!child||child.kind!=='variable_payment'||child.parent!==parent||child.owner!==link.owner||
    child.amount_cents!==amount_cents)return liveError('REFERENCE_CONFLICT',409)
 if(child.until<Date.now())return liveError('INVALID_LINK',404)
 // The ordinary cash-in path owns policy checks, fees, reservations,
 // provider idempotency, settlement and all financial side effects.
 const result=await createLiveSale({id:child.sale,amount_cents:child.amount_cents,description:child.description,customer:input.customer},env,{id:child.owner},context,'checkout')
 if(!result.ok)return result
 const data=await result.json()
 if(data.status==='creating')return liveJson({status:'creating'},202)
 return liveJson({token:childToken,status:data.status},result.status)
}
async function publicCheckout(request,env,context){
 if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin)return liveError('INVALID_REQUEST',403)
 if(request.headers.get('content-type')?.startsWith('application/json'))return variableCheckoutCharge(request,env,context)
 const token=await (await bounded(request,64)).text()
 if(!checkoutTokenPattern.test(token))return liveError('INVALID_LINK',404)
 const link=await readObject(env.KYC_BUCKET,'checkout-links/'+await sha(token))
 if(!link||link.until<Date.now())return liveError('INVALID_LINK',404)
 if(link.kind==='variable'){
   const range=await checkoutOpenRange(env.KYC_BUCKET,link)
   if(!range)return liveError('CHECKOUT_UNAVAILABLE',403)
   return liveJson({status:'choose_amount',appearance:link.appearance,name:link.name,receiver_name:link.receiver_name??link.name,color:link.color,
     description:link.description,...range,requires_payer:(await selectChargeRoute(env,link.owner).catch(()=>null))?.route==='asaas',link_expires:new Date(link.until).toISOString()})
 }
 const checkoutKey=orderKey(link.owner,link.sale)
 const checkoutObj=await env.KYC_BUCKET.get(checkoutKey)
 let row=checkoutObj?await checkoutObj.json():null
 if(!row)return liveError('INVALID_LINK',404)
 if(reservedPaymentRoute(row)!=='pixup'&&['pending','creating'].includes(row.status)&&Date.now()-(row.last_checked??0)>=invoiceCheckInterval){
  const entry={key:checkoutKey,etag:checkoutObj.etag,row}
  try{await reconcileAlternateRoute(env,entry,Date.now(),context)}catch{}
  row=entry.row
 }
 if((isOpenCharge(row)||row.status==='paid')&&request.headers.get('X-Checkout-Visit')==='1'){
   const log=radarVisit(env,link,request).catch(()=>console.warn('checkout_location_unavailable'))
   if(context?.waitUntil)context.waitUntil(log)
   else await log
 }
 return liveJson(checkoutView(link,row))
}
export async function livePixRoutes(request,env,path,context){
  try{
    if(path.startsWith('/api/webhooks/routes/'))return await receiveRouteWebhook(request,env,path,context)
    if(path==='/api/webhooks/vega')return await cxIncoming(request,env)
    if(path==='/api/checkout')return await publicCheckout(request,env,context)
    if(path.startsWith(pixupWebhookPrefix)){
      const response=await receiveCashinWebhook(request,env,path,context)
      if(!response.ok)console.warn(JSON.stringify({event:'pixup_cashin_webhook_rejected',status:response.status}))
      return response
    }
    if(path==='/api/admin/pixup/snapshot')return await providerSnapshot(request,env,context)
    if(path==='/api/v1/pix/token/validate'||path.startsWith('/api/v1/pix/charges'))return await chargesApi(request,env,path,context)
    const session=env.KYC_BUCKET&&await current(request,env.KYC_BUCKET,env)
    if(!session)return liveError('NOT_SIGNED_IN',401)
    if(path==='/api/merchant/transfers')return await transferRoutes(request,env,session,{stateFor:withdrawalState,availableFunds:async(bucket,id,rows)=>await withdrawalFunds(bucket,id,rows)+balanceAdjustment(rows)-withdrawalDebit(rows)})
    if(path==='/api/merchant/pix/revision'){
      if(request.method!=='GET')return liveError('METHOD_NOT_ALLOWED',405)
      if(request.headers.get('X-Fuego-Account')!==session.id)return liveError('ACCOUNT_CHANGED',403)
      return liveJson({revision:await merchantRevision(env.KYC_BUCKET,session.id)})
    }
    if(path==='/api/merchant/connections')return await cxManage(request,env,session.id)
    if(path==='/api/merchant/med')return await merchantMed(request,env,session.id)
    if(path==='/api/merchant/checkout'){
      const key='checkout-preferences/'+session.id
      if(request.headers.get('X-Fuego-Account')!==session.id)return liveError('ACCOUNT_CHANGED',403)
      if(request.method==='GET')return liveJson({appearance:await readObject(env.KYC_BUCKET,key)})
      if(!['POST','PUT'].includes(request.method)||request.headers.get('Origin')!==new URL(request.url).origin)return liveError('INVALID_REQUEST',403)
      const input=hardenedJSON(await (await bounded(request,2048)).text())
      if(request.method==='PUT'){
        const appearance=checkoutAppearance(input)
        if(!appearance)return liveError('INVALID_REQUEST',400)
        await env.KYC_BUCKET.put(key,JSON.stringify(appearance))
        return liveJson({appearance})
      }
      const appearance=checkoutAppearance(await readObject(env.KYC_BUCKET,key)??input)
      if(!appearance)return liveError('INVALID_REQUEST',400)
      const {name,color}=appearance
      const receiver_name=checkoutReceiverName(input?.receiver_name,name)
      if(receiver_name===null)return liveError('INVALID_CHECKOUT_RECEIVER',400)
      if(input?.mode==='variable'){
        const config=checkoutValueConfig(input)
        if(!config)return liveError('INVALID_CHECKOUT_LIMITS',400)
        const {days,...values}=config
        const link={kind:'variable',owner:session.id,...values,name,receiver_name,color,appearance,until:Date.now()+days*86400000}
        if(!await checkoutOpenRange(env.KYC_BUCKET,link))return liveError('CHECKOUT_UNAVAILABLE',403)
        if(!await reserveAttempt(env.KYC_BUCKET,'checkout-link|'+session.id))return liveError('RATE_LIMIT',429)
        const token=freshCheckoutToken()
        if(!await env.KYC_BUCKET.put('checkout-links/'+await sha(token),JSON.stringify(link),{onlyIf:{etagDoesNotMatch:'*'}}))return liveError('RETRY',503)
        return liveJson({token,mode:'variable',receiver_name,expires_at:new Date(link.until).toISOString()},201)
      }
      if(input?.mode!==undefined&&input.mode!=='fixed')return liveError('INVALID_REQUEST',400)
      const sale=input?.sale
      if(!validReviewSaleId(sale))return liveError('INVALID_REQUEST',400)
      const row=await readObject(env.KYC_BUCKET,orderKey(session.id,sale))
      if(!row||!isOpenCharge(row)||!row.pix_code)return liveError('NOT_OPEN',409)
      const token=freshCheckoutToken()
      const link={owner:session.id,sale,name,receiver_name,color,appearance,until:Date.now()+86400000}
      if(!await env.KYC_BUCKET.put('checkout-links/'+await sha(token),JSON.stringify(link),{onlyIf:{etagDoesNotMatch:'*'}}))return liveError('RETRY',503)
      return liveJson({token,receiver_name})
    }
    if(request.method==='GET'&&path!==withdrawalPath){
      if(context?.waitUntil)context.waitUntil(recordNetwork(request,env,session.id))
      const params=new URL(request.url).searchParams
      const id=params.get('charge')
      return id?await merchantChargeStatus(env,id,session,context):await pollLiveSales(env,session,context,params.get('fresh')==='1')
    }
    if(request.method==='POST'){
      const account=request.headers.get('X-Fuego-Account')
      if(account&&account!==session.id)return liveError('NOT_SIGNED_IN',401)
      if(request.headers.get('Origin')!==new URL(request.url).origin)return liveError('ORIGIN_NOT_ALLOWED',403)
      if(!request.headers.get('content-type')?.startsWith('application/json'))return liveError('INVALID_REQUEST',415)
      if(path===withdrawalPath)return await submitWithdrawal(request,env,session,context)
      return await createLiveSale(hardenedJSON(await (await bounded(request,4096)).text()),env,session,context)
    }
    return liveError('METHOD_NOT_ALLOWED',405)
  }catch(failure){
    if(failure instanceof SyntaxError)return liveError('INVALID_REQUEST',400)
    if(failure instanceof RangeError)return liveError('REQUEST_TOO_LARGE',413)
    return liveError(failure instanceof ProviderError?'CHARGE_NOT_CONFIRMED':'CHARGE_SERVICE_UNAVAILABLE',502)
  }
}

// First checkout per charge. Location comes only from edge metadata.
const radarDay=t=>new Date(t-10800000).toISOString().slice(0,10)
async function radarWrite(bucket,owner,id,point,t,cents){
 const key='pulse/v1/'+radarDay(t)+'/'+owner+'/'+id+(cents?'-p':'-v')
 const data=JSON.stringify({...point,t,cents})
 const customMetadata={pulse:encodeURIComponent(data)}
 const added=await bucket.put(key,data,{onlyIf:{etagDoesNotMatch:'*'},customMetadata})
 if(!added&&(point.lat!=null||point.city)){
  const old=await bucket.get(key)
  if(old&&radarBetter(await old.json(),point))await bucket.put(key,data,{onlyIf:{etagMatches:old.etag},customMetadata})
 }
}
// Broad reference points only. Never label a state or country pin as a city.
const radarStates={AC:[-9,-70],AL:[-9.5,-36.6],AM:[-4,-64],AP:[1,-52],BA:[-12,-42],CE:[-5,-39],DF:[-15.8,-47.9],ES:[-19.5,-40.7],GO:[-16,-49],MA:[-5,-45],MG:[-18.5,-44.5],MS:[-20.5,-55],MT:[-13,-56],PA:[-4,-53],PB:[-7,-36.5],PE:[-8.4,-38],PI:[-7,-42.5],PR:[-25,-51.5],RJ:[-22.4,-42.7],RN:[-5.8,-36.5],RO:[-11,-63],RR:[2,-61],RS:[-30,-53],SC:[-27,-50.5],SE:[-10.6,-37.4],SP:[-22.3,-48.8],TO:[-10,-48]}
const radarNames={AC:'Acre',AL:'Alagoas',AP:'Amapá',AM:'Amazonas',BA:'Bahia',CE:'Ceará',DF:'Distrito Federal',ES:'Espírito Santo',GO:'Goiás',MA:'Maranhão',MT:'Mato Grosso',MS:'Mato Grosso do Sul',MG:'Minas Gerais',PA:'Pará',PB:'Paraíba',PR:'Paraná',PE:'Pernambuco',PI:'Piauí',RJ:'Rio de Janeiro',RN:'Rio Grande do Norte',RS:'Rio Grande do Sul',RO:'Rondônia',RR:'Roraima',SC:'Santa Catarina',SP:'São Paulo',SE:'Sergipe',TO:'Tocantins'}
function radarUF(raw){
 const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase()
 const value=norm(raw).replace(/^BR-/,'')
 return Object.keys(radarNames).find(k=>k===value||norm(radarNames[k])===value)||''
}
function radarText(value){
 if(typeof value!=='string')return ''
 try{value=decodeURIComponent(value)}catch{}
 return value.normalize('NFC').replace(/[^\p{L}\p{M} .'-]/gu,'').replace(/ +/g,' ').trim().slice(0,60)
}
export function radarRegion(event){
 const parts=String(event.label||'').split(' · ')
 const country=event.country||(parts.at(-1)==='Brasil (estado)'||parts.at(-1)==='Brasil (país)'?'BR':parts.at(-1))
 const explicit=radarUF(event.uf)||(event.country?'':parts.at(-1)==='BR'?radarUF(parts.at(-2)):parts.at(-1)==='Brasil (estado)'?radarUF(parts[0]):'')
 const city=radarText(event.city||(!event.country&&parts.at(-1)==='BR'&&(parts.length>2||parts.length===2&&!explicit)?parts[0]:''))
 if(city)event.city=city
 if(explicit)event.uf=explicit
 if(country==='BR')event.country='BR'
 const uf=resolveBrazil(event).uf
 if(uf){
  event.uf=uf
  event.state=radarNames[uf]
  event.label=(city?city+' · ':'')+event.state+' ('+uf+')'+(event.level===2?' · mapa estadual':event.level===4?' · município':'')
 }else if(city){
  event.label=city+(country&&country!=='XX'?' · '+country:'')+(event.level===1?' · mapa nacional':'')
 }
 return event
}
export function radarPoint(request){
 const cf=request.cf||{},get=k=>request.headers.get(k)
 const rawCountry=radarText(cf.country||get('CF-IPCountry')||get('X-Vercel-IP-Country')).toUpperCase()
 const isoRegion=cf.regionCode||get('CF-Region-Code')||''
 const country=['BRASIL','BRA','BRAZIL'].includes(rawCountry)||((!rawCountry||rawCountry==='XX')&&/^BR-[A-Z]{2}$/i.test(isoRegion))?'BR':rawCountry
 const region=country==='BR'?(radarUF(cf.regionCode)||radarUF(cf.region)||radarUF(get('CF-Region-Code'))||radarUF(get('CF-Region'))||radarUF(get('X-Vercel-IP-Country-Region'))):radarText(cf.regionCode).toUpperCase()
 const city=radarText(cf.city||get('CF-IPCity')||get('X-Vercel-IP-City'))
 const label=[city,region,country==='XX'?'':country].filter(Boolean).join(' · ')
 const coord=x=>x==null||!String(x).trim()?NaN:Number(x)
 const lat=coord(cf.latitude??get('CF-IPLatitude')),lon=coord(cf.longitude??get('CF-IPLongitude'))
 const geo={uf:country==='BR'?region:'',city,country}
 if(Math.abs(lat)<=90&&Math.abs(lon)<=180&&(lat||lon))return resolveBrazil({...geo,label:label||'Região aproximada',lat:Math.round(lat*100)/100,lon:Math.round(lon*100)/100,level:3})
 if(country==='BR'){
  const town=resolveBrazil({...geo,label,level:1})
  if(town.level===4)return town
  if(Object.hasOwn(radarStates,region)){
   const [lat,lon]=radarStates[region]
   return {...geo,label:region+' · Brasil (estado)',lat,lon,level:2}
  }
  return {...geo,label:'Brasil (país)',lat:-12,lon:-53,level:1}
 }
 return {...geo,label:label||'Sem localização',lat:null,lon:null,level:0}
}
const radarPrecision=p=>p?.level??(p?.lat==null?0:3)
function radarBetter(old,next){
 if(!old||radarPrecision(old)===0)return !!(next.city||next.uf||next.lat!=null)
 if(old.country&&old.country!=='XX'&&old.country!==next.country)return false
 if(old.uf&&next.uf!==old.uf||old.city&&old.city!==next.city)return false
 return !old.uf&&!!next.uf&&radarPrecision(old)===1
}
async function radarVisit(env,link,request){
 const bucket=env.KYC_BUCKET,t=Date.now(),key='pulse/first/'+link.owner+'/'+link.sale
 const point=radarPoint(request)
 const entry={point,t,device:accessDetails(request).device}
 const added=await bucket.put(key,JSON.stringify(entry),{onlyIf:{etagDoesNotMatch:'*'}})
 let visit=entry
 if(!added){
  const old=await bucket.get(key)
  visit=await old.json()
  if(radarBetter(visit.point,point)){
   const improved={...visit,point,t:visit.t}
   if(await bucket.put(key,JSON.stringify(improved),{onlyIf:{etagMatches:old.etag}}))visit=improved
   else visit=await readObject(bucket,key)
  }
 }
 await radarWrite(bucket,link.owner,link.sale,visit.point,visit.t,0)
 if(link.external)return
 const row=await readObject(bucket,orderKey(link.owner,link.sale))
 if(row?.status==='paid')await radarSale(env,link.owner,row)
}
export async function radarSale(env,owner,row){
 if(row.status!=='paid'||!row.approved_at)return
 const t=Date.parse(row.approved_at)
 if(!Number.isFinite(t)||!Number.isSafeInteger(row.amount_cents)||row.amount_cents<=0)return
 const prefix='pulse/first/'+owner+'/'
 let first=await readObject(env.KYC_BUCKET,prefix+row.id)
 if(!radarPrecision(first?.point)&&radarID(row.radar_id))first=await readObject(env.KYC_BUCKET,prefix+'web-'+row.radar_id)
 await radarWrite(env.KYC_BUCKET,owner,row.id,first?.point??{label:'Sem localização',lat:null,lon:null},t,row.amount_cents)
}
async function radarRead(request,env){
 if(request.method!=='GET')return liveError('METHOD',405)
 const url=new URL(request.url),admin=url.searchParams.get('role')==='admin',bucket=env.KYC_BUCKET
 const user=admin?await adminCanTest(request,env):await current(request,bucket)
 if(!user)return liveError('NOT_SIGNED_IN',401)
 if(!admin&&request.headers.has('X-Fuego-Account')&&request.headers.get('X-Fuego-Account')!==user.id)return liveError('ACCOUNT_CHANGED',409)
 const date=radarDay(Date.now()-(url.searchParams.get('day')==='1'?86400000:0))
 const prefix='pulse/v1/'+date+'/'+(admin?'':user.id+'/')
 let cursor,events=[],pages=0,partial=false
 do{
 const list=await bucket.list({prefix,cursor,limit:1000,include:['customMetadata']})
 for(const item of list.objects){
 const meta=item.customMetadata?.pulse
 try{
  const event=meta?JSON.parse(decodeURIComponent(meta)):await readObject(bucket,item.key)
  if(!event?.uf&&event?.lat==null&&typeof event?.label==='string'&&/(?:^| · )BR$/.test(event.label)){
   const parts=event.label.split(' · ')
   Object.assign(event,radarPoint({cf:{country:'BR',regionCode:parts.at(-2),city:event.city||(parts.length>2||parts.length===2&&!radarUF(parts[0])?parts[0]:'')},headers:new Headers()}))
  }
  if(event&&Number.isFinite(event.t)&&Number.isSafeInteger(event.cents))events.push(radarRegion(event))
  else partial=true
 }catch{partial=true}
 }
 cursor=list.truncated?list.cursor:undefined
 }while(cursor&&++pages<15)
 return liveJson({date,states:radarNames,events,partial:partial||!!cursor})
}

// Public, origin-bound site identifier. It never grants account or payment access.
const radarID=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)
export async function radarExternal(request,env){
 const bucket=env.KYC_BUCKET,origin=request.headers.get('Origin')
 if(request.method!=='POST')return liveError('METHOD',405)
 try{
  const input=hardenedJSON(await (await bounded(request,768)).text())
  if(new URL(request.url).pathname==='/api/radar/site'){
   if(origin!==new URL(request.url).origin)return liveError('ORIGIN_NOT_ALLOWED',403)
   const session=await current(request,bucket)
   if(!session)return liveError('NOT_SIGNED_IN',401)
   let site
   try{site=new URL(input.site)}catch{return liveError('INVALID_SITE',400)}
   if(site.protocol!=='https:'||site.username||site.password)return liveError('INVALID_SITE',400)
   const key='pulse/config/'+session.id+'/'+await sha(site.origin)
   const code=random(16)
   const saved=await bucket.put(key,JSON.stringify({code}),{onlyIf:{etagDoesNotMatch:'*'}})
   const publicCode=saved?code:(await readObject(bucket,key)).code
   await bucket.put('pulse/sites/'+publicCode,JSON.stringify({owner:session.id,origin:site.origin}))
   return liveJson({code:publicCode,origin:site.origin})
  }
  if(!radarID(input?.code)||!radarID(input?.visit))return liveError('INVALID_VISIT',400)
  const site=await readObject(bucket,'pulse/sites/'+input.code)
  if(!site||site.origin!==origin||await bucket.head('suspended/'+site.owner))return liveError('ORIGIN_NOT_ALLOWED',403)
  const ip=request.headers.get('CF-Connecting-IP')
  if(ip&&!await reserveAttempt(bucket,'radar|'+site.owner+'|'+ip+'|'+Math.floor(Date.now()/60000)))return liveError('LIMIT',429)
  await radarVisit(env,{owner:site.owner,sale:'web-'+input.visit,external:true},request)
  return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cache-Control':'no-store'}})
 }catch(e){return liveError(e instanceof SyntaxError||e instanceof RangeError?'INVALID_VISIT':'RADAR_UNAVAILABLE',e instanceof SyntaxError||e instanceof RangeError?400:503)}
}

// Alternate routes use one submission attempt per reserved reference.
// After any uncertain response, recover by exact reference; never issue a second Pix.
const routeOrderIndex=(route,external)=>'route-order-index/v1/'+route+'/'+external
async function routeEffects(env,merchant,row,context){
 if(!row.provider_id)return
 const effects=Promise.allSettled([cxEvent(env,merchant,row),radarSale(env,merchant,row),mirrorPixRecord(env,merchant,row),sendSalePush(env,merchant,row)])
 if(context?.waitUntil)context.waitUntil(effects);else await effects
}
async function routeOperationalError(env,route,error,service='cashin',ms=0){
 const code=routeSafeError(error)
 const http=/HTTP_(\d{3})$/.exec(code)?.[1]
 opsObserve(env,route+'_'+service,'error',http?Number(http):'UNAVAILABLE',ms)
 console.warn(JSON.stringify({event:'payment_route_error',route,code}))
 await env.KYC_BUCKET.put('admin/routes-last-error/v1/'+route,JSON.stringify({code,at:new Date().toISOString()})).catch(()=>{})
}
async function submitAlternateRoute(env,merchant,key,claim,row,payer,context){
 if(row.provider_id)return liveJson(publicSale(row))
 if(row.submit_started){
  const entry={key,etag:claim.etag,row}
  await reconcileAlternateRoute(env,entry,Date.now(),context)
  return liveJson(publicSale(entry.row),entry.row.status==='creating'?202:200)
 }
 if(row.payment_route==='asaas'&&!payer)return liveError('ROUTE_PAYER_REQUIRED',422)
 if(row.channel==='checkout'&&!await reserveAttempt(env.KYC_BUCKET,'pix-create|'+merchant))return liveError('RATE_LIMIT',429)
 // Index must exist before network submit, for authenticated callbacks.
 const ix=routeOrderIndex(row.payment_route,row.external_id)
 await env.KYC_BUCKET.put(ix,JSON.stringify({merchant,id:row.id}),{onlyIf:{etagDoesNotMatch:'*'}})
 row={...row,submit_started:Date.now()}
 const lock=await putLedgerOrder(env.KYC_BUCKET,key,row,{onlyIf:{etagMatches:claim.etag}})
 if(!lock)return liveJson(publicSale(await readObject(env.KYC_BUCKET,key)??row),202)
 const started=Date.now()
 try{
  await indexSplitRecipients(env.KYC_BUCKET,merchant,row)
  const normalized=await routeCreatePayment(env,row.payment_route,row.route_config_version,row,merchant,payer)
  const saved={...row,...normalized,...(normalized.status==='paid'?{confirmation_source:'provider_response'}:{})}
  if(!await putLedgerOrder(env.KYC_BUCKET,key,saved,{onlyIf:{etagMatches:lock.etag}}))return liveJson(publicSale(await readObject(env.KYC_BUCKET,key)??row),202)
  opsObserve(env,row.payment_route+'_cashin','ok','OK',Date.now()-started)
  await routeEffects(env,merchant,saved,context)
  return liveJson(publicSale(saved),201)
 }catch(e){
  await routeOperationalError(env,row.payment_route,e,'cashin',Date.now()-started)
  return liveJson(publicSale(row),202)
 }
}
async function reconcileAlternateRoute(env,entry,now,context,force=false){
 const row=entry.row
 if(!['asaas','pingou'].includes(row.payment_route)||!['creating','pending'].includes(row.status)||!row.submit_started||!force&&(now-(row.last_checked??0)<invoiceCheckInterval||now-row.submit_started<12000))return
 const bucket=env.KYC_BUCKET,checked={...row,last_checked:now}
 const lock=await putLedgerOrder(bucket,entry.key,checked,{onlyIf:{etagMatches:entry.etag}})
 if(!lock){entry.row=await readObject(bucket,entry.key)??row;return}
 entry.row=checked
 const started=Date.now()
 try{
  const result=await readRouteOrder(env,checked)
  opsObserve(env,row.payment_route+'_query','ok','OK',Date.now()-started)
  if(!result)return
  // Never publish a pending payment without a usable QR.
  if(result.status==='pending'&&!result.pix_code&&!checked.pix_code)return
  const saved={...checked,...result,...(result.status==='paid'?{confirmation_source:'provider_query'}:{})}
  if(!await putLedgerOrder(bucket,entry.key,saved,{onlyIf:{etagMatches:lock.etag}})){entry.row=await readObject(bucket,entry.key)??checked;return}
  entry.row=saved
  if(saved.status!==row.status||!row.provider_id)await routeEffects(env,entry.key.split('/')[1],saved,context)
 }catch(e){await routeOperationalError(env,row.payment_route,e,'query',Date.now()-started);if(force)throw e}
}
async function receiveRouteWebhook(request,env,path,context){
 if(request.method!=='POST')return liveError('METHOD_NOT_ALLOWED',405)
 const route=/^\/api\/webhooks\/routes\/(asaas|pingou)$/.exec(path)?.[1]
 if(!route)return liveError('NOT_FOUND',404)
 let raw,body
 try{raw=await (await bounded(request,32768)).text();body=hardenedJSON(raw)}catch{return liveError('INVALID_WEBHOOK',400)}
 const external=route==='asaas'?body?.payment?.externalReference:body?.data?.external_id
 if(!/^[a-f0-9]{64}$/.test(external??''))return liveJson({received:true})
 const index=await readObject(env.KYC_BUCKET,routeOrderIndex(route,external))
 if(!index)return liveJson({received:true})
 const key=orderKey(index.merchant,index.id),obj=await env.KYC_BUCKET.get(key)
 if(!obj)return liveError('CHARGE_NOT_READY',503)
 const row=await obj.json()
 if(row.payment_route!==route||row.external_id!==external)return liveError('INVALID_WEBHOOK',403)
 const config=await routeCredentials(env,route,'production',row.route_config_version)
 let authenticated=false
 if(route==='asaas'){
  const supplied=request.headers.get('asaas-access-token')??''
  authenticated=(await sha(supplied))===(await sha(config.webhookSecret))
 }else{
  const supplied=(request.headers.get('X-IcePay-Signature')??'').replace(/^sha256=/i,'').toLowerCase()
  if(/^[a-f0-9]{64}$/.test(supplied)){
   const k=await crypto.subtle.importKey('raw',vaultEncoder.encode(config.webhookSecret),{name:'HMAC',hash:'SHA-256'},false,['verify'])
   authenticated=await crypto.subtle.verify('HMAC',k,vaultBytes(supplied),vaultEncoder.encode(raw))
  }
 }
 if(!authenticated)return liveError('INVALID_WEBHOOK',403)
 if(row.status==='paid')return liveJson({received:true})
 if(!row.provider_id&&Date.now()-(row.submit_started??0)<30000)return liveError('CHARGE_NOT_READY',503)
 // The webhook is not payment evidence. Query the provider using the pinned key.
 const entry={key,row,etag:obj.etag}
 try{await reconcileAlternateRoute(env,entry,Date.now(),context,true)}catch{return liveError('ROUTE_QUERY_UNAVAILABLE',503)}
 if(['creating','pending'].includes(entry.row.status))return liveError('CHARGE_NOT_READY',503)
 return liveJson({received:true})
}
