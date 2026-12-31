import { observeGatewayResponse } from './ops-monitor.mjs'
import { hardenedJSON, browserWriteRejected, securityResponse } from './security-hardening.mjs'
import { attributeProviderItems, withdrawalPending } from './live-pix.mjs'
import { ticketRoutes } from './tickets.mjs'
import { pixupIsConfigured } from './pixup-credentials.mjs'
import { livePixRoutes, radarExternal } from './live-pix.mjs'
import { pixup, ProviderError, providerDiagnostic } from './pixup.mjs'
import { onboarding, current, adminApi, adminCanTest, adminCurrent, deniedIP } from './onboarding.mjs'

const json = (data, status = 200) => Response.json(data, {
  status,
  headers: { 'Cache-Control': 'no-store' }
})

async function diagnose(request, env) {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405)
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403)
  }
  if (!await pixupIsConfigured(env)) {
    return json({ error: 'PIXUP_NOT_CONFIGURED' }, 503)
  }
  try {
    await pixup(env, '/v2/account/transactions/list', { currency: 'BRL', page_size: 1 })
    return json({ authenticated: true, read_access: true })
  } catch (failure) {
    return json({
      authenticated: false,
      error: failure instanceof ProviderError ? 'PIXUP_REJECTED_REQUEST' : 'PIXUP_UNREACHABLE',
      ...providerDiagnostic(failure)
    }, 502)
  }
}

// Bind the second phase to the exact page returned to this administrator.
const operationFields=({id,reference,type,amount,currency})=>({id,reference,type,amount,currency})
async function operationProof(session,rows,expires,signature){
 const bytes=new TextEncoder()
 const key=await crypto.subtle.importKey('raw',bytes.encode(session.key),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
 const message=bytes.encode(JSON.stringify(['operations-v1',expires,rows.map(operationFields)]))
 if(signature!==undefined){
  if(typeof signature!=='string'||!/^[0-9a-f]{64}$/.test(signature))return false
  return crypto.subtle.verify('HMAC',key,vaultBytes(signature),message)
 }
 return vaultHex(new Uint8Array(await crypto.subtle.sign('HMAC',key,message)))
}
async function resolveOperationPage(request,env,session){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return json({error:'ORIGIN_NOT_ALLOWED'},403)
 let rows
 try{
  const payload=hardenedJSON(await (await bounded(request,131072)).text())
  const batches=payload.batches??[payload]
  if(!Array.isArray(batches)||!batches.length||batches.length>4)return json({error:'INVALID_PAGE'},400)
  rows=[]
  for(const {items,expires,proof} of batches){
   if(!Array.isArray(items)||!items.length||items.length>25||!Number.isSafeInteger(expires)||expires<Date.now()||
     !proof||!await operationProof(session,items,expires,proof))return json({error:'PAGE_EXPIRED'},403)
   rows.push(...items.map(operationFields))
  }
 }catch{return json({error:'INVALID_PAGE'},400)}
 const attribution_partial=await attributeProviderItems(env,rows).catch(()=>true)
 return json({items:rows,attribution_partial})
}
async function readPixupOperations(request,env) {
  if(!['GET','POST'].includes(request.method))return json({error:'METHOD_NOT_ALLOWED'},405)
  const session=env.KYC_BUCKET&&await adminCurrent(request,env.KYC_BUCKET,env)
  if(!session||session.bootstrap)return json({error:'ADMIN_REQUIRED'},403)
  if(request.method==='POST')return resolveOperationPage(request,env,session)
  if(!await pixupIsConfigured(env))return json({error:'PIXUP_NOT_CONFIGURED'},503)
  const params=new URL(request.url).searchParams
  const page=Number(params.get('page')??1)
  const type=params.get('type')??''
  const status=params.get('status')??''
  const from=params.get('from')??''
  const to=params.get('to')??''
  const datePattern=/^\d{4}-\d{2}-\d{2}$/
  if(!Number.isInteger(page)||page<1||page>10000||
     !['','cashin','cashout'].includes(type)||
     !['','pending','confirmed','cancelled','failed'].includes(status)||
     from&&!datePattern.test(from)||to&&!datePattern.test(to)||from&&to&&from>to)return json({error:'INVALID_FILTERS'},400)
  try{
    const data=await pixup(env,'/v2/account/transactions/list',{
      currency:'BRL',page,page_size:25,...(type?{type}:{}),...(status?{status}:{}),
      ...(from?{from_date:from}:{}),...(to?{to_date:to}:{})
    })
    if(!Array.isArray(data.items))return json({error:'PIXUP_INVALID_RESPONSE'},502)
    const items=data.items.map(row=>({
      id:row.transaction_id??row.transactionId??row.id,reference:row.external_id??row.externalId,
      type:row.source||row.type,status:row.status,amount:row.amount,
      fee:row.fee_amount??row.fee,currency:row.currency,e2e_id:row.e2e_id??row.endToEndId,created_at:row.created_at,confirmed_at:row.confirmed_at
    }))
    if(params.get('view')==='fast'){
      const expires=Date.now()+120000
      const proof=await operationProof(session,items,expires)
      return json({items,page,expires,proof,next:data.pagination?.has_next??data.pagination?.has_more??(items.length===25)})
    }
    const attribution_partial=await attributeProviderItems(env,items).catch(()=>true)
    return json({items,attribution_partial,page,next:typeof data.pagination?.has_next==='boolean'?data.pagination.has_next:items.length===25})
  }catch(failure){
    return json({error:failure instanceof ProviderError?'PIXUP_REJECTED_REQUEST':'PIXUP_UNREACHABLE',
      ...providerDiagnostic(failure)},502)
  }
}

const summaryDay = new Intl.DateTimeFormat('en-CA', {
  timeZone:'America/Sao_Paulo', year:'numeric',month:'2-digit',day:'2-digit'
})
const toCents = value => {
  const text=String(value??'')
  if(!/^\d+(?:\.\d{1,2})?$/.test(text))return null
  const [whole,fraction='']=text.split('.')
  const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'))
  return Number.isSafeInteger(cents)?cents:null
}

function summarySeries(days){
  const today=Date.parse(summaryDay.format(new Date())+'T00:00:00Z')
  return Array.from({length:days},(_,i)=>({
    date:new Date(today-(days-1-i)*86400000).toISOString().slice(0,10),incoming:0,outgoing:0
  }))
}

async function accountInventory(bucket,withDocs=false){
 const ids=async prefix=>{
  const result=new Set()
  let cursor
  do{
   const page=await bucket.list({prefix,limit:1000,cursor})
   for(const obj of page.objects)result.add(obj.key.slice(prefix.length))
   cursor=page.truncated?page.cursor:null
   if(page.truncated&&!cursor)throw Error('PARTIAL')
  }while(cursor)
  return result
 }
 const [all,blocked,docs]=await Promise.all([ids('accounts/'),ids('suspended/'),withDocs?ids('kyc/').catch(()=>null):null])
 return {active_accounts:[...all].filter(id=>!blocked.has(id)).length,documents_pending:docs?[...all].filter(id=>!docs.has(id)).length:null}
}
async function activeAccounts(bucket){return (await accountInventory(bucket)).active_accounts}
async function fuegoSummary(bucket,days){
  const series=summarySeries(days)
  const dateIndex=new Map(series.map(point=>[point.date,point]))
  const buckets={pending:0,confirmed:0,cancelled:0,failed:0,other:0}
  const totals={incoming:0,outgoing:0,fees:0,count:0}
  const recent=[]
  const ranking=new Map()
  const operation={paid_pix:0,pending_pix:0,pending_pix_cents:0,withdrawals_pending:0,withdrawals_review:0,tickets_open:0}
  function include(row,type,merchant){
    if(type==='cashout'){
      if(withdrawalPending(row))operation.withdrawals_pending++
      if(row.status==='awaiting_approval')operation.withdrawals_review++
    }
    const date=new Date(row.created_at)
    if(!Number.isFinite(date.getTime()))return
    const point=dateIndex.get(summaryDay.format(date))
    if(!point||!Number.isSafeInteger(row.amount_cents))return
    let status=row.status==='paid'?'confirmed':row.status
    if(type==='cashin'&&status==='pending'&&row.expires_at&&Date.parse(row.expires_at)<=Date.now())status='expired'
    if(['checking','creating','submitting'].includes(status))status='pending'
    if(type==='cashin'&&status==='confirmed'){
      operation.paid_pix++
      const entry=ranking.get(merchant)??{merchant,amount_cents:0,paid_count:0}
      entry.amount_cents+=row.amount_cents
      entry.paid_count++
      ranking.set(merchant,entry)
    }
    if(type==='cashin'&&row.status==='pending'&&status==='pending'){
      operation.pending_pix++
      operation.pending_pix_cents+=row.amount_cents
    }
    totals.count++
    buckets[Object.hasOwn(buckets,status)?status:'other']++
    recent.push({merchant,id:row.id,reference:row.reference??row.description,type,status,amount:row.amount_cents/100,created_at:row.created_at})
    if(status==='confirmed'){
      const field=type==='cashin'?'incoming':'outgoing'
      totals[field]+=row.amount_cents
      point[field]+=row.amount_cents
      if(type==='cashin'&&Number.isSafeInteger(row.gateway_fee_cents))totals.fees+=row.gateway_fee_cents
    }
  }
  async function scan(prefix,cap,consume){
    let cursor
    for(let count=0;count<cap;){
      const page=await bucket.list({prefix,cursor,limit:Math.min(96,cap-count)})
      if(!page.objects.length)return Boolean(page.truncated)
      const records=await Promise.all(page.objects.map(meta=>readObject(bucket,meta.key)))
      records.forEach((record,index)=>{if(record)consume(record,page.objects[index].key.split('/')[1])})
      if(!page.truncated)return false
      count+=page.objects.length
      cursor=page.cursor
    }
    return true
  }
  const [ledger,partialTickets,inventory]=await Promise.all([
    adminLedger(bucket),
    scan('support-tickets/',48,ticket=>{if(ticket.status==='open')operation.tickets_open++}).catch(()=>{operation.tickets_open=null;return false}),
    accountInventory(bucket,true).catch(()=>({active_accounts:null,documents_pending:null}))
  ])
  for(const {merchant,cashout,row} of ledger.records){
    if(!cashout||!row.kind)include(row,cashout?'cashout':'cashin',merchant)
  }
  const partialCharges=ledger.partial
  const partialWithdrawals=ledger.partial
  recent.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))
  const latest=recent.slice(0,6)
  const leaders=[...ranking.values()].sort((a,b)=>b.amount_cents-a.amount_cents||b.paid_count-a.paid_count||a.merchant.localeCompare(b.merchant)).slice(0,10)
  const names=new Map(await Promise.all([...new Set([...latest,...leaders].map(row=>row.merchant))].map(async merchant=>[
    merchant,(await readObject(bucket,'accounts/'+merchant).catch(()=>null))?.name??null
  ])))
  return {source:'fuego',...inventory,series,totals,buckets,operation,partialCharges,partialWithdrawals,partialTickets,
    ranking:leaders.map(({merchant,...row})=>({...row,merchant_name:names.get(merchant)??'Lojista '+merchant.slice(0,8)})),
    recent:latest.map(({merchant,...row})=>({...row,merchant_name:names.get(merchant)})),partial:partialCharges||partialWithdrawals,updated_at:new Date().toISOString()}
}

// Read models are for panel display. Financial mutations keep using the ledger.
async function panelSnapshot(bucket,key,maxAge,context,build,fresh=false,store=null){
  const snapshot=fresh?null:store?await store.read():await readObject(bucket,key).catch(()=>null)
  const age=snapshot&&Number.isSafeInteger(snapshot.generated_at)&&snapshot.generated_at>0&&snapshot.generated_at<=Date.now()?Date.now()-snapshot.generated_at:Infinity
  if(age<=maxAge)return {...snapshot.data,generated_at:snapshot.generated_at}
  // Scope concurrent display requests to the original bucket, the model key
  // and (for financial projections) the exact ledger revision. Never share a
  // financial request across revisions or accounts.
  const scope=bucket.cacheIdentity??bucket
  const flightsByBucket=panelSnapshot.flights??=new WeakMap()
  let flights=flightsByBucket.get(scope)
  if(!flights){flights=new Map();flightsByBucket.set(scope,flights)}
  const flightKey=JSON.stringify([key,store?.revision??null,!!fresh])
  const doRefresh=async(background=false)=>{
    const generated_at=Date.now()
    const data=await build()
    const persist=async()=>{
      try{
        const previous=await bucket.get(key)
        if(!previous||(await previous.json()).generated_at<=generated_at){
          await bucket.put(key,JSON.stringify({data,generated_at}),{
            onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'}
          })
        }
      }catch{}
    }
    // A successful read should not await cache serialization or remote mirroring.
    if(context?.waitUntil){
      if(background)await persist()
      else context.waitUntil(persist())
      if(store)context.waitUntil(store.write({data,generated_at}).catch(()=>console.warn('merchant_panel_store_failed')))
    }else await persist()
    return {...data,generated_at}
  }
  const refresh=(background=false)=>{
    const existing=flights.get(flightKey)
    if(existing)return existing
    const task=doRefresh(background)
    if(flights.size<128){
      flights.set(flightKey,task)
      const clear=()=>{if(flights.get(flightKey)===task)flights.delete(flightKey)}
      task.then(clear,clear)
    }
    return task
  }
  if(snapshot&&age<=86400000&&context?.waitUntil){
    context.waitUntil((async()=>{
      const lockKey=key+'/refresh'
      const lock=await bucket.get(lockKey)
      if(lock&&Number(await lock.text())>Date.now())return
      const claim=await bucket.put(lockKey,String(Date.now()+30000),{
        onlyIf:lock?{etagMatches:lock.etag}:{etagDoesNotMatch:'*'}
      })
      if(claim){
        try{await refresh(true)}
        finally{await bucket.put(lockKey,'0',{onlyIf:{etagMatches:claim.etag}}).catch(()=>{})}
      }
    })().catch(()=>{}))
    return {...snapshot.data,generated_at:snapshot.generated_at,refreshing:true}
  }
  return refresh()
}

async function pixupSummary(request,env,context){
  if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405)
  const params=new URL(request.url).searchParams
  const days=Number(params.get('days')??30)
  if(![7,30,90].includes(days))return json({error:'INVALID_FILTERS'},400)
  try{
    const session=env.KYC_BUCKET&&await adminCurrent(request,env.KYC_BUCKET,env)
    if(!session||session.bootstrap)return json({error:'ADMIN_REQUIRED'},403)
    if(params.get('source')!=='pixup'){
      const started=Date.now()
      const data=await panelSnapshot(env.KYC_BUCKET,'panel-snapshots/admin/v1/'+days,10000,context,()=>fuegoSummary(env.KYC_BUCKET,days),params.get('fresh')==='1')
      const ms=Date.now()-started
      if(ms>1500)console.info(JSON.stringify({event:'panel_read_slow',surface:'admin_overview',ms,refreshing:!!data.refreshing}))
      return json(data)
    }
    if(!await adminCanTest(request,env))return json({error:'PIXUP_TEST_DISABLED'},409)
    if(!await pixupIsConfigured(env))return json({error:'PIXUP_NOT_CONFIGURED'},503)
    const series=summarySeries(days)
    const dateIndex=new Map(series.map(point=>[point.date,point]))
    const query={currency:'BRL',page_size:100,from_date:series[0].date,to_date:series.at(-1).date}
    const buckets={pending:0,confirmed:0,cancelled:0,failed:0,other:0}
    const totals={incoming:0,outgoing:0,fees:0,count:0}
    const recent=[],seen=new Set()
    let partial=false
    for(let page=1;page<=5;page++){
      const result=await pixup(env,'/v2/account/transactions/list',{...query,page})
      if(!Array.isArray(result.items))return json({error:'PIXUP_INVALID_RESPONSE'},502)
      for(const row of result.items){
        if(row.currency!=='BRL'||!['cashin','cashout'].includes(row.source))continue
        const date=String(row.created_at??'').slice(0,10)
        const point=dateIndex.get(date)
        if(!point||!row.transaction_id||seen.has(row.transaction_id))continue
        seen.add(row.transaction_id)
        totals.count++
        const state=Object.hasOwn(buckets,row.status)?row.status:'other'
        buckets[state]++
        if(recent.length<6)recent.push({
          id:row.transaction_id,reference:row.external_id,type:row.source,status:row.status,
          amount:row.amount,created_at:row.created_at
        })
        if(state!=='confirmed')continue
        const flow=row.source==='cashin'?'incoming':'outgoing'
        const amount=toCents(row.amount)
        const fee=toCents(row.fee_amount)
        if(amount!==null){totals[flow]+=amount;point[flow]+=amount}
        if(fee!==null)totals.fees+=fee
      }
      const totalPages=Number(result.pagination?.total_pages)
      const more=Number.isFinite(totalPages)&&totalPages>=1?page<totalPages:result.items.length===100
      if(!more)break
      if(page===5)partial=true
    }
    return json({source:'pixup',series,totals,buckets,recent,partial,updated_at:new Date().toISOString()})
  }catch(failure){
    if(params.get('source')!=='pixup')return json({error:'FUEGO_LEDGER_UNAVAILABLE'},503)
    console.warn(JSON.stringify({event:'pixup_summary_failed',...providerDiagnostic(failure)}))
    return json({error:failure instanceof ProviderError?'PIXUP_REJECTED_REQUEST':'PIXUP_UNREACHABLE'},502)
  }
}

let nextCopyCheck=0
export function hosted(assets) {
  const router={
    async fetch(request, env, context) {
      const { pathname, search } = new URL(request.url)
      if(browserWriteRejected(request,pathname))return json({error:'ORIGIN_NOT_ALLOWED'},403)
      const externalHook=pathname.startsWith('/api/webhooks/')||pathname.startsWith('/api/internal/')
      if(!externalHook && (pathname.startsWith('/api/')||!(/\.(js|css|png|ico|webp|svg|woff2?|jpg|webmanifest)$/i.test(pathname)))){
        try{if(await deniedIP(request,env.KYC_BUCKET))return json({error:'IP_BLOCKED'},403)}
        catch{return json({error:'ACCESS_CHECK_UNAVAILABLE'},503)}
      }
      if(context?.waitUntil&&fuegoMigrationTarget(env)&&Date.now()>nextCopyCheck&&pathname.startsWith('/api/')){
        nextCopyCheck=Date.now()+300000

        context.waitUntil(refreshRevocableInventory(env,true).catch(()=>console.warn("inventory_pending")))
        context.waitUntil(advanceFuegoCopy(env).catch(()=>console.error('fuego_copy_failed')))
        context.waitUntil(advanceFuegoMirrorRetries(env).catch(()=>console.warn('fuego_mirror_retry_pending')))
      }
      if(pathname==='/api/internal/supabase-migration')return stageGatewayPage(request,env)
      if(pathname.startsWith('/api/')&&context?.waitUntil&&env.KYC_BUCKET){
        env=mirrorGatewayWrites(env,context)
      }
      if(pathname==="/api/radar/site"||pathname==="/api/radar/visit")return radarExternal(request,env)
      if(pathname==='/api/radar')return radarRead(request,env)
      if(pathname==='/api/merchant/push/outbox')return pushOutbox(request,env)
      if(pathname==='/api/merchant/push/transport-check')return pushTransportCheck(request,env)
      if(pathname==='/api/merchant/push')return merchantPushRoutes(request,env)
      if(pathname==='/api/merchant/crypto-withdrawals')return cryptoWithdrawalRoutes(request,env)
      if(pathname==='/api/merchant/transaction-detail'||pathname==='/api/admin/transaction-detail')return transactionDetailRoutes(request,env,pathname,context)
      if (pathname==='/api/merchant/transfers'||pathname==='/api/merchant/connections'||pathname==='/api/webhooks/vega'||pathname==='/api/merchant/med'||pathname==='/api/merchant/checkout'||pathname==='/api/checkout'||(pathname.startsWith('/api/webhooks/pixup/')||pathname.startsWith('/api/webhooks/routes/')) || pathname === '/api/admin/pixup/snapshot' || pathname === '/api/merchant/pix' || pathname === '/api/merchant/pix/revision' || pathname === '/api/merchant/pix/withdrawals' || pathname === '/api/v1/pix/token/validate' || pathname === '/api/v1/pix/charges' || pathname.startsWith('/api/v1/pix/charges/')) return livePixRoutes(request,env,pathname,context)
      if (pathname.startsWith('/api/onboarding/')) return onboarding(request, env, pathname,context)
      if (pathname === '/api/admin/pixup/test' || pathname === '/api/integrations/pixup/test') {
        try {
          if (!await adminCanTest(request,env)) return json({error:'ADMIN_REQUIRED_OR_TEST_DISABLED'},403)
          return diagnose(request,env)
        } catch {
          return json({error:'SESSION_UNAVAILABLE'},503)
        }
      }
      if (pathname === '/api/admin/summary') return pixupSummary(request,env,context)
      if (pathname === '/api/admin/operations') return readPixupOperations(request,env)
      if(pathname==="/api/admin/chat"||pathname==="/api/merchant/chat")return managerChat(request,env,pathname,context)
      if(/^\/api\/(admin|merchant)\/tickets(?:\/|$)/.test(pathname))return ticketRoutes(request,env,pathname)
      if (pathname.startsWith('/api/admin/')) return adminApi(request,env,pathname,context)
      const deskPage=pathname==='/desk'||pathname==='/desk.html'
      const adminPage=pathname==='/admin'||pathname==='/admin.html'||deskPage
      const adminAsset=pathname==='/insights.js'||pathname==='/admin.js'||pathname==='/admin.css'||pathname==='/desk.js'
      const privatePage=pathname==='/radar'||adminPage||adminAsset||['/painel','/index.html','/acesso','/acesso.html'].includes(pathname)
      if(adminPage||adminAsset){
        let administrator
        try{administrator=env.KYC_BUCKET&&await adminCurrent(request,env.KYC_BUCKET,env)}
        catch{return json({error:'SESSION_UNAVAILABLE'},503)}
        if(!administrator){
          const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}
          if(adminAsset)return new Response(null,{status:404,headers})
          return new Response(null,{status:303,headers:{...headers,Location:deskPage?'/acesso?next=desk':'/acesso'}})
        }
        if(deskPage&&administrator.bootstrap)return new Response(null,{status:303,headers:{Location:'/admin','Cache-Control':'no-store'}})
      }
      const entryPage=pathname==='/'||pathname==='/acesso'||pathname==='/acesso.html'
      const entryQuery=new URLSearchParams(search)
      const normalEntry=!entryQuery.has('cadastro')&&!['cadastro','recuperar','redefinir'].includes(entryQuery.get('modo'))&&!entryQuery.has('view')&&!entryQuery.has('checkout')
      if(entryPage&&normalEntry&&request.headers.has('Cookie')&&env.KYC_BUCKET&&['GET','HEAD'].includes(request.method)){
        try{
          const [admin,merchant]=await Promise.all([adminCurrent(request,env.KYC_BUCKET,env),current(request,env.KYC_BUCKET)])
          const destination=admin?(entryQuery.get('next')==='desk'&&!admin.bootstrap?'/desk':'/admin'):merchant&&entryQuery.get('next')!=='desk'?'/painel':null
          if(destination)return new Response(null,{status:303,headers:{Location:destination,'Cache-Control':'private, no-store',Vary:'Cookie'}})
        }catch{
          // Keep the public entry page reachable while storage is unavailable.
        }
      }
      let session
      if(pathname==='/'&&new URLSearchParams(search).has('view')){
        return new Response(null,{status:303,headers:{Location:'/painel'+search,'Cache-Control':'no-store'}})
      }
      if (pathname === '/painel' || pathname === '/index.html') {
        try {
          session = env.KYC_BUCKET && await current(request, env.KYC_BUCKET)
          if(session&&request.method==='GET'&&context?.waitUntil)context.waitUntil(recordNetwork(request,env,session.id))
        } catch {
          return json({ error: 'SESSION_UNAVAILABLE' }, 503)
        }
        if (!session) {
          if (pathname.startsWith('/api/')) return json({ error: 'NOT_SIGNED_IN' }, 401)
          return new Response(null, { status: 303, headers: { Location: '/acesso', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } })
        }
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
      }
      if(['/radar.html','/radar/','/radar.html/'].includes(pathname)){
        return new Response(null,{status:308,headers:{Location:'/radar'+search,'Cache-Control':'no-store'}})
      }
      const asset = assets[pathname === '/termos' ? 'termos.html' : pathname === '/ajuda' ? 'ajuda.html' : pathname === '/radar' ? 'radar.html' : pathname === '/p' ? 'checkout.html' : pathname === '/' || pathname === '/landing.html' ? 'landing.html' : pathname === '/painel' ? 'index.html' : pathname === '/acesso' ? 'acesso.html' : pathname === '/admin' ? 'admin.html' : deskPage?'desk.html':pathname.slice(1)]
      if (!Array.isArray(asset)) return new Response('Página não encontrada.', { status: 404 })
      const [type, base64, scriptHashes=[]] = asset
      const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
      let radarPage
      if(pathname==='/radar'){
        let allow=false
        try{allow=entryQuery.get('role')==='admin'&&await adminCanTest(request,env)}catch{}
        radarPage=new TextDecoder().decode(bytes)
        if(!allow)radarPage=radarPage.replace(/<!--demo-start-->[\s\S]*?<!--demo-end-->/g,'')
      }
      const htmlPolicy=type.startsWith('text/html')?"script-src 'self'"+(scriptHashes.length?' '+scriptHashes.join(' '):'')+"; object-src 'none'; base-uri 'self'; form-action 'self'"+(privatePage?"; frame-ancestors 'none'":''):null
      const body=radarPage!==undefined?radarPage:session
        ? new TextDecoder().decode(bytes).replace('data-account-scope=""', 'data-account-scope="'+session.id+'"')
        : bytes
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': pathname==='/fuego-sw.js' ? 'no-cache' : privatePage||entryPage ? 'no-store' : 'public, max-age=300', ...(entryPage?{Vary:'Cookie'}:{}), ...(privatePage ? {'X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'} : {}), ...(htmlPolicy?{'Content-Security-Policy':htmlPolicy}:{}) }
      })
    }
  }
  return {
    async fetch(request,env,context){
      const started=Date.now(),pathname=new URL(request.url).pathname
      let response
      try{response=await router.fetch(request,env,context)}
      catch{response=json({error:'SERVICE_UNAVAILABLE'},503)}
      const secured=securityResponse(request,response,pathname)
      observeGatewayResponse(request,secured,env,context,started)
      return secured
    }
  }
}
