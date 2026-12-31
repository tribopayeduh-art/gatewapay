// Scoped, read-only transaction diagnostics. A provider query never settles,
// creates, refunds or otherwise changes a payment or the merchant's balance.
const txDetailStages=new Set(['overview','origin','gateway','acquirer','settlement','webhooks','med'])
const txDetailString=(value,limit=160)=>typeof value==='string'?value.slice(0,limit):null
const txDetailDate=value=>{
 const time=typeof value==='number'?value:Date.parse(value)
 return Number.isFinite(time)&&time>=0?new Date(time).toISOString():null
}
const txDetailMedDate=value=>txDetailDate(typeof value==='string'&&/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)?value.replace(' ','T')+'-03:00':value)
const txDetailStatus=status=>({paid:'Pago',pending:'Pendente',creating:'Criando cobrança',failed:'Falhou',cancelled:'Cancelado',confirmed:'Confirmado'})[status]??'Não identificado'
const txDetailChannel=value=>({api:'API',checkout:'Checkout de valor livre',panel:'Painel Fuego'})[value]??null
const txDetailResponse=(state,message,fields={},extra={})=>({state,message,fields,...extra})
function txDetailFinance(row,admin){
 const sale=publicSale(row)
 const historicalGatewayFee=Number.isSafeInteger(row.gateway_fee_cents)?row.gateway_fee_cents:null
 const providerFee=historicalGatewayFee!==null&&Number.isSafeInteger(row.fee_cents)?row.fee_cents:null
 return {
   amount_cents:sale.amount_cents,fee_cents:sale.fee_cents,
   fee_percent:sale.fee_percent,commission_cents:sale.commission_cents,
   split_amount_cents:sale.split_amount_cents??0,
   split:sale.split??[],status:row.status,
   ...(admin?{provider_fee_cents:providerFee,gross_margin_cents:row.status==='paid'&&providerFee!==null?historicalGatewayFee-providerFee:null}:{}),
 }
}
async function txDetailOverview(bucket,owner,row,admin){
 let channel=txDetailChannel(row.channel)
 if(!channel&&typeof row.reference==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(row.reference)){
  const reference=await readObject(bucket,'pix-references/'+owner+'/'+row.reference)
  if(reference?.id===row.id)channel='API'
 }
 const created=txDetailDate(row.created_at),approved=txDetailDate(row.approved_at)
 const duration=created&&approved&&Date.parse(approved)>=Date.parse(created)?Date.parse(approved)-Date.parse(created):null
 const receipt=await readObject(bucket,'sale-route-confirmations/'+owner+'/'+row.id)
 const merchant=admin?await readObject(bucket,'accounts/'+owner):null
 return {
  id:row.id,reference:txDetailString(row.reference,100),description:txDetailString(row.description,100),
  currency:'BRL',status:row.status,created_at:created,approved_at:approved,expires_at:txDetailDate(row.expires_at),
  last_checked_at:txDetailDate(row.last_checked),confirmation_ms:duration,channel,
  provider_id:txDetailString(row.provider_id),external_id:txDetailString(row.external_id),
  confirmation_source:row.confirmation_source??null,
  webhook_at:txDetailDate(row.webhook_received_at??receipt?.at),
  finance:txDetailFinance(row,admin),
  ...(admin?{merchant:{id:owner,name:txDetailString(merchant?.name,100),email:txDetailString(merchant?.email,254)}}:{})
 }
}
async function txDetailOrigin(env,owner,row){
 const bucket=env.KYC_BUCKET,prefix='pulse/first/'+owner+'/'
 let first=await readObject(bucket,prefix+row.id)
 if(!radarPrecision(first?.point)&&radarID(row.radar_id)){
  const external=await readObject(bucket,prefix+'web-'+row.radar_id)
  if(external)first=external
 }
 let tracking={}
 if(row.campaign){
  try{const campaign=await cxCrypt(env,owner+'/'+row.id,row.campaign,true)
   tracking=Object.fromEntries(Object.entries(cxTracking(campaign.tracking)).filter(([,value])=>Boolean(value)))
  }catch{}
 }
 const point=first?.point
 const location=radarPrecision(point)>0?point.label:null
 return txDetailResponse(first&&location?'verified':first||Object.keys(tracking).length?'partial':'unavailable',
  first?(location?'Registro de acesso associado à cobrança. A localização por IP é aproximada e não identifica necessariamente o pagador.':'Existe um registro de acesso, mas a localização não foi identificada.'):
  'Nenhum registro de acesso por IP vinculado a esta cobrança.',
  {location:txDetailString(location),city:txDetailString(point?.city),state:txDetailString(point?.uf),country:txDetailString(point?.country),
   first_access_at:txDetailDate(first?.t),device:txDetailString(first?.device),tracking})
}
async function txDetailAcquirer(env,owner,row,admin){
 if(!row.provider_id||!row.external_id)return txDetailResponse('unavailable','A cobrança ainda não possui os identificadores necessários na adquirente.')
 if(!await reserveAttempt(env.KYC_BUCKET,'transaction-route-acquirer|'+owner))return txDetailResponse('limited','Limite de consultas ao provedor atingido. Aguarde alguns minutos.')
 const started=Date.now()
 try{
  if(reservedPaymentRoute(row)!=='pixup'){
   const upstream=await readRouteOrder(env,row)
   if(!upstream)return txDetailResponse('unavailable','Não foi possível confirmar os identificadores e o valor na adquirente.')
   return txDetailResponse(upstream.status===row.status?'verified':'divergent','Consulta à rota original. Nenhum saldo foi modificado.',{status:txDetailStatus(upstream.status),local_status:txDetailStatus(row.status),provider_id:row.provider_id,external_id:row.external_id,amount_cents:row.amount_cents,...(admin?{provider_fee_cents:upstream.fee_cents}:{})},{provider_ms:Date.now()-started})
  }
  const result=await pixup(env,'/v2/account/transactions/list',{
   currency:'BRL',transaction_id:row.provider_id,external_id:row.external_id,page_size:5
  },fetch,true,6500)
  if(!Array.isArray(result.items))return txDetailResponse('error','A adquirente retornou uma resposta não reconhecida.')
  // Only accept exact correlation; never return an unrelated provider record.
  const upstream=result.items.find(item=>item.transaction_id===row.provider_id&&item.external_id===row.external_id)
  if(!upstream)return txDetailResponse('unavailable','A adquirente não retornou um registro correspondente à cobrança.')
  if(upstream.currency!=='BRL'||liveCents(upstream.amount)!==row.amount_cents)return txDetailResponse('divergent','Os identificadores correspondem, mas o valor ou a moeda não coincidem. Nenhuma alteração efetuada.')
  const remote=({confirmed:'paid',paid:'paid',pending:'pending',cancelled:'cancelled',failed:'failed'})[upstream.status]
  const same=Boolean(remote&&row.status===remote)
  const e2e=upstream.end_to_end_id??upstream.e2e_id
  const validE2e=typeof e2e==='string'&&/^[A-Za-z0-9_-]{8,80}$/.test(e2e)?e2e:null
  const institution=txDetailString(upstream.payer?.institution_name??upstream.payer?.bank_name??upstream.payer_bank_name??upstream.payment_info?.payer?.bank_name,100)
  // Return only explicitly allowlisted fields. Do not expose raw provider payload,
  // banking documents or full payer identity, even to the browser admin.
  return txDetailResponse(same?'verified':'divergent',same?'Situação, identificadores, moeda e valor conferem.':'A situação informada pela adquirente difere do registro da Fuego. A consulta não modifica o pagamento.',
   {status:remote?txDetailStatus(remote):'Não reconhecido',local_status:txDetailStatus(row.status),provider_id:row.provider_id,external_id:row.external_id,
    e2e_id:validE2e,institution,amount_cents:row.amount_cents,confirmed_at:txDetailDate(upstream.confirmed_at),
    ...(admin?{provider_fee_cents:liveCents(upstream.fee_amount??upstream.fee)}:{})},
   {provider_ms:Date.now()-started})
 }catch(e){
  const diagnostic=providerDiagnostic(e)
  return txDetailResponse(e.status===429?'limited':'error','Não foi possível obter uma confirmação ao vivo da adquirente. Nenhum saldo foi modificado.',
   admin?{http_status:diagnostic.provider_status??null,error_code:diagnostic.provider_code??null,request_id:diagnostic.request_id??null}:{},
   {provider_ms:Date.now()-started})
 }
}
async function txDetailWebhook(env,owner,row){
 const b=env.KYC_BUCKET,order=await sha(owner+'|'+row.id)
 const status=({pending:'waiting_payment',paid:'paid',failed:'refused'})[row.status]
 const config=await cxConfig(env,owner).catch(()=>null)
 const receipt=await readObject(b,'sale-route-confirmations/'+owner+'/'+row.id)
 const deliveries=await Promise.all(['utm','x'].map(async service=>{
  const record=status?await readObject(b,'connector-events/'+owner+'/'+service+'/'+order+'/'+status):null
  const configured=config===null?null:service==='utm'?!!config.send:!!config.track
  const state=record?.ok?'delivered':record?.until>Date.now()?'processing':record?.result?'failed':configured===false?'not_configured':'unavailable'
  return {service,name:service==='utm'?'UTMify':'Xtracky',state,result:txDetailString(record?.result,40),at:txDetailDate(record?.at),can_retry:state==='failed'&&configured===true}
 }))
 const webhookAt=txDetailDate(row.webhook_received_at??receipt?.at)
 const known=Boolean(webhookAt||deliveries.some(d=>d.state==='delivered'||d.state==='failed'))
 return txDetailResponse(deliveries.some(d=>d.state==='failed')?'partial':known?'verified':'unavailable',known?'Histórico de confirmação e entregas consultado.':'Não há registro de entrega confirmado para esta cobrança.',
  {webhook_at:webhookAt,confirmation_source:row.confirmation_source??null,deliveries})
}
async function txDetailMed(env,owner,row){
 if(!row.provider_id||!medId(row.provider_id))return txDetailResponse('unavailable','Não existe ID da adquirente para consultar uma contestação.')
 if(!await reserveAttempt(env.KYC_BUCKET,'transaction-route-med|'+owner))return txDetailResponse('limited','Limite de consultas atingido. Aguarde alguns minutos.')
 try{
  const d=await medRead(env,'/detail?id='+encodeURIComponent(row.provider_id))
  if(d.id!==row.provider_id||(d.transaction?.external_id&&d.transaction.external_id!==row.external_id)||liveCents(d.amount)===null)
   return txDetailResponse('error','Resposta de contestação não vinculada à cobrança.')
  return txDetailResponse('verified','Contestação localizada para esta transação.',{
   status:txDetailString(d.status,50),amount_cents:liveCents(d.amount),reason:txDetailString(d.description,600),
   opened_at:txDetailMedDate(d.opened_at),deadline:txDetailMedDate(d.response_deadline),
   timeline:Array.isArray(d.timeline)?d.timeline.slice(0,30).map(t=>({status:txDetailString(t.to_status,50),at:txDetailMedDate(t.created_at)})):[],
   responses:Array.isArray(d.responses)?d.responses.length:0
  })
 }catch(e){
  if(e.status===404)return txDetailResponse('not_found','Nenhuma contestação foi localizada na consulta desta transação.')
  if(e.status===429)return txDetailResponse('limited','Limite de consultas da adquirente atingido.')
  return txDetailResponse('error',e.code==='CREDENTIAL_PERMISSION_DENIED'?'A credencial não permite consultar o MED.':'Consulta de contestação indisponível.')
 }
}
async function transactionDetailRoutes(request,env,path,context){
 try{
  const bucket=env.KYC_BUCKET
  if(!bucket)return liveError('STORAGE_NOT_CONFIGURED',503)
  const url=new URL(request.url),admin=path==='/api/admin/transaction-detail'
  const id=url.searchParams.get('sale'),stage=url.searchParams.get('stage')||'overview'
  if(!validReviewSaleId(id)||!txDetailStages.has(stage))return liveError('INVALID_TRANSACTION',400)
  let owner
  if(admin){
   if(!await adminCanTest(request,env))return liveError('ADMIN_REQUIRED',403)
   owner=url.searchParams.get('merchant')
   if(!/^[a-f0-9]{64}$/.test(owner??''))return liveError('INVALID_TRANSACTION',400)
  }else{
   const session=await current(request,bucket,env)
   if(!session)return liveError('NOT_SIGNED_IN',401)
   owner=session.id
   if(request.headers.get('X-Fuego-Account')!==owner)return liveError('ACCOUNT_CHANGED',403)
   // An explicit merchant parameter cannot override the session.
   if(url.searchParams.has('merchant')&&url.searchParams.get('merchant')!==owner)return liveError('NOT_FOUND',404)
  }
  const started=Date.now()
  const row=await readObject(bucket,orderKey(owner,id))
  if(!row||row.id!==id)return liveError('NOT_FOUND',404)
  if(request.method==='POST'){
   if(stage!=='webhooks'||request.headers.get('Origin')!==url.origin||!request.headers.get('Content-Type')?.startsWith('application/json'))return liveError('INVALID_REQUEST',403)
   const input=hardenedJSON(await (await bounded(request,1024)).text())
   if(input.action!=='retry'||!['utm','x'].includes(input.service))return liveError('INVALID_REQUEST',400)
   const prior=await txDetailWebhook(env,owner,row)
   if(!prior.fields.deliveries.find(d=>d.service===input.service&&d.can_retry))return liveError('RETRY_NOT_AVAILABLE',409)
   if(!await reserveAttempt(bucket,'transaction-connector-retry|'+owner))return liveError('RATE_LIMIT',429)
   // Only existing failed tracking deliveries may be retried. The connector
   // owns its event idempotency key and never invokes financial operations.
   await cxEvent(env,owner,row,input.service)
   return liveJson({...await txDetailWebhook(env,owner,row),checked_at:new Date().toISOString(),elapsed_ms:Date.now()-started})
  }
  if(request.method!=='GET')return liveError('METHOD_NOT_ALLOWED',405)
  let result
  if(stage==='overview')result={state:'verified',transaction:await txDetailOverview(bucket,owner,row,admin)}
  if(stage==='origin')result=await txDetailOrigin(env,owner,row)
  if(stage==='gateway')result=txDetailResponse('verified','Registro localizado no ledger da Fuego.',{id:row.id,reference:row.reference??null,status:txDetailStatus(row.status),created_at:txDetailDate(row.created_at),approved_at:txDetailDate(row.approved_at),last_checked_at:txDetailDate(row.last_checked)})
  if(stage==='acquirer')result=await txDetailAcquirer(env,owner,row,admin)
  if(stage==='settlement'){
   const finance=txDetailFinance(row,admin)
   result=txDetailResponse(row.status==='paid'&&finance.commission_cents!==null?'verified':row.status==='paid'?'unavailable':'pending',
    row.status==='paid'&&finance.commission_cents!==null?'Venda confirmada no ledger; a comissão compõe os créditos da carteira. Não representa saque ou saldo atual.':
     row.status==='paid'?'A composição financeira não está completa no registro histórico.':'Esta cobrança ainda não gera crédito confirmado na carteira.',
    {...finance,approved_at:txDetailDate(row.approved_at)})
  }
  if(stage==='webhooks')result=await txDetailWebhook(env,owner,row)
  if(stage==='med')result=await txDetailMed(env,owner,row)
  return liveJson({...result,checked_at:new Date().toISOString(),elapsed_ms:Date.now()-started})
 }catch{return liveError('DETAIL_UNAVAILABLE',503)}
}
