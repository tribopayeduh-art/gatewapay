// Bounded, privacy-preserving passive operational sampling. No request bodies,
// URLs, account identifiers, IPs, tokens or destination keys are stored.
const opsServices=['pixup_cashin','pixup_cashout','pixup_query','pixup_account','pixup_med','asaas_cashin','asaas_query','pingou_cashin','pingou_query','supabase_sync','supabase_read','push','utmify','xtracky','vega']
const opsLastSample=new Map()
const opsHour=3600000
export function opsCategory(path){
  const p=path.split('?')[0]
  return p==='/v2/transactions/cashin'?'pixup_cashin':p==='/v2/transactions/cashout'?'pixup_cashout':
    p.startsWith('/v2/account/infractions')?'pixup_med':(p.startsWith('/v2/account/transactions')||p.startsWith('/v2/transactions/'))?'pixup_query':'pixup_account'
}
function opsCode(code){
  if(typeof code==='number'&&Number.isInteger(code)&&code>=100&&code<=599)return 'HTTP_'+code
  if(typeof code==='string'&&/^HTTP_[1-5][0-9]{2}$/.test(code))return code
  return ['OK','QUEUED','TIMEOUT','TRANSPORT','AUTH','INVALID_RESPONSE','UNAVAILABLE','REJECTED','EXPIRED'].includes(code)?code:'UNAVAILABLE'
}
export function opsObserve(env,service,outcome,code,ms,now=Date.now(),diagnostic){
  const ctx=env?.opsContext,b=env?.cacheIdentity?.KYC_BUCKET??env?.KYC_BUCKET
  if(!ctx?.waitUntil||!b||!opsServices.includes(service)||!['ok','error','queued'].includes(outcome))return
  code=opsCode(code)
  incidentSchedule(ctx,b,service,outcome,code,/^HTTP_/.test(code)?Number(code.slice(5)):0,ms,now,diagnostic)
  const sample=service+'/'+outcome+'/'+code
  if(now-(opsLastSample.get(sample)??-Infinity)<(outcome==='error'?5000:15000))return
  if(opsLastSample.size>=512)opsLastSample.delete(opsLastSample.keys().next().value)
  opsLastSample.set(sample,now)
  ms=Number.isFinite(ms)?Math.max(0,Math.min(120000,Math.round(ms))):0
  try{ctx.waitUntil(opsRecord(b,service,outcome,code,ms,now).catch(()=>console.warn('OPS_MONITOR_UNAVAILABLE')))}catch{}
}
async function opsRecord(b,service,outcome,code,ms,now){
  const hour=Math.floor(now/opsHour),key='ops-monitor/v1/'+service+'/'+String(hour%24).padStart(2,'0')
  for(let attempt=0;attempt<3;attempt++){
    const old=await b.get(key),prior=old?await old.json():null
    if(prior?.hour>hour)return // delayed write cannot overwrite a newer slot.
    const r=prior?.hour===hour?prior:{hour,service,ok:0,error:0,queued:0,ms:0,max:0,last:null,last_error:null}
    r[outcome]++;r.ms+=ms;r.max=Math.max(r.max,ms)
    const sample={at:now,outcome,code,ms}
    if(!r.last||r.last.at<=now)r.last=sample
    if(outcome==='error'&&(!r.last_error||r.last_error.at<=now))r.last_error=sample
    if(await b.put(key,JSON.stringify(r),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'},customMetadata:{opsV1:JSON.stringify(r)}}))return
  }
  throw Error('MONITOR_CONFLICT')
}
async function readOpsMonitor(bucket,now=Date.now()){
  const hour=Math.floor(now/opsHour),listing=await bucket.list({prefix:'ops-monitor/v1/',limit:500,include:['customMetadata']})
  let partial=listing.truncated===true
  const data=new Map(opsServices.map(service=>[service,{service,ok:0,error:0,queued:0,ms:0,max:0,last:null,last_error:null}]))
  for(const obj of listing.objects){
    let r
    try{r=JSON.parse(obj.customMetadata?.opsV1??'null')}catch{}
    if(!r||!data.has(r.service)||!Number.isSafeInteger(r.hour)){partial=true;continue}
    if(r.hour<hour-23||r.hour>hour)continue
    if(!['ok','error','queued','ms','max'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0)){partial=true;continue}
    const t=data.get(r.service)
    for(const key of ['ok','error','queued','ms'])t[key]+=r[key]
    t.max=Math.max(t.max,r.max)
    for(const key of ['last','last_error']){
      const x=r[key]
      if(x&&Number.isSafeInteger(x.at)&&x.at<=now&&x.at>= (hour-23)*opsHour&&['ok','error','queued'].includes(x.outcome)&&Number.isFinite(x.ms)&&(!t[key]||t[key].at<x.at))
        t[key]={at:x.at,outcome:x.outcome,code:opsCode(x.code),ms:x.ms}
    }
  }
  return {sampled:true,partial,window_hours:24,updated_at:new Date(now).toISOString(),items:[...data.values()].map(({ms,...r})=>{
    const count=r.ok+r.error+r.queued
    return {...r,samples:count,average_ms:count?Math.round(ms/count):null,max_ms:count?r.max:null}
  })}
}

// The ledger is the durable audit source. The old human-readable admin audit
// is retained, but this endpoint never scans unrelated orders or reconstructs
// historical balance from present-day balances.
const financeAuditKinds=['adjustment','manual_deposit','sale_review','withdrawal']
async function financeAudit(request,bucket){
  const params=new URL(request.url).searchParams,merchant=params.get('merchant')??'',kind=params.get('kind')??'',from=params.get('from')??'',to=params.get('to')??''
  const date=/^\d{4}-\d{2}-\d{2}$/
  if(merchant&&!/^[a-f0-9]{64}$/.test(merchant)||kind&&!financeAuditKinds.includes(kind)||from&&!date.test(from)||to&&!date.test(to)||from&&to&&from>to)return liveError('INVALID_FILTERS',400)
  const page=Number(params.get('page')??1)
  if(!Number.isSafeInteger(page)||page<1||page>10000)return liveError('INVALID_PAGE',400)
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
  const rows=[]
  let partial=false
  async function collect(key){
    const id=key.slice('pix-withdrawals/'.length)
    if(!/^[a-f0-9]{64}$/.test(id))return
    try{
      const src=await readObject(bucket,key)
      if(src===null||src===undefined)return
      if(!Array.isArray(src)){partial=true;return}
      for(const r of src){
        const type=r.kind??'withdrawal'
        if(!financeAuditKinds.includes(type)||kind&&type!==kind)continue
        const stamp=Date.parse(r.created_at)
        if(!Number.isFinite(stamp)||typeof r.id!=='string'){partial=true;continue}
        const d=day.format(stamp)
        if(from&&d<from||to&&d>to)continue
        const cents=n=>Number.isSafeInteger(n)?n:null
        rows.push({merchant:id,id:r.id,kind:type,at:r.created_at,status:typeof r.status==='string'?r.status:'recorded',
          amount_cents:cents(type==='withdrawal'?r.amount_cents:r.delta_cents),
          fee_cents:type==='withdrawal'?cents(r.fee_cents):null,
          net_cents:type==='withdrawal'?cents(r.net_cents):null,
          before_cents:cents(r.audit_before_cents),after_cents:cents(r.audit_after_cents),negative_authorized:r.kind==='adjustment'&&r.allow_negative===true&&r.audit_after_cents<0,
          sale_id:type==='sale_review'?r.sale_id??null:null,
          reason:String(r.reason??r.rejection_reason??'').slice(0,300)})
      }
    }catch{partial=true}
  }
  if(merchant)await collect('pix-withdrawals/'+merchant)
  else{
    let cursor
    for(let pg=0;pg<16;pg++){
      const list=await bucket.list({prefix:'pix-withdrawals/',limit:128,cursor})
      for(let i=0;i<list.objects.length;i+=12)await Promise.all(list.objects.slice(i,i+12).map(o=>collect(o.key)))
      if(!list.truncated)break
      if(!list.cursor||pg===15){partial=true;break}
      cursor=list.cursor
    }
  }
  rows.sort((a,b)=>b.at.localeCompare(a.at)||a.id.localeCompare(b.id)||a.merchant.localeCompare(b.merchant))
  const totals={adjustment:0,manual_deposit:0,sale_review:0,withdrawal:0}
  for(const r of rows)totals[r.kind]++
  const size=50,items=rows.slice((page-1)*size,page*size)
  const names=new Map()
  await Promise.all([...new Set(items.map(r=>r.merchant))].map(async id=>{
    try{const acc=await readObject(bucket,'accounts/'+id);names.set(id,acc?.name??acc?.email??'Conta não localizada')}
    catch{names.set(id,'Conta não localizada')}
  }))
  return liveJson({items:items.map(r=>({...r,name:names.get(r.merchant)})),totals,count:rows.length,page,next:page*size<rows.length,partial,updated_at:new Date().toISOString()})
}

// Error center: sampled and bounded; all dimensions are allowlisted. The
// reporter uses the original storage and never awaits work on the API path.
const incidentApiServices=['api_pix_create','api_pix_status','api_pix_token','api_pix_webhook','api_cashout','api_transfer','api_checkout','api_auth','api_admin','api_merchant','api_other']
const incidentServices=[...incidentApiServices,...opsServices]
const incidentFinancial=new Set(['api_pix_create','api_pix_status','api_pix_webhook','api_cashout','api_transfer','api_checkout','pixup_cashin','pixup_cashout','pixup_query','asaas_cashin','asaas_query','pingou_cashin','pingou_query'])
const incidentKnownCodes=new Set(['SERVICE_UNAVAILABLE','RATE_LIMIT','LIMIT','INVALID_TOKEN','NOT_SIGNED_IN','ORIGIN_NOT_ALLOWED','ACQUIRER_AMOUNT_LIMIT','ACQUIRER_CASHIN_NOT_AUTHORIZED','ACQUIRER_CONNECTION_TIMEOUT','ACQUIRER_DAILY_LIMIT','CHARGE_NOT_CONFIRMED','CHARGE_NOT_FOUND','CHARGE_NOT_READY','CHARGE_SERVICE_UNAVAILABLE','MERCHANT_CHARGE_LIMIT','MERCHANT_PIX_PAUSED','CHECKOUT_AMOUNT_LIMIT','PIXUP_NOT_CONFIGURED','INVALID_CHARGE','INVALID_PARAMETER','INTERNAL_ERROR','TRANSPORT_TIMEOUT','INSUFFICIENT_BALANCE','NEGATIVE_BALANCE_CONFIRMATION_REQUIRED','BALANCE_CHANGED','RETRY_SAME_REFERENCE','REFERENCE_CONFLICT','WALLET_LEDGER_INVALID','STORAGE_NOT_CONFIGURED','WITHDRAWAL_UNAVAILABLE','WITHDRAWAL_PENDING','INVALID_WITHDRAWAL','INVALID_FINANCE_ACTION','ACCOUNT_CHANGED','CREDENTIAL_PERMISSION_DENIED','UNAUTHORIZED','INVALID_LOGIN','TOO_MANY_ATTEMPTS','MERCHANT_SUSPENDED','SALE_NOT_FOUND','NOT_FOUND','METHOD_NOT_ALLOWED','INVALID_MONITOR_PERIOD'])
// Method and endpoint templates are fixed, never a raw URL or merchant ID.
const incidentRoutes=['/api/v1/pix/charges','/api/v1/pix/charges/:id','/api/v1/pix/token/validate','/api/merchant/pix','/api/merchant/pix/revision','/api/merchant/pix/withdrawals','/api/merchant/crypto-withdrawals','/api/admin/withdrawal-review','/api/merchant/transfers','/api/checkout','/api/merchant/checkout','/api/admin/accounts/:id/finance','/api/admin/accounts/:id/finance/revision','/api/admin/accounts','/api/admin/operations','/api/admin/gateway-operations','/api/admin/treasury','/api/admin/pixup/snapshot','/api/admin/login','/api/admin/session','/api/admin/logout','/api/admin/2fa','/api/onboarding/*','/api/admin/*','/api/merchant/*','/api/webhooks/pixup/*','/api/webhooks/vega','/api/webhooks/*','/api/radar/*','/api/*','/v2/oauth/token','/v2/transactions/cashin','/v2/transactions/cashout','/v2/transactions/:operation','/v2/account/transactions/*','/v2/account/infractions/*','/v2/account/*']
const incidentRouteSet=new Set(incidentRoutes),incidentStages=new Set(['gateway','oauth','resource','storage','delivery','integration','unknown']),incidentMethods=new Set(['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])
const incidentProviderCodes=new Set(['TRANSPORT_TIMEOUT','TRANSPORT_FAILURE','INVALID_ENV_BINDING','INVALID_CREDENTIALS','INVALID_CLIENT','INVALID_CLIENT_SECRET','AUTHENTICATION_FAILED','UNAUTHORIZED','FORBIDDEN','CREDENTIAL_PERMISSION_DENIED','IP_BLOCKED_TEMPORARILY','IP_NOT_ALLOWED','IP_NOT_WHITELISTED','RATE_LIMIT','RATE_LIMIT_EXCEEDED','TOO_MANY_REQUESTS','INVALID_PARAMETER','INVALID_VALUE','MISSING_REQUIRED_FIELD','INSUFFICIENT_BALANCE','TRANSACTION_NOT_FOUND','DAILY_LIMIT_EXCEEDED','AMOUNT_LIMIT_EXCEEDED','CASHIN_NOT_AUTHORIZED','INTERNAL_ERROR','SERVICE_UNAVAILABLE','INVALID_RESPONSE','ADAPTER_FAILURE'])
function incidentRoute(path){
 if(incidentRouteSet.has(path))return path
 if(/^\/api\/v1\/pix\/charges\/[^/]+/.test(path))return '/api/v1/pix/charges/:id'
 if(/^\/api\/admin\/accounts\/[^/]+\/finance\/revision$/.test(path))return '/api/admin/accounts/:id/finance/revision'
 if(/^\/api\/admin\/accounts\/[^/]+\/finance$/.test(path))return '/api/admin/accounts/:id/finance'
 for(const prefix of ['/api/webhooks/pixup/','/api/webhooks/','/api/onboarding/','/api/admin/','/api/merchant/','/api/radar/','/v2/account/transactions/','/v2/account/infractions/','/v2/account/'])if(path.startsWith(prefix))return prefix+'*'
 return path.startsWith('/v2/transactions/')?'/v2/transactions/:operation':path.startsWith('/api/')?'/api/*':null
}
function incidentDimensions(service,detail){
 const method=incidentMethods.has(detail?.method)?detail.method:null
 const route=incidentRouteSet.has(detail?.route)?detail.route:null
 const stage=incidentStages.has(detail?.stage)?detail.stage:incidentApiServices.includes(service)?'gateway':service.startsWith('supabase_')?'storage':['push','utmify','xtracky','vega'].includes(service)?'delivery':'unknown'
 const provider_code=incidentProviderCodes.has(detail?.provider_code)?detail.provider_code:null
 return {method,route,stage,provider_code}
}
// This helper is called only with the adapter's method and internal route.
export function pixupIncidentDetail(path,method,d){
 const stage=d?.provider_stage==='oauth'?'oauth':'resource'
 return {method:stage==='oauth'?'POST':method,route:stage==='oauth'?'/v2/oauth/token':incidentRoute(path.split('?')[0]),stage,provider_code:d?.provider_code}
}
const incidentSample=new WeakMap()
const incidentStep=300000,incidentSlots=25,incidentShards=2
// Bounded latency histogram added to the existing sampled observations.
const latencyBounds=[100,250,500,1000,2000,4000,8000,15000,30000,120000]
function incidentCode(code){return incidentKnownCodes.has(code)?code:opsCode(code)}
function incidentService(path,method){
  if(!path.startsWith('/api/')||['/api/admin/error-monitor','/api/admin/health','/api/admin/performance','/api/admin/events','/api/merchant/events'].includes(path))return null
  if(path==='/api/v1/pix/charges')return method==='POST'?'api_pix_create':'api_pix_status'
  if(path.startsWith('/api/v1/pix/charges/'))return 'api_pix_status'
  if(path==='/api/v1/pix/token/validate')return 'api_pix_token'
  if(path.startsWith('/api/webhooks/'))return 'api_pix_webhook'
  if(path==='/api/merchant/pix/withdrawals'||path==='/api/merchant/crypto-withdrawals'||path==='/api/admin/withdrawal-review')return 'api_cashout'
  if(path==='/api/merchant/transfers')return 'api_transfer'
  if(path==='/api/checkout'||path==='/api/merchant/checkout')return 'api_checkout'
  if(path.startsWith('/api/onboarding/')||/^\/api\/admin\/(login|logout|session|2fa)(\/|$)/.test(path))return 'api_auth'
  if(path.startsWith('/api/admin/'))return 'api_admin'
  if(path.startsWith('/api/merchant/'))return 'api_merchant'
  return 'api_other'
}
function incidentSeverity(service,outcome,code,status,ms){
  if(outcome==='error'){
    if(status>=500||['TIMEOUT','TRANSPORT','AUTH','INVALID_RESPONSE','UNAVAILABLE','SERVICE_UNAVAILABLE','ACQUIRER_CONNECTION_TIMEOUT','CHARGE_SERVICE_UNAVAILABLE','TRANSPORT_TIMEOUT','INTERNAL_ERROR'].includes(code))
      return incidentFinancial.has(service)?'critical':'error'
    if(status===429||['RATE_LIMIT','LIMIT','ACQUIRER_DAILY_LIMIT','ACQUIRER_AMOUNT_LIMIT','ACQUIRER_CASHIN_NOT_AUTHORIZED','CHARGE_NOT_CONFIRMED','CHARGE_NOT_READY','MERCHANT_CHARGE_LIMIT'].includes(code))return 'warning'
    if(!incidentApiServices.includes(service))return incidentFinancial.has(service)?'critical':'error'
    if(status>=400&&status<500)return 'info'
    return 'error'
  }
  return ms>=5000?'warning':'ok'
}
function incidentKey(hour,shard){return 'error-monitor/v1/'+String(hour%incidentSlots).padStart(2,'0')+'/'+shard}
export function incidentObservation(bucket,service,outcome,code,status,ms,now=Date.now(),detail){
  if(!bucket||!incidentServices.includes(service)||!['ok','error','queued'].includes(outcome)||!Number.isSafeInteger(now)||now<0)return
  code=incidentCode(code)
  status=Number.isInteger(status)&&status>=100&&status<=599?status:0
  ms=Number.isFinite(ms)?Math.max(0,Math.min(120000,Math.round(ms))):0
  const severity=incidentSeverity(service,outcome,code,status,ms)
  let sample=incidentSample.get(bucket)
  if(!sample){sample=new Map();incidentSample.set(bucket,sample)}
  const dimensions=incidentDimensions(service,detail)
  const identity=[service,outcome,code,status,severity,dimensions.method??'',dimensions.route??'',dimensions.stage,dimensions.provider_code??''].map(encodeURIComponent).join('/')
  if(now-(sample.get(identity)??-Infinity)<(severity==='critical'?2000:severity==='ok'?15000:5000))return
  if(sample.size>=512)sample.delete(sample.keys().next().value)
  sample.set(identity,now)
  const hour=Math.floor(now/opsHour),slot=Math.floor(now/incidentStep)
  const shard=[...service].reduce((a,c)=>a+c.charCodeAt(0),0)%incidentShards
  const key=incidentKey(hour,shard),group=slot+'/'+identity
  return (async()=>{
    for(let attempt=0;attempt<4;attempt++){
      const old=await bucket.get(key),prior=old?await old.json():null
      if(prior?.hour>hour)return
      const r=prior?.hour===hour?prior:{hour,groups:{},overflow:false}
      if(!r.groups[group]&&Object.keys(r.groups).length>=400){if(r.overflow)return;r.overflow=true}
      else{
        const g=r.groups[group]??={slot,service,outcome,code,status,severity,...dimensions,count:0,slow:0,ms:0,peak:0,min:ms,first:now,last:now,observations:[]}
        g.count++;g.slow+=ms>=5000?1:0;g.ms+=ms;g.peak=Math.max(g.peak,ms);g.first=Math.min(g.first,now);g.last=Math.max(g.last,now);g.min=Math.min(g.min??ms,ms)
        // Pre-upgrade groups may contain older samples without a histogram.
        // Quantiles use only observations that actually recorded a bucket.
        if(!Array.isArray(g.latency_hist)||g.latency_hist.length!==latencyBounds.length)g.latency_hist=latencyBounds.map(()=>0)
        g.latency_hist[latencyBounds.findIndex(bound=>ms<=bound)]++
        if(severity!=='ok'){
          const observation={at:now,ms,id:crypto.randomUUID()}
          g.observations=[observation,...(g.observations??[])].sort((a,b)=>b.at-a.at).slice(0,5)
        }
      }
      if(await bucket.put(key,JSON.stringify(r),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}}))return
    }
    throw Error('INCIDENT_MONITOR_CONFLICT')
  })()
}
function incidentSchedule(ctx,bucket,...args){
  if(!ctx?.waitUntil||!bucket)return
  try{const p=incidentObservation(bucket,...args);if(p)ctx.waitUntil(p.catch(()=>console.warn('INCIDENT_MONITOR_WRITE_FAILED')))}catch{}
}
async function incidentResponseCode(response){
  if(!response.headers.get('content-type')?.includes('json'))return 'HTTP_'+response.status
  let reader
  try{
    // Never read or store request data, arbitrary upstream messages or IDs.
    if(Number(response.headers.get('content-length'))>8192)return 'HTTP_'+response.status
    reader=response.clone().body?.getReader()
    if(!reader)return 'HTTP_'+response.status
    const decoder=new TextDecoder();let text='',size=0
    while(true){
      const {done,value}=await reader.read();if(done)break
      size+=value.byteLength;if(size>8192){void reader.cancel().catch(()=>{});return 'HTTP_'+response.status}
      text+=decoder.decode(value,{stream:true})
    }
    const data=JSON.parse(text+decoder.decode()),code=data?.error
    return incidentKnownCodes.has(code)?code:'HTTP_'+response.status
  }catch{return 'HTTP_'+response.status}
  finally{try{reader?.releaseLock()}catch{}}
}
export function observeGatewayResponse(request,response,env,context,started){
  try{
    const pathname=new URL(request.url).pathname,service=incidentService(pathname,request.method),bucket=env?.KYC_BUCKET
    if(!service||!bucket||!context?.waitUntil||response.headers.get('content-type')?.includes('text/event-stream'))return
    const status=response.status,now=Date.now(),ms=now-started,outcome=status>=400?'error':status===202?'queued':'ok'
    // Clone synchronously before the response is returned, then process only
    // a bounded error body inside waitUntil. Successful bodies are untouched.
    const pending=outcome==='error'?incidentResponseCode(response):Promise.resolve(status===202?'QUEUED':'OK')
    context.waitUntil(pending.then(code=>incidentObservation(bucket,service,outcome,code,status,ms,now,{method:request.method,route:incidentRoute(pathname),stage:'gateway'})).catch(()=>console.warn('INCIDENT_MONITOR_WRITE_FAILED')))
  }catch{}
}
export async function readErrorMonitor(bucket,minutes=60,now=Date.now()){
  if(![15,60,360,1440].includes(minutes))throw Error('INVALID_MONITOR_PERIOD')
  const earliest=Math.floor((now-minutes*60000)/incidentStep)*incidentStep
  const firstHour=Math.floor(earliest/opsHour),hour=Math.floor(now/opsHour)
  const keys=[]
  for(let h=firstHour;h<=hour;h++)for(let s=0;s<incidentShards;s++)keys.push([h,incidentKey(h,s)])
  const totals={samples:0,errors:0,critical:0,warnings:0,warning_errors:0,slow:0,ms:0,peak:0}
  const byService=new Map(incidentServices.map(service=>[service,{service,...totals,last:null,recent:null,last_success:null}]))
  const events=new Map(),timeline=new Map(),httpStatuses=new Map(),phases=new Map(),byEndpoint=new Map()
  const step=minutes<=60?incidentStep:minutes===360?900000:opsHour
  for(let t=Math.floor(earliest/step)*step;t<=now;t+=step)timeline.set(t,{at:t,...totals})
  let partial=false
  const add=(t,g)=>{
    t.samples+=g.count;t.errors+=g.outcome==='error'?g.count:0;t.critical+=g.severity==='critical'?g.count:0;t.warnings+=g.severity==='warning'?g.count:0;t.warning_errors+=g.severity==='warning'&&g.outcome==='error'?g.count:0;t.slow+=g.slow;t.ms+=g.ms;t.peak=Math.max(t.peak,g.peak)
    const h=g.latency_hist
    if(Array.isArray(h)&&h.length===latencyBounds.length&&h.every(n=>Number.isSafeInteger(n)&&n>=0)&&h.reduce((a,b)=>a+b,0)<=g.count){
      t.latency_hist??=latencyBounds.map(()=>0)
      h.forEach((n,i)=>{t.latency_hist[i]+=n})
    }
  }
  for(let i=0;i<keys.length;i+=8)await Promise.all(keys.slice(i,i+8).map(async ([h,key])=>{
    try{
      const obj=await bucket.get(key);if(!obj)return
      const r=await obj.json();if(r.hour!==h)return
      if(r.overflow)partial=true
      for(const g of Object.values(r.groups??{})){
        if(!byService.has(g.service)||!['ok','error','queued'].includes(g.outcome)||!['ok','info','warning','error','critical'].includes(g.severity)||incidentCode(g.code)!==g.code||!['slot','count','slow','ms','peak','first','last','status'].every(k=>Number.isSafeInteger(g[k])&&g[k]>=0)){partial=true;continue}
        if(g.slot*incidentStep<earliest||g.first>now)continue
        const s=byService.get(g.service);add(totals,g);add(s,g)
        const t=timeline.get(Math.floor(g.slot*incidentStep/step)*step);if(t)add(t,g)
        const last={at:g.last,severity:g.severity,code:g.code,status:g.status,ms:g.peak}
        if(!s.last||s.last.at<g.last)s.last=last
        if(g.severity==='ok'&&g.outcome==='ok'&&(!s.last_success||s.last_success.at<g.last))s.last_success=last
        if(g.last>=now-900000&&g.severity!=='ok'&&g.severity!=='info'&&(!s.recent||s.recent.at<g.last))s.recent=last
        const dimensions=incidentDimensions(g.service,g)
        if(dimensions.route&&dimensions.method){
          const identity=[g.service,dimensions.method,dimensions.route].join(' ')
          const endpoint=byEndpoint.get(identity)??{service:g.service,method:dimensions.method,route:dimensions.route,...totals,samples:0,errors:0,critical:0,warnings:0,warning_errors:0,slow:0,ms:0,peak:0,latency_hist:undefined}
          add(endpoint,g);byEndpoint.set(identity,endpoint)
        }
        if(g.outcome==='error'){
          const status=g.status||0
          httpStatuses.set(status,(httpStatuses.get(status)??0)+g.count)
          phases.set(dimensions.stage,(phases.get(dimensions.stage)??0)+g.count)
        }
        if(g.severity==='ok')continue
        const identity=[g.service,g.outcome,g.code,g.status,g.severity,dimensions.method??'',dimensions.route??'',dimensions.stage,dimensions.provider_code??''].map(encodeURIComponent).join('/')
        const e=events.get(identity)??{id:identity,service:g.service,outcome:g.outcome,code:g.code,status:g.status,severity:g.severity,...dimensions,count:0,slow:0,first:g.first,last:g.last,peak_ms:0,min_ms:null,total_ms:0,observations:[]}
        e.count+=g.count;e.slow+=g.slow;e.first=Math.min(e.first,g.first);e.last=Math.max(e.last,g.last);e.peak_ms=Math.max(e.peak_ms,g.peak);e.total_ms+=g.ms
        if(Number.isSafeInteger(g.min)&&g.min>=0)e.min_ms=e.min_ms===null?g.min:Math.min(e.min_ms,g.min)
        if(Array.isArray(g.observations))e.observations.push(...g.observations.filter(o=>Number.isSafeInteger(o.at)&&o.at>=earliest&&o.at<=now&&Number.isSafeInteger(o.ms)&&o.ms>=0&&o.ms<=120000&&typeof o.id==='string'&&/^[a-f0-9-]{36}$/.test(o.id)).map(o=>({at:o.at,ms:o.ms,id:o.id})))
        e.observations.sort((a,b)=>b.at-a.at);e.observations=e.observations.slice(0,8);events.set(identity,e)
      }
    }catch{partial=true}
  }))
  const rows=[...events.values()].sort((a,b)=>b.last-a.last)
  const metrics=({ms,peak,latency_hist,...t})=>{
    const latency_samples=latency_hist?.reduce((a,b)=>a+b,0)??0
    const percentile=p=>{
      if(!latency_samples)return null
      let count=0
      for(let i=0;i<latencyBounds.length;i++){count+=latency_hist[i];if(count>=Math.ceil(latency_samples*p))return latencyBounds[i]}
      return null
    }
    return {...t,average_ms:t.samples?Math.round(ms/t.samples):null,max_ms:t.samples?peak:null,
      latency_samples,p95_upper_ms:percentile(.95),p99_upper_ms:percentile(.99)}
  }
  return {sampled:true,partial,truncated:rows.length>150,period_minutes:minutes,window_start:new Date(earliest).toISOString(),updated_at:new Date(now).toISOString(),totals:metrics(totals),
    endpoints:[...byEndpoint.values()].map(metrics).sort((a,b)=>(b.p95_upper_ms??0)-(a.p95_upper_ms??0)||b.samples-a.samples).slice(0,80),
    services:[...byService.values()].map(s=>({...metrics(s),state:!s.last||s.last.at<now-900000?'unknown':s.recent&&(!s.last_success||s.recent.at>=s.last_success.at)?(s.recent.severity==='critical'?'critical':'warning'):s.recent?'recovering':s.last_success&&s.last_success.at>=now-900000?'observed':'unknown'})),
    timeline:[...timeline.values()].sort((a,b)=>a.at-b.at).map(metrics),http_statuses:[...httpStatuses].map(([status,count])=>({status,count})).sort((a,b)=>b.count-a.count),stages:[...phases].map(([stage,count])=>({stage,count})).sort((a,b)=>b.count-a.count),events:rows.slice(0,150).map(({total_ms,...e})=>({...e,average_ms:e.count?Math.round(total_ms/e.count):null}))}
}
