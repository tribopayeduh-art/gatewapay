const requestWithdrawalForm=actions.withdraw
let withdrawalSubmitting=false
const priorMerchantRender=render
const pixDraftKey=storageKey('pending-pix-draft')
function savedPixDraft(){try{return JSON.parse(sessionStorage.getItem(pixDraftKey))}catch{return null}}
function keepPixDraft(value){
 livePix.draft=value
 try{if(value)sessionStorage.setItem(pixDraftKey,JSON.stringify(value));else sessionStorage.removeItem(pixDraftKey)}catch{}
}
const livePix={sales:[],deposits:[],loaded:false,loading:false,error:'',draft:savedPixDraft(),warnings:false,settings:null}
let saleRegistration
let salePreferences=load('fuego-sale-notifications',{enabled:false,pending:true,paid:true})
let notificationSeen=load('fuego-seen-pix-states',{})
let dailyAlertPending=false
const dailyGoalCents=100000

function notificationDeadline(task,ms=6000){
 let timer
 return Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('PUSH_TIMEOUT')),ms)})]).finally(()=>clearTimeout(timer))
}
function installServiceWorker(){
 if(!('serviceWorker' in navigator))return Promise.reject(Error('UNSUPPORTED'))
 if(!saleRegistration){
  const ready=navigator.serviceWorker.register('/fuego-sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready)
  saleRegistration=notificationDeadline(ready).catch(error=>{saleRegistration=null;throw error})
 }
 return saleRegistration
}
if('serviceWorker' in navigator){
 installServiceWorker().catch(()=>{})
 navigator.serviceWorker.addEventListener('message',event=>{
  if(event.data?.type==='fuego-notification-open'){activeTab['Notificações e suporte']='Notificações';navigate('Notificações e suporte');loadLoginAlerts(true)}
 })
}
async function updatePushSubscription(action='save',{renew=false}={}){
 const registration=await installServiceWorker()
 if(!registration.pushManager)throw Error('PUSH_UNSUPPORTED')
 const headers={'X-Fuego-Account':accountScope}
 const endpoint='/api/merchant/push'
 const send=async(kind,subscription)=>{
  const result=await fetch(endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
   body:JSON.stringify({action:kind,subscription:subscription.toJSON(),pending:salePreferences.pending,paid:salePreferences.paid,login:salePreferences.login!==false})})
  const data=await result.json().catch(()=>({}))
  if(!result.ok)throw Object.assign(Error(data.error??'PUSH_UNAVAILABLE'),{providerStatus:data.provider_status})
  return data
 }
 let subscription=await registration.pushManager.getSubscription()
 if(action==='remove'){
  if(subscription)try{await send('remove',subscription)}finally{await subscription.unsubscribe()}
  return
 }
 const response=await fetch(endpoint,{headers,cache:'no-store'})
 const config=await response.json().catch(()=>({}))
 if(!response.ok||!config.key)throw Error(config.error??'PUSH_UNAVAILABLE')
 const serverKey=Uint8Array.from(atob(config.key.replace(/-/g,'+').replace(/_/g,'/')),value=>value.charCodeAt(0))
 const existingKey=new Uint8Array(subscription?.options.applicationServerKey??[])
 if(subscription&&(renew||existingKey.length!==serverKey.length||!existingKey.every((value,i)=>value===serverKey[i]))){
  const previous=subscription
  await previous.unsubscribe()
  await send('remove',previous).catch(()=>{})
  subscription=null
 }
 if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:serverKey})
 await send('save',subscription)
 if(action==='test'){
  try{return await send('test',subscription)}
  catch(error){
   if(!renew&&['PUSH_DEVICE_INACTIVE','PUSH_PROVIDER_AUTH'].includes(error.message)){
    return updatePushSubscription('test',{renew:true})
   }
   throw error
  }
 }
}

function saleStatus(status){
 return ({pending:'Aguardando pagamento',paid:'Pago',cancelled:'Cancelado',expired:'Pix expirado',failed:'Falhou'})[status]??'Em processamento'
}
function saleCommission(row){
 return row.commission_cents===null||row.commission_cents===undefined?'a calcular':money(row.commission_cents/100)
}
function saleDate(value){
 if(!value||!Number.isFinite(Date.parse(value)))return '—'
 return new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(value))
}
function saleMessage(row){
 return {title:row.status==='paid'?'Venda aprovada 💰':'Pix gerado',body:row.routing?.routed?(row.status==='paid'?'Pix pago · Não creditado nesta conta. Destino: ':'Destino programado: ')+row.routing.destination_email:'Sua comissão: '+saleCommission(row)}
}
function desktopNotificationsReady(){
 return typeof Notification!=='undefined'&&Notification.permission==='granted'&&salePreferences.enabled
}
async function updateSaleAlerts(rows,baseline=false){
 const supported=desktopNotificationsReady()&&!salePreferences.remote
 for(const row of rows){
  if(row.status!=='pending'&&row.status!=='paid')continue
  const previous=notificationSeen[row.id]
  const isNew=previous!==row.status
  if(!baseline&&supported&&isNew&&salePreferences[row.status]){
   try{
    const registration=await installServiceWorker()
    const message=saleMessage(row)
    await notificationDeadline(registration.showNotification(message.title,{
     body:message.body,tag:'fuego-'+row.id+'-'+row.status,
     icon:'/fuego-icon-192.png',badge:'/fuego-logo.png'
    }))
   }catch{break}
  }
  notificationSeen[row.id]=row.status
 }
 notificationSeen=Object.fromEntries(Object.entries(notificationSeen).slice(-500))
 save('fuego-seen-pix-states',notificationSeen)
}
const dailyClock=new Intl.DateTimeFormat('en-CA',{
 timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',
 hour:'2-digit',minute:'2-digit',hourCycle:'h23'
})
function dailySaleAlert(days,now){
 const parts=Object.fromEntries(dailyClock.formatToParts(now).map(part=>[part.type,part.value]))
 const date=parts.year+'-'+parts.month+'-'+parts.day
 if((days[date]??0)>=dailyGoalCents)return {date,type:'goal',title:'Meta diária batida',body:'Que satisfação aspira 🎩'}
 if(parts.hour==='23'&&parts.minute==='59')return {date,type:'missed',title:'Alerta diário 🚨',body:'Você é a vergonha da profission'}
 return null
}
async function updateDailySaleAlert(days,now){
 if(!days||!desktopNotificationsReady()||dailyAlertPending)return
 const event=dailySaleAlert(days,now)
 if(!event||event.type==='goal'&&salePreferences.remote)return
 const key='fuego-daily-sales-alerts'
 const saved=load(key,{})
 if(saved[event.type]===event.date)return
 dailyAlertPending=true
 try{
  const registration=await installServiceWorker()
  await registration.showNotification(event.title,{
   body:event.body,tag:'fuego-'+accountScope+'-'+event.type+'-'+event.date,
   icon:'/fuego-icon-192.png',badge:'/fuego-logo.png'
  })
  save(key,{...load(key,{}),[event.type]:event.date})
 }catch{}finally{dailyAlertPending=false}
}
let merchantRetry,lastFullRead=0,revisionBusy=false,pushRestoreBusy=false,lastPushRestore=0,notificationReadBusy=false
// The service worker can be unavailable or take arbitrarily long to become
// ready. Notification delivery must never keep the financial refresh locked.
function dispatchSaleAlerts(rows,baseline){
 if(notificationReadBusy)return
 notificationReadBusy=true
 void updateSaleAlerts(rows,baseline).catch(()=>{}).finally(()=>{notificationReadBusy=false})
}
async function pullLiveSales(fresh=false){
 if(livePix.loading){livePix.refreshAfterLoad ||= fresh;return}
 livePix.loading=true
 try{
  const initial=window.initialMerchantRequest
  delete window.initialMerchantRequest
  const response=!fresh&&initial?await initial:await fetch(fresh?'/api/merchant/pix?fresh=1':'/api/merchant/pix',{cache:'no-store',headers:{'X-Fuego-Account':accountScope},signal:AbortSignal.timeout?.(25000)})
  if(!response)throw Error('READ_TIMEOUT')
  const data=await response.json()
  if(response.status===401){location.replace('/acesso');return}
  if(!response.ok)throw Error(data.error)
  if(data.account_id!==accountScope){location.replace('/painel');return}
  const first=!livePix.loaded
  const changed=JSON.stringify(livePix.deposits)!==JSON.stringify(data.deposits??[])||JSON.stringify(financials)!==JSON.stringify(data.financials)||JSON.stringify(livePix.sales)!==JSON.stringify(data.sales)||JSON.stringify(withdrawals)!==JSON.stringify(data.withdrawals)
  if(Number.isFinite(data.generated_at)&&data.generated_at<livePix.generatedAt){livePix.refreshing=true;return}
  const balanceChanged=financials&&(financials.balance_cents??financials.available_cents)!==(data.financials.balance_cents??data.financials.available_cents)
  financials=data.financials
  withdrawals=data.withdrawals
  charges=data.sales.map(row=>[saleDate(row.created_at),row.description+(row.routing?.routed?' · '+(row.status==='paid'?'Não creditado — ':'Destino programado — ')+row.routing.destination_email:''),'Pix',row.amount_cents/100,
   (row.status==='pending'?'Pendente':saleStatus(row.status)),row.id,row.created_at,row.reference??'',row.routing?.credit_status??''])
  if(changed&&['Visão geral','Transações','Cobranças','Carteira','Relatórios'].includes(page)&&!document.activeElement?.closest('.filterbar'))queueMicrotask(()=>render())
  else if(changed&&page==='Transações'){
   visibleRows=txItems()
   document.querySelector('#rows').innerHTML=transactionRows(visibleRows)
  }
  if(balanceChanged&&!document.body.matches('.sf-still,.sf-privacy')&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   requestAnimationFrame(()=>document.querySelector('[data-balance-value]')?.animate([{transform:'translateY(4px)',opacity:.65},{transform:'none',opacity:1}],{duration:230,easing:'ease-out'}))
  }
  livePix.sales=data.sales
  livePix.deposits=data.deposits??[]
  livePix.warnings=data.partial
  livePix.refreshing=data.refreshing===true
  livePix.generatedAt=data.generated_at
  livePix.revision=data.revision
  lastFullRead=Date.now()
  livePix.settings=data.settings??null
  livePix.loaded=true
  document.body.classList.remove("sf-waiting")
  livePix.error=''
  updateDailySaleAlert(data.financials.days,new Date()).catch(()=>{})
  dispatchSaleAlerts(data.sales,first&&Object.keys(notificationSeen).length===0)
  refreshSaleDetails()
 }catch{
  livePix.error='Não foi possível atualizar suas movimentações. '+(livePix.loaded?'Últimos dados mantidos. ':'')+'Tentando novamente…'
 }finally{
  livePix.loading=false
  document.body.classList.remove("sf-waiting")
  finishAppLoading()
  updateFinancialStatus()
  const feed=document.querySelector('[data-pwa-feed]')
  if(feed)refreshNotificationFeed()
  clearTimeout(merchantRetry)
  if(!document.hidden&&(livePix.error||livePix.refreshing))merchantRetry=setTimeout(()=>{if(!document.hidden&&!livePix.loading)pullLiveSales()},livePix.error?3500:2500)
  if(livePix.refreshAfterLoad){livePix.refreshAfterLoad=false;queueMicrotask(()=>pullLiveSales(true))}
 }
}
let announcements=[],loginAlerts=[],loginBusy=false,loginLast=0
const accountRead=async path=>{
 const response=await fetch('/api/onboarding/'+path,{headers:{'X-Fuego-Account':accountScope},cache:'no-store'})
 if(!response.ok)throw Error('ACCOUNT_READ')
 return response
}
async function loadLoginAlerts(force=false){
 if(loginBusy||document.hidden||(!force&&Date.now()-loginLast<15000))return
 loginBusy=true
 try{
  const data=await (await accountRead('logins')).json()
  announcements=data.notices||[]
  loginAlerts=data.items.map(r=>({id:r.id,date:r.date,type:'login',title:'Novo login na Fuego Pay',body:[r.place==='Brasil'?'Cidade e estado indisponíveis (Brasil)':r.place?'Local aproximado: '+r.place:'Localização indisponível',r.device,r.ip?'IP '+r.ip:'IP indisponível'].join(' • ')}))
  loginLast=Date.now()
  refreshNotificationFeed()
  const host=document.querySelector('[data-login-history]')
  if(host)host.innerHTML=loginAlerts.length?notificationFeed(loginAlerts):'<p>Nenhum login registrado neste período.</p>'
 }catch{
  const host=document.querySelector('[data-login-history]')
  if(host)host.innerHTML='<p>Não foi possível consultar os acessos.</p>'
 }finally{loginBusy=false}
}
const packetLabels={front:'Documento · frente',back:'Documento · verso',selfie:'Selfie do titular',company:'Documento da empresa'}
async function loadVerification(host){
 host.textContent='Consultando documentos…'
 try{
  const {verification:r}=await (await accountRead('verification')).json()
  if(!host.isConnected)return
  if(!r){host.innerHTML='<p>Você ainda não enviou os documentos de identificação.</p><a class="doc-link" href="/acesso?cadastro=1">Enviar documentos ↗</a>';return}
  const approved=r.status==='approved'
  const stamp=t=>new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})
  host.innerHTML='<div class="kyc-head"><span>'+icon('shield')+'</span><div><strong>'+(approved?'Verificação aprovada':'Documentos recebidos')+'</strong><p>'+(approved?'O conjunto de documentos foi aprovado.':'Aguardando aprovação. Sua conta continua ativa.')+'</p></div></div>'+
   '<div class="kyc-files">'+r.files.map(f=>'<div><span>'+icon('bill')+'</span><div><strong>'+escapeHtml(packetLabels[f]||f)+'</strong><small>'+(approved?'Aprovado':'Recebido')+'</small></div><button type="button" data-download-kyc="'+escapeHtml(f)+'" aria-label="Baixar '+escapeHtml(packetLabels[f])+'">Baixar</button></div>').join('')+'</div>'+
   '<p>Envio · '+stamp(r.submitted_at)+(r.approved_at?'<br>Aprovação · '+stamp(r.approved_at):'')+' · Brasília</p><small>Protocolo · '+escapeHtml(r.protocol)+'</small><p role="status"></p><button type="button" data-refresh-kyc>Atualizar situação</button>'
  host.querySelector('[data-refresh-kyc]').onclick=()=>loadVerification(host)
  for(const btn of host.querySelectorAll('[data-download-kyc]'))btn.onclick=async()=>{
   btn.disabled=true
   try{
    const response=await accountRead('kyc-file?'+new URLSearchParams({file:btn.dataset.downloadKyc,protocol:r.protocol}))
    const link=document.createElement('a')
    link.href=URL.createObjectURL(await response.blob())
    link.download=response.headers.get('Content-Disposition')?.split('"')[1]||'documento'
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000)
   }catch{host.querySelector('[role=status]').textContent='Falha no download. Atualize a página e tente novamente.'}
   finally{btn.disabled=false}
  }
 }catch{host.innerHTML='<p>Não foi possível consultar o envio.</p><button type="button">Tentar novamente</button>';host.querySelector('button').onclick=()=>loadVerification(host)}
}
new MutationObserver(()=>{
 const host=document.querySelector('[data-kyc-panel]:not([data-ready])')
 if(host){host.dataset.ready='1';loadVerification(host)}
 const log=document.querySelector('[data-login-history]:not([data-ready])')
 if(log){log.dataset.ready='1';loadLoginAlerts(true)}
}).observe(document.querySelector('main')||document.body,{subtree:true,childList:true})
setInterval(()=>{if(document.querySelector('[data-pwa-feed],[data-login-history]'))loadLoginAlerts()},20000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadLoginAlerts()})

const noticePage='Notificações e suporte'
const noticeTabs=[['Notificações','bell'],['Preferências','gear'],['Tickets','bill']]
const noticeDay=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'short'})
const noticeTime=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'})
const noticeDateKey=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
let readNoticeIds=new Set(load('fuego-read-notice-ids',[]))

function noticeEvents(){
 const sales=livePix.sales.flatMap(row=>[
  {id:row.id+'-pix',type:'pix',title:'Pix gerado',body:'Sua comissão: '+saleCommission(row),date:row.created_at},
  ...(row.status==='paid'?[{id:row.id+'-paid',type:'paid',...saleMessage(row),date:row.approved_at??row.created_at}]:[])
 ]).filter(event=>Number.isFinite(Date.parse(event.date)))
 for(const credit of livePix.deposits){
  if(['split_received','routing_received'].includes(credit.kind)&&Number.isFinite(Date.parse(credit.created_at))){
   sales.push({id:'split-'+credit.id,type:'split',title:credit.kind==='routing_received'?'CRÉDITO POR ROTEAMENTO':'SPLIT RECEBIDO',
    body:'Sua comissão: '+money(credit.amount_cents/100),date:credit.created_at})
  }
 }
 const now=new Date()
 const goal=dailySaleAlert(financials?.days??{},now)
 if(goal?.type==='goal')sales.push({...goal,id:'goal-'+goal.date,date:now.toISOString(),hideTime:true})
 return announcements.concat(sales.concat(loginAlerts).sort((a,b)=>Number(Boolean(a.hideTime))-Number(Boolean(b.hideTime))||Date.parse(b.date)-Date.parse(a.date)).slice(0,12)).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date))
}
function notificationFeed(events){
 if(!events.length)return '<p class="notice-empty">'+(livePix.error?'Não foi possível consultar a atividade.':livePix.loaded?'Nenhuma notificação por enquanto.':'Carregando atividade…')+'</p>'
 const today=noticeDateKey.format(new Date())
 let lastDay=''
 return events.map(event=>{
  const date=new Date(event.date)
  const day=noticeDateKey.format(date)
  const heading=day!==lastDay?'<h3 class="notice-date">'+(day===today?'Hoje':noticeDay.format(date))+'</h3>':''
  lastDay=day
  const unread=!readNoticeIds.has(event.id)
  const glyph=event.type==='login'?'shield':['paid','split'].includes(event.type)?'check':event.type==='pix'?'pix':'trophy'
  return heading+'<article class="notice-item"><span class="notice-icon notice-'+event.type+'">'+icon(glyph)+'</span>'+
   '<div class="notice-description"><strong>'+(unread?'<span class="notice-dot" aria-label="Não lida"></span>':'')+escapeHtml(event.title)+'</strong><p>'+escapeHtml(event.body)+'</p></div>'+
   (event.hideTime?'':'<time datetime="'+date.toISOString()+'">'+noticeTime.format(date)+'</time>')+'</article>'
 }).join('')
}
function refreshNotificationFeed(){
 const feed=document.querySelector('[data-pwa-feed]')
 if(!feed)return
 const events=noticeEvents()
 const html=notificationFeed(events)
 if(feed.innerHTML!==html&&feed.noticeMarkup!==html){
  feed.innerHTML=html
  feed.noticeMarkup=html
 }
 const read=document.querySelector('[data-action="mark-notice-feed-read"]')
 if(read)read.disabled=!events.some(event=>!readNoticeIds.has(event.id))
}
function noticePushCard(){
 const permission=typeof Notification==='undefined'?'unsupported':Notification.permission
 const active=permission==='granted'&&salePreferences.enabled&&salePreferences.remote
 const copy=active?'Ativas neste dispositivo.':permission==='granted'&&salePreferences.enabled?'Push indisponível. Os avisos funcionam com o painel aberto.':permission==='denied'?'Permissão bloqueada nas configurações do navegador.':'Receba avisos neste dispositivo.'
 return '<section class="notice-card notice-push"><h2><span class="notice-icon">'+icon('bell')+'</span>Notificações push</h2><p>'+copy+'</p>'+
  button(active?'Desativar notificações':'Ativar notificações',active?'sale-notify-off':'sale-notify-on',active?'notice-secondary':'primary')+
  (active?button('Enviar notificação de teste','sale-notify-test','plain notice-link'):salePreferences.enabled?button('Desativar avisos','sale-notify-off','plain notice-link'):'')+'</section>'
}
function noticeHelpCard(){
 return '<section class="notice-card notice-help"><h2><span class="notice-icon">'+icon('headset')+'</span>Precisa de ajuda?</h2>'+
  button('Abrir ticket','new-ticket','notice-secondary')+button('Ver meus tickets','notice-tickets','plain notice-link')+'</section>'
}
function noticePreferences(){
 return '<section class="notice-card notice-preferences"><h2>Vendas e segurança</h2><p>Escolha quais eventos quer receber neste dispositivo.</p>'+
  [['pending','Pix gerado'],['paid','Venda aprovada e split recebido'],['login','Novo login com cidade e estado']].map(([key,label])=>'<label class="notice-preference"><span>'+label+'</span><input type="checkbox" data-sale-event="'+key+'" '+((key==='login'?salePreferences.login!==false:salePreferences[key])?'checked':'')+'></label>').join('')+
  '<p>No iPhone, adicione a Fuego à Tela de Início e abra o app por lá para ativar.</p></section>'
}
area[noticePage]=()=>{
 queueMicrotask(()=>loadLoginAlerts())
 const selected=activeTab[noticePage]??'Notificações'
 const tabs='<div class="notice-tabs" role="group" aria-label="Notificações e suporte">'+noticeTabs.map(([label,glyph])=>
  '<button type="button" data-tab="'+label+'" aria-pressed="'+(selected===label)+'">'+icon(glyph)+label+'</button>').join('')+'</div>'
 if(selected==='Tickets')return tabs+'<section class="notice-card notice-content"><div class="notice-card-head"><h2>Meus tickets</h2>'+button('Abrir ticket','new-ticket','primary')+'</div><div id="merchant-tickets"></div></section>'
 if(selected==='Preferências')return tabs+'<div class="notice-grid notice-content">'+noticePreferences()+noticePushCard()+'</div>'
 const events=noticeEvents()
 return tabs+'<div class="notice-grid notice-content"><section class="notice-card notice-feed"><div class="notice-card-head"><h2>Atividade recente</h2>'+
  '<button type="button" class="plain notice-link" data-action="mark-notice-feed-read" '+(events.some(event=>!readNoticeIds.has(event.id))?'':'disabled')+'>Marcar como lidas</button></div>'+
  '<div data-pwa-feed>'+notificationFeed(events)+'</div></section>'+noticePushCard()+noticeHelpCard()+'</div>'
}
Object.assign(actions,{
 'mark-notice-feed-read':()=>{
  noticeEvents().forEach(event=>readNoticeIds.add(event.id))
  readNoticeIds=new Set([...readNoticeIds].slice(-500))
  save('fuego-read-notice-ids',[...readNoticeIds])
  refreshNotificationFeed()
  notify('Notificações marcadas como lidas.')
 },
 'notice-tickets':()=>{activeTab[noticePage]='Tickets';navigate(noticePage)}
})
render=function(){
 priorMerchantRender()
 const host=document.querySelector('#page')
 if(page===noticePage)host.dataset.screen='notice'
 if(['Visão geral','Cobranças'].includes(page)){
  const target=host.querySelector('h1')
  target.parentElement.closest('.heading').insertAdjacentHTML('beforeend','<div class="actions merchant-charge-action">'+button('Criar cobrança','charge','primary','plus')+'</div>')
  if(page==='Cobranças')host.querySelector('.content-panel')?.remove()
 }
 if(page==='Carteira')host.insertAdjacentHTML('beforeend',panel('Créditos na carteira',livePix.deposits.length?'<div class="live-sale-list">'+
  livePix.deposits.map(row=>'<article><div><strong>'+ (row.kind==='routing_received'?'Crédito recebido por roteamento':row.kind==='split_received'?'Split recebido':'Depósito manual')+'</strong><small>'+saleDate(row.created_at)+' · '+escapeHtml(row.id)+'</small></div><strong>'+money(row.amount_cents/100)+'</strong></article>').join('')+
  '</div>':'<p>Nenhum crédito adicional registrado.</p>').replace('panel content-panel','panel content-panel wallet-credits'))
 if(['Visão geral','Transações','Cobranças','Carteira','Relatórios'].includes(page))host.insertAdjacentHTML('beforeend','<p data-financial-status role="status"></p>')
 updateFinancialStatus()

}
function updateFinancialStatus(){
 const status=document.querySelector('[data-financial-status]')
 if(!status)return
 if(livePix.refreshing&&livePix.generatedAt){
  status.textContent='Atualizando movimentações. Última leitura às '+noticeTime.format(new Date(livePix.generatedAt))+'.'
  return
 }
 status.textContent=livePix.error||(livePix.loaded?(livePix.warnings?'As listas e o CSV exibem os registros mais recentes. Os totais consideram todo o histórico.':''):'Consultando suas movimentações…')
}
function pixSplitRow(item={}){
 const percentage=item.percentage!==undefined
 return '<div data-pix-split-row style="margin-block:12px;padding:12px;border:1px solid #f1eae5;border-radius:12px">'+
  '<label>E-mail cadastrado na Fuego<input type="email" data-split-user maxlength="254" autocomplete="off" value="'+escapeHtml(item.email??'')+'"></label>'+
  '<label>Tipo de repasse<select data-split-type><option value="fixed">Valor fixo em reais</option><option value="percent" '+(percentage?'selected':'')+'>Percentual da cobrança</option></select></label>'+
  '<label>Valor ou percentual<input data-split-value inputmode="decimal" maxlength="16" placeholder="Ex.: 10,00" value="'+escapeHtml(percentage?item.percentage:(item.amount_cents===undefined?'':(item.amount_cents/100).toFixed(2)))+'"></label>'+
  '<button type="button" data-split-remove>Remover destinatário</button></div>'
}
document.addEventListener('click',event=>{
 const add=event.target.closest('[data-split-add]')
 if(add){
  const list=add.parentElement.querySelector('[data-pix-split-list]')
  if(list.children.length>=10)return
  list.insertAdjacentHTML('beforeend',pixSplitRow())
  list.lastElementChild.querySelector('input').focus()
 }
 event.target.closest('[data-split-remove]')?.closest('[data-pix-split-row]')?.remove()
})
function readPixSplit(form){
 return [...form.querySelectorAll('[data-pix-split-row]')].map(row=>{
  const email=row.querySelector('[data-split-user]').value.trim().toLowerCase()
  const value=row.querySelector('[data-split-value]').value.trim().replace(',','.')
  if(!email||!/^\d+(\.\d{1,2})?$/.test(value))throw Error('INVALID_SPLIT')
  if(row.querySelector('[data-split-type]').value==='percent')return {email,percentage:Number(value)}
  return {email,amount_cents:Math.round(Number(value)*100)}
 })
}
function livePixForm(){
 const draft=livePix.draft??{description:'',amount:''}
 const settings=livePix.settings
 if(settings?.pix_enabled===false){
  show('Cobranças Pix pausadas','<p>A geração de novas cobranças está pausada para esta conta. As cobranças anteriores seguem disponíveis no histórico.</p>')
  return
 }
 const rate=settings?'<p>Taxa desta conta: '+formatSaleRate(settings.fee_percent)+'.'+(settings.max_cents!==null?' Limite por cobrança: '+money(settings.max_cents/100)+'.':'')+'</p>':''
 show('Criar cobrança Pix','<p>Informe o valor e a descrição para gerar o Pix.</p>'+rate+'<form data-live-pix>'+amountInput(escapeHtml(draft.amount))+
 formInput('Descrição','description','text',draft.description,'maxlength="100" placeholder="Ex.: Pedido #7842"')+
 (settings?.requires_payer?'<label>Nome do pagador<input name="cxName" maxlength="100" autocomplete="off" required></label><label>CPF ou CNPJ do pagador<input name="cxDocument" inputmode="numeric" maxlength="18" autocomplete="off" required></label>':'')+
 '<details><summary>Dados de integração (opcional)</summary><p>Informe nome e e-mail para UTMify ou a origem do clique para xTracky. Use apenas dados autorizados pelo comprador.</p>'+(settings?.requires_payer?'':'<label>Nome do comprador<input name="cxName" maxlength="100" autocomplete="off"></label>')+'<label>E-mail do comprador<input name="cxEmail" type="email" maxlength="254" autocomplete="off"></label><label>Origem / LeadId<input name="cxSource" maxlength="160" autocomplete="off"></label><label>Campanha<input name="cxCampaign" maxlength="160"></label></details>'+
 '<details '+(draft.split?.length?'open':'')+'><summary>Split de pagamento</summary><p>Divida parte do Pix entre contas da Fuego. A taxa Fuego e os repasses são descontados da sua comissão.</p><div data-pix-split-list>'+
 (draft.split??[]).map(pixSplitRow).join('')+'</div><button type="button" data-split-add>Adicionar destinatário</button></details>'+
 '<p class="form-error" role="alert"></p>'+footer('Gerar Pix')+'</form>')
}
function formatSaleRate(rate){return Number(rate).toLocaleString('pt-BR',{maximumFractionDigits:2})+'%'}
function openLiveSale(row){
 let qr=''
 if(row.status==='pending'&&row.pix_code)try{qr=fuegoQrSvg(row.pix_code)}catch{}
 show(row.status==='paid'?'Pagamento aprovado':'Cobrança Pix',
 '<div data-live-sale-detail="'+escapeHtml(row.id)+'" data-sale-state="'+escapeHtml(row.status)+'" data-manual-status="'+escapeHtml(row.manual_status??'')+'"><div class="tx-center" data-transaction-center><h2>'+money(row.amount_cents/100)+'</h2><p>'+escapeHtml(row.description)+'</p><p>'+saleStatus(row.status)+'</p></div><div class="tx-pay-actions" data-transaction-payment-actions>'+
 (row.manual_status?'<p>Marcação administrativa · '+(row.manual_financial_effect?(row.manual_status==='paid'?'Crédito manual':'Bloqueio manual'):(row.manual_status==='paid'?'Paga (anotação)':'Pendente (anotação)'))+'</p>':'')+
 (row.status==='pending'&&row.pix_code?(row.expires_at?'<p>Expiração '+saleDate(row.expires_at)+'</p>':'')+qr+button('Copiar código Pix','live-pix-copy','primary full')+
 '<section class="checkout-link-editor" data-fixed-link-editor><h3>Link de pagamento</h3><label>Nome comercial exibido no link <input data-link-receiver maxlength="48" autocomplete="off" placeholder="Usar o nome padrão do checkout"></label><small>Personalize este link. O titular bancário do Pix não é alterado.</small><button type="button" class="full" data-share-checkout>Gerar link de pagamento</button><p data-fixed-link-note role="status"></p><div data-fixed-link-result hidden><label>Link de pagamento<input readonly data-fixed-link-url></label><button type="button" class="full" data-copy-fixed-link>Copiar link</button></div></section>':'')+
 '<div class="action-line">'+button('Atualizar status','live-pix-status')+'</div></div></div>')
 window.sfTransactionDetail?.mount(dialog.querySelector('[data-transaction-center]'),{id:row.id,account:accountScope,row})
}
function refreshSaleDetails(){
 const detail=document.querySelector('[data-live-sale-detail]')
 if(!detail||!dialog.open)return
 const row=livePix.sales.find(sale=>sale.id===detail.dataset.liveSaleDetail)
 if(row&&(row.status!==detail.dataset.saleState||(row.manual_status??'')!==detail.dataset.manualStatus))openLiveSale(row)
}
let focusedChargeCheck=false
async function checkFocusedCharge(showFeedback=false){
 const detail=dialog.querySelector('[data-live-sale-detail]')
 if(!dialog.open||!detail||focusedChargeCheck)return
 if(!showFeedback&&!['pending','creating'].includes(detail.dataset.saleState))return
 const id=detail.dataset.liveSaleDetail
 focusedChargeCheck=true
 try{
  const response=await fetch('/api/merchant/pix?charge='+encodeURIComponent(id),{cache:'no-store'})
  if(response.status===401){location.replace('/acesso');return}
  if(!response.ok)throw Error()
  const data=await response.json()
  const previous=livePix.sales.find(sale=>sale.id===id)
  if(data.status!==detail.dataset.saleState&&data.status!==previous?.status){
   const row={...previous,...data}
   livePix.sales=[row,...livePix.sales.filter(sale=>sale.id!==id)]
   if(detail.isConnected&&dialog.open)openLiveSale(row)
   updateSaleAlerts([row]).catch(()=>{})
   pullLiveSales()
  }else if(showFeedback){notify('Status: '+saleStatus(data.status))}
 }catch{
  if(showFeedback)notify('Não foi possível consultar o status agora.')
 }finally{focusedChargeCheck=false}
}
function withdrawalStatus(status){
 return ({manual_approved:'Aprovado manualmente · sem envio',awaiting_approval:'Aguardando aprovação',rejected:'Recusado',submitting:'Em análise',checking:'Em conferência',pending:'Pendente',confirmed:'Pago',failed:'Falhou'})[status]??'Em conferência'
}
function openWithdrawal(row){
 show('Saque Pix','<h2>'+money(row.amount_cents/100)+'</h2><p>'+withdrawalStatus(row.status)+' · '+escapeHtml(row.destination)+'</p>'+totals([['Taxa',money((row.fee_cents??0)/100)],['Valor líquido',money((row.net_cents??row.amount_cents)/100)]])+
 (row.status==='awaiting_approval'?'<p>Solicitação registrada. Seu saldo foi reservado e o pedido aguarda a aprovação administrativa.</p>':row.status==='manual_approved'?'<p>O pedido foi aprovado administrativamente. Não há confirmação de envio Pix. O valor continua indisponível no saldo.</p>':row.status==='failed'?'<p>A transferência não foi concluída. Consulte o saldo atualizado e informe o protocolo ao suporte.</p>':
  row.status==='checking'||row.status==='submitting'?'<p>O envio ainda está em conferência. Acompanhe o protocolo antes de solicitar outro saque.</p>':'')+
 '<p>Protocolo '+escapeHtml(row.id)+'</p>')
}
async function confirmWithdrawal(){
 const field=document.querySelector('[data-withdraw-error]')
 const control=dialog.querySelector('[data-action=confirm-withdraw]')
 if(!payout||!control||withdrawalSubmitting)return
 withdrawalSubmitting=true
 control.disabled=true
 control.textContent='Enviando…'
 try{
  const operation=payout
  const key_type=({'E-mail':'email','Telefone':'phone','CPF':'cpf','CNPJ':'cnpj','Chave aleatória':'random'})[operation.type]
  const response=await fetch('/api/merchant/pix/withdrawals',{
   method:'POST',headers:{'Content-Type':'application/json','X-Fuego-Account':accountScope},
   signal:AbortSignal.timeout?.(25000),
   body:JSON.stringify({id:operation.id,amount_cents:operation.amount_cents,key:operation.key,key_type,fee_bps:operation.fee_bps})
  })
  if(response.status===401){location.replace('/acesso');return}
  const row=await response.json()
  if(!response.ok)throw Error(row.error)
  payout=null
  activeSaqueValue=''
  // The response includes the authoritative post-reservation balance. Ignore
  // snapshots started before this commit, rather than briefly restoring old funds.
  const {available_cents,wallet_changed_at,...receipt}=row
  if(Number.isSafeInteger(available_cents)&&Number.isFinite(wallet_changed_at)&&
     wallet_changed_at>=(livePix.generatedAt??0)){
   if(financials)financials={...financials,available_cents,balance_cents:available_cents}
   withdrawals=[receipt,...withdrawals.filter(item=>item.id!==receipt.id)].slice(0,50)
   livePix.generatedAt=wallet_changed_at
   if(['Visão geral','Carteira'].includes(page))render()
  }
  if(control.isConnected&&dialog.open)openWithdrawal(row)
  else notify('Solicitação de saque registrada. Consulte o histórico.')
  // Do not hold the confirmation UI open for the full dashboard refresh.
  void pullLiveSales(true)
 }catch(error){
  if(field)field.textContent=({
   INSUFFICIENT_BALANCE:'O saldo disponível mudou. Confira a Carteira e tente novamente.',
   WITHDRAWAL_QUOTE_CHANGED:'Atualize o painel para revisar a taxa antes de confirmar.',
   WITHDRAWAL_PENDING:'Já existe um saque em andamento. Consulte o histórico.',
   RETRY_SAME_REFERENCE:'O saldo foi atualizado durante a solicitação. Confirme novamente neste mesmo botão.',
   REFERENCE_CONFLICT:'A referência já foi utilizada. Confira o histórico de saques.',
   INVALID_WITHDRAWAL:'Confira a chave e o valor do saque.',
   WITHDRAWAL_UNAVAILABLE:'O saque está indisponível no momento.'
  })[error.message]??'Não foi possível confirmar a resposta. Use o mesmo botão para tentar novamente.'
 }finally{
  withdrawalSubmitting=false
  control.disabled=false
  control.textContent='Confirmar saque'
 }
}
Object.assign(actions,{
 charge:livePixForm,
 withdraw:()=>{
  if(withdrawalSubmitting){notify('Sua solicitação está sendo registrada. Aguarde a confirmação.');return}
  if(withdrawals.some(row=>['awaiting_approval','submitting','pending','checking'].includes(row.status))){
   show('Saque em andamento','<p>Acompanhe o pedido no histórico antes de solicitar outro saque.</p>')
   return
  }
  if(!financials||available()<=0){
   show('Solicitar saque','<p>'+(financials?'Sua conta ainda não tem saldo disponível para saque.':'Aguarde a consulta ao saldo da conta.')+'</p>')
   return
  }
  if(!pixKeysLoaded||pixKeysBusy){
   show('Solicitar saque','<p role="status">'+escapeHtml(pixKeysError||'Consultando suas chaves Pix…')+'</p>'+button('Continuar','withdraw','primary full'))
   if(!pixKeysBusy)void loadPixKeys()
   return
  }
  requestWithdrawalForm()
 },
 'confirm-withdraw':confirmWithdrawal,
 'live-pix-status':()=>checkFocusedCharge(true),
 'live-pix-copy':()=>{
  const id=document.querySelector('[data-live-sale-detail]')?.dataset.liveSaleDetail
  const row=livePix.sales.find(item=>item.id===id)
  if(row?.pix_code)copy(row.pix_code,'Código Pix copiado')
 },
 'sale-notify-on':async()=>{
  if(typeof Notification==='undefined'||!('serviceWorker' in navigator)){notify('Notificações indisponíveis. No iPhone, abra a Fuego pela Tela de Início.');return}
  try{
   const allowed=await Notification.requestPermission()
   if(allowed!=='granted'){notify('Ative a permissão de notificações nas configurações do navegador.');return}
   await updateSaleAlerts(livePix.sales,true)
   salePreferences.enabled=true
   const test=await updatePushSubscription('test')
   salePreferences.remote=true
   save('fuego-sale-notifications',salePreferences)
   pullLiveSales()
   render()
   notify(test?.queued?'Notificações ativadas. O teste ficou na fila de envio.':'Notificações ativadas neste dispositivo.')
  }catch(error){reportPushIssue(error)}
 },
 'sale-notify-test':async()=>{
  try{
   const test=await updatePushSubscription('test')
   salePreferences.remote=true
   save('fuego-sale-notifications',salePreferences)
   render()
   notify(test?.queued?'Teste agendado. Confira as notificações no próximo minuto.':'Teste aceito. Confira a central de notificações do aparelho.')
  }catch(error){reportPushIssue(error)}
 },
 'sale-notify-off':async()=>{
  await updatePushSubscription('remove').catch(()=>{})
  salePreferences.remote=false
  salePreferences.enabled=false
  save('fuego-sale-notifications',salePreferences)
  render()
 }
})
function reportPushIssue(error){
 salePreferences.remote=false
 save('fuego-sale-notifications',salePreferences)
 render()
 const messages={
  PUSH_DEVICE_INACTIVE:'O cadastro do aparelho expirou. Ative as notificações novamente.',
  PUSH_PROVIDER_AUTH:'O provedor rejeitou a assinatura do aparelho. O push ficou indisponível.',
  PUSH_CONFIGURATION:'A configuração de push do servidor está indisponível.',
  PUSH_ENCODING:'O servidor não conseguiu preparar a notificação.',
  PUSH_TRANSPORT:'O servidor não conseguiu se conectar ao serviço de notificações.',
  PUSH_PROVIDER_UNAVAILABLE:'O serviço de notificações está temporariamente indisponível.',
  PUSH_RATE_LIMIT:'Aguarde alguns instantes para testar novamente.'
 }
 const status=Number.isInteger(error.providerStatus)?' (HTTP '+error.providerStatus+')':''
 notify((messages[error.message]??'Não foi possível confirmar o Web Push neste aparelho.')+status)
}
let pushActionBusy=false
for(const action of ['sale-notify-on','sale-notify-off','sale-notify-test']){
 const execute=actions[action]
 actions[action]=async()=>{
  if(pushActionBusy)return
  pushActionBusy=true
  const control=document.querySelector('[data-action="'+action+'"]')
  if(control){control.disabled=true;control.setAttribute('aria-busy','true')}
  try{await execute()}finally{
   pushActionBusy=false
   if(control){control.disabled=false;control.removeAttribute('aria-busy')}
  }
 }
}
document.addEventListener('click',event=>{
 const control=event.target.closest('[data-live-sale]')
 if(!control)return
 const row=livePix.sales.find(item=>item.id===control.dataset.liveSale)
 if(row)openLiveSale(row)
})
document.addEventListener('change',event=>{
 const kind=event.target.dataset.saleEvent
 if(kind==='paid'||kind==='pending'||kind==='login'){salePreferences[kind]=event.target.checked;save('fuego-sale-notifications',salePreferences);if(salePreferences.remote)updatePushSubscription().catch(()=>notify('Não foi possível sincronizar as preferências de avisos.'))}
})
async function waitForPixCode(id,form){
 for(const delay of [1500,4000,8000,12000]){
  await new Promise(resolve=>setTimeout(resolve,delay))
  if(!dialog.open||!form.isConnected)return null
  try{
   const response=await fetch('/api/merchant/pix?charge='+encodeURIComponent(id),{cache:'no-store'})
   if(response.status===401){location.replace('/acesso');return null}
   if(!response.ok)continue
   const row=await response.json()
   if(row.status!=='creating')return row
  }catch{}
 }
 return null
}

document.addEventListener('submit',async event=>{
 const form=event.target
 if(!form.hasAttribute('data-live-pix'))return
 event.preventDefault()
 event.stopImmediatePropagation()
 const field=form.querySelector('.form-error')
 const submit=form.querySelector('.primary')
 if(submit.disabled)return
 const data=Object.fromEntries(new FormData(form))
 const amount=readAmount(data.amount)
 const description=String(data.description).trim()
 if(!Number.isFinite(amount)||amount<=0||!description){field.textContent='Informe um valor válido e a descrição.';return}
 let split
 try{split=readPixSplit(form)}catch{field.textContent='Confira o e-mail e o valor de cada destinatário do split.';return}
 if(!livePix.settings?.requires_payer&&Boolean(data.cxName?.trim())!==Boolean(data.cxEmail?.trim())){field.textContent='Informe nome e e-mail juntos.';return}
 const previous=livePix.draft
 const id=previous?.amount===data.amount&&previous?.description===description&&JSON.stringify(previous.split??[])===JSON.stringify(split)?previous.id:String(9999999999999-Date.now())+'-'+crypto.randomUUID()
 keepPixDraft({id,amount:data.amount,description,split})
 submit.disabled=true;submit.textContent='Gerando Pix…';field.textContent=''
 try{
  const response=await fetch('/api/merchant/pix',{method:'POST',headers:{'Content-Type':'application/json','X-Fuego-Account':accountScope},body:JSON.stringify({id,amount_cents:Math.round(amount*100),description,customer:{name:data.cxName,email:data.cxEmail,document:data.cxDocument},trackingParameters:{utm_source:data.cxSource,utm_campaign:data.cxCampaign},...(split.length?{split}:{})})})
  if(response.status===401){location.replace('/acesso');return}
  let row=await response.json()
  if(!response.ok)throw Error(row.error)
  if(row.status==='creating'){
   submit.textContent='Conferindo Pix…'
   field.textContent='A confirmação demorou. Estamos consultando a cobrança original.'
   row=await waitForPixCode(id,form)
   if(!row){
    field.textContent='O Pix ainda está em conferência. Ao tentar novamente com estes dados, a mesma referência será usada.'
    return
   }
  }
  keepPixDraft(null)
  livePix.sales=[row,...livePix.sales.filter(item=>item.id!==row.id)]
  if(dialog.open&&form.isConnected)openLiveSale(row)
  await updateSaleAlerts([row])
  pullLiveSales(true)
 }catch(error){
  field.textContent=({ROUTING_SPLIT_CONFLICT:'A regra de roteamento não pode ser combinada com split. Revise os destinatários.',ROUTING_UNAVAILABLE:'A regra de roteamento está indisponível. Revise as autorizações ou tente novamente com a mesma referência.',ROUTE_PAYER_REQUIRED:'Informe o nome e CPF/CNPJ do pagador. Atualize o painel se a rota mudou.',PAYMENT_ROUTE_UNAVAILABLE:'A rota de pagamento está em manutenção ou indisponível.',ROUTE_EXTERNAL_SPLIT_UNSUPPORTED:'Esta rota admite apenas split interno entre contas Fuego.',SPLIT_RECIPIENT_UNAVAILABLE:'Use o e-mail de outra conta ativa da Fuego.',INVALID_SPLIT:'Revise os destinatários e valores do split.',SPLIT_LIMIT_EXCEEDED:'O split ultrapassa o valor permitido depois da taxa Fuego.',SPLIT_RECIPIENT_REJECTED:'A adquirente recusou o split. Confira se os usuários existem, estão ativos e aceitam o repasse.',ACQUIRER_CASHIN_NOT_AUTHORIZED:'O recebimento via Pix não está autorizado no momento. Entre em contato com o suporte Fuego.',ACQUIRER_AMOUNT_LIMIT:'O valor está fora do limite permitido para essa cobrança Pix.',ACQUIRER_DAILY_LIMIT:'O limite diário de cobranças Pix foi atingido.',CHARGE_SERVICE_UNAVAILABLE:'A geração de Pix está temporariamente indisponível.',ACQUIRER_CONNECTION_TIMEOUT:'A conexão com a adquirente demorou. Aguarde alguns segundos e tente novamente com os mesmos dados.',CHARGE_NOT_CONFIRMED:'A adquirente não confirmou a criação. Tente novamente com os mesmos dados.',MERCHANT_PIX_PAUSED:'A geração de novas cobranças está pausada para esta conta.',MERCHANT_CHARGE_LIMIT:'O valor ultrapassa o limite por cobrança definido para esta conta.',RATE_LIMIT:'Limite de tentativas atingido. Aguarde antes de tentar novamente.'})[error.message]??'Não foi possível confirmar a geração. Tente novamente com os mesmos dados.'
 }finally{
  submit.disabled=false;submit.textContent='Gerar Pix'
 }
},true)
if(new URLSearchParams(location.search).get('view')==='notificacoes')navigate('Notificações e suporte')
else render()
pullLiveSales()
requestAnimationFrame(()=>finishAppLoading())
// Check only two server-side revision markers between complete reads.
// Confirmed payment and wallet events invalidate the cached summary.
async function checkMerchantRevision(){
 if(document.hidden||navigator.onLine===false||livePix.loading||revisionBusy||focusedChargeCheck)return
 const delay=livePix.sales.some(row=>row.status==='pending')?8000:20000
 if(!livePix.loaded||Date.now()-lastFullRead>=delay){pullLiveSales();return}
 revisionBusy=true
 try{
  const result=await fetch('/api/merchant/pix/revision',{cache:'no-store',headers:{'X-Fuego-Account':accountScope},signal:AbortSignal.timeout?.(4500)})
  if(result.status===401){location.replace('/acesso');return}
  if(!result.ok)return
  const {revision}=await result.json()
  if(typeof revision==='string'&&revision!==livePix.revision)pullLiveSales()
 }catch{}finally{revisionBusy=false}
}
async function restoreMerchantPush(){
 if(pushRestoreBusy||Date.now()-lastPushRestore<120000||!salePreferences.enabled||
    !salePreferences.remote||typeof Notification==='undefined'||Notification.permission!=='granted'||document.hidden)return
 pushRestoreBusy=true
 lastPushRestore=Date.now()
 try{
  // No new permission prompt; only repair a device the merchant enabled.
  await updatePushSubscription()
  salePreferences.remote=true
 }catch{salePreferences.remote=false}
 finally{
  save('fuego-sale-notifications',salePreferences)
  pushRestoreBusy=false
  if(page===noticePage&&!document.activeElement?.matches('input,button'))render()
 }
}
setInterval(checkMerchantRevision,3000)
setTimeout(restoreMerchantPush,1500)
window.addEventListener('online',()=>{pullLiveSales();restoreMerchantPush()})
setInterval(()=>{if(!document.hidden)checkFocusedCharge()},2000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden){pullLiveSales();restoreMerchantPush()}})
