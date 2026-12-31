// Routing is selected by the backend and frozen when the charge is reserved.
export const PAYMENT_ROUTES=Object.freeze({
 pixup:Object.freeze({id:'pixup',name:'SHILDREM ROUT1',provider:'Pixup',enabled:true}),
 asaas:Object.freeze({id:'asaas',name:'XGATE ROUTE 2',provider:'Asaas',enabled:false}),
 pingou:Object.freeze({id:'pingou',name:'PINGOU XGATE',provider:'Pingou Cash',enabled:false})
})
const sellerRouteKey=id=>'admin/payment-routes/'+id
export function savedSellerRoute(saved){
 const active=saved?.active_route??'pixup'
 if(!Object.hasOwn(PAYMENT_ROUTES,active))throw Error('PAYMENT_ROUTE_UNAVAILABLE')
 return {active_route:active,planned_route:['asaas','pingou'].includes(saved?.planned_route)?saved.planned_route:null,updated_at:saved?.updated_at??null}
}
export async function readSellerRoute(bucket,id){
 const entry=await bucket.get(sellerRouteKey(id))
 return savedSellerRoute(entry?await entry.json():null)
}
export function orderPaymentRoute(row){
 // Legacy issued cash-ins were all processed by Pixup.
 return row.payment_route??(row.provider_id?'pixup':null)
}
export function reservedPaymentRoute(row){return row?.payment_route??'pixup'}
const paymentRoutesJSON=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}})
export async function changeSellerRoute(request,bucket,id,audit,bound,env){
 if(!await bucket.head('accounts/'+id))return paymentRoutesJSON({error:'ACCOUNT_NOT_FOUND'},404)
 if(request.method==='GET')return paymentRoutesJSON(await readSellerRoute(bucket,id))
 if(request.method!=='POST')return paymentRoutesJSON({error:'METHOD_NOT_ALLOWED'},405)
 let body
 try{body=hardenedJSON(await (await bound(request,2048)).text())}catch{return paymentRoutesJSON({error:'INVALID_ROUTE'},400)}
 if(!body||!Object.hasOwn(PAYMENT_ROUTES,body.route))return paymentRoutesJSON({error:'INVALID_ROUTE'},400)
 const key=sellerRouteKey(id),entry=await bucket.get(key),previous=savedSellerRoute(entry?await entry.json():null)
 // A planned route is NEVER an active provider or silent fallback.
 const eligible=body.route==='pixup'||(await routeSettings(bucket,body.route)).mode==='active'
 const next={active_route:eligible?body.route:previous.active_route,planned_route:eligible?null:body.route,updated_at:new Date().toISOString()}
 if(previous.active_route===next.active_route&&previous.planned_route===next.planned_route)return paymentRoutesJSON(previous)
 const saved=await bucket.put(key,JSON.stringify(next),{onlyIf:entry?{etagMatches:entry.etag}:{etagDoesNotMatch:'*'}})
 if(!saved)return paymentRoutesJSON({error:'ROUTE_CHANGED'},409)
 await audit(bucket,'seller_route_updated',id+' · '+PAYMENT_ROUTES[body.route].name+(next.planned_route?' · planejamento':' · efetiva'))
 return paymentRoutesJSON(next)
}
const routeDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
export function calculateRouteStats(records,sellers,days,now=Date.now(),partial=false){
 const calendar=Array.from({length:days},(_,i)=>routeDay.format(now-(days-1-i)*86400000))
 const from=calendar[0],to=calendar.at(-1)
 const routes=Object.values(PAYMENT_ROUTES).map(route=>({...route,assigned:0,planned:0,generated:0,approved:0,pending:0,closed:0,issued_cents:0,amount_cents:0,series:calendar.map(date=>({date,approved:0,generated:0,amount_cents:0}))}))
 const map=new Map(routes.map(r=>[r.id,r])),dayIndexes=new Map(calendar.map((date,i)=>[date,i])),seen=new Set()
 let unknown=0,unissued=0,invalid=0,duplicates=0
 for(const seller of sellers){if(map.has(seller.active_route))map.get(seller.active_route).assigned++;if(map.has(seller.planned_route))map.get(seller.planned_route).planned++}
 for(const {cashout,row} of records){
  if(cashout||!row)continue
  const stamp=Date.parse(row.created_at)
  if(!Number.isFinite(stamp)){invalid++;continue}
  const day=routeDay.format(stamp)
  if(day<from||day>to)continue
  if(!row.provider_id){unissued++;continue}
  const route=map.get(orderPaymentRoute(row))
  if(!route){unknown++;continue}
  const identity=route.id+'|'+row.provider_id
  if(seen.has(identity)){duplicates++;continue}seen.add(identity)
  const series=route.series[dayIndexes.get(day)]
  route.generated++;series.generated++
  const valid=Number.isSafeInteger(row.amount_cents)&&row.amount_cents>0
  if(valid)route.issued_cents+=row.amount_cents;else invalid++
  if(row.status==='paid'){
   route.approved++;series.approved++
   if(valid){route.amount_cents+=row.amount_cents;series.amount_cents+=row.amount_cents}
  }else if(row.status==='pending'&&(!row.expires_at||Date.parse(row.expires_at)>now))route.pending++
  else route.closed++
 }
 return {routes:routes.map(route=>({...route,conversion:route.generated?route.approved/route.generated:null})),sellers,from,to,days,partial:partial||invalid>0||duplicates>0||unknown>0,unknown,unissued,invalid,duplicates,updated_at:new Date(now).toISOString()}
}
export async function listRouteSellers(bucket){
 let cursor,partial=false
 const sellers=[]
 for(let pageNo=0;pageNo<100;pageNo++){
  const page=await bucket.list({prefix:'accounts/',limit:1000,cursor})
  for(let offset=0;offset<page.objects.length;offset+=32){
   const group=await Promise.all(page.objects.slice(offset,offset+32).map(async ({key})=>{
    const id=key.slice('accounts/'.length)
    if(!/^[a-f0-9]{64}$/.test(id))return null
    const [record,route]=await Promise.all([bucket.get(key),readSellerRoute(bucket,id).catch(()=>null)])
    if(!record)return null
    const {name,email}=await record.json()
    if(!route)partial=true
    return {id,name:name??'',email:email??'',...(route??{active_route:null,planned_route:null})}
   }))
   if(group.some(x=>!x))partial=true
   sellers.push(...group.filter(Boolean))
  }
  if(!page.truncated)break
  cursor=page.cursor
  if(pageNo===99||!cursor){partial=true;break}
 }
 return {sellers:sellers.sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')),partial}
}
// Dormant Asaas adapter. No production calls until customer identification,
// webhook authentication, reconciliation and uncertain-submission handling are homologated.
export async function asaasRouteRequest(config,path,{method='GET',body}={},transport=fetch){
 if(!config?.accessToken||typeof config.accessToken!=='string'||!['sandbox','production'].includes(config.environment))throw Error('ASAAS_NOT_CONFIGURED')
 const origin=config.environment==='sandbox'?'https://api-sandbox.asaas.com':'https://api.asaas.com'
 if(!/^\/v3\/(?:payments(?:\/[a-zA-Z0-9_-]+(?:\/pixQrCode)?)?(?:\?externalReference=[a-zA-Z0-9_-]+)?|customers(?:\?externalReference=[a-zA-Z0-9_-]+)?|finance\/balance)$/.test(path))throw Error('ASAAS_INVALID_PATH')
 const response=await transport(origin+path,{method,redirect:'error',headers:{access_token:config.accessToken,'Content-Type':'application/json',Accept:'application/json','User-Agent':'FuegoPay/1.0'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)})
 if(!response.ok)throw Error('ASAAS_HTTP_'+response.status)
 return response.json()
}
export async function asaasPrepareCharge(config,{customer,amount_cents,dueDate,reference},transport=fetch){
 if(!/^cus_[a-zA-Z0-9]+$/.test(customer??'')||!Number.isSafeInteger(amount_cents)||amount_cents<1||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate??'')||typeof reference!=='string'||!reference||reference.length>100)throw Error('ASAAS_INVALID_CHARGE')
 return asaasRouteRequest(config,'/v3/payments',{method:'POST',body:{customer,billingType:'PIX',value:amount_cents/100,dueDate,externalReference:reference}},transport)
}
export async function asaasReadCharge(config,id,transport=fetch){
 if(!/^pay_[a-zA-Z0-9]+$/.test(id??''))throw Error('ASAAS_INVALID_PAYMENT')
 return asaasRouteRequest(config,'/v3/payments/'+id,{},transport)
}
export async function asaasReadQr(config,id,transport=fetch){
 if(!/^pay_[a-zA-Z0-9]+$/.test(id??''))throw Error('ASAAS_INVALID_PAYMENT')
 return asaasRouteRequest(config,'/v3/payments/'+id+'/pixQrCode',{},transport)
}

// Provider configuration is isolated by environment and immutable credential version.
// No credential value is returned to the admin browser or to a seller.
const routeConfigKey=id=>'admin/routes/v1/'+id
const routeSecretKey=(id,environment,version)=>'admin/routes-vault/v1/'+id+'/'+environment+'/'+version
async function routeSettings(bucket,id){
 const item=await bucket.get(routeConfigKey(id))
 return item?await item.json():{mode:'disabled',fallback_to_pixup:false,versions:{},checks:{},logs:[]}
}
function publicRouteSettings(id,s){
 return {id,mode:s.mode,enabled:s.mode==='active',fallback_to_pixup:!!s.fallback_to_pixup,
  configured:{sandbox:!!s.versions?.sandbox,production:!!s.versions?.production},checks:s.checks??{},logs:(s.logs??[]).slice(0,12),updated_at:s.updated_at??null}
}
async function routePublicConfig(env,id){
 if(id==='pixup')return {id,mode:'active',enabled:true,configured:{production:await pixupIsConfigured(env)},checks:{},logs:[]}
 return {...publicRouteSettings(id,await routeSettings(env.KYC_BUCKET,id)),last_error:await readObject(env.KYC_BUCKET,'admin/routes-last-error/v1/'+id)}
}
async function routeEncrypt(env,id,environment,version,secret){
 const key=routeSecretKey(id,environment,version),iv=crypto.getRandomValues(new Uint8Array(12))
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:vaultEncoder.encode(key)},await pixupVaultKey(env),vaultEncoder.encode(JSON.stringify(secret)))
 await env.KYC_BUCKET.put(key,JSON.stringify({iv:vaultHex(iv),ciphertext:vaultHex(new Uint8Array(ciphertext))}),{onlyIf:{etagDoesNotMatch:'*'}})
}
async function routeCredentials(env,id,environment,version){
 if(!['asaas','pingou'].includes(id)||!['sandbox','production'].includes(environment)||! /^[a-f0-9-]{36}$/.test(version??''))throw Error('ROUTE_NOT_CONFIGURED')
 const key=routeSecretKey(id,environment,version),obj=await env.KYC_BUCKET.get(key)
 if(!obj)throw Error('ROUTE_NOT_CONFIGURED')
 const saved=await obj.json()
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:vaultBytes(saved.iv),additionalData:vaultEncoder.encode(key)},await pixupVaultKey(env),vaultBytes(saved.ciphertext))
 return {...JSON.parse(new TextDecoder().decode(plain)),environment}
}
export async function pingouRouteRequest(config,path,{method='GET',body}={},transport=fetch){
 if(!config?.accessToken||!['sandbox','production'].includes(config.environment))throw Error('PINGOU_NOT_CONFIGURED')
 if(!/^\/api\/v1\/(?:balance|pix\/(?:charge|create|status(?:\?(?:id|external_id)=[a-zA-Z0-9_-]+)?))$/.test(path))throw Error('PINGOU_INVALID_PATH')
 const url='https://api.pingocash.com.br'+(config.environment==='sandbox'?'/sandbox':'')+path
 const response=await transport(url,{method,redirect:'error',headers:{Authorization:'Bearer '+config.accessToken,'Content-Type':'application/json',Accept:'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)})
 if(!response.ok)throw Error('PINGOU_HTTP_'+response.status)
 const result=await response.json()
 if(result?.success!==true||!result.data)throw Error('PINGOU_RESPONSE_INVALID')
 return result.data
}
function routeSafeError(e){return /^(?:ASAAS|PINGOU|ROUTE)_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'ROUTE_CONNECTION_FAILED'}
function routeAmount(value){
 if(typeof value!=='number'&&typeof value!=='string'||!/^\d+(?:\.\d{1,2})?$/.test(String(value)))return null
 const cents=Math.round(Number(value)*100)
 return Number.isSafeInteger(cents)?cents:null
}
export async function routeProbe(id,config,transport=fetch){
 const start=Date.now()
 try{
  const raw=id==='asaas'?await asaasRouteRequest(config,'/v3/finance/balance',{},transport):await pingouRouteRequest(config,'/api/v1/balance',{},transport)
  const balance_cents=routeAmount(raw.balance)
  if(balance_cents===null||raw.currency&&raw.currency!=='BRL')throw Error('ROUTE_RESPONSE_INVALID')
  return {ok:true,balance_cents,latency_ms:Date.now()-start,checked_at:new Date().toISOString()}
 }catch(e){return {ok:false,code:routeSafeError(e),latency_ms:Date.now()-start,checked_at:new Date().toISOString()}}
}
async function adminRouteConfiguration(request,env,id,audit,bound){
 if(!['asaas','pingou'].includes(id))return paymentRoutesJSON({error:'INVALID_ROUTE'},400)
 if(request.method==='GET')return paymentRoutesJSON(await routePublicConfig(env,id))
 if(request.method!=='POST')return paymentRoutesJSON({error:'METHOD_NOT_ALLOWED'},405)
 let body
 try{body=hardenedJSON(await (await bound(request,4096)).text())}catch{return paymentRoutesJSON({error:'INVALID_ROUTE_CONFIG'},400)}
 if(!body||typeof body!=='object')return paymentRoutesJSON({error:'INVALID_ROUTE_CONFIG'},400)
 const bucket=env.KYC_BUCKET,key=routeConfigKey(id),entry=await bucket.get(key)
 const current=entry?await entry.json():await routeSettings(bucket,id)
 const next={...current,versions:{...current.versions},checks:{...current.checks},logs:[...(current.logs??[])]}
 const environment=body.environment
 if(['save','test'].includes(body.action)&&!['sandbox','production'].includes(environment))return paymentRoutesJSON({error:'INVALID_ENVIRONMENT'},400)
 if(body.action==='save'){
  if(environment==='production'&&current.mode==='active')return paymentRoutesJSON({error:'ROUTE_PAUSE_BEFORE_ROTATION'},409)
  if(typeof body.access_token!=='string'||!/^\S{8,1024}$/.test(body.access_token)||typeof body.webhook_secret!=='string'||!/^\S{16,256}$/.test(body.webhook_secret))return paymentRoutesJSON({error:'INVALID_ROUTE_CREDENTIALS'},422)
  const version=crypto.randomUUID()
  await routeEncrypt(env,id,environment,version,{accessToken:body.access_token,webhookSecret:body.webhook_secret})
  next.versions[environment]=version;delete next.checks[environment]
 }else if(body.action==='test'){
  if(!current.versions?.[environment])return paymentRoutesJSON({error:'ROUTE_NOT_CONFIGURED'},422)
  next.checks[environment]=await routeProbe(id,await routeCredentials(env,id,environment,current.versions[environment]))
 }else if(body.action==='mode'){
  if(!['active','maintenance','disabled'].includes(body.mode))return paymentRoutesJSON({error:'INVALID_MODE'},422)
  if(body.mode==='active'&&(!current.checks?.sandbox?.ok||!current.checks?.production?.ok||body.confirm!==true))return paymentRoutesJSON({error:'ROUTE_HOMOLOGATION_REQUIRED'},409)
  next.mode=body.mode
 }else if(body.action==='fallback'){
  if(typeof body.enabled!=='boolean')return paymentRoutesJSON({error:'INVALID_ROUTE_CONFIG'},422)
  next.fallback_to_pixup=body.enabled
 }else return paymentRoutesJSON({error:'INVALID_ROUTE_ACTION'},400)
 next.updated_at=new Date().toISOString()
 next.logs=[{action:body.action,environment:environment??null,mode:next.mode,at:next.updated_at,...(body.action==='test'?{ok:next.checks[environment].ok,code:next.checks[environment].code??null}: {})},...next.logs].slice(0,30)
 if(!await bucket.put(key,JSON.stringify(next),{onlyIf:entry?{etagMatches:entry.etag}:{etagDoesNotMatch:'*'}}))return paymentRoutesJSON({error:'ROUTE_CHANGED'},409)
 await audit(bucket,'route_configuration',id+' · '+body.action)
 return paymentRoutesJSON(publicRouteSettings(id,next))
}
export async function selectChargeRoute(env,merchant){
 const selected=(await readSellerRoute(env.KYC_BUCKET,merchant)).active_route
 if(selected==='pixup')return {route:'pixup'}
 const s=await routeSettings(env.KYC_BUCKET,selected)
 if(s.mode==='active'&&s.versions?.production)return {route:selected,version:s.versions.production}
 if(s.fallback_to_pixup)return {route:'pixup'}
 throw Error('PAYMENT_ROUTE_UNAVAILABLE')
}
function routePayer(customer){
 const name=typeof customer?.name==='string'?customer.name.trim(): ''
 const document=String(customer?.document??customer?.cpfCnpj??customer?.cpf??'').replace(/\D/g,'')
 if(name.length<3||name.length>100||![11,14].includes(document.length))return null
 const email=typeof customer.email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)?customer.email.slice(0,160):undefined
 return {name,document,email}
}
async function createAsaasCustomer(config,payer,reference){
 const matches=await asaasRouteRequest(config,'/v3/customers?externalReference='+reference)
 if(!Array.isArray(matches.data))throw Error('ASAAS_RESPONSE_INVALID')
 if(matches.data.length===1&&matches.data[0].cpfCnpj?.replace(/\D/g,'')===payer.document)return matches.data[0].id
 if(matches.data.length)throw Error('ASAAS_CUSTOMER_CONFLICT')
 const result=await asaasRouteRequest(config,'/v3/customers',{method:'POST',body:{name:payer.name,cpfCnpj:payer.document,...(payer.email?{email:payer.email}:{}),externalReference:reference,notificationDisabled:true}})
 return result.id
}
// Normalize only a provider record whose reference, value and identity match.
export function normalizeRoutePayment(id,raw,external,amount,providerId=null,environment='production'){
 if(!raw||typeof raw.id!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(raw.id)||providerId&&providerId!==raw.id)return null
 const asaas=id==='asaas'
 if(asaas?(raw.externalReference!==external||raw.billingType!=='PIX'||routeAmount(raw.value)!==amount):(raw.external_id!==external||routeAmount(raw.amount)!==amount||raw.type&&raw.type!=='pix_in'||raw.currency&&raw.currency!=='BRL'))return null
 const status=asaas?({RECEIVED:'paid',PENDING:'pending',CONFIRMED:'pending',OVERDUE:'cancelled',REFUNDED:'cancelled'})[raw.status]:({paid:'paid',pending:'pending',processing:'pending',expired:'cancelled',failed:'failed',cancelled:'cancelled',...(environment==='sandbox'?{completed:'paid'}:{})})[raw.status]
 if(!status)return null
 return {provider_id:raw.id,external_id:external,status,fee_cents:asaas?null:routeAmount(raw.fee),approved_at:status==='paid'?new Date().toISOString():null,...(!asaas&&typeof raw.copy_paste==='string'&&raw.copy_paste.length>20?{pix_code:raw.copy_paste}:{})}
}
function routeExpiry(value){
 if(typeof value!=='string'||!value)return null
 const iso=value.replace(' ','T')
 const timestamp=Date.parse(/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(iso)?iso+'-03:00':iso)
 return Number.isFinite(timestamp)?new Date(timestamp).toISOString():null
}
async function routeCreatePayment(env,route,version,row,merchant,payer){
 const config=await routeCredentials(env,route,'production',version)
 const external=row.external_id
 if(route==='asaas'){
  if(!payer)throw Error('ASAAS_PAYER_REQUIRED')
  const customer=await createAsaasCustomer(config,payer,await sha(merchant+'|'+payer.document))
  const raw=await asaasPrepareCharge(config,{customer,amount_cents:row.amount_cents,reference:external,dueDate:routeDay.format(Date.now())})
  const normalized=normalizeRoutePayment(route,raw,external,row.amount_cents)
  if(!normalized)throw Error('ASAAS_RESPONSE_INVALID')
  if(normalized.status==='pending'){
   const qr=await asaasReadQr(config,normalized.provider_id)
   if(typeof qr.payload!=='string'||!qr.payload)throw Error('ASAAS_QR_INVALID')
   normalized.pix_code=qr.payload;normalized.expires_at=routeExpiry(qr.expirationDate)
  }
  return normalized
 }
 const raw=await pingouRouteRequest(config,'/api/v1/pix/charge',{method:'POST',body:{amount:row.amount_cents/100,description:row.description,external_id:external,expiration_minutes:30,...(payer?{payer:{name:payer.name,document:payer.document}}:{})}})
 const result=normalizeRoutePayment(route,raw,external,row.amount_cents)
 if(!result)throw Error('PINGOU_RESPONSE_INVALID')
 if(result.status==='pending'&&!result.pix_code)throw Error('PINGOU_QR_INVALID')
 result.expires_at=new Date(Date.now()+30*60000).toISOString()
 return result
}
async function readRouteOrder(env,row){
 const id=row.payment_route,config=await routeCredentials(env,id,'production',row.route_config_version)
 let raw
 if(id==='asaas'){
  if(row.provider_id)raw=await asaasReadCharge(config,row.provider_id)
  else{
   const found=await asaasRouteRequest(config,'/v3/payments?externalReference='+row.external_id)
   if(!Array.isArray(found.data)||found.data.length!==1)return null
   raw=found.data[0]
  }
 }else{raw=await pingouRouteRequest(config,'/api/v1/pix/status?'+(row.provider_id?'id='+encodeURIComponent(row.provider_id):'external_id='+encodeURIComponent(row.external_id)));if(raw.type!=='pix_in')return null}
 const normalized=normalizeRoutePayment(id,raw,row.external_id,row.amount_cents,row.provider_id)
 if(normalized?.status==='pending'&&!row.pix_code&&id==='asaas'){
  const qr=await asaasReadQr(config,normalized.provider_id)
  if(typeof qr.payload==='string'&&qr.payload){normalized.pix_code=qr.payload;normalized.expires_at=routeExpiry(qr.expirationDate)}
 }
 return normalized
}
