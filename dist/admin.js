try{const prefs=JSON.parse(localStorage.getItem('sf3-ui-admin')||'{}');for(const key of ['rail','compact','privacy'])document.body.classList.toggle('sf-'+key,!!prefs[key])}catch{}
const mount=document.querySelector('#admin')
const logout=document.querySelector('#logout')
const modal=document.querySelector('#admin-confirm')
const escaped=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
const statusLabels={INVALID_LOGIN:'Confira o e-mail e a senha.',TOO_MANY_ATTEMPTS:'Aguarde alguns minutos antes de tentar novamente.',INVALID_PASSWORD:'Use uma senha nova de 6 a 128 caracteres.',ADMIN_ALREADY_CONFIGURED:'A senha inicial já foi substituída. Entre com a senha nova.'}
let session,section='overview',accounts=[],cursor,nextCursor,settings,feedback='',pending,renderVersion=0
let merchants=[],merchantListLoaded=false,merchantListLoading=false,merchantListError=''
const filters={merchant:'',merchantStatus:'all',merchantFacet:'all',document:''}
const timings=[]
async function api(path,data){
 const start=performance.now()
 let ok=false
 try{
 const response=await fetch('/api/admin/'+path,data===undefined?{cache:'no-store',signal:AbortSignal.timeout?.(22000)}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),...(path==='operations'?{signal:AbortSignal.timeout?.(22000)}:{})})
 const result=await response.json()
 if(!response.ok)throw Error(result.error)
 ok=true
 return result
 }finally{
 timings.push({ms:Math.round(performance.now()-start),ok})
 if(timings.length>50)timings.shift()
 }
}
function login(){
 if(merchantSelected)leaveMerchantWorkspace()
 document.body.classList.remove('admin-active','nav-open')
 setConsoleTools(false)
 logout.hidden=true
 mount.innerHTML='<section class="card center"><h1>Acesso administrativo</h1><p>Entre com sua conta de administrador.</p><form data-form="login"><label>E-mail<input name="email" type="email" autocomplete="username" required></label><label>Senha<input name="password" type="password" autocomplete="current-password" required></label><p class="error" role="alert"></p><button class="primary">Entrar</button></form></section>'
}
function setup(){
 document.body.classList.remove('admin-active','nav-open')
 setConsoleTools(false)
 logout.hidden=false
 mount.innerHTML='<section class="card center"><h1>Defina sua senha de administrador</h1><p>Substitua a senha inicial para liberar o acesso ao painel.</p><form data-form="setup"><label>Nova senha<input name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label><label>Confirme a senha<input name="confirm" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label><p class="error" role="alert"></p><button class="primary">Salvar e acessar</button></form></section>'
}
const insightKeys=['securityDesk','networks','plugins','deliveries','notifications','checkouts','orders','splits','adjustments','reconcile','refunds','med']
const nav=[
 ['Central',[['overview','Visão geral'],['pending','Pendências']]],
 ['Financeiro',[['treasury','Tesouraria'],['transactions','Transações'],['charges','Entradas Pix'],['payouts','Saques Pix'],['reports','Relatórios']]],
 ['Sellers e suporte',[['accounts','Sellers'],['kyc','Documentos'],['tickets','Tickets de suporte'],['notifications','Notificações']]],
 ['Pagamentos e risco',[['orders','Pedidos e destinos'],['splits','Split de vendas'],['adjustments','Ajustes de saldo'],['reconcile','Conciliação'],['refunds','Reembolsos'],['med','Contestações MED'],['routes','Rotas de pagamento']]],
 ['Infraestrutura',[['health','Saúde e performance'],['errorMonitor','Central de erros'],['checkouts','Checkout'],['plugins','Integrações'],['pixup','Integração Pixup'],['deliveries','Eventos e webhooks'],['credentials','Credenciais']]],
 ['Administração',[['securityDesk','Equipe e segurança'],['networks','Redes e acessos'],['billing','Tarifas e regras'],['audit','Auditoria'],['financeAudit','Auditoria financeira'],['settings','Configurações']]]
]
const badge=(value,warn=false)=>'<span class="badge'+(warn?' warn':'')+'">'+value+'</span>'
function overview(){
 if(!financial.loading&&!financial.attempted)queueMicrotask(()=>loadFinancial(financial.days))
 const data=financial.data
 const op=data?.operation
 const num=(value,partial=false)=>value==null?'—':Number(value).toLocaleString('pt-BR')+(partial?'+':'')
 const pixMoney=cents=>cents==null?'—':formatMoney(cents/100)+(data?.partialCharges?'+':'')
 const pixCount=count=>count==null?'':num(count,data?.partialCharges)+' Pix'
 const accountPartial=Boolean(cursor||nextCursor)
 const active=data?.active_accounts!=null?num(data.active_accounts):settings?num(accounts.filter(account=>!account.suspended).length,accountPartial):'—'
 const totalPix=op?op.paid_pix+op.pending_pix:0
 const approval=totalPix&&!data.partialCharges?(op.paid_pix/totalPix).toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:1}):'—'
 const metrics=[
  ['charges','Pix aprovados',pixMoney(op?data.totals.incoming:null),'pix-approved',pixCount(op?.paid_pix)],
  ['pending','Pix pendentes',pixMoney(op?.pending_pix_cents),'pix-pending',pixCount(op?.pending_pix)],
  ['transactions','Taxa de aprovação',approval,'bank',op?num(totalPix,data.partialCharges)+' cobranças':''],
  ['accounts','Sellers ativos',active,'bank']
 ]
 const state=financial.loading?'Atualizando movimentações…':financial.message||
  (data?.refreshing?'Atualizando em segundo plano. Última leitura em '+formatDate(data.updated_at):'')||
  (data?.partial?'Há mais registros do que o limite da visão geral.':data?'Atualizado em '+formatDate(data.updated_at):'')
 const queue=[
  ['withdrawals','payouts','Saques para aprovar',num(op?.withdrawals_review,data?.partialWithdrawals)],
  ['tickets','tickets','Tickets abertos',num(op?.tickets_open,data?.partialTickets)],
  ['kyc','kyc','Documentos pendentes',data?.documents_pending!=null?num(data.documents_pending):settings?num(accounts.filter(account=>!account.documents).length,accountPartial):'—']
 ]
 const action=key=>key==='withdrawals'?'data-open-withdrawal-queue':'data-section="'+key+'"'
 return '<section class="admin-overview"><div class="overview-header"><div><h1>Visão geral</h1><p>Acompanhe cobranças Pix, saques e pendências do gateway.</p></div><div class="overview-controls">'+
 '<select id="overview-period" aria-label="Período da visão geral">'+[7,30,90].map(days=>'<option value="'+days+'" '+(financial.days===days?'selected':'')+'>'+days+' dias</option>').join('')+'</select>'+
 '<button class="primary" data-summary-csv '+(data?.series?.length&&!financial.loading?'':'disabled')+'>Exportar CSV</button><button data-overview="refresh" aria-label="Atualizar visão geral" '+(financial.loading?'disabled':'')+'>'+adminIcon('audit')+'</button></div></div>'+
 '<div class="admin-overview-metrics">'+metrics.map(([key,label,value,color,count=''])=>'<button class="card admin-overview-metric" '+action(key)+'><span class="icon-tile '+color+'">'+adminIcon(key==='withdrawals'?'payouts':key)+'</span><small>'+label+'</small><strong>'+value+'</strong>'+(count?'<span class="metric-count">'+count+'</span>':'')+'</button>').join('')+'</div>'+
 '<section class="card admin-operational-queue priority-queue" aria-labelledby="priority-title"><div class="priority-head"><h2 id="priority-title">Atenção necessária</h2><button type="button" data-section="pending">Abrir pendências</button></div><div class="priority-items">'+queue.map(([key,icon,label,value])=>'<button '+action(key)+'><span class="icon-tile">'+adminIcon(icon)+'</span><span class="priority-label">'+label+'</span><strong>'+value+'</strong><span class="priority-chevron" aria-hidden="true">›</span></button>').join('')+'</div></section>'+
 '<div class="admin-overview-grid"><section class="card data-analytics"><div class="analytics-head"><div><h2>Volume Pix</h2><p>Entradas confirmadas no período</p></div><strong class="admin-volume">'+(data?formatMoney(data.totals.incoming/100):'—')+'</strong></div>'+
 (data?.series?.length?horizonFlowChart(data.series):'<div class="chart-empty"><strong>'+(financial.loading?'Carregando movimentações…':'Gráfico indisponível')+'</strong></div>')+
 '<p class="chart-status" role="status">'+escaped(state)+'</p></section>'+
 adminRankCard(data,num)+'</div>'+
 '<section class="card data-card admin-latest overview-latest"><div class="table-toolbar"><h2>Atividade recente</h2><button data-section="transactions">Ver extrato</button></div>'+recentOverview(data?.recent??[],true)+'</section>'+
 '<div data-pulse-host></div>'+
 (accountPartial&&data?.documents_pending==null?'<p class="chart-status">Documentos por página. O sinal + indica contagem parcial.</p>':'')+'</section>'
}
function adminRankCard(data,num){
 return '<section class="card admin-ranking"><h2>Ranking de sellers</h2><p>Volume em Pix aprovados.'+(data?.partialCharges?' Ranking parcial.':'')+'</p>'+
 (data?.ranking?.length?'<ol>'+data.ranking.map((row,index)=>'<li><span class="rank-position">'+(index+1)+'</span><span><strong>'+escaped(row.merchant_name)+'</strong><small>'+num(row.paid_count)+' Pix aprovados</small></span><strong>'+formatMoney(row.amount_cents/100)+'</strong></li>').join('')+'</ol>':
 '<p role="status">'+(financial.loading?'Carregando ranking…':data?'Nenhum Pix aprovado no período.':'Ranking indisponível.')+'</p>')+'</section>'
}
function merchantList(){
 const active=merchants.filter(a=>!a.suspended).length
 const verified=merchants.filter(a=>a.documents).length
 return '<div class="page-header"><div><h1>Sellers</h1><p>Gerencie o acesso, as tarifas e os limites das contas.</p></div><button data-manual-refresh>'+adminIcon('audit')+' Atualizar</button></div>'+
 '<div class="merchant-dashboard"><div class="merchant-dashboard-grid"><div class="wallet-total"><small>Saldo líquido em carteiras</small><strong data-wallet-total></strong><small data-wallet-progress></small></div>'+
 [['accounts','Todas as contas',merchants.length,'all'],['settings','Contas ativas',active,'active'],['audit','Contas suspensas',merchants.length-active,'suspended'],
 ['kyc','Documentos pendentes',merchants.length-verified,'missing_docs'],['credentials','Com credencial ativa',merchants.filter(a=>a.token_active).length,'token']].map(([icon,label,value,facet])=>
 '<button type="button" id="merchant-facet-'+facet+'" data-merchant-facet="'+facet+'" aria-pressed="'+(filters.merchantFacet===facet)+'">'+adminIcon(icon)+'<span><small>'+label+'</small><strong>'+value+'</strong></span></button>').join('')+'</div></div>'+
 (merchantListLoading?'<p role="status">'+(merchantListLoaded?'Atualizando saldos dos sellers…':'Carregando lista completa…')+'</p>':'')+
 (merchants.length&&merchantListError?'<p role="status">'+escaped(merchantListError)+'</p>':'')+
 '<section class="card data-card merchant-data"><div class="table-toolbar"><div><h2>Contas de sellers</h2><p>Busque por loja, e-mail, último IP ou região.</p></div><div class="merchant-filters"><label class="sr-only" for="search">Buscar seller</label><input id="search" type="search" value="'+escaped(filters.merchant)+'" placeholder="Loja, e-mail, IP ou região"><label class="sr-only" for="merchant-status">Status da conta</label><select id="merchant-status"><option value="all">Todos os status</option><option value="active" '+(filters.merchantStatus==='active'?'selected':'')+'>Ativos</option><option value="suspended" '+(filters.merchantStatus==='suspended'?'selected':'')+'>Suspensos</option></select></div></div>'+
 '<div class="table-scroll"><table class="merchant-table admin-mobile-table"><thead><tr><th>Seller</th><th>Saldo da conta</th><th>Cobranças Pix</th><th>Conta</th><th>Documentos</th><th>Credencial</th><th class="seller-actions-heading" scope="col">Ações</th></tr></thead><tbody id="merchants">'+rows(filters.merchant)+'</tbody></table></div>'+
 '</section>'
}
function merchantMetric(icon,label,value){
 return '<div class="card stat-inline"><span class="icon-tile">'+adminIcon(icon)+'</span><div><small>'+label+'</small><strong>'+value+'</strong></div></div>'
}
function merchantAmounts(a){
 return '<td data-column="Saldo da conta"><strong class="'+(a.finance?.balance<0?'wallet-negative-value':'')+'">'+(a.finance?adminFinanceMoney(a.finance.balance):'—')+'</strong>'+
 (a.finance?.balance<0?'<small class="wallet-negative-value">Em débito · disponível R$ 0,00</small>':'')+(a.finance?.generated_at?'<small class="merchant-finance-count">'+(a.financeError?'Última leitura · ':a.finance.refreshing?'Em atualização · ':'')+formatDate(a.finance.generated_at)+'</small>':'')+'</td><td data-column="Cobranças Pix"><strong>'+(a.finance?a.finance.count.toLocaleString('pt-BR'):'—')+'</strong>'+
 (a.finance?'<small class="merchant-finance-count">'+a.finance.approved.toLocaleString('pt-BR')+' aprovadas · '+a.finance.pending.toLocaleString('pt-BR')+' em aberto</small>':'')+'</td>'
}
function networkButton(a){
 const r=a.access
 return '<button class="net-open" data-network="'+escaped(a.id)+'">'+(r?.ip?'<span>'+escaped(r.place||'Região indisponível')+'</span><small>'+escaped(r.ip)+'</small>'+(Date.now()-r.first<86400000?'<small>IP novo · 24 h</small>':''):r?.error?'Acessos indisponíveis':'Histórico de IPs')+'</button>'
}
function rows(query){
 const normalized=normalizedSearch(query)
 const filtered=merchants.filter(a=>normalizedSearch([a.name,a.email,a.id,a.access?.ip,a.access?.place].join(' ')).includes(normalized)&&
  (filters.merchantStatus==='all'||a.suspended===(filters.merchantStatus==='suspended'))&&
  (filters.merchantFacet==='missing_docs'?!a.documents:filters.merchantFacet==='token'?a.token_active:true))
 if(!merchantListLoaded&&!merchants.length)return '<tr><td class="empty" colspan="7" role="status">'+escaped(merchantListError||'Carregando sellers…')+'</td></tr>'
 return filtered.length?filtered.map(a=>'<tr><td><div class="identity"><span class="avatar">'+escaped(initials(a.name))+'</span><div><strong>'+escaped(a.name)+'</strong><small>'+escaped(a.email)+'</small></div></div>'+sellerRouteLabel(a.payment_route)+networkButton(a)+'</td>'+
 merchantAmounts(a)+
 '<td>'+badge(a.suspended?'Suspensa':'Ativa',a.suspended)+'</td><td>'+badge(a.documents?(a.documents.status==='approved'?'Aprovados':'Recebidos'):'Pendentes',!a.documents)+'</td><td>'+badge(a.token_active?'Token ativo':'Sem token',!a.token_active)+'</td>'+
 sellerActions(a)+'</tr>').join(''):'<tr><td class="empty" colspan="7">Nenhum seller corresponde a esta busca.</td></tr>'
}
function sellerActions(a){
 const id=escaped(a.id),name=escaped(a.name),menu='seller-actions-'+id
 const action=(label,icon,attrs,extra='')=>'<button type="button" '+attrs+' class="seller-menu-action '+extra+'">'+adminIcon(icon)+'<span>'+label+'</span></button>'
 return '<td data-column="Ações" class="seller-actions-cell"><div class="merchant-actions seller-actions-grid">'+
 '<button type="button" class="detail-button seller-manage" data-id="'+id+'" data-command="merchant-settings">Gerenciar</button>'+
 '<button type="button" class="detail-button merchant-eye seller-icon-action" data-id="'+id+'" data-command="merchant-view" title="Visualizar conta" aria-label="Visualizar conta de '+name+'">'+adminIcon('merchant-eye')+'</button>'+
 '<button type="button" class="wallet-open seller-balance" data-wallet="'+id+'">Ajustar saldo</button>'+
 '<button type="button" class="detail-button seller-menu-trigger seller-icon-action" data-seller-menu="'+menu+'" aria-controls="'+menu+'" aria-expanded="false" aria-label="Mais ações de '+name+'" title="Mais ações">'+adminIcon('more')+'</button>'+
 '<div class="seller-action-popover" id="'+menu+'" popover="auto" role="group" aria-label="Ações de '+name+'"><div class="seller-menu-heading">Ações do seller</div>'+
 action('Ajustar taxa','billing','data-id="'+id+'" data-command="merchant-rate"')+
 action('Notificar seller','notifications','data-bulletin="'+id+'" data-bulletin-name="'+name+'"')+
 '<div class="seller-menu-divider"></div>'+
 action(a.suspended?'Reativar conta':'Suspender conta','accounts','data-id="'+id+'" data-command="'+(a.suspended?'restore':'suspend')+'"',a.suspended?'':'seller-menu-danger')+
 (a.token_active?action('Revogar tokens','credentials','data-id="'+id+'" data-command="revoke_token"','seller-menu-danger'):'')+
 '</div></div></td>'
}
// Floating controls live outside table flow (native top layer). They cannot
// change row height and close on scroll, navigation, action or outside click.
let openSellerMenu=null
function sellerMenuPosition(anchor,size,viewport){
 const margin=12,gap=7
 const left=Math.max(margin,Math.min(anchor.right-size.width,viewport.width-size.width-margin))
 const below=anchor.bottom+gap,above=anchor.top-size.height-gap
 const top=Math.max(margin,Math.min(below+size.height<=viewport.height-margin?below:above,viewport.height-size.height-margin))
 return {left,top}
}
function closeSellerMenu(focus=false){
 const active=openSellerMenu
 if(!active)return
 openSellerMenu=null
 active.trigger.setAttribute('aria-expanded','false')
 if(typeof active.menu.hidePopover==='function'&&active.menu.matches(':popover-open'))active.menu.hidePopover()
 active.menu.removeAttribute('data-fallback-open')
 if(focus&&active.trigger.isConnected)active.trigger.focus({preventScroll:true})
}
mount.addEventListener('click',event=>{
 const trigger=event.target.closest('[data-seller-menu]')
 if(trigger){
  event.preventDefault()
  const menu=document.getElementById(trigger.dataset.sellerMenu)
  if(!menu)return
  if(openSellerMenu?.trigger===trigger){closeSellerMenu(true);return}
  closeSellerMenu()
  openSellerMenu={menu,trigger}
  if(typeof menu.showPopover==='function')menu.showPopover()
  else menu.setAttribute('data-fallback-open','')
  trigger.setAttribute('aria-expanded','true')
  const {left,top}=sellerMenuPosition(trigger.getBoundingClientRect(),menu.getBoundingClientRect(),{width:document.documentElement.clientWidth,height:window.innerHeight})
  menu.style.left=left+'px';menu.style.top=top+'px'
  return
 }
 if(event.target.closest('.seller-menu-action'))closeSellerMenu()
},true)
mount.addEventListener('beforetoggle',event=>{
 if(event.newState==='closed'&&event.target===openSellerMenu?.menu){
  openSellerMenu.trigger.setAttribute('aria-expanded','false');openSellerMenu=null
 }
},true)
document.addEventListener('pointerdown',event=>{
 if(openSellerMenu&&!openSellerMenu.menu.contains(event.target)&&!openSellerMenu.trigger.contains(event.target))closeSellerMenu()
},true)
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&openSellerMenu){event.preventDefault();closeSellerMenu(true)}},true)
window.addEventListener('resize',()=>closeSellerMenu())
document.addEventListener('scroll',event=>{if(openSellerMenu&&!openSellerMenu.menu.contains(event.target))closeSellerMenu()},true)
function pixupView(){
 if(!pixMonitor.loading&&!pixMonitor.attempted)queueMicrotask(refreshPixMonitor)
 const snapshot=pixMonitor.snapshot
 const connection=snapshot?.connection
 const credentials=snapshot?.credentials??settings
 const database=snapshot?.database?.status
 const databaseLabel=({online:'Sincronização financeira ativa',unavailable:'Banco indisponível',not_configured:'Conexão pendente'})[database]??'Aguardando consulta'
 const state=pixMonitor.loading?'Consultando a Pixup…':connection==='online'?'Conectada':connection==='partial'?'Conexão parcial':connection==='offline'||pixMonitor.error?'Indisponível':'Aguardando consulta'
 const data=snapshot?.data??{}
 const balance=data.balance?.balances??[]
 const profile=data.profile??{}
 const limits=data.limits?.limits??[]
 return '<div class="page-header"><div><h1>Integração Pixup</h1><p>Conta adquirente, saldos e operações. Atualização a cada 30 segundos com esta tela aberta.</p></div><button class="primary" data-pix-monitor '+(pixMonitor.loading?'disabled':'')+'>'+adminIcon('audit')+' Atualizar agora</button></div>'+
 '<section class="card pix-status"><div><h2>Conexão com a adquirente</h2><p>'+(credentials?.configured?(credentials.source==='admin'?'Credenciais salvas no painel':'Credenciais configuradas no ambiente')+(credentials.client_id_suffix?' · Client ID final '+escaped(credentials.client_id_suffix):''):'Credenciais ainda indisponíveis')+'</p></div><div>'+badge(state,connection!=='online')+'<p role="status">'+escaped(pixMonitor.error|| (snapshot?'Última consulta '+formatDate(snapshot.updated_at):'') )+'</p><div class="actions"><button data-edit-pixup-credentials>Configurar credenciais</button></div></div></section>'+
 '<section class="card pix-monitor-section"><div class="ledger-head"><h2>Banco de dados Supabase</h2>'+badge(databaseLabel,database!=='online')+'</div><p>Sincronização de cobranças e confirmações Pix para consulta financeira.</p>'+(snapshot?.database?.http_status?'<p>Resposta da conexão · HTTP '+Number(snapshot.database.http_status)+'</p>':'')+(Number.isSafeInteger(snapshot?.database?.count)?'<p>Registros lidos no Supabase: '+snapshot.database.count+'</p>':'')+(snapshot?.database?.latest?'<p>Último registro no banco · '+formatDate(snapshot.database.latest.synced_at)+'</p>':'')+(snapshot?.database?.history?'<p>Histórico: '+(snapshot.database.history.status==='complete'?'primeira sincronização concluída':'sincronização em andamento')+' · '+Number(snapshot.database.history.copied??0)+' cobranças copiadas.</p>':'')+'</section>'+
 '<div class="pix-monitor-grid"><section class="card"><h2>Conta Pixup</h2>'+sourceState(data.profile,'consultar o perfil')+
 '<dl class="detail-list"><dt>Usuário</dt><dd>'+escaped(profile.username??'—')+'</dd><dt>E-mail</dt><dd>'+escaped(profile.email??'—')+'</dd><dt>Situação</dt><dd>'+escaped(({1:'Ativa',0:'Suspensa','-1':'Bloqueada'})[profile.status]??'—')+'</dd><dt>KYC</dt><dd>'+escaped(profile.kyc_status??'—')+'</dd><dt>Nível</dt><dd>'+escaped(profile.kyc_level??'—')+'</dd><dt>Criada em</dt><dd>'+formatDate(profile.created_at)+'</dd></dl></section>'+
 '<section class="card"><h2>Saldos por moeda</h2>'+sourceState(data.balance,'consultar saldos')+
 monitorTable(['Moeda','Disponível','Pendente','Bloqueado','Retido','Total'],balance.map(row=>[row.currency,row.available,row.pending,row.blocked,row.balance_hold,row.total]))+'</section></div>'+
 (snapshot?.cashin_failure?'<section class="card pix-monitor-section"><h2>Última falha na geração de Pix</h2><p>'+formatDate(snapshot.cashin_failure.occurred_at)+'</p>'+sourceState({...snapshot.cashin_failure,error:true})+'</section>':'')+
 '<section class="card pix-monitor-section"><h2>Limites operacionais</h2>'+sourceState(data.limits,'consultar limites')+
 monitorTable(['Moeda','Operação','Diário','Usado','Restante','Mensal','Uso mensal','Mínimo','Máximo'],limits.map(row=>[row.currency,labelType[row.operation]??row.operation,row.daily_limit,row.daily_used,row.daily_remaining,row.monthly_limit,row.monthly_used,row.per_operation_min,row.per_operation_max]))+
 (data.limits?.reset_at?'<p>Renovação '+formatDate(data.limits.reset_at)+'</p>':'')+'</section>'+
 '<section class="card pix-monitor-section"><h2>Taxas da conta</h2>'+sourceState(data.fees,'consultar taxas')+
 (data.fees?.fees?monitorTable(['Operação / moeda','Valor configurado'],feeRows(data.fees.fees)):'')+'</section>'+
 '<section class="card pix-monitor-section"><div class="ledger-head"><h2>Movimentações recentes</h2><button data-section="transactions">Abrir extrato</button></div>'+sourceState(data.operations,'consultar o extrato')+recentOverview(data.operations?.items??[])+'</section>'
}
const navPaths={routes:'<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v5a5 5 0 0 0 5 5h5M8 6h6a4 4 0 0 1 4 4v6"/>',
 "merchant-eye":'<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/>',
 tickets:'<path d="M3 5h18v12H8l-5 4z"/><path d="M7 9h10m-10 4h6"/>',
 pending:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 overview:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
 accounts:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m2-15a3 3 0 0 1 0 6m4 9v-2a4 4 0 0 0-3-4"/>',
 kyc:'<path d="M6 3h9l4 4v14H6zM15 3v5h4m-10 4h7m-7 4h7"/>',
 transactions:'<path d="M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4"/>',
 charges:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
 payouts:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5"/>',
 reports:'<path d="M4 3v17h17M8 15v-4m5 4V8m5 7V5"/>',
 credentials:'<circle cx="8" cy="9" r="4"/><path d="m11 12 8 8 2-2-2-2 1-1-2-2-1 1-4-4"/>',
 pixup:'<path d="m12 3 4 4-4 4-4-4zm5 5 4 4-4 4-4-4zm-10 0 4 4-4 4-4-4zm5 5 4 4-4 4-4-4z"/>',
 audit:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 settings:'<circle cx="12" cy="12" r="3"/><path d="m9 3-1 3-3 1v4l-2 2 2 4 3-1 2 2v3h4l1-3 2-1 3 1 2-4-2-2V8l-3-1-1-4z"/>'
}
navPaths.errorMonitor='<path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4m0 4h.01"/>'
navPaths.treasury='<path d="M20 8V5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16V9H5a2 2 0 0 1 0-4l11-3"/><path d="M21 13h-6v4h6"/>'
Object.assign(navPaths,{health:navPaths.reports,financeAudit:navPaths.audit,securityDesk:navPaths.settings,networks:navPaths.accounts,plugins:navPaths.pixup,deliveries:navPaths.transactions,notifications:navPaths.pending,checkouts:navPaths.charges,orders:navPaths.transactions,splits:navPaths.accounts,adjustments:navPaths.treasury,reconcile:navPaths.reports,refunds:navPaths.payouts,med:navPaths.pending})
navPaths.billing='<circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="M4 20 20 4"/>'
Object.assign(navPaths,{
 health:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
 financeAudit:'<path d="M7 3h10v18l-3-2-2 2-2-2-3 2zM10 8h4m-4 4h4m-4 4h4"/>',
 networks:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
 checkouts:'<path d="M3 4h2l3 11h11l2-8H6"/><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/>',
 plugins:'<path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-6 6v4M12 17a6 6 0 0 1-6-6V8"/>',
 securityDesk:'<path d="m12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6zM8 12l3 3 5-5"/>',
 notifications:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4"/>',
 orders:'<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8m-8 4h8m-8 4h4"/>',
 splits:'<path d="M12 20V9m-7 3 7-7 7 7M5 12V7m14 5V7"/>',
 adjustments:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="var(--ad-card)"/><circle cx="15" cy="17" r="2.5" fill="var(--ad-card)"/>',
 reconcile:'<path d="m5 12 4 4L19 6M5 20h14"/>',
 refunds:'<path d="M9 4 3 10l6 6M3 10h12a6 6 0 0 1 6 6v2"/>',
 med:'<path d="m12 3 9 16H3zM12 9v4m0 3h.01"/>',
 deliveries:'<path d="m3 12 18-8-6 17-4-8zm8 1L21 4"/>',
 bank:'<path d="m3 9 9-5 9 5M5 10v7m5-7v7m4-7v7m5-7v7M3 20h18"/>'
})
navPaths.check='<path d="m4 12 5 5L20 6"/>'
navPaths.more='<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>'
const adminIcon=key=>'<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(navPaths[key]??navPaths.kyc)+'</svg>'
const favoritesKey='fuego-admin-favorites'
let adminFavorites=[]
try{
 const stored=JSON.parse(localStorage.getItem(favoritesKey)??'[]')
 if(Array.isArray(stored))adminFavorites=[...new Set(stored.filter(key=>nav.some(([,items])=>items.some(([id])=>id===key))))]
}catch{}
const navGroupKey='fuego-admin-open-groups-v1'
let expandedAdminGroups=new Set(['treasury','accounts'])
try{
 const saved=JSON.parse(localStorage.getItem(navGroupKey)||'null')
 if(Array.isArray(saved))expandedAdminGroups=new Set(saved.filter(key=>nav.slice(1).some(([,entries])=>entries[0][0]===key)))
}catch{}
function rememberAdminGroups(){
 try{localStorage.setItem(navGroupKey,JSON.stringify([...expandedAdminGroups]))}catch{}
}
function expandAdminGroupFor(key){
 const group=nav.slice(1).find(([,entries])=>entries.some(([id])=>id===key))
 if(group)expandedAdminGroups.add(group[1][0][0])
}
function renderAdminNav(){
 const favoriteItems=nav.flatMap(([,items])=>items).filter(([key])=>adminFavorites.includes(key))
 const buttonFor=([key,label])=>'<button type="button" data-section="'+key+'" title="'+label+'" aria-label="'+label+'" '+(key===section?'aria-current="page"':'')+'>'+adminIcon(key)+'<span>'+label+'</span></button>'
 const chevron='<svg class="nav-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>'
 const sections=nav.slice(1).map(([group,entries])=>{
  const key=entries[0][0],current=entries.some(([id])=>id===section),open=expandedAdminGroups.has(key)
  return '<div class="admin-nav-section'+(current?' contains-current':'')+'" data-nav-group="'+key+'"><button type="button" class="admin-nav-group-toggle" id="nav-group-'+key+'" data-toggle-nav-group="'+key+'" aria-expanded="'+open+'" aria-controls="nav-group-items-'+key+'" title="'+group+'" aria-label="'+group+'">'+adminIcon(key)+'<span>'+group+'</span>'+chevron+'</button><div class="admin-nav-items" id="nav-group-items-'+key+'" aria-labelledby="nav-group-'+key+'"'+(open?'':' hidden')+'>'+entries.map(buttonFor).join('')+'</div></div>'
 }).join('')
 return '<div class="admin-nav-primary">'+nav[0][1].map(buttonFor).join('')+'</div>'+
  (favoriteItems.length?'<div class="nav-group">Favoritos</div><div class="admin-nav-favorites">'+favoriteItems.map(buttonFor).join('')+'</div>':'')+
  '<div class="nav-group admin-nav-area-label">Áreas de trabalho</div>'+sections+
  '<div class="nav-group admin-nav-utilities">Acesso rápido</div>'+
  [['search','Buscar seção','more'],['radar','Radar de vendas','reports'],['preferences','Personalizar painel','settings']].map(([key,label,icon])=>'<button class="admin-nav-utilities" type="button" data-nav-utility="'+key+'">'+adminIcon(icon)+'<span>'+label+'</span></button>').join('')
}
function toggleAdminGroup(control){
 const key=control.dataset.toggleNavGroup
 const panel=document.getElementById('nav-group-items-'+key)
 if(!panel)return
 const open=!expandedAdminGroups.has(key)
 if(open)expandedAdminGroups.add(key)
 else expandedAdminGroups.delete(key)
 control.setAttribute('aria-expanded',String(open))
 panel.hidden=!open
 rememberAdminGroups()
}
// Mobile table labels also apply to asynchronous rows (search, live balances,
 // background transaction pagination and keys opened inside a merchant account).
function prepareAdminTables(root){
 const tables=root.matches?.('.table-scroll table')?[root]:root.querySelectorAll('.table-scroll table')
 for(const table of tables){
  table.classList.add('admin-mobile-table')
  const columns=Array.from(table.querySelectorAll('thead th'),header=>header.textContent.trim())
  if(!columns.length)continue
  for(const row of table.tBodies[0]?.rows||[]){
   if(row.cells.length!==columns.length)continue
   Array.from(row.cells).forEach((cell,index)=>{if(cell.dataset.column!==columns[index])cell.dataset.column=columns[index]})
  }
 }
}
new MutationObserver(records=>{
 const tables=new Set()
 for(const {target,addedNodes} of records){
  const table=target.closest?.('.table-scroll table')
  if(table)tables.add(table)
  for(const node of addedNodes){
   if(node.nodeType!==1)continue
   if(node.matches('.table-scroll table'))tables.add(node)
   for(const nested of node.querySelectorAll('.table-scroll table'))tables.add(nested)
  }
 }
 for(const table of tables)if(table.isConnected)prepareAdminTables(table)
}).observe(mount,{childList:true,subtree:true})
function dashboard(){
 closeSellerMenu()
 logout.hidden=false
 setConsoleTools(true)
 document.body.classList.add('admin-active')
 const accountPage=section==='accounts'&&merchantSelected
 if(insightKeys.includes(mount.dataset.view))Insights.release()
 mount.dataset.view=section
 const content=section==='notifications'?'<section class="card bulletin"><div><h2>Comunicados aos sellers</h2><p>Publique um aviso no painel e envie por push aos dispositivos inscritos.</p></div><button type="button" class="primary" data-bulletin>Compor aviso</button></section>'+Insights.view(section):accountPage?'':insightKeys.includes(section)?Insights.view(section):section==='overview'?overview():section==='treasury'?treasuryView():section==='pending'?gatewayView():section==='tickets'?supportDesk():section==='accounts'?merchantList():
  section==='routes'?routesView():section==='health'?opsHealthView():section==='errorMonitor'?errorMonitorView():section==='financeAudit'?financeAuditView():section==='pixup'?pixupView():section==='audit'?auditView():section==='settings'?settingsView():
  section==='kyc'?documentDesk():section==='credentials'?accountSegment():section==='billing'?paymentPolicyView():operationView()
 const currentLabel=nav.flatMap(([,entries])=>entries).find(([key])=>key===section)?.[1]??'Visão geral'
 const currentGroup=nav.find(([,entries])=>entries.some(([key])=>key===section))?.[0]??'Operação'
 const focus=document.activeElement
 const focusId=mount.contains(focus)?focus.id:''
 const selection=focusId&&focus.type==='search'?[focus.selectionStart,focus.selectionEnd]:null
 const scrolls=[...mount.querySelectorAll('.table-scroll')].map(element=>element.scrollLeft)
 const areaScroll=mount.querySelector('.layout>main')?.scrollTop??0
 const navScroll=mount.querySelector('.nav')?.scrollTop??0
 mount.innerHTML='<div class="layout"><nav class="nav" id="admin-navigation" aria-label="Menu administrativo">'+renderAdminNav()+'</nav><button type="button" class="admin-nav-dismiss" data-admin-nav-dismiss aria-label="Fechar menu lateral"></button><main id="admin-workspace"><div class="workspace-toolbar"><div class="breadcrumbs"><span>'+currentGroup+'</span><span aria-hidden="true">/</span><strong>'+currentLabel+'</strong></div></div>'+(feedback?'<p class="notice" role="status">'+escaped(feedback)+'</p>':'')+content+'</main></div><nav class="admin-mobile-bar" aria-label="Atalhos da administração">'+
  [['overview','Início'],['accounts','Sellers'],['transactions','Vendas'],['payouts','Saques'],['more','Mais']].map(([key,label])=>
   '<button type="button" '+(key==='more'?'data-admin-more aria-controls="admin-navigation" aria-expanded="'+document.body.classList.contains('nav-open')+'"':'data-section="'+key+'"')+' '+(key===section||(key==='more'&&!['overview','accounts','transactions','payouts'].includes(section))?'aria-current="page"':'')+'>'+adminIcon(key==='more'?'more':key)+label+'</button>').join('')+'</nav>'
 if(accountPage)mount.querySelector('main').append(merchantWorkspace)
 updateStatus()
 Insights.highlight()
 if(insightKeys.includes(section))Insights.load(section)
 paintWalletTotal()
 mount.querySelector('.nav').scrollTop=navScroll
 mount.querySelector('.layout>main').scrollTop=areaScroll
 prepareAdminTables(mount)
 mount.querySelectorAll('.table-scroll').forEach((element,index)=>element.scrollLeft=scrolls[index]??0)
 if(focusId){
  const restored=document.getElementById(focusId)
  if(restored){restored.focus({preventScroll:true});if(selection)restored.setSelectionRange(...selection)}
 }
}

const walletUpdates=new Map()
function currentWallet(id,finance){
 const saved=walletUpdates.get(id)
 if(!saved)return finance
 if(!finance||finance.generated_at<=saved.generated_at||!finance.generated_at)return saved
 return finance
}
// Directory and wallet refreshes are independent. Four sellers per request,
// two concurrent batches, with individual retries only for missing results.
async function loadAllMerchants(quiet,balancesOnly=false,fresh=false,followupOnly=false){
 if(merchantListLoading)return
 merchantListLoading=true
 if(!balancesOnly)lastMerchantPoll=Date.now()
 lastBalancePoll=Date.now()
 merchantListError=''
 const paint=()=>{if(section==='accounts'&&session&&!session.setup_required&&!merchantSelected&&!document.querySelector('dialog[open]'))dashboard()}
 const owner=session,directoryRevision=revisions?.merchant
 const active=()=>section==='accounts'&&session===owner
 const items=new Map(balancesOnly?merchants.map(a=>[a.id,a]):[])
 const previous=new Map(merchants.map(a=>[a.id,a.finance]))
 const queue=[],workers=new Set(),retried=new Set()
 let missing=false,listingDone=balancesOnly,authFailed=false
 function repaintWallets(ids){
  if(!active()||merchantSelected)return
  for(const id of ids){
   const row=mount.querySelector('#merchants .merchant-eye[data-id="'+CSS.escape(id)+'"]')?.closest('tr')
   if(!row||!items.has(id))continue
   const temp=document.createElement('tr')
   temp.innerHTML=merchantAmounts(items.get(id))
   row.cells[1].replaceWith(temp.cells[0])
   row.cells[2].replaceWith(temp.cells[0])
  }
  paintWalletTotal()
 }
 async function loadBalances(){
  while(queue.length&&active()&&!authFailed){
   const ids=queue.shift(),waiting=new Set(ids)
   try{
    const params=new URLSearchParams({finance:'only',ids:ids.join(',')})
    if(fresh)params.set('fresh','1')
    const response=await fetch('/api/admin/accounts?'+params,{cache:'no-store',signal:AbortSignal.timeout?.(22000)})
    if(response.status===403||response.status===401){authFailed=true;missing=true;return}
    if(response.ok&&active())for(const account of (await response.json()).accounts){
     if(account.finance&&items.has(account.id)&&waiting.delete(account.id)){
      const item=items.get(account.id)
      item.finance=currentWallet(account.id,account.finance)
      item.financeError=false
     }
    }
   }catch{}
   if(!active())return
   for(const id of waiting){
    if(!retried.has(id)){retried.add(id);queue.push([id])}
    else{missing=true;if(items.has(id))items.get(id).financeError=true}
   }
   repaintWallets(ids)
  }
 }
 function pump(){
  while(queue.length&&workers.size<2&&active()&&!authFailed){
   const worker=loadBalances().finally(()=>{workers.delete(worker);pump()})
   workers.add(worker)
  }
 }
 function enqueue(accounts){
  for(let i=0;i<accounts.length;i+=4)queue.push(accounts.slice(i,i+4).map(a=>a.id))
  pump()
 }
 if(!quiet||!merchantListLoaded)paint()
 try{
  if(balancesOnly){
   enqueue(merchants.filter(a=>!followupOnly||a.finance?.refreshing||a.financeError||!a.finance))
  }else{
   const seen=new Set()
   let next
   do{
    const params=new URLSearchParams({all:'1'})
    if(next)params.set('cursor',next)
    const page=await api('accounts?'+params)
    if(!active())return
    const added=[]
    for(const account of page.accounts){
     const item={...account,finance:currentWallet(account.id,previous.get(account.id))}
     items.set(account.id,item);added.push(item)
    }
    next=page.cursor
    if(next&&seen.has(next))throw Error('REPEATED_CURSOR')
    if(next)seen.add(next)
    // Paint the first and subsequent pages while the wallet batches run.
    if(!merchantListLoaded){merchants=[...items.values()];paint()}
    enqueue(added)
   }while(next)
   if(!active())return
   merchants=[...items.values()]
   for(const item of merchants)item.finance=currentWallet(item.id,item.finance)
   listingDone=true;merchantListLoaded=true;merchantDirectoryDirty=revisions?.merchant!==directoryRevision
   paint()
  }
  while(workers.size&&active())await Promise.allSettled([...workers])
  if(!active())return
  missing||=[...items.values()].some(account=>!account.finance)
  if(missing){
   merchantListError='Alguns saldos não foram atualizados. Valores anteriores estão identificados; use Atualizar para tentar novamente.'
   markUpdateError('accounts')
  }else markUpdated('accounts')
 }catch{
  merchantListError='Não foi possível carregar todos os sellers. Clique em Atualizar para tentar novamente.'
  markUpdateError('accounts')
 }finally{
  merchantListLoading=false
  if(!listingDone){lastMerchantPoll=0;merchantDirectoryDirty=true}
  if(active()&&(!balancesOnly||merchantListError))paint()
  else if(active())paintWalletTotal()
  if(!followupOnly&&active()&&merchants.some(a=>a.finance?.refreshing)){
   clearTimeout(balanceFollowup)
   balanceFollowup=setTimeout(()=>{
    if(active()&&autoRefresh&&!document.hidden&&!busyEditing())loadAllMerchants(true,true,false,true)
   },4500)
  }
 }
}

async function refresh(quiet=false){
 if(section==='accounts')return loadAllMerchants(quiet)
 const version=++renderVersion
 try{
  const [list,config]=await Promise.all([api('accounts?'+new URLSearchParams({...cursor?{cursor}:{}})),api('pixup')])
  if(version!==renderVersion)return
  accounts=list.accounts;nextCursor=list.cursor;settings=config
  markUpdated('kyc','credentials','settings')
 }catch{markUpdateError(section);if(!quiet)feedback='Não foi possível carregar os dados administrativos.'}
 if(version===renderVersion&&session&&!session.setup_required&&!document.querySelector('dialog[open]'))dashboard()
}
function active(){
 if(!session){login();return}
 if(session.setup_required){setup();return}
 navigateAdmin(sectionFromHash(),false)
 if(['billing','pixup'].includes(section))refresh(true)
}
mount.addEventListener('submit',async event=>{
 event.preventDefault()
 const form=event.target,data=Object.fromEntries(new FormData(form)),submit=form.querySelector('button'),error=form.querySelector('.error')
 if(submit.disabled)return
 if(form.dataset.form==='setup'&&data.password!==data.confirm){error.textContent='As senhas não coincidem.';return}
 delete data.confirm
 submit.disabled=true;error.textContent=''
 try{session=await api(form.dataset.form,data);active()}
 catch(e){if(['FACTOR_REQUIRED','FACTOR_INVALID'].includes(e.message)){
   if(!form.elements.code){
    const field=document.createElement('label')
    field.innerHTML='Código do aplicativo ou de recuperação<input name="code" autocomplete="one-time-code" placeholder="6 dígitos ou código de recuperação" maxlength="30" required>'
    form.querySelector('.error').before(field)
   }
   form.elements.code.value=''
   form.elements.code.focus()
  }
  error.textContent=({FACTOR_REQUIRED:'Digite o código do autenticador.',FACTOR_INVALID:'Código inválido ou já usado. Aguarde o próximo.'})[e.message]??statusLabels[e.message]??'Não foi possível concluir. Tente novamente.';submit.disabled=false}
})
mount.addEventListener('input',event=>{
 if(event.target.id==='search'){filters.merchant=event.target.value;mount.querySelector('#merchants').innerHTML=rows(filters.merchant)}
 if(event.target.id==='document-search'){
  filters.document=event.target.value
  const result=documentRows(filters.document)
  mount.querySelector('#document-rows').innerHTML=result.html
  mount.querySelector('#document-count').textContent=result.count+' '+(result.count===1?'registro':'registros')
 }
})
function confirmAction(title,detail,action,options={}){
 document.querySelector('#confirm-title').textContent=title
 const body=document.querySelector('#confirm-detail')
 modal.classList.toggle('withdrawal-confirm',Boolean(options.withdrawal))
 const submit=document.querySelector('#confirm')
 submit.disabled=false
 submit.textContent=options.button??'Confirmar'
 submit.classList.toggle('danger',Boolean(options.danger))
 if(Array.isArray(detail)){
  body.innerHTML='<dl class="admin-detail-list">'+detail.map(([label,value])=>
   '<div><dt>'+escaped(label)+'</dt><dd>'+escaped(value)+'</dd></div>').join('')+'</dl>'
 }else body.textContent=detail
 pending=action
 modal.showModal()
}
mount.addEventListener('click',async event=>{
 const control=event.target.closest('button')
 if(!control||control.disabled)return
 if(control.hasAttribute('data-admin-nav-dismiss')){closeAdminNav();navToggle.focus({preventScroll:true});return}
 if(control.dataset.toggleNavGroup){toggleAdminGroup(control);return}
 if(control.dataset.merchantFacet){
  const facet=control.dataset.merchantFacet
  filters.merchantFacet=facet
  filters.merchantStatus=['active','suspended'].includes(facet)?facet:'all'
  dashboard()
  return
 }
 if(control.hasAttribute('data-pin-section')){
  adminFavorites=adminFavorites.includes(section)?adminFavorites.filter(key=>key!==section):[...adminFavorites,section]
  try{localStorage.setItem(favoritesKey,JSON.stringify(adminFavorites))}catch{}
  dashboard()
  return
 }
 if(control.hasAttribute('data-open-withdrawal-queue')){
  gateway.type='withdrawals';gateway.status='pending';gateway.pages=[''];gateway.data=null
  navigateAdmin('pending')
  return
 }
 const {section:next,command,id}=control.dataset
 if(next){
  navigateAdmin(next)
  return
 }
 if(command==='merchant-view'){openMerchantPreview(id);return}
 if(command==='merchant-settings'){openMerchantSettings(id);return}
 if(command==='merchant-rate'){openMerchantSettings(id,'settings').then(()=>merchantWorkspace.querySelector('[name=rate]')?.focus());return}
 if(command==='next'||command==='first'){cursor=command==='next'?nextCursor:null;refresh();return}
 if(['suspend','restore','revoke_token'].includes(command)){
  const account=(section==='accounts'?merchants:accounts).find(a=>a.id===id)
  if(!account)return
  const verb={suspend:'Suspender conta',restore:'Reativar conta',revoke_token:'Revogar token'}[command]
  confirmAction(verb+'?',account.name,()=>api('accounts',{id,action:command}))
 }
 if(command==='toggle')confirmAction(settings.test_enabled?'Desabilitar diagnóstico?':'Habilitar diagnóstico?','A configuração controla o teste de conexão com a Pixup.',()=>api('pixup',{test_enabled:!settings.test_enabled}))
 if(command==='test'){
  control.disabled=true
  const result=mount.querySelector('#test-result')
  result.textContent='Testando a conexão…'
  try{await api('pixup/test',{});result.textContent='Autenticação e leitura do extrato confirmadas.'}
  catch(e){result.textContent=e.message==='PIXUP_REJECTED_REQUEST'?'A Pixup recusou a requisição. Confira as credenciais e permissões.':'Não foi possível confirmar a conexão com a Pixup.'}
  finally{control.disabled=false}
 }
})
document.querySelector('#cancel').addEventListener('click',()=>modal.close())
document.querySelector('#confirm').addEventListener('click',async event=>{
 const control=event.currentTarget
 if(!pending||control.disabled)return
 const action=pending
 pending=null;control.disabled=true
 try{await action();feedback='Alteração salva.'}
 catch{feedback='Não foi possível concluir a alteração.'}
 finally{modal.close();control.disabled=false;refresh();auditLoaded=false}
})
logout.addEventListener('click',async()=>{
 try{await api('logout',{});disconnectLive();location.replace('/acesso')}
 catch{feedback='Não foi possível encerrar a sessão.';if(session?.setup_required)setup();else dashboard()}
})


const financeTitles={transactions:'Transações',charges:'Entradas Pix',payouts:'Saques Pix',reports:'Relatórios'}
const labelState={pending:'Pendente',confirmed:'Confirmado',cancelled:'Cancelado',failed:'Falhou'}
function linkReason(item){
 return ({loading:'Identificando seller…',pair:'ID e referência conferidos',provider:'ID único e valor conferidos',external:'Referência Fuego verificada',other:'Operação da adquirente',partial:'Identificação pendente',missing:'Identificação insuficiente',conflict:'Dados divergentes',unknown:'Sem registro local',account:'Conta não encontrada'})[item.link]||'Consulta incompleta'
}
const labelType={cashin:'Entrada Pix',cashout:'Saque Pix',conversion:'Conversão',internal_transfer:'Transferência interna',wallet_deposit:'Depósito'}
const moneyBR=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
const dateBR=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'})
const formatMoney=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?moneyBR.format(Number(value)):'—'
const formatDate=value=>value&&Number.isFinite(typeof value==='number'?value:Date.parse(value))?dateBR.format(new Date(value)):'—'
const ledger={}
const ledgerState=key=>ledger[key]??(ledger[key]={status:'',from:'',to:'',page:1,items:[],loaded:false,next:false,message:''})
let auditLoaded=false,auditItems=[],auditNext=null,auditCursor=null,auditMessage=''
const auditLabels={seller_route_updated:'Rota do seller atualizada',seller_notice_published:'Notificação individual publicada',kyc_approved:'Documentação aprovada',merchant_password_reset:'Senha do seller redefinida',merchant_token_created:'Token criado pelo admin',merchant_manual_deposit:'Depósito manual registrado',merchant_balance_adjusted:'Saldo do seller ajustado',merchant_sale_reviewed:'Status manual da venda alterado',merchant_settings_updated:'Configurações do seller atualizadas',paid_metric_updated:'Indicador de Pix pagos atualizado',admin_password_set:'Senha inicial substituída',suspend:'Seller suspenso',restore:'Seller reativado',revoke_token:'Token revogado',pixup_diagnostics_enabled:'Diagnóstico Pixup habilitado',pixup_diagnostics_disabled:'Diagnóstico Pixup desabilitado'}
function adminReportChart(items){
 const days=new Map()
 for(const item of items){
  if(item.status!=='confirmed'||!['cashin','cashout'].includes(item.type))continue
  const date=String(item.created_at??'').slice(0,10)
  const amount=Math.round(Number(item.amount)*100)
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(amount))continue
  const row=days.get(date)??{date,incoming:0,outgoing:0}
  row[item.type==='cashin'?'incoming':'outgoing']+=amount
  days.set(date,row)
 }
 if(days.size<2)return ''
 const series=[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))
 return '<section class="card admin-report-chart"><div class="analytics-head"><h2>Movimentação Pix</h2><div class="chart-legend"><span><i></i>Entradas</span><span><i></i>Saques</span></div></div><p>Movimentações confirmadas nesta página.</p>'+flowChart(series,'report-pix-gradient')+'</section>'
}
const txDefaults={q:'',kind:'',min:'',max:'',order:'recent',size:'25'}
const txText=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
function txFilter(rows,f){
 const terms=txText(f.q).split(/\s+/).filter(Boolean)
 const matched=rows.filter(r=>{
  if(f.kind&&r.type!==f.kind||f.min!==''&&Number(r.amount)<Number(f.min)||f.max!==''&&Number(r.amount)>Number(f.max))return false
  if(!terms.length)return true
  const text=txText([r.id,r.reference,r.local_reference,r.e2e_id,r.merchant_name,r.merchant_email,r.merchant_id,r.destination,...(r.split||[]).map(s=>s.email||s.username)].join(' '))
  return terms.every(term=>text.includes(term))
 })
 const byAmount=['high','low'].includes(f.order)
 const val=r=>byAmount?Number(r.amount):Date.parse(r.created_at)||0
 return matched.sort((a,b)=>(val(a)-val(b))*(f.order==='old'||f.order==='low'?1:-1))
}
function txProject(d){
 const f=d.filters||txDefaults
 const rows=txFilter(d.rows||[],f)
 d.total=rows.length
 const limit=Number(f.size)
 d.pages=Math.max(1,Math.ceil(rows.length/limit))
 d.page=Math.min(d.page,d.pages)
 d.items=rows.slice((d.page-1)*limit,d.page*limit)
 d.next=d.page<d.pages
 d.linking=d.items.some(r=>r.link==='loading')
}
function txTools(d){
 const f=d.filters||txDefaults
 const options=(choices,k)=>Object.entries(choices).map(([v,label])=>'<option value="'+escaped(v)+'" '+(f[k]===v?'selected':'')+'>'+escaped(label)+'</option>').join('')
 return '<div class="card tx-tools"><label class="tx-search">Buscar transação<input type="search" data-tx="q" value="'+escaped(f.q)+'" placeholder="ID, referência, End-to-End, seller, e-mail ou destino Pix"></label>'+
 '<label>Tipo<select data-tx="kind">'+options({'':'Todos',...labelType},'kind')+'</select></label>'+
 '<label>Ordenar por<select data-tx="order">'+options({recent:'Mais recentes',old:'Mais antigas',high:'Maior valor',low:'Menor valor'},'order')+'</select></label>'+
 ['min','max'].map(k=>'<label>Valor '+(k==='min'?'mínimo':'máximo')+' (R$)<input type="number" step="0.01" min="0" inputmode="decimal" placeholder="0,00" data-tx="'+k+'" value="'+escaped(f[k])+'"></label>').join('')+
 '<label>Por página<select data-tx="size">'+options({10:'10',25:'25',50:'50',100:'100'},'size')+'</select></label><button type="button" data-finance="reset">Limpar filtros</button></div>'
}
function txStatus(d){
 const n=d.rows?.length||0
 const progress=d.more?'Carregando mais transações…':d.paused?'Carga interrompida. Retome para completar a busca.':d.loaded?'Consulta concluída.':''
 return [d.message,d.total+' de '+n+' registros · Página '+d.page+' de '+d.pages,progress,d.pending?'Identificando sellers…':'',d.attributionPartial?'Alguns vínculos estão incompletos.':''].filter(Boolean).join(' ')
}
function txPaint(d){
 if(section!=='transactions'||!session||d!==ledger.transactions)return
 const result=mount.querySelector('[data-tx-result]')
 if(!result)return
 const left=result.querySelector('.table-scroll')?.scrollLeft||0
 const view=document.createElement('template')
 view.innerHTML=operationView()
 result.replaceChildren(...view.content.querySelector('[data-tx-result]').childNodes)
 const scroll=result.querySelector('.table-scroll')
 if(scroll)scroll.scrollLeft=left
 const submit=mount.querySelector('[data-form=operation] button')
 if(submit){submit.disabled=d.loading;submit.textContent=d.loading?'Consultando…':'Consultar extrato'}
}
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&section==='transactions'&&ledger.transactions?.paused&&session)txLoad(ledger.transactions,false,true)
})
function txRowKey(row){
 return row.id?JSON.stringify([row.type,row.id]):JSON.stringify([row.type,row.reference,row.created_at,row.amount,row.e2e_id])
}
async function txLoad(d,quiet=false,resume=false){
 if(quiet&&(d.loading||d.more||d.pending||d.paused||!d.loaded))return

 const revision=d.rev=(d.rev||0)+1
 const valid=()=>d.rev===revision&&session&&ledger.transactions===d
 const params={from:d.from,to:d.to,status:d.status}
 const get=page=>api('operations?view=fast&'+new URLSearchParams({...params,page}))
 if(!quiet&&!resume)Object.assign(d,{rows:[],items:[],page:1,loaded:false,attributionPartial:false,more:false})
 d.loading=!resume&&!quiet
 d.pending=0;d.paused=false;d.message=d.loading?'Consultando a Pixup…':''
 const seen=new Map((d.rows||[]).map(r=>[txRowKey(r),r]))
 const merge=(result,first)=>{
  const newRows=[]
  const included=new Set()
  for(const r of result.items){
   const key=txRowKey(r),prior=seen.get(key)
   if(included.has(key)||prior&&!first)continue
   included.add(key)
   const row={...r,link:'loading'}
   seen.set(key,row)
   newRows.push(row)
  }
  d.rows=first?[...newRows,...(d.rows||[]).filter(r=>seen.get(txRowKey(r))===r)]:d.rows
  if(!first)d.rows.push(...newRows)
  return newRows.length
 }
 async function resolve(pages){
  const batches=pages.filter(p=>p.items.length).map(p=>({expires:p.expires,proof:p.proof,items:p.items.map(({id,reference,type,amount,currency})=>({id,reference,type,amount,currency}))}))
  if(!batches.length)return
  d.pending++
  try{
   const reply=await api('operations',{batches})
   if(!valid())return
   const originals=pages.flatMap(p=>p.items)
   for(const [i,link] of reply.items.entries()){
    const row=seen.get(txRowKey(originals[i]))
    if(row)Object.assign(row,link,{type:originals[i].type||link.type,link:link.link||'partial'})
   }
   d.attributionPartial||=reply.attribution_partial
  }catch{if(valid())d.attributionPartial=true}
  finally{
   if(valid()){
    for(const page of pages)for(const item of page.items){
     const r=seen.get(txRowKey(item))
     if(r?.link==='loading')r.link='partial'
    }
    d.pending--;txPaint(d)
   }
  }
 }
 txPaint(d)
 try{
  let initial
  if(!resume){
   const first=await get(1)
   if(!valid())return
   if(quiet&&!first.next)d.rows=[]
   merge(first,true)
   d.loading=false;d.loaded=true;d.message=''
   if(!quiet){d.cursor=2;d.more=!!first.next&&!!first.items.length}
   markUpdated('transactions')
   txPaint(d)
   initial=resolve([first])
   if(quiet||!d.more)return
  }else d.more=true
  while(valid()&&d.more){
   const pages=[]
   try{
    for(let i=0;i<4&&d.more;i++){
     if(section!=='transactions'||document.hidden){d.paused=true;d.more=false;break}
     await new Promise(done=>setTimeout(done,300))
     if(!valid())return
     if(section!=='transactions'||document.hidden){d.paused=true;d.more=false;break}
     const page=await get(d.cursor)
     if(!valid())return
     if(page.items.length&&!merge(page,false)){d.paused=true;d.more=false;break}
     pages.push(page)
     d.cursor++
     d.more=!!page.next&&!!page.items.length
     txPaint(d)
    }
   }finally{
    if(valid()&&pages.length)await resolve(pages)
   }
  }
  await initial
 }catch{
  if(!valid())return
  d.paused=!!d.more;d.more=false
  d.message=d.loaded?'Falha ao atualizar. Registros anteriores mantidos.':'Confira os filtros e tente consultar novamente.'
  markUpdateError('transactions')
 }finally{if(valid()){d.loading=false;txPaint(d)}}
}
let txSearchTimer
mount.addEventListener('input',event=>{
 const k=event.target.dataset.tx
 if(!Object.hasOwn(txDefaults,k)||section!=='transactions')return
 const d=ledgerState(section)
 d.filters={...txDefaults,...d.filters,[k]:event.target.value}
 d.page=1
 clearTimeout(txSearchTimer)
 txSearchTimer=setTimeout(()=>txPaint(d),k==='q'?150:0)
})

function operationView(){
 const data=ledgerState(section)
 const tx=section==='transactions'
 if(tx)txProject(data)
 const isReport=section==='reports'
 const summary=data.items.reduce((totals,item)=>{
  if(item.status!=='confirmed')return totals
  const amount=Math.round(Number(item.amount)*100)
  if(Number.isFinite(amount)){
   if(item.type==='cashin')totals.incoming+=amount
   if(item.type==='cashout')totals.outgoing+=amount
  }
  const fee=Math.round(Number(item.fee)*100)
  if(Number.isFinite(fee))totals.fees+=fee
  return totals
 },{incoming:0,outgoing:0,fees:0})
 const statusOptions=[['','Todos'],...Object.entries(labelState)].map(([code,title])=>'<option value="'+code+'" '+(code===data.status?'selected':'')+'>'+title+'</option>').join('')
 const attribution=data.linking?' · Identificando sellers…':data.attributionPartial?' · Vínculos consultados parcialmente':''
 const status=tx?txStatus(data):(data.message&&data.loaded?data.message+' Última consulta mantida.':data.message)||(data.loaded?(data.items.length?'Página '+data.page+' · '+data.items.length+' registros retornados'+attribution+'.':'Nenhum registro para os filtros selecionados.'):'Selecione os filtros e consulte o extrato.')
 return '<div class="heading"><h1>'+financeTitles[section]+'</h1><p>Extrato da conta Pixup vinculada à Fuego. Consulta somente leitura.</p></div>'+
 '<form class="card filter-grid" data-form="operation"><label>De<input name="from" type="date" value="'+escaped(data.from)+'"></label><label>Até<input name="to" type="date" value="'+escaped(data.to)+'"></label><label>Status<select name="status">'+statusOptions+'</select></label><button class="primary" '+(data.loading?'disabled':'')+'>'+(data.loading?'Consultando…':'Consultar extrato')+'</button></form>'+
 (tx?txTools(data)+'<div data-tx-result>':'')+
 (!isReport&&data.items.length?'<div class="gateway-metrics ledger-metrics">'+
 [['Entradas confirmadas',formatMoney(summary.incoming/100)],['Saques confirmados',formatMoney(summary.outgoing/100)],['Taxas confirmadas',formatMoney(summary.fees/100)],['Pendências',data.items.filter(row=>row.status==='pending').length]].map(([label,value])=>'<div><small>'+label+'</small><strong>'+value+'</strong><small>Nesta página</small></div>').join('')+'</div>':'')+
 (isReport?merchantReportView(data):'')+
 (isReport&&data.items.length?'<div class="metrics"><section class="card"><p>Entradas confirmadas nesta página</p><strong>'+formatMoney(summary.incoming/100)+'</strong></section><section class="card"><p>Saques confirmados nesta página</p><strong>'+formatMoney(summary.outgoing/100)+'</strong></section><section class="card"><p>Taxas confirmadas nesta página</p><strong>'+formatMoney(summary.fees/100)+'</strong></section></div>':'')+
 (isReport?adminReportChart(data.items):'')+
 '<section class="card ledger"><div class="ledger-head"><h2>'+(isReport?'Conciliação da página':'Resultado da consulta')+'</h2>'+(data.items.length?'<button data-finance="export" '+(data.linking?'disabled':'')+'>Exportar página CSV</button>':'')+'</div><p role="status">'+escaped(status)+'</p>'+
 (data.items.length?'<div class="table-scroll"><table class="admin-mobile-table'+(tx?' tx-list-only':'')+'"><thead><tr><th>Referência</th><th>Seller</th><th>'+(tx?'Destino / repasses':'Destino')+'</th><th>Tipo</th><th>Status</th><th>Valor</th><th>Taxa Pixup</th><th>Data</th><th>'+(tx?'Líquido Fuego':'Ações')+'</th></tr></thead><tbody>'+data.items.map((item,i)=>{
  const reference=item.local_reference||item.reference||item.id||'—'
  const outgoing=item.type==='cashout'
  const splits=item.split??[]
  const destination=outgoing?adminPixDestination(item):item.destination??'—'
  return '<tr><td class="reference">'+escaped(reference)+'</td><td><strong>'+escaped(item.merchant_name??item.merchant_email??(item.merchant_id?'Conta identificada':linkReason(item)))+'</strong><small class="merchant-finance-count">'+escaped(item.merchant_email??'')+'</small></td><td>'+((tx&&!outgoing&&splits.length)?'<small class="tx-list-reference">Conta vinculada</small>':'')+escaped(destination)+splits.map(entry=>'<small class="merchant-finance-count">'+(tx?(item.status==='confirmed'?'Repasse registrado · ':item.status==='pending'?'Destino previsto · ':'Destino vinculado · '):'Split · ')+escaped(entry.email??entry.username)+' · '+adminFinanceMoney(entry.amount_cents)+'</small>').join('')+'</td><td>'+escaped(labelType[item.type]??item.type??'—')+'</td><td>'+badge(escaped(labelState[item.status]??(item.status==='expired'?'Expirado':item.status)??'—'),item.status!=='confirmed')+'</td><td>'+formatMoney(item.amount)+'</td><td>'+formatMoney(item.fee)+'</td><td>'+formatDate(item.created_at)+(tx&&item.confirmed_at?'<small class="tx-list-reference">Conf.: '+escaped(formatDate(item.confirmed_at))+'</small>':'')+'</td><td>'+(tx?(item.net_cents==null?'—':adminFinanceMoney(item.net_cents)+(!outgoing&&item.status!=='confirmed'?'<small class="tx-list-reference">'+(item.status==='pending'?'Previsto':'Não liquidado')+'</small>':'')):'<button data-finance="detail" data-index="'+i+'">Ver</button>')+'</td></tr>'
 }).join('')+'</tbody></table></div>':'')+
 '<div class="actions">'+(tx&&data.paused?'<button data-finance="resume">Retomar carregamento</button>':'')+(data.page>1?'<button data-finance="prev" '+(data.loading?'disabled':'')+'>Página anterior</button>':'')+(data.next?'<button data-finance="next" '+(data.loading?'disabled':'')+'>Próxima página</button>':'')+'</div></section>'+(tx?'</div>':'')
}
function accountSegment(){
 const kyc=section==='kyc'
 const visible=accounts.filter(item=>kyc?item.documents:item.token_active)
 return '<div class="heading"><h1>'+(kyc?'Documentos recebidos':'Credenciais de sellers')+'</h1><p>'+(kyc?'Protocolo e arquivos recebidos por conta. O status indica recebimento, sem validação documental.':'Tokens de teste ativos nesta página. A revogação é imediata.')+'</p></div><section class="card accounts">'+
 (visible.length?visible.map(a=>'<article class="account"><h2>'+escaped(a.name)+'</h2><p>'+escaped(a.email)+'</p>'+
 (kyc?'<p>Protocolo '+escaped(a.documents.protocol)+'</p><p>'+formatDate(a.documents.submitted_at)+' · '+a.documents.files.length+' arquivos</p>':'<div class="actions"><button data-id="'+a.id+'" data-command="revoke_token">Revogar token</button></div>')+'</article>').join(''):'<p>Nenhum registro nesta página.</p>')+
 '<div class="actions">'+(cursor?'<button data-command="first">Primeira página</button>':'')+(nextCursor?'<button data-command="next">Próxima página de sellers</button>':'')+'</div></section>'
}
function auditView(){
 return '<div class="heading"><h1>Auditoria</h1><p>Histórico de alterações feitas pela administração.</p></div><section class="card"><div class="ledger-head"><h2>Alterações registradas</h2><button data-finance="audit-refresh">Atualizar</button></div><p role="status">'+escaped(auditMessage)+'</p>'+
 (auditItems.length?'<div class="table-scroll"><table><thead><tr><th>Evento</th><th>Alvo</th><th>Data</th></tr></thead><tbody>'+auditItems.map(item=>'<tr><td>'+escaped(auditLabels[item.action]??item.action)+'</td><td>'+escaped(item.target)+'</td><td>'+formatDate(item.created_at)+'</td></tr>').join('')+'</tbody></table></div>':auditLoaded?'<p>Nenhuma alteração registrada nesta página.</p>':'')+
 '<div class="actions">'+(auditCursor?'<button data-finance="audit-first">Primeira página</button>':'')+(auditNext?'<button data-finance="audit-next">Próxima página</button>':'')+'</div></section>'
}
function settingsView(){
 return '<div class="heading"><h1>Configurações</h1><p>Ambiente e acesso administrativo da Fuego Pay.</p></div><section class="card"><h2>Controle de acesso</h2><p>Gerencie endereços IPv4 e IPv6 bloqueados no gateway.</p><button type="button" data-ip-manager>Bloqueio por IP</button></section><section class="card"><h2>Segurança</h2><section data-factor-settings role="region" aria-label="Verificação em duas etapas">Consultando proteção…</section></section><div class="metrics"><section class="card"><h2>Acesso</h2><p>O acesso administrativo usa uma sessão separada do painel de sellers.</p></section><section class="card"><h2>Operação financeira</h2><p>Revise saques na fila de pendências e consulte os lançamentos em Conciliação.</p></section><section class="card"><h2>Credenciais</h2><p>Segredos Pixup no ambiente privado. Tokens separados para validação e cobranças Pix.</p></section></div>'
}
async function loadAudit(quiet=false){
 if(auditBusy)return
 const before=auditCursor
 auditBusy=true
 if(!quiet){auditMessage='Carregando…';if(section==='audit')dashboard()}
 try{
  const page=await api('audit'+(before?'?cursor='+encodeURIComponent(before):''))
  auditItems=page.items;auditNext=page.cursor;auditLoaded=true;auditMessage=''
  markUpdated('audit')
 }catch{auditMessage='Não foi possível atualizar a auditoria.';markUpdateError('audit')}
 finally{auditBusy=false;if(section==='audit'&&session&&!document.querySelector('dialog[open]'))dashboard()}
}
function linkOperationPage(tab,data,result,paint,quiet){
 const keys=result.items.map(({id,reference,type,amount,currency})=>({id,reference,type,amount,currency}))
 const fingerprint=JSON.stringify(keys)
 const reuse=quiet&&data.fingerprint===fingerprint&&data.links&&!data.attributionPartial&&Date.now()-data.linkedAt<60000
 const apply=links=>{data.items=result.items.map((row,i)=>({...row,...links[i]}))}
 if(reuse){apply(data.links);return}
 data.fingerprint=fingerprint
 const previous=new Map()
 if(quiet&&data.links&&Date.now()-data.linkedAt<60000){
  for(const link of data.links){
   const {id,reference,type,amount,currency}=link
   if(link.merchant_id)previous.set(JSON.stringify({id,reference,type,amount,currency}),link)
  }
 }
 data.links=null
 data.attributionPartial=false
 data.items=result.items.map((row,i)=>({...row,...(previous.get(JSON.stringify(keys[i]))||{link:'loading'})}))
 data.linking=!!keys.length
 const revision=data.linkRevision=(data.linkRevision||0)+1
 if(!keys.length)return
 api('operations',{items:keys,proof:result.proof,expires:result.expires}).then(reply=>{
  if(data.linkRevision!==revision)return
  if(reply.items.length!==keys.length)throw Error('INCOMPLETE_PAGE')
  data.links=reply.items
  data.linkedAt=Date.now()
  data.attributionPartial=reply.attribution_partial
  apply(data.links)
 }).catch(()=>{
  if(data.linkRevision!==revision)return
  data.items=result.items
  data.attributionPartial=true
 }).finally(()=>{
  if(data.linkRevision!==revision)return
  data.linking=false
  if(section!==tab||!session)return
  const refreshLinks=()=>{
   if(data.linkRevision!==revision||section!==tab||!session)return
   const ledgerCard=mount.querySelector('.card.ledger')
   if(!ledgerCard)return paint()
   const template=document.createElement('template')
   template.innerHTML=operationView()
   const next=template.content.querySelector('.card.ledger')
   if(!next)return paint()
   const left=ledgerCard.querySelector('.table-scroll')?.scrollLeft||0
   ledgerCard.replaceWith(next)
   const scroll=next.querySelector('.table-scroll')
   if(scroll)scroll.scrollLeft=left
  }
  const dialog=document.querySelector('dialog[open]')
  if(dialog)dialog.addEventListener('close',refreshLinks,{once:true})
  else refreshLinks()
 })
}
async function queryOperations(tab,page,quiet=false){
 if(tab==='transactions')return txLoad(ledgerState(tab),quiet)
 const data=ledgerState(tab)
 if(data.loading||quiet&&data.linking)return
 data.loading=true
 if(!quiet){data.message='Consultando a Pixup…';if(section===tab)dashboard()}
 const paint=()=>{if(section===tab&&session&&!document.querySelector('dialog[open]')&&(!quiet||!editingOperation()))dashboard()}
 const reportTask=tab==='reports'?api('merchant-report?'+new URLSearchParams({from:data.from,to:data.to}))
  .then(report=>{data.report=report;data.reportError=''},()=>{data.reportError='Não foi possível atualizar o consolidado.'}).finally(paint):null
 const params=new URLSearchParams({page,status:data.status,from:data.from,to:data.to,type:tab==='charges'?'cashin':tab==='payouts'?'cashout':''})
 try{
  const result=await api('operations?view=fast&'+params)
  linkOperationPage(tab,data,result,paint,quiet)
  data.page=result.page;data.next=result.next;data.loaded=true;data.message=''
  markUpdated(tab)
 }catch(e){
  data.message=({PIXUP_NOT_CONFIGURED:'Credenciais Pixup indisponíveis.',INVALID_FILTERS:'Confira as datas e os filtros.',PIXUP_REJECTED_REQUEST:'A Pixup recusou a consulta. Confira a conexão em Integração Pixup.'})[e.message]??'Não foi possível atualizar o extrato.'
  markUpdateError(tab)
 }finally{if(reportTask){paint();await reportTask}data.loading=false;paint()}
}
function downloadFinanceCsv(filename,rows){
 const encode=value=>'"'+String(value??'').replace(/^[\s]*[=+@-]/,match=>"'"+match).replaceAll('"','""')+'"'
 const csv=rows.map(row=>row.map(encode).join(';')).join('\r\n')
 const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}))
 const link=document.createElement('a');link.href=url;link.download=filename;link.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function exportPage(data){
 downloadFinanceCsv('fuego-extrato-pagina-'+data.page+'.csv',[
  ['ID Pixup','Referência externa','Referência Fuego','Seller','ID do seller','Conciliação','E-mail','Destino','Split','Tipo','Status','Valor BRL','Taxa Pixup BRL','Criada em','Confirmada em','End-to-End Pix','Líquido Fuego BRL'],
  ...data.items.map(item=>[item.id,item.reference,item.local_reference,item.merchant_name,item.merchant_id,linkReason(item),item.merchant_email,item.destination,(item.split??[]).map(entry=>(entry.email??entry.username)+' '+adminFinanceMoney(entry.amount_cents)).join(' | '),item.type,item.status,item.amount,item.fee,item.created_at,item.confirmed_at,item.e2e_id,item.net_cents==null?'':(item.net_cents/100).toFixed(2)])
 ])
}
const reportColumns=[
 ['approved','Pix aprovados'],['pending','Pix em aberto'],['closed','Outras cobranças'],['gross','Vendas brutas'],['fees','Taxas Fuego'],
 ['net','Líquido das vendas'],['split_sent','Split enviado'],['split_received','Split recebido'],['withdrawals','Saques liquidados'],
 ['withdrawal_fees','Taxas de saques'],['adjustments','Ajustes e depósitos'],['transfer_sent','Transferido entre contas'],['transfer_received','Recebido de outras contas']
]
function merchantReportView(data){
 const report=data.report
 if(!report)return '<section class="card"><h2>Consolidado por seller</h2><p role="status">'+escaped(data.reportError||'Consultando o período…')+'</p></section>'
 const cell=(key,value)=>['approved','pending','closed'].includes(key)?value.toLocaleString('pt-BR'):adminFinanceMoney(value)
 const values=row=>reportColumns.map(([key])=>'<td>'+cell(key,row[key])+'</td>').join('')
 return '<section class="card ledger"><div class="ledger-head"><h2>Consolidado por seller</h2><button data-finance="report-export">Exportar período CSV</button></div>'+
 '<p>'+escaped(report.from.split('-').reverse().join('/')+' a '+report.to.split('-').reverse().join('/'))+' · Data de criação da operação, horário de Brasília. Valores em BRL.</p>'+
 (data.reportError?'<p role="status">'+escaped(data.reportError)+'</p>':'')+
 (report.partial?'<p role="status">Relatório parcial. Há registros ou valores que não puderam ser incluídos.</p>':'')+
 '<div class="table-scroll"><table class="admin-mobile-table"><thead><tr><th>Seller</th>'+reportColumns.map(([,label])=>'<th>'+label+'</th>').join('')+'</tr></thead><tbody>'+
 '<tr><td><strong>Total do período</strong></td>'+values(report.totals)+'</tr>'+
 report.items.map(row=>'<tr><td><strong>'+escaped(row.name??row.merchant_id)+'</strong><small class="merchant-finance-count">'+escaped(row.email??'')+'</small></td>'+values(row)+'</tr>').join('')+'</tbody></table></div></section>'
}
function exportMerchantReport(report){
 if(!report)return
 const values=row=>reportColumns.map(([key])=>['approved','pending','closed'].includes(key)?row[key]:(row[key]/100).toFixed(2).replace('.',','))
 downloadFinanceCsv('fuego-relatorio-'+report.from+'-'+report.to+'.csv',[
  ['De','Até','Cobertura','Seller','E-mail',...reportColumns.map(([,label])=>label)],
  ...[...report.items,{...report.totals,name:'Total do período'}].map(row=>[report.from,report.to,report.partial?'Parcial':'Completa',row.name??row.merchant_id,row.email,...values(row)])
 ])
}
mount.addEventListener('submit',event=>{
 const form=event.target
 if(form.dataset.form!=='operation')return
 event.preventDefault();event.stopImmediatePropagation()
 const data=ledgerState(section)
 Object.assign(data,Object.fromEntries(new FormData(form)))
 queryOperations(section,1)
},true)
mount.addEventListener('click',event=>{
 const control=event.target.closest('[data-finance]')
 if(!control||control.disabled)return
 const {finance:command,index}=control.dataset
 if(command.startsWith('audit-')){
  if(command==='audit-first')auditCursor=null
  if(command==='audit-next')auditCursor=auditNext
  loadAudit();return
 }
 const data=ledgerState(section)
 if(section==='transactions'){
  if(command==='reset'){
   Object.assign(data,{filters:{...txDefaults},from:'',to:'',status:''})
   dashboard();txLoad(data);return
  }
  if(command==='resume'){txLoad(data,false,true);return}
  if(command==='next'||command==='prev'){
   data.page+=command==='next'?1:-1;txPaint(data)
   mount.querySelector('.ledger')?.scrollIntoView({block:'start'});return
  }
 }
 if(command==='next'||command==='prev')queryOperations(section,data.page+(command==='next'?1:-1))
 if(command==='export')exportPage(data)
 if(command==='report-export')exportMerchantReport(data.report)
 if(command==='detail'&&section!=='transactions'){
  const item=data.items[Number(index)]
  if(!item)return
  showAdminDetail('Detalhes da transação',formatMoney(item.amount),[
   ['Situação',labelState[item.status]??item.status],['Tipo',labelType[item.type]??item.type],
   ['Seller',item.merchant_name??item.merchant_id??linkReason(item)],['Conciliação',linkReason(item)],['Conta Fuego',item.merchant_email],['ID do seller',item.merchant_id],
   ['Destino',item.type==='cashout'?adminPixDestination(item):item.destination],['Referência Fuego',item.local_reference],
   ['Valor líquido Fuego',item.net_cents==null?null:adminFinanceMoney(item.net_cents)],
   ...(item.split??[]).map(entry=>['Split',(entry.email??entry.username)+' · '+adminFinanceMoney(entry.amount_cents)]),
   ['Referência externa',item.reference],['ID na Pixup',item.id],['End-to-End Pix',item.e2e_id],['Moeda',item.currency],
   ['Taxa da adquirente',formatMoney(item.fee)],['Criada em',formatDate(item.created_at)],['Confirmada em',formatDate(item.confirmed_at)]
  ],item.type==='cashin'&&item.merchant_id&&item.local_sale_id?{merchant:item.merchant_id,sale:item.local_sale_id}:null)
 }
})
function showAdminDetail(title,amount,fields,review=null){
 document.querySelector('#confirm-title').textContent=title
 document.querySelector('#confirm-detail').innerHTML='<strong class="admin-detail-amount">'+escaped(amount)+'</strong><dl class="admin-detail-list">'+
 fields.filter(([,value])=>value!=null&&value!=='').map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+escaped(value)+'</dd></div>').join('')+'</dl>'
 document.querySelector('#confirm').hidden=true
 document.querySelector('#cancel').textContent='Fechar'
 modal.classList.add('admin-detail-drawer')
 modal.showModal()
 if(review){
  const details=document.querySelector('#confirm-detail')
  const fallback=document.createElement('details');fallback.className='tx-legacy';fallback.innerHTML='<summary>Dados do extrato original</summary>'+details.innerHTML
  const center=document.createElement('div');center.className='tx-center';details.replaceChildren(center,fallback)
  if(window.sfTransactionDetail)window.sfTransactionDetail.mount(center,{id:review.sale,merchant:review.merchant,admin:true})
  else fallback.open=true
  showSaleReview(review)
 }
}
async function showSaleReview({merchant,sale}){
 const host=document.createElement('section')
 host.className='admin-sale-review'
 host.innerHTML='<h3>Status manual da transação</h3><p role="status">Consultando marcação…</p>'
 document.querySelector('#confirm-detail').append(host)
 try{
  const result=await api('accounts/'+merchant+'/sale-review?'+new URLSearchParams({sale_id:sale}))
  if(!host.isConnected||!modal.open)return
  host.innerHTML='<h3>Status manual da transação</h3><p>O status Pix real não muda. Um crédito manual é um adiantamento do gateway; uma pendência manual bloqueia a comissão líquida até remover a marcação. Essas decisões afetam o saldo e ficam na auditoria.</p>'+
   '<p data-review-current role="status">'+escaped(result.status==='clear'?'Sem marcação manual.':'Marcação atual: '+financeStatusLabels[result.status])+'</p><p>Pix real: <strong>'+escaped(financeStatusLabels[result.provider_status]??result.provider_status)+'</strong> · Comissão líquida: <strong>'+adminFinanceMoney(result.net_cents)+'</strong> · Ajuste vigente: <strong>'+adminFinanceMoney(result.delta_cents??0)+'</strong></p>'+
   '<form data-sale-review-form><label>Definir status<select name="status">'+
   [['paid','Liberar crédito manual'],['pending','Bloquear comissão'],['clear','Seguir status real do Pix']].map(([value,label])=>'<option value="'+value+'" '+(value===result.status?'selected':'')+'>'+label+'</option>').join('')+
   '</select></label><label>Motivo da revisão<textarea name="reason" rows="2" maxlength="300" required placeholder="Informe o motivo"></textarea></label>'+
   '<label><input type="checkbox" name="financial_effect" required> Confirmo o ajuste financeiro desta venda, sem alterar a confirmação Pix real.</label><p role="alert" class="error"></p><button class="primary" type="submit">Aplicar revisão financeira</button></form>'
  const form=host.querySelector('form')
  form.addEventListener('submit',async event=>{
   event.preventDefault()
   const submit=form.querySelector('button'),error=form.querySelector('[role=alert]')
   if(submit.disabled)return
   const fields=Object.fromEntries(new FormData(form))
   if(!fields.reason.trim()){error.textContent='Informe o motivo da revisão.';return}
   const payload={action:'sale_review',sale_id:sale,status:fields.status,reason:fields.reason.trim(),financial_effect:fields.financial_effect==='on'}
   const signature=JSON.stringify(payload)
   if(form.dataset.signature!==signature){
    form.dataset.signature=signature
    form.dataset.operation=crypto.randomUUID()
   }
   submit.disabled=true;error.textContent=''
   try{
    await api('accounts/'+merchant+'/finance',{...payload,operation_id:form.dataset.operation})
    auditLoaded=false
    if(!host.isConnected||!modal.open)return
    host.querySelector('[data-review-current]').textContent=fields.status==='clear'?'Marcação removida.':'Marcação salva: '+financeStatusLabels[fields.status]
    form.elements.reason.value=''
    delete form.dataset.signature
   }catch{error.textContent='Não foi possível confirmar a marcação. Tente novamente.'}
   finally{submit.disabled=false}
  })
 }catch{
  if(host.isConnected)host.innerHTML='<h3>Status manual da transação</h3><p role="alert">Não foi possível consultar a marcação.</p>'
 }
}
modal.addEventListener('close',()=>{
 modal.classList.remove('admin-detail-drawer')
 document.querySelector('#confirm').hidden=false
 document.querySelector('#cancel').textContent='Cancelar'
})

function initials(name){
 return String(name??'').trim().split(/\s+/).slice(0,2).map(part=>part[0]??'').join('').toUpperCase()||'–'
}
function documentRows(query){
 const match=query.trim().toLowerCase()
 const items=accounts.filter(a=>a.documents&&[a.name,a.email,a.documents.protocol].join(' ').toLowerCase().includes(match))
 return {count:items.length,html:items.length?items.map(account=>{
  const doc=account.documents
  return '<tr><td><div class="identity"><span class="avatar">'+escaped(initials(account.name))+'</span><div><strong>'+escaped(account.name)+'</strong><small>'+escaped(account.email)+'</small></div></div></td>'+
  '<td><code title="'+escaped(doc.protocol)+'">'+escaped(String(doc.protocol).slice(0,14))+'…</code></td>'+
  '<td>'+formatDate(doc.submitted_at)+'</td><td><span class="file-count">'+adminIcon('kyc')+doc.files.length+'</span></td><td>'+badge(doc.status==='approved'?'Aprovado':'Recebido')+'</td>'+
  '<td class="row-action"><button class="detail-button" data-document="'+escaped(account.id)+'">Detalhes</button></td></tr>'
 }).join(''):'<tr><td colspan="6" class="empty">Nenhum documento encontrado nesta página.</td></tr>'}
}
function documentDesk(){
 const result=documentRows(filters.document)
 return '<div class="page-header"><div><h1>Documentos recebidos</h1><p>Consulte os envios de sellers por protocolo, titular e data.</p></div><button data-doc-refresh>'+adminIcon('audit')+' Atualizar</button></div>'+
 '<div class="document-summary"><div class="card stat-inline"><span class="icon-tile">'+adminIcon('kyc')+'</span><div><small>Envios nesta página</small><strong>'+result.count+'</strong></div></div><div class="card stat-inline"><span class="icon-tile">'+adminIcon('accounts')+'</span><div><small>Sellers nesta página</small><strong>'+accounts.length+'</strong></div></div></div>'+
 '<section class="card data-card"><div class="table-toolbar"><div><h2>Envios de documentos</h2><p id="document-count" aria-live="polite">'+result.count+' '+(result.count===1?'registro':'registros')+'</p></div><label class="table-search"><span class="sr-only">Buscar por seller, e-mail ou protocolo</span><input id="document-search" type="search" value="'+escaped(filters.document)+'" placeholder="Buscar seller, e-mail ou protocolo"></label></div>'+
 '<div class="table-scroll"><table class="docs-table"><thead><tr><th scope="col">Seller</th><th scope="col">Protocolo</th><th scope="col">Recebido em</th><th scope="col">Arquivos</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Ações</span></th></tr></thead><tbody id="document-rows">'+result.html+'</tbody></table></div>'+
 ((cursor||nextCursor)?'<div class="actions table-footer">'+(cursor?'<button data-command="first">Primeira página</button>':'')+(nextCursor?'<button data-command="next">Próxima página</button>':'')+'</div>':'')+'</section>'
}
const docLabels={front:'Frente do documento',back:'Verso do documento',selfie:'Selfie do responsável',company:'Documento da empresa'}
mount.addEventListener('click',event=>{
 const control=event.target.closest('[data-document],[data-doc-refresh]')
 if(!control)return
 if(control.hasAttribute('data-doc-refresh')){refresh();return}
 const account=accounts.find(item=>item.id===control.dataset.document)
 if(!account?.documents)return
 const doc=account.documents
 document.querySelector('#confirm-title').textContent='Envio de documentos'
 const detail=document.querySelector('#confirm-detail')
 detail.textContent=''
 const values=[
  ['Seller',account.name],['E-mail',account.email],['Protocolo',doc.protocol],
  ['Recebido em',formatDate(doc.submitted_at)],['Arquivos',doc.files.map(file=>docLabels[file]??file).join(', ')]
 ]
 const list=document.createElement('dl')
 list.className='detail-list'
 for(const [label,value] of values){
  const term=document.createElement('dt'),description=document.createElement('dd')
  term.textContent=label;description.textContent=value
  list.append(term,description)
 }
 const review=document.createElement('section')
 review.className='packet-review'
 const links=doc.files.map(file=>{
  const link=document.createElement('a')
  link.textContent='Baixar · '+(docLabels[file]||file)
  link.href='/api/admin/accounts/'+account.id+'/kyc?'+new URLSearchParams({file,protocol:doc.protocol})
  link.download=''
  return link
 })
 review.append(...links)
 const label=document.createElement('p')
 label.setAttribute('role','status')
 review.append(label)
 if(doc.status==='approved')label.textContent='Documentação aprovada'+(doc.approved_at?' · '+formatDate(doc.approved_at):'')
 else{
  const check=document.createElement('input'),caption=document.createElement('label'),approve=document.createElement('button')
  check.type='checkbox'
  caption.append(check,' Conferi os arquivos deste protocolo e confirmo a aprovação de todos os documentos.')
  approve.type='button';approve.className='primary';approve.textContent='Aprovar documentação';approve.disabled=true
  check.onchange=()=>approve.disabled=!check.checked
  approve.onclick=async()=>{
   if(!check.checked||approve.disabled)return
   check.disabled=approve.disabled=true
   try{
    const updated=await api('accounts/'+account.id+'/kyc',{protocol:doc.protocol,confirmed:true})
    account.documents=updated
    caption.remove();approve.remove()
    label.textContent='Documentação aprovada · '+formatDate(updated.approved_at)
    if(section==='kyc')dashboard()
   }catch{check.disabled=approve.disabled=false;label.textContent='Não foi possível confirmar a aprovação. Atualize os documentos e confira o protocolo.'}
  }
  review.append(caption,approve)
 }
 detail.append(review)
 detail.prepend(list)
 document.querySelector('#confirm').hidden=true
 document.querySelector('#cancel').textContent='Fechar'
 modal.showModal()
})

const financial={days:7,data:null,loading:false,attempted:false,version:0,message:''}
const formatDay=date=>typeof date==='string'&&date.length===10?date.slice(8,10)+'/'+date.slice(5,7):'—'
const compactMoney=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',notation:'compact',maximumFractionDigits:1})
function plotCeiling(value){
 const unit=10**Math.floor(Math.log10(Math.max(1,value)))
 return Math.ceil(Math.max(1,value)/unit)*unit
}
function horizonFlowChart(series){
 const values=series.map(row=>Math.max(0,Number(row.incoming)||0))
 const peak=Math.max(1,...values),ticks=[...new Set([0,Math.round((series.length-1)/2),series.length-1])]
 return '<div class="horizon-admin-chart" role="img" aria-label="Entradas Pix por dia">'+values.map((value,index)=>'<div class="horizon-admin-column"><span class="horizon-admin-bar'+(index===values.length-1?' active':'')+'" style="height:'+Math.max(value?2:0,value/peak*100)+'%" title="'+escaped(formatDay(series[index].date)+' · '+formatMoney(value/100))+'"></span>'+(ticks.includes(index)?'<small>'+escaped(formatDay(series[index].date))+'</small>':'')+'</div>').join('')+'</div><details class="chart-values"><summary>Ver valores por dia</summary><div class="table-scroll"><table><thead><tr><th>Data</th><th>Entradas</th></tr></thead><tbody>'+series.map(row=>'<tr><td>'+escaped(formatDay(row.date))+'</td><td>'+formatMoney(row.incoming/100)+'</td></tr>').join('')+'</tbody></table></div></details>'
}
function flowChart(series,gradient='flow-blue',showOutgoing=true){
 const top=plotCeiling(Math.max(...series.flatMap(row=>[row.incoming,row.outgoing]))/100)
 const left=74,right=710,baseline=226,height=202
 const x=i=>left+(right-left)*i/(series.length-1)
 const y=value=>baseline-height*(value/100)/top
 const path=key=>series.map((row,i)=>{
  const point=x(i).toFixed(2)+' '+y(row[key]).toFixed(2)
  if(!i)return 'M'+point
  const m=((x(i-1)+x(i))/2).toFixed(2)
  return 'C'+m+' '+y(series[i-1][key]).toFixed(2)+' '+m+' '+y(row[key]).toFixed(2)+' '+point
 }).join(' ')
 const ticks=Array.from({length:5},(_,i)=>i*top/4)
 const indices=[...new Set(Array.from({length:5},(_,i)=>Math.round(i*(series.length-1)/4)))]
 return '<svg class="flow-chart" viewBox="0 0 735 260" role="img" aria-label="Gráfico diário de movimentações Pix"><defs><linearGradient id="'+gradient+'" x2="0" y2="1"><stop stop-color="#d4510a" stop-opacity=".23"/><stop offset="1" stop-color="#d4510a" stop-opacity=".035"/></linearGradient></defs>'+
 ticks.map(value=>'<path d="M'+left+' '+y(value*100)+'H'+right+'" class="flow-grid"/><text x="'+(left-8)+'" y="'+(y(value*100)+4)+'" text-anchor="end">'+escaped(compactMoney.format(value))+'</text>').join('')+
 '<path d="'+path('incoming')+' L'+right+' '+baseline+' H'+left+'Z" fill="url(#'+gradient+')"/><path d="'+path('incoming')+'" class="flow-in"/>'+(showOutgoing?'<path d="'+path('outgoing')+'" class="flow-out"/>':'')+
 indices.map(i=>'<text x="'+x(i)+'" y="249" text-anchor="middle">'+formatDay(series[i].date)+'</text>').join('')+
 series.map((row,i)=>'<rect x="'+(x(i)-3)+'" y="18" width="6" height="213" fill="transparent"><title>'+formatDay(row.date)+' · Entradas '+formatMoney(row.incoming/100)+(showOutgoing?' · Saques '+formatMoney(row.outgoing/100):'')+'</title></rect>').join('')+'</svg>'+
 '<details class="chart-values"><summary>Ver valores por dia</summary><div class="table-scroll"><table><thead><tr><th>Data</th><th>Entradas</th>'+(showOutgoing?'<th>Saques</th>':'')+'</tr></thead><tbody>'+
 series.map(row=>'<tr><td>'+formatDay(row.date)+'</td><td>'+formatMoney(row.incoming/100)+'</td>'+(showOutgoing?'<td>'+formatMoney(row.outgoing/100)+'</td>':'')+'</tr>').join('')+'</tbody></table></div></details>'
}
function recentOverview(items,merchantNames=false){
 if(!items.length)return '<p class="recent-empty">Nenhuma movimentação disponível para exibir.</p>'
 return '<div class="table-scroll"><table class="admin-mobile-table"><thead><tr><th>'+(merchantNames?'Seller':'Referência')+'</th><th>Tipo</th><th>Status</th><th>Valor</th></tr></thead><tbody>'+
 items.map(item=>'<tr><td class="reference"><strong>'+escaped((merchantNames&&item.merchant_name)||item.reference||item.id||'—')+'</strong><small>'+formatDate(item.created_at)+'</small></td><td>'+escaped(labelType[item.type]??item.type)+'</td><td>'+badge(escaped(labelState[item.status]??(item.status==='expired'?'Expirado':item.status)??'—'),item.status!=='confirmed')+'</td><td>'+formatMoney(item.amount)+'</td></tr>').join('')+'</tbody></table></div>'
}
async function loadFinancial(days,quiet=false,fresh=false){
 const id=++financial.version
 financial.days=days;financial.attempted=true;financial.loading=true;financial.message=''
 if(financial.data?.series?.length!==days)financial.data=null
 if(section==='overview'&&!quiet)dashboard()
 try{
  const result=await api('summary?days='+days+(fresh?'&fresh=1':''))
  if(!result?.totals||!Array.isArray(result.series))throw Error('INVALID_SUMMARY')
  if(financial.version===id){financial.data=result;markUpdated('overview')}
 }catch(error){
  if(financial.version!==id)return
  markUpdateError('overview')
  financial.message='Não foi possível consultar os registros da Fuego.'
 }finally{
  if(financial.version===id){
   financial.loading=false
   if(section==='overview'&&session&&!document.querySelector('dialog[open]'))dashboard()
  }
 }
}
mount.addEventListener('change',event=>{
 if(event.target.id==='overview-period')loadFinancial(Number(event.target.value))
})
mount.addEventListener('click',event=>{
 if(event.target.closest('[data-summary-csv]')&&financial.data){
  const data=financial.data
  downloadFinanceCsv('fuego-'+financial.days+'-dias.csv',[
   ['Data de criação','Entradas confirmadas (R$)','Saques confirmados (R$)','Cobertura'],
   ...data.series.map(row=>[row.date,...[row.incoming,row.outgoing].map(c=>(c/100).toFixed(2).replace('.',',')),data.partial?'Parcial':'Período consultado'])
  ])
 }
 if(event.target.closest('[data-admin-more]'))navToggle.click()
 const utility=event.target.closest('[data-nav-utility]')?.dataset.navUtility
 if(utility){
  closeAdminNav()
  if(utility==='search')openSectionSearch()
  else if(utility==='radar')location.assign('/radar?role=admin')
  else if(utility==='preferences')document.querySelector('.console-tools button[aria-label="Personalizar painel"]')?.click()
 }
})
mount.addEventListener('click',event=>{
 const control=event.target.closest('[data-period],[data-overview]')
 if(control&&!control.disabled)loadFinancial(Number(control.dataset.period??financial.days))
})

const pixMonitor={snapshot:null,loading:false,attempted:false,error:'',version:0}
const pixupErrorAdvice={
 CREDENTIAL_PERMISSION_DENIED:'A credencial não tem permissão para esta operação. Na geração de Pix, confirme a permissão de recebimentos (Cash-in BRL) nas configurações da adquirente.',
 CASHIN_RESPONSE_INVALID:'A resposta da geração veio com campos incompatíveis e a cobrança não foi encontrada pela referência.',
 BELOW_MIN_LIMIT:'O valor está abaixo do mínimo permitido pela adquirente.',
 EXCEEDS_MAX_LIMIT:'O valor ultrapassa o limite da operação na adquirente.',
 INVALID_AMOUNT:'A adquirente rejeitou o valor da cobrança.',
 LIMIT_EXCEEDED:'A credencial atingiu o limite de operações da adquirente.',

 TRANSPORT_TIMEOUT:'O servidor não recebeu resposta da Pixup dentro do prazo. Confira a disponibilidade da API e a conectividade do backend.',
 TRANSPORT_FAILURE:'O backend não conseguiu completar a conexão HTTP com a Pixup.',
 INVALID_ENV_BINDING:'As credenciais da Pixup não foram carregadas como texto no ambiente privado.',
 ADAPTER_FAILURE:'Ocorreu uma falha no processamento da consulta pelo backend.',

 INVALID_CREDENTIALS:'A Pixup rejeitou as credenciais. Confira o Client ID e o Client Secret no ambiente privado.',
 UNAUTHORIZED_IP:'A Pixup restringiu o IP de saída do servidor. Confira a lista de IPs autorizados desta credencial na Pixup.',
 IP_BLACKLISTED:'A Pixup bloqueou o IP de saída. Solicite a revisão ao suporte da Pixup.',
 IP_BLOCKED_TEMPORARILY:'A Pixup bloqueou novas autenticações temporariamente. Aguarde cinco minutos após a última falha antes de testar de novo.',
 CREDENTIAL_PENDING_ADMIN_ACTIVATION:'A credencial ainda aguarda ativação na Pixup.',
 ACCOUNT_UNDER_REVIEW:'A conta está sob análise na Pixup.',
 KYC_REQUIRED:'A validação cadastral está pendente na Pixup.',
 PERMISSION_DENIED:'A credencial Pixup não tem permissão para esta operação.',
 FORBIDDEN:'A Pixup negou o acesso. Confira a permissão da credencial e as restrições de IP.',
 UNAUTHORIZED:'A credencial Pixup não está autorizada para este recurso.'
}
function pixupFailureText(source){
 const stage=source.provider_stage==='oauth'?'Autenticação':source.provider_stage==='resource'?'Consulta à Pixup':'Conexão'
 const identifiers=[source.provider_status?'HTTP '+source.provider_status:'',source.provider_code,source.request_id?'ID '+source.request_id:''].filter(Boolean).join(' · ')
 const reason=pixupErrorAdvice[source.provider_code]??(source.provider_status===403?'A Pixup retornou acesso negado sem informar o motivo. Use o identificador da requisição no suporte, se disponível.':'A Pixup não devolveu os dados desta consulta.')
 return {headline:stage+(identifiers?' · '+identifiers:''),reason}
}
function sourceState(source,section){
 if(!source)return '<p>Aguardando consulta.</p>'
 if(!source.error)return ''
 const {headline,reason}=pixupFailureText(source)
 const permission=section&&source.provider_code==='CREDENTIAL_PERMISSION_DENIED'
 const message=permission?'A credencial não tem permissão para '+section+'. Habilite a leitura desse recurso no painel da Pixup ou solicite a liberação pelo suporte.':reason
 return '<div class="provider-error"><strong>'+escaped(headline)+'</strong><p>'+escaped(message)+'</p></div>'
}

function monitorTable(columns,rows){
 return rows.length?'<div class="table-scroll"><table><thead><tr>'+columns.map(name=>'<th scope="col">'+escaped(name)+'</th>').join('')+'</tr></thead><tbody>'+
 rows.map(row=>'<tr>'+row.map(value=>'<td>'+escaped(value??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<p>Nenhum registro disponível.</p>'
}
function feeRows(value,path=[]){
 if(value===null||typeof value!=='object')return [[path.join(' · '),value]]
 return Object.entries(value).flatMap(([key,entry])=>feeRows(entry,[...path,({cashin:'Entrada',cashout:'Saque',value:'Valor',type:'Tipo',min:'Mínimo',max:'Máximo',currency:'Moeda',fee_percent:'Percentual'})[key]??key]))
}
async function refreshPixMonitor(quiet=false,force=false){
 if(pixMonitor.loading&&!force)return
 lastProviderRefresh=Date.now()
 const version=++pixMonitor.version
 const active=document.activeElement?.hasAttribute('data-pix-monitor')
 pixMonitor.attempted=true;pixMonitor.loading=true;pixMonitor.error=''
 if(section==='pixup'&&!quiet)dashboard()
 try{
  const snapshot=await api('pixup/snapshot')
  if(version!==pixMonitor.version)return
  pixMonitor.snapshot=snapshot
  if(snapshot.connection==='offline')markUpdateError('pixup')
  else markUpdated('pixup')
 }catch(error){
  if(version!==pixMonitor.version)return
  markUpdateError('pixup')
  pixMonitor.error=({PIXUP_NOT_CONFIGURED:'Configure as credenciais Pixup no backend.',INVALID_ENV_BINDING:'As credenciais salvas não puderam ser carregadas. Salve o par novamente.'})[error.message]??'Não foi possível consultar a Pixup.'
 }finally{
  if(version===pixMonitor.version){
   pixMonitor.loading=false
   if(section==='pixup'&&session&&!document.querySelector('dialog[open]')){dashboard();if(active)mount.querySelector('[data-pix-monitor]')?.focus({preventScroll:true})}
  }
 }
}
mount.addEventListener('click',event=>{
 const control=event.target.closest('[data-pix-monitor]')
 if(control&&!control.disabled)refreshPixMonitor()
})


let paymentPolicy,policyBusy=false,policyMessage=''
function paymentPolicyView(){
 const metric=paymentPolicy?.metric
 const disabled=!metric||policyBusy?'disabled':''
 return '<div class="page-header"><div><h1>Tarifas e regras</h1><p>Taxa padrão das cobranças Pix e configuração de indicadores. Taxas individuais são gerenciadas em Sellers.</p></div></div>'+
 '<div class="document-summary"><div class="card stat-inline"><span class="icon-tile">'+adminIcon('reports')+'</span><div><small>Taxa padrão Fuego Pay</small><strong>17%</strong></div></div>'+
 '<div class="card stat-inline"><span class="icon-tile">'+adminIcon('charges')+'</span><div><small>Líquido sobre venda de R$ 100,00</small><strong>R$ 83,00</strong></div></div></div>'+
 '<section class="card"><h2>Pix Pago Killer</h2><p>Regra amostral do indicador do seller. Cada grupo considera os primeiros pagamentos confirmados conforme os valores abaixo, a partir da ativação. Todos os pagamentos continuam no extrato e na comissão.</p>'+
 '<form class="filter-grid" data-payment-policy><label>Ativar indicador<select name="enabled" '+disabled+'><option value="false">Desativado</option><option value="true" '+(metric?.enabled?'selected':'')+'>Ativado</option></select></label>'+
 '<label>Pix pagos no grupo<input name="group" type="number" min="1" max="32" value="'+Number(metric?.group??10)+'" required '+disabled+'></label>'+
 '<label>Pix que contam no indicador<input name="count" type="number" min="1" max="32" value="'+Number(metric?.count??10)+'" required '+disabled+'></label>'+
 '<button class="primary" '+disabled+'>Salvar regra</button></form>'+
 '<p role="status">'+escaped(policyMessage)+(metric?.effective_at?' · Desde '+formatDate(metric.effective_at):'')+'</p></section>'
}
async function loadPaymentPolicy(){
 if(policyBusy)return
 policyBusy=true;policyMessage='Carregando política…'
 if(section==='billing')dashboard()
 try{paymentPolicy=await api('payment-policy');policyMessage=''}
 catch{policyMessage='Não foi possível consultar a política.'}
 finally{policyBusy=false;if(section==='billing')dashboard()}
}
mount.addEventListener('submit',async event=>{
 const form=event.target
 if(!form.hasAttribute('data-payment-policy'))return
 event.preventDefault()
 event.stopImmediatePropagation()
 if(policyBusy)return
 const data=Object.fromEntries(new FormData(form))
 const group=Number(data.group),count=Number(data.count)
 if(count>group){policyMessage='O número de Pix no indicador precisa ser menor ou igual ao tamanho do grupo.';dashboard();return}
 policyBusy=true;policyMessage='Salvando…';dashboard()
 try{paymentPolicy=await api('payment-policy',{enabled:data.enabled==='true',group,count});policyMessage='Regra salva.';auditLoaded=false}
 catch{policyMessage='Não foi possível salvar a regra.'}
 finally{policyBusy=false;if(section==='billing')dashboard()}
},true)

const merchantWorkspace=document.querySelector('#merchant-settings')
const merchantWorkspaceContent=document.querySelector('#merchant-settings-content')
let merchantSelected=null,merchantRequest=0
async function loadMerchantTokenList(account,host){
 const route='accounts/'+account.id+'/tokens'
 const renderTokens=({tokens,limit,token})=>{
  host.innerHTML='<h3>Tokens da API</h3><p>'+tokens.length+' de '+limit+' credenciais de produção ativas.</p>'+
   (token?'<label>Novo token · copie agora<input readonly autocomplete="off" spellcheck="false" value="'+escaped(token)+'"></label><button type="button" data-copy-new-token>Copiar token</button>':'')+
   (tokens.length?'<ul>'+tokens.map(item=>'<li><code>•••• '+escaped(item.suffix)+'</code> · '+formatDate(item.created_at)+' · ID '+escaped(item.id)+'</li>').join('')+'</ul>':'<p>Nenhum token ativo.</p>')+
   (tokens.length<limit?'<button type="button" class="primary" data-issue-merchant-token>Gerar token para este seller</button>':'')+
   '<p role="status"></p>'
  host.querySelector('[data-copy-new-token]')?.addEventListener('click',async()=>{
   const status=host.querySelector('[role=status]')
   try{await navigator.clipboard.writeText(token);status.textContent='Token copiado.'}
   catch{status.textContent='Selecione e copie o token no campo acima.'}
  })
  const issue=host.querySelector('[data-issue-merchant-token]')
  issue?.addEventListener('click',async()=>{
   if(issue.disabled)return
   issue.disabled=true
   const status=host.querySelector('[role=status]')
   status.textContent='Gerando token…'
   try{
    const result=await api(route,{action:'create'})
    if(host.isConnected&&!merchantWorkspace.hidden&&merchantSelected?.id===account.id)renderTokens(result)
    auditLoaded=false
   }catch(error){
    status.textContent=error.message==='TOKEN_LIMIT_REACHED'?'Este seller já tem 10 tokens ativos.':'Não foi possível gerar o token. Atualize a conta e tente novamente.'
   }finally{issue.disabled=false}
  })
 }
 try{const result=await api(route);if(host.isConnected&&!merchantWorkspace.hidden)renderTokens(result)}
 catch{host.textContent='Não foi possível consultar as credenciais.'}
}
async function loadMerchantPixKeys(account,host){
 try{
  const {keys}=await api('accounts/'+account.id+'/pix-keys')
  if(!host.isConnected)return
  host.innerHTML='<div class="ledger-head"><h3>Chaves Pix cadastradas</h3><button type="button" data-refresh-pix-keys>Atualizar</button></div>'+
   '<p>'+keys.length+' chave(s) de saque vinculadas à conta.</p>'+
   (keys.length?'<div class="table-scroll"><table><thead><tr><th>Apelido</th><th>Tipo</th><th>Chave Pix</th><th>Preferência</th></tr></thead><tbody>'+
    keys.map(key=>'<tr><td>'+escaped(key.label)+'</td><td>'+escaped(key.type)+'</td><td class="pix-admin-key">'+escaped(key.value)+'</td><td>'+(key.primary?badge('Principal'):'—')+'</td></tr>').join('')+'</tbody></table></div>':
   '<p>Nenhuma chave sincronizada. Cadastros antigos são importados quando o seller acessa o painel.</p>')
 }catch{host.innerHTML='<h3>Chaves Pix cadastradas</h3><p role="alert">Não foi possível consultar as chaves.</p><button type="button" data-refresh-pix-keys>Tentar novamente</button>'}
 host.querySelector('[data-refresh-pix-keys]')?.addEventListener('click',()=>{
  host.textContent='Consultando chaves Pix…'
  loadMerchantPixKeys(account,host)
 })
}
function showMerchantEditor(settings,account){
 merchantWorkspaceContent.innerHTML='<form class="merchant-console-section" data-merchant-editor data-merchant-panel="settings" tabindex="-1"><h3>Configuração Pix</h3><div class="merchant-rule-grid">'+
 '<label>Taxa por Pix (%)<input name="rate" inputmode="decimal" value="'+escaped(String(settings.rate_bps/100).replace('.',','))+'" required><small>Mínimo de 7%. Vale para novas cobranças.</small></label>'+
 '<label>Geração de Pix<select name="enabled"><option value="true">Habilitada</option><option value="false" '+(!settings.pix_enabled?'selected':'')+'>Pausada</option></select><small>Afeta painel e API deste seller.</small></label>'+
 '<label>Limite por cobrança (R$)<input name="max" inputmode="decimal" value="'+(settings.max_cents===null?'':escaped((settings.max_cents/100).toFixed(2).replace('.',',')))+'" placeholder="Sem limite individual"><small>Em branco, vale o limite do gateway e da adquirente.</small></label></div>'+
 '<label>Nota interna<textarea name="note" rows="3" maxlength="600" placeholder="Visível apenas para o admin">'+escaped(settings.note)+'</textarea></label>'+
 '<p role="status" data-merchant-message></p><div class="actions"><button type="button" data-merchant-default>Preencher padrão de 17%</button><button class="primary">Salvar alterações</button></div></form>'
 const routePanel=document.createElement('section')
 routePanel.className='card merchant-console-section seller-route-panel'
 routePanel.dataset.merchantPanel='settings'
 routePanel.innerHTML='<h3>Rota de processamento Pix</h3><p>Escolha a adquirente das novas cobranças. Rotas não ativadas ficam planejadas até a habilitação.</p><div class="seller-route-current">'+sellerRouteLabel(account.payment_route)+'</div>'+routeChoice(account.payment_route,account.id)
 merchantWorkspaceContent.append(routePanel)
 const countPanel=document.createElement('section')
 countPanel.className='card merchant-console-section seller-route-panel'
 countPanel.dataset.merchantPanel='settings'
 countPanel.dataset.frAdmin=account.id
 countPanel.innerHTML='<h3>Roteamento Pix por quantidade · Fuego</h3><p>Distribuição de cobranças futuras entre duas contas do mesmo titular. A regra exige aprovação KYC e autorização explícita das duas contas.</p><div data-fr-admin-content>Consultando…</div>'
 merchantWorkspaceContent.append(countPanel)
 void frAdminLoad(countPanel)

 const pixKeyList=document.createElement('section')
 pixKeyList.className='card merchant-console-section'
 pixKeyList.dataset.merchantPanel='settings'
 pixKeyList.textContent='Consultando chaves Pix…'
 merchantWorkspaceContent.append(pixKeyList)
 pixKeyList.dataset.deferred='true'
 const tokenList=document.createElement('section')
 tokenList.className='card merchant-console-section'
 tokenList.dataset.merchantPanel='tokens'
 tokenList.tabIndex=-1
 tokenList.textContent='Consultando tokens da API…'
 merchantWorkspaceContent.append(tokenList)
 tokenList.dataset.deferred='true'
}
const merchantPreviewDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
let merchantPreviewData=null
function merchantPreviewChart(days){
 const chart=merchantWorkspaceContent.querySelector('[data-preview-chart]')
 if(!chart||!merchantPreviewData)return
 const today=Date.parse(merchantPreviewDay.format(new Date())+'T00:00:00Z')
 const series=Array.from({length:days},(_,i)=>{
  const date=new Date(today-(days-1-i)*86400000).toISOString().slice(0,10)
  return {date,incoming:merchantPreviewData.financials.days[date]??0,outgoing:0}
 })
 const total=series.reduce((sum,row)=>sum+row.incoming,0)
 chart.innerHTML='<p class="preview-chart-total"><strong>'+adminFinanceMoney(total)+'</strong> <span>confirmados em '+days+' dias</span></p>'+
  (total?flowChart(series,'merchant-preview-gradient',false):'<p class="preview-empty">Nenhum pagamento confirmado neste período.</p>')
 chart.querySelector('svg')?.setAttribute('aria-label','Recebimentos Pix confirmados por dia')
 merchantWorkspaceContent.querySelectorAll('[data-preview-days]').forEach(button=>{
  button.setAttribute('aria-pressed',String(Number(button.dataset.previewDays)===days))
 })
}
async function openMerchantPreview(id,panel='overview'){
 const account=merchants.find(row=>row.id===id)
 if(!account)return
 const version=++merchantRequest
 merchantSelected=account
 merchantPreviewData=null
 merchantWorkspace.querySelector('#merchant-settings-mode').textContent='Visualização da conta'
 merchantWorkspace.querySelector('#merchant-settings-title').textContent=account.name
 merchantWorkspaceContent.innerHTML='<p role="status">Carregando conta…</p>'
 merchantWorkspace.classList.remove('merchant-console')
 merchantWorkspace.classList.add('merchant-preview')
 showMerchantWorkspace(panel)
 try{
  const data=await api('accounts/'+id+'/finance')
  if(version!==merchantRequest||merchantWorkspace.hidden)return
  merchantPreviewData=data
  const f=data.financials
  const count=f.paid_count+f.pending_count
  const conversion=new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1}).format(count?f.paid_count/count:0)
  const metrics=[
   ['Saldo da conta',adminFinanceMoney(data.balance_cents??data.available_cents)],['Recebimentos brutos',adminFinanceMoney(f.paid_cents)],
   ['Valor líquido das vendas',adminFinanceMoney(f.net_cents)],['Taxas registradas',adminFinanceMoney(f.fee_cents)],
   ['Pix aprovados',f.paid_count],['Pix pendentes',f.pending_count],['Conversão',conversion],['Saques em andamento',data.withdrawal_counts.pending]
  ]
  merchantWorkspaceContent.innerHTML=
   '<section class="preview-cluster"><h3>Resumo financeiro</h3><div class="gateway-metrics merchant-preview-metrics">'+
   metrics.map(([label,value],i)=>'<div><small>'+adminIcon(['treasury','charges','transactions','billing','check','pending','reports','payouts'][i])+' '+label+'</small><strong>'+escaped(value)+'</strong></div>').join('')+
   '</div><p class="preview-footnote">Totais desde o início da conta. Conversão = aprovados ÷ (aprovados + pendentes em aberto).</p></section>'+
   '<section class="preview-cluster store-links"><h3>Segurança e integrações</h3><div class="actions">'+networkButton(account)+'<button data-connections="'+escaped(account.id)+'">'+adminIcon('pixup')+' Integrações e entregas</button></div></section>'+
   '<section class="preview-cluster"><div class="preview-chart-head"><div><h3>Recebimentos Pix</h3><p>Valor bruto pela data de confirmação.</p></div>'+
   '<div class="period-control" aria-label="Período do gráfico">'+[7,30,90].map(days=>'<button type="button" data-preview-days="'+days+'" aria-pressed="false">'+days+' dias</button>').join('')+'</div></div>'+
   '<div data-preview-chart aria-live="polite"></div></section>'+
   '<details class="preview-cluster" open><summary>Cobranças recentes</summary>'+recentOverview(data.sales.map(row=>({
    id:row.id,reference:row.description,type:'cashin',status:row.status==='paid'?'confirmed':row.status,amount:row.amount_cents/100,created_at:row.created_at
   })))+'</details>'+
   '<details class="preview-cluster"><summary>Saques recentes · '+data.withdrawal_counts.confirmed+' confirmados · '+(data.withdrawal_counts.manual_approved??0)+' aprovados manualmente</summary>'+merchantWithdrawalHistory(data.withdrawals)+'</details>'+
   '<details class="preview-cluster"><summary>Ajustes administrativos</summary><p>Total de ajustes '+adminFinanceMoney(data.adjustment_cents)+'</p>'+
   (data.history.length?'<ul>'+data.history.map(row=>'<li>'+formatDate(row.created_at)+' · '+escaped(row.kind==='internal_transfer'?'Transferência enviada '+adminFinanceMoney(row.amount_cents):row.kind==='manual_deposit'?'Depósito manual '+adminFinanceMoney(row.delta_cents):row.kind==='adjustment'?adminFinanceMoney(row.delta_cents):'Marcação de venda')+' · '+escaped(row.reason)+'</li>').join('')+'</ul>':'<p>Nenhum ajuste registrado.</p>')+'</details>'
  const overviewPanel=document.createElement('div')
  overviewPanel.dataset.merchantPanel='overview'
  overviewPanel.append(...merchantWorkspaceContent.childNodes)
  merchantWorkspaceContent.append(overviewPanel)
  merchantWorkspaceContent.insertAdjacentHTML('beforeend',renderMerchantSplit(data))
  showMerchantPanel(merchantPanel)
  merchantPreviewChart(30)
 }catch{
  if(version===merchantRequest&&!merchantWorkspace.hidden)merchantWorkspaceContent.innerHTML='<p class="error" role="alert">Não foi possível carregar a conta deste seller.</p>'
 }
}
async function openMerchantSettings(id,panel='settings'){
 merchantWorkspace.classList.remove('merchant-preview')
 merchantWorkspace.classList.add('merchant-console')
 merchantWorkspace.querySelector('#merchant-settings-mode').textContent='Gestão do seller'
 const account=merchants.find(row=>row.id===id)
 if(!account)return
 const version=++merchantRequest
 merchantSelected=account
 merchantWorkspace.querySelector('#merchant-settings-title').textContent=account.name
 merchantWorkspaceContent.innerHTML='<p role="status">Carregando configurações…</p>'
 showMerchantWorkspace(panel)
 try{
  const [result,route]=await Promise.all([api('accounts/'+id+'/settings'),api('accounts/'+id+'/payment-route').catch(()=>null)])
  account.payment_route=route
  if(version===merchantRequest&&!merchantWorkspace.hidden){
   showMerchantEditor(result.settings,account)
   showMerchantPanel(panel)
  }
 }catch{
  if(version===merchantRequest&&!merchantWorkspace.hidden)merchantWorkspaceContent.innerHTML='<p class="error" role="alert">Não foi possível carregar as configurações deste seller.</p>'
 }
}
function adminDecimal(value,places){
 const normalized=String(value).trim().replace(',','.')
 return new RegExp('^\\d+(?:\\.\\d{1,'+places+'})?$').test(normalized)?Number(normalized):NaN
}
let merchantPanel='overview'
function renderMerchantSplit(data){
 const rows=data.sales.flatMap(sale=>(sale.split??[]).map(item=>({
  recipient:item.email??item.username, amount:item.amount_cents, status:sale.status, date:sale.created_at
 })))
 const received=data.financials.split_received_cents
 return '<section class="card merchant-console-section" data-merchant-panel="split"><h3>Split de pagamentos</h3>'+
  '<p>Os destinatários são informados na criação de cada cobrança. Consulte os repasses nesta conta.</p>'+
  '<div class="gateway-metrics"><div><small>Split recebido</small><strong>'+(received==null?'—':adminFinanceMoney(received))+'</strong></div></div>'+
  '<h3>Repasses em cobranças recentes</h3>'+
  (rows.length?'<ul class="merchant-split-list">'+rows.map(row=>'<li><div><strong>'+escaped(row.recipient)+'</strong><small>'+formatDate(row.date)+'</small></div><div><strong>'+adminFinanceMoney(row.amount)+'</strong><small>'+escaped(gatewayLabels[row.status]??row.status)+'</small></div></li>').join('')+'</ul>':'<p>Nenhum repasse nas cobranças recentes.</p>')+
  '<a href="/api-documentacao.html">Consultar documentação da API</a></section>'
}
function showMerchantPanel(panel){
 merchantPanel=panel
 if(panel==='finance'&&merchantSelected&&merchantWorkspaceContent.querySelector('[data-merchant-editor]')&&!merchantWorkspaceContent.querySelector('[data-merchant-finance]'))loadMerchantFinance(merchantSelected,merchantRequest)
 merchantWorkspace.querySelectorAll('[data-merchant-tab]').forEach(button=>{
  if(button.dataset.merchantTab===panel)button.setAttribute('aria-current','true')
  else button.removeAttribute('aria-current')
 })
 merchantWorkspaceContent.querySelectorAll('[data-merchant-panel]').forEach(target=>{
  target.hidden=target.dataset.merchantPanel!==panel
  if(!target.hidden&&target.dataset.deferred&&merchantSelected){
   delete target.dataset.deferred
   if(panel==='tokens')loadMerchantTokenList(merchantSelected,target)
   if(panel==='settings')loadMerchantPixKeys(merchantSelected,target)
  }
 })
}
function showMerchantWorkspace(panel){
 const account=merchantSelected
 merchantWorkspace.querySelector('#store-monogram').textContent=initials(account.name)
 merchantWorkspace.querySelector('#store-email').textContent=account.email
 merchantWorkspace.querySelector('#store-flags').innerHTML=badge(account.suspended?'Conta suspensa':'Conta ativa',account.suspended)+badge(account.documents?(account.documents.status==='approved'?'Documentos aprovados':'Documentos recebidos'):'Documentos pendentes',!account.documents)+badge(account.token_active?'Token ativo':'Sem token',!account.token_active)

 const notify=merchantWorkspace.querySelector('#merchant-notice-open')
 notify.dataset.bulletin=account.id
 notify.dataset.bulletinName=account.name
 merchantWorkspace.hidden=false
 dashboard()
 showMerchantPanel(panel)
 mount.querySelector('.layout>main')?.scrollTo(0,0)
 window.scrollTo(0,0)
 merchantWorkspace.querySelector('h1').focus({preventScroll:true})
}
function leaveMerchantWorkspace(){
 merchantRequest++
 merchantSelected=null
 merchantPreviewData=null
 merchantWorkspace.hidden=true
 merchantWorkspaceContent.replaceChildren()
 merchantWorkspace.remove()
}
document.querySelector('#merchant-settings-close').addEventListener('click',()=>{
 leaveMerchantWorkspace()
 navigateAdmin('accounts',false)
})
merchantWorkspace.addEventListener('click',event=>{
 const tab=event.target.closest('[data-merchant-tab]')
 if(tab&&merchantSelected){
  const panel=tab.dataset.merchantTab
  if(panel===merchantPanel)return
  if(panel==='overview'||panel==='split'){
   if(merchantPreviewData&&merchantWorkspaceContent.querySelector('[data-merchant-panel="'+panel+'"]'))showMerchantPanel(panel)
   else openMerchantPreview(merchantSelected.id,panel)
   return
  }
  if(!merchantWorkspaceContent.querySelector('[data-merchant-editor]'))openMerchantSettings(merchantSelected.id,panel)
  else showMerchantPanel(panel)
  return
 }
 const period=event.target.closest('[data-preview-days]')
 if(period)merchantPreviewChart(Number(period.dataset.previewDays))
 if(event.target.closest('[data-merchant-default]')){
  const form=merchantWorkspace.querySelector('form')
  form.elements.rate.value='17'
  form.elements.rate.focus()
 }
})
merchantWorkspace.addEventListener('submit',async event=>{
 const form=event.target
 if(!form.hasAttribute('data-merchant-editor')||!merchantSelected)return
 event.preventDefault()
 const data=Object.fromEntries(new FormData(form))
 const message=form.querySelector('[data-merchant-message]')
 const rate=adminDecimal(data.rate,2),max=data.max.trim()?adminDecimal(data.max,2):null
 if(!Number.isFinite(rate)||rate<7||rate>100){message.textContent='A taxa precisa ficar entre 7% e 100%.';return}
 if(max!==null&&(!Number.isFinite(max)||max<.01||max>1000000)){message.textContent='Informe um limite válido ou deixe o campo em branco.';return}
 const submit=form.querySelector('.primary')
 if(submit.disabled)return
 const account=merchantSelected
 const version=merchantRequest
 submit.disabled=true;message.textContent='Salvando…'
 try{
  const result=await api('accounts/'+account.id+'/settings',{rate_bps:Math.round(rate*100),pix_enabled:data.enabled==='true',max_cents:max===null?null:Math.round(max*100),note:data.note})
  auditLoaded=false
  if(version===merchantRequest&&!merchantWorkspace.hidden){
   showMerchantEditor(result.settings,account)
   showMerchantPanel(merchantPanel)
   merchantWorkspace.querySelector('[data-merchant-message]').textContent='Configurações salvas.'
   merchantWorkspace.querySelector('.primary').focus({preventScroll:true})
  }
 }catch{message.textContent='Não foi possível salvar as configurações.'}
 finally{submit.disabled=false}
})

const financeStatusLabels={paid:'Paga',pending:'Pendente',clear:'Removida',creating:'Em criação',failed:'Falhou',cancelled:'Cancelada'}
const adminFinanceMoney=cents=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100)
function adminPixDestination(row){
 return (row.destination??'—')+(row.destination_complete===false?' · Chave completa indisponível':'')
}
function merchantWithdrawalHistory(rows){
 const status={manual_approved:'Aprovado manualmente · sem envio',awaiting_approval:'Aguardando aprovação',rejected:'Recusado',submitting:'Envio iniciado',checking:'Em conferência',pending:'Pendente',confirmed:'Pago',failed:'Falhou'}
 if(!rows.length)return '<p>Nenhum saque registrado.</p>'
 return rows.map(row=>{
  const details=[row.diagnostic?.provider_code??row.provider_error,row.diagnostic?.provider_status?'HTTP '+row.diagnostic.provider_status:null,
   row.diagnostic?.provider_stage==='oauth'?'Autenticação':row.diagnostic?.provider_stage==='resource'?'Envio da transferência':null,
   row.diagnostic?.request_id?'Requisição '+row.diagnostic.request_id:null].filter(Boolean)
  const check=row.reconcile_diagnostic?.provider_code
  return '<details><summary>'+escaped(status[row.status]??row.status)+' · '+adminFinanceMoney(row.amount_cents)+' · '+formatDate(row.created_at)+'</summary>'+
   '<p>Destino Pix · '+escaped(adminPixDestination(row))+'</p><p>Protocolo <code>'+escaped(row.id)+'</code></p><p>Referência Pixup <code>'+escaped(row.external_id)+'</code></p>'+
   (row.provider_id?'<p>Transação Pixup <code>'+escaped(row.provider_id)+'</code></p>':'<p>Sem ID de transação da Pixup registrado.</p>')+
   (details.length?'<p>Resposta do envio · '+escaped(details.join(' · '))+'</p>':'')+
   (check?'<p>Consulta · '+escaped(check==='NOT_FOUND_IN_PROVIDER_LEDGER'?'Ainda sem correspondência no extrato da Pixup':check)+'</p>':'')+
   (row.last_checked?'<p>Última consulta · '+formatDate(row.last_checked)+'</p>':'')+'</details>'
 }).join('')
}
function adjustmentHistory(data){return (data.history.length?'<ul>'+data.history.map(row=>'<li>'+formatDate(row.created_at)+' · '+(row.kind==='internal_transfer'?'Transferência enviada '+adminFinanceMoney(row.amount_cents):row.kind==='manual_deposit'?'Depósito manual '+adminFinanceMoney(row.delta_cents):row.kind==='adjustment'?adminFinanceMoney(row.delta_cents):'Venda '+escaped(row.sale_id)+' · '+financeStatusLabels[row.status])+' · '+escaped(row.reason)+'</li>').join('')+'</ul>':'<p>Nenhum ajuste registrado.</p>')}
async function loadMerchantFinance(account,version,cursor=''){
 let block=merchantWorkspaceContent.querySelector('[data-merchant-finance]')
 if(!block){
  block=document.createElement('section')
  block.className='card merchant-console-section'
  block.dataset.merchantPanel='finance'
  block.tabIndex=-1
  block.setAttribute('data-merchant-finance','')
  merchantWorkspaceContent.append(block)
  block.hidden=merchantPanel!=='finance'
 }
 block.textContent='Carregando saldo e vendas…'
 try{
  const data=await api('accounts/'+account.id+'/finance'+(cursor?'?cursor='+encodeURIComponent(cursor):''))
  if(version!==merchantRequest||!block.isConnected)return
  const options=data.sales.map(row=>'<option value="'+escaped(row.id)+'">'+escaped(row.description)+' · '+adminFinanceMoney(row.amount_cents)+' · Pix '+(financeStatusLabels[row.status]??'—')+(row.review&&row.review!=='clear'?' · Manual: '+financeStatusLabels[row.review]:'')+'</option>').join('')
  const reason='<label>Motivo<input name="reason" maxlength="300" required></label>'
  const f=data.financials
  block.dataset.balance=data.balance_cents??data.available_cents
  block.dataset.revision=data.revision??''
  block.innerHTML='<h3>Financeiro da conta</h3><div class="gateway-metrics merchant-console-metrics">'+
   [['Saldo da conta',adminFinanceMoney(data.balance_cents??data.available_cents)],['Pix aprovados',f.paid_count],['Pix pendentes',f.pending_count],['Saques em andamento',data.withdrawal_counts.pending]].map(([label,value])=>'<div><small>'+label+'</small><strong>'+value+'</strong></div>').join('')+'</div>'+
   '<div class="wallet-buttons"><button class="primary" data-wallet="'+account.id+'">Ajustar saldo</button><button data-wallet="'+account.id+'" data-deposit>Depósito manual</button></div>'+
   '<section class="finance-part"><h3>Saques solicitados na Fuego</h3><p>Confira o resultado do envio e consulte a referência da adquirente.</p>'+
   '<button type="button" data-finance-page="'+escaped(cursor)+'">Atualizar diagnóstico</button>'+merchantWithdrawalHistory(data.withdrawals)+
   '</section><section class="finance-part"><h3>Status manual da venda</h3><p>Libere um adiantamento da comissão líquida ou aplique bloqueio administrativo. O status real do Pix permanece inalterado.</p>'+
   (options?'<form data-finance-edit="sale_review"><label>Vendas recentes<select name="sale_id">'+options+'</select></label>'+
   '<label>Status<select name="status"><option value="pending">Bloquear comissão</option><option value="paid">Liberar crédito manual</option><option value="clear">Seguir status real do Pix</option></select></label>'+reason+
   '<label><input type="checkbox" name="financial_effect" required> Confirmo o efeito financeiro sem alterar o status real do Pix.</label><p class="error" role="alert"></p><button class="primary">Aplicar revisão financeira</button></form>':'<p>Nenhuma venda encontrada.</p>')+
   '<div class="actions">'+(cursor?'<button type="button" data-finance-page="">Vendas recentes</button>':'')+
   (data.next_cursor?'<button type="button" data-finance-page="'+escaped(data.next_cursor)+'">Vendas anteriores</button>':'')+'</div>'+
   '</section><section class="finance-part"><h3>Histórico de ajustes e marcações</h3>'+
   '<div data-adjustment-log>'+adjustmentHistory(data)+'</div></section>'
 }catch{if(block.isConnected)block.textContent='Não foi possível consultar o financeiro deste seller.'}
}
merchantWorkspace.addEventListener('click',event=>{
 const button=event.target.closest('[data-finance-page]')
 if(button&&merchantSelected)loadMerchantFinance(merchantSelected,merchantRequest,button.dataset.financePage)
})
merchantWorkspace.addEventListener('submit',async event=>{
 const form=event.target
 const action=form.dataset.financeEdit
 if(!action||!merchantSelected)return
 event.preventDefault()
 const submit=form.querySelector('button')
 if(submit.disabled||form.closest('[aria-busy=true]'))return
 const message=form.querySelector('[role=alert]')
 const fields=Object.fromEntries(new FormData(form))
 const request={action,reason:fields.reason}
 if(action!=='sale_review')return
 request.sale_id=fields.sale_id
 request.status=fields.status
 request.financial_effect=fields.financial_effect==='on'
 const signature=JSON.stringify(request)
 if(form.dataset.signature!==signature){
  form.dataset.signature=signature
  form.dataset.operation=crypto.randomUUID()
 }
 const account=merchantSelected,version=merchantRequest
 const block=form.closest('[data-merchant-finance]')
 if(!block||block.getAttribute('aria-busy')==='true')return
 const controls=[...block.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')]
 block.setAttribute('aria-busy','true')
 controls.forEach(el=>el.disabled=true)
 const label=submit.textContent
 submit.textContent='Salvando…'
 message.textContent='Aguardando confirmação…'
 message.style.color='#675d55'
 try{
  await api('accounts/'+account.id+'/finance',{...request,operation_id:form.dataset.operation})
  auditLoaded=false
  if(version===merchantRequest)await loadMerchantFinance(account,version)
 }catch(error){
  message.style.color='#a4253f'
  message.textContent='Não foi possível confirmar a marcação. Confira o histórico.'
 }finally{
  block.removeAttribute('aria-busy')
  controls.forEach(el=>el.disabled=false)
  submit.textContent=label
 }
})

const gateway={type:'charges',status:'pending',pages:[''],data:null,loading:false,error:'',version:0}
const gatewayLabels={manual_approved:'Aprovado manualmente · sem envio',awaiting_approval:'Aguardando aprovação',rejected:'Recusado',pending:'Pendente',creating:'Criação em conferência',submitting:'Envio iniciado',checking:'Em conferência',
 paid:'Pago',confirmed:'Confirmado',failed:'Falhou',expired:'Expirado',cancelled:'Cancelado',refunded:'Devolvido'}
function gatewayView(){
 const {data,loading,error,type,status,pages}=gateway
 const metrics=data?[['Pendentes',data.counts.pending],['Em conferência',data.counts.review],
  [type==='withdrawals'?'Confirmadas pela adquirente':'Confirmadas',data.counts.confirmed],...(type==='withdrawals'?[['Aprovados manualmente',data.counts.manual_approved??0]]:[]),['Encerradas',data.counts.closed],['Valor em aberto',adminFinanceMoney(data.pending_cents)]]:[]
 const items=data?.items??[]
 return '<div class="page-header"><div><h1>Fila operacional</h1><p>Operações registradas na Fuego, por seller e protocolo.</p></div><button id="gateway-refresh" data-gateway-action="refresh">Atualizar</button></div>'+
 '<div class="admin-section-tabs" aria-label="Tipo de operação">'+[['charges','Cobranças'],['withdrawals','Saques']].map(([key,label])=>'<button type="button" data-gateway-tab="'+key+'" aria-pressed="'+(type===key)+'">'+label+'</button>').join('')+'</div>'+
 '<section class="card data-card"><div class="table-toolbar"><div><h2>Operações do gateway</h2><p>Os totais correspondem aos registros consultados nesta página.</p></div>'+
 '<div class="merchant-filters"><label>Operação<select id="gateway-type" data-gateway-filter="type"><option value="charges" '+(type==='charges'?'selected':'')+'>Cobranças Pix</option><option value="withdrawals" '+(type==='withdrawals'?'selected':'')+'>Saques Pix</option></select></label>'+
 '<label>Status<select id="gateway-status" data-gateway-filter="status"><option value="pending" '+(status==='pending'?'selected':'')+'>Em aberto</option><option value="all" '+(status==='all'?'selected':'')+'>Todos os status</option></select></label></div></div>'+
 '<div class="gateway-metrics">'+metrics.map(([label,value])=>'<div><small>'+label+'</small><strong>'+value+'</strong></div>').join('')+'</div>'+
 '<p class="gateway-message" role="status">'+escaped(error||(loading?'Consultando operações…':items.length?'Página '+pages.length:data?'Nenhuma operação com este filtro nesta página.':''))+'</p>'+
 (items.length?'<div class="table-scroll"><table class="admin-mobile-table"><thead><tr><th>Seller</th><th>Referência ou protocolo</th><th>Data</th><th>Status</th><th>Destino</th><th>Valor</th><th>Ações</th></tr></thead><tbody>'+
  items.map(row=>'<tr><td>'+escaped(row.merchant_name??row.merchant)+(type==='charges'&&row.payment_route?'<small class="route-inline">'+escaped(routeLabel(row.payment_route))+'</small>':'')+'</td><td class="reference"><strong>'+escaped(row.reference??row.id)+'</strong>'+(row.reference?'<small>'+escaped(row.id)+'</small>':'')+'</td><td>'+formatDate(row.created_at)+'</td><td>'+badge(escaped(gatewayLabels[row.status]??row.status),!['paid','confirmed','manual_approved'].includes(row.status))+'</td><td>'+escaped(type==='withdrawals'?adminPixDestination(row):(row.merchant_email??'—'))+'</td><td>'+adminFinanceMoney(row.amount_cents)+'</td><td><button type="button" data-gateway-detail="'+escaped(row.merchant+'/'+row.id)+'">Detalhes</button>'+(row.status==='awaiting_approval'?'<div class="actions"><button class="primary" data-review-saque="approve" data-payout-id="'+escaped(row.merchant+'/'+row.id)+'">Revisar saque</button><button data-review-saque="reject" data-payout-id="'+escaped(row.merchant+'/'+row.id)+'">Recusar</button></div>':'')+'</td></tr>').join('')+'</tbody></table></div>':'')+
 '<div class="table-footer actions">'+(pages.length>1?'<button data-gateway-action="previous">Página anterior</button>':'')+
 (data?.next_cursor?'<button data-gateway-action="next">Próxima página</button>':'')+'</div></section>'
}
async function loadGatewayOperations(reset=false){
 const version=++gateway.version
 gateway.loading=true
 gateway.error=''
 if(reset){gateway.data=null;dashboard()}
 const params=new URLSearchParams({type:gateway.type,status:gateway.status})
 const cursor=gateway.pages.at(-1)
 if(cursor)params.set('cursor',cursor)
 try{
  const data=await api('gateway-operations?'+params)
  if(version!==gateway.version)return
  gateway.data=data
  markUpdated('pending')
 }catch{
  if(version!==gateway.version)return
  gateway.error='Não foi possível atualizar as operações.'
  markUpdateError('pending')
 }finally{
  if(version===gateway.version){
   gateway.loading=false
   if(section==='pending')dashboard()
  }
 }
}
mount.addEventListener('change',event=>{
 const key=event.target.dataset.gatewayFilter
 if(!key)return
 gateway[key]=event.target.value
 gateway.pages=['']
 loadGatewayOperations(true)
})
mount.addEventListener('click',event=>{
 const tab=event.target.closest('[data-gateway-tab]')
 if(tab){
  if(gateway.type===tab.dataset.gatewayTab)return
  gateway.type=tab.dataset.gatewayTab
  gateway.pages=['']
  loadGatewayOperations(true)
  return
 }
 const detail=event.target.closest('[data-gateway-detail]')
 if(detail){
  const row=gateway.data?.items.find(item=>item.merchant+'/'+item.id===detail.dataset.gatewayDetail)
  if(!row)return
  const cashout=gateway.type==='withdrawals'
  const money=value=>value==null?'—':adminFinanceMoney(value)
  showAdminDetail(cashout?'Detalhes do saque Pix':'Detalhes da cobrança Pix',money(row.amount_cents),[
   ['Seller',row.merchant_name],['Conta Fuego',row.merchant_email??row.merchant],
   ['Destino Pix',adminPixDestination(row)],['Tipo de chave',row.destination_type],
   ['Situação',gatewayLabels[row.status]??row.status],['Descrição',row.description],
   ['Referência',row.reference],['Protocolo',row.id],['ID na Pixup',row.provider_id],['Referência externa',row.external_id],
   ['Taxa Fuego',money(row.fee_cents)],[cashout?'Valor líquido do saque':'Valor líquido do seller',money(row.net_cents)],
   ...(cashout&&row.status==='manual_approved'?[['Execução','Aprovação administrativa sem transferência Pix.']]:[]),
   ['Criada em',formatDate(row.created_at)],['Revisada em',row.reviewed_at?formatDate(row.reviewed_at):null],
   ['Confirmada em',row.confirmed_at?formatDate(row.confirmed_at):null],
   ...(row.split??[]).map(item=>['Split',(item.email??item.username)+' · '+money(item.amount_cents)])
  ],cashout?null:{merchant:row.merchant,sale:row.id})
  return
 }
 const review=event.target.closest('[data-review-saque]')
 if(review){
  const row=gateway.data?.items.find(item=>item.merchant+'/'+item.id===review.dataset.payoutId)
  if(!row)return
  const decision=review.dataset.reviewSaque
  confirmAction(decision==='approve'?'Aprovar saque Pix?':'Recusar saque Pix?',
   [['Seller',row.merchant_name??row.merchant],['Protocolo',row.id],['Valor solicitado',adminFinanceMoney(row.amount_cents)],
    ['Taxa',adminFinanceMoney(row.fee_cents)],['Valor líquido',adminFinanceMoney(row.net_cents)],['Destino Pix',adminPixDestination(row)]],async()=>{
    const choice=modal.querySelector('input[name="withdrawal-approval-mode"]:checked')
    if(decision==='approve'&&!choice)throw Error('APPROVAL_MODE_REQUIRED')
    const result=await api('withdrawal-review',{merchant:row.merchant,id:row.id,decision,...(choice&&decision==='approve'?{mode:choice.value}:{})})
    // Remove the approved request immediately after the server confirms the record.
    if(result.status==='manual_approved'&&gateway.type==='withdrawals'&&gateway.data?.items.some(item=>item.id===row.id&&item.merchant===row.merchant&&item.status==='awaiting_approval')){
     if(gateway.status==='pending')gateway.data.items=gateway.data.items.filter(item=>item.id!==row.id||item.merchant!==row.merchant)
     else gateway.data.items=gateway.data.items.map(item=>item.id===row.id&&item.merchant===row.merchant?{...item,...result}:item)
     gateway.data.counts.pending=Math.max(0,gateway.data.counts.pending-1)
     gateway.data.counts.manual_approved=(gateway.data.counts.manual_approved??0)+1
     gateway.data.pending_cents=Math.max(0,gateway.data.pending_cents-row.amount_cents)
     dashboard()
    }
    await loadGatewayOperations()
    if(result.status==='failed')throw Error('PIXUP_REJECTED')
   },{withdrawal:true,button:decision==='approve'?'Selecione a aprovação':'Recusar saque',danger:decision==='reject'})
  if(decision==='approve'){
   const submit=document.querySelector('#confirm')
   submit.disabled=true
   const modes=document.createElement('fieldset')
   modes.className='withdrawal-approval-options'
   modes.innerHTML='<legend>Tipo de aprovação</legend><label class="withdrawal-approval-option"><input type="radio" name="withdrawal-approval-mode" value="manual"><span><strong>Aprovação manual</strong><small>Registra como aprovado e retira da fila. Não envia Pix à adquirente.</small></span></label><label class="withdrawal-approval-option"><input type="radio" name="withdrawal-approval-mode" value="automatic"><span><strong>Aprovação automática</strong><small>Envia este saque à adquirente. Aguarda a confirmação bancária.</small></span></label>'
   document.querySelector('#confirm-detail').append(modes)
   modes.addEventListener('change',()=>{const selected=modes.querySelector('input:checked');submit.disabled=!selected;submit.textContent=selected?.value==='manual'?'Aprovar manualmente':'Aprovar e enviar Pix'})
  }
  return
 }
 const action=event.target.closest('[data-gateway-action]')?.dataset.gatewayAction
 if(!action)return
 if(action==='next')gateway.pages.push(gateway.data.next_cursor)
 if(action==='previous')gateway.pages.pop()
 loadGatewayOperations(action!=='refresh')
})

const supportLabels={open:'Aberto',in_progress:'Em atendimento',waiting_customer:'Aguardando seller',resolved:'Resolvido'}
const supportLevels={normal:'Normal',high:'Alta',urgent:'Urgente'}
const supportTopics={pagamentos:'Pagamentos',saques:'Saques',integracao:'Integração',conta:'Conta',outro:'Outro'}
const supportQueue={status:'all',priority:'all',pages:[''],data:null,loading:false,error:'',version:0}
const supportDialog=document.querySelector('#support-thread')
const supportBody=document.querySelector('#support-thread-body')
let supportThreadVersion=0
const supportOptions=(labels,value)=>Object.entries(labels).map(([key,label])=>'<option value="'+key+'" '+(key===value?'selected':'')+'>'+label+'</option>').join('')
function supportDesk(){
 const {data,loading,error,status,priority,pages}=supportQueue
 const rows=data?.tickets??[]
 return '<div class="page-header"><div><h1>Tickets de suporte</h1><p>Atenda sellers, classifique prioridades e acompanhe o histórico.</p></div><button data-manual-refresh>Atualizar</button></div>'+
 '<section class="card data-card"><div class="table-toolbar"><div><h2>Fila de atendimento</h2><p>Indicadores da página consultada</p></div>'+
 '<div class="merchant-filters"><label>Status<select id="ticket-status" data-support-filter="status">'+supportOptions({all:'Todos',...supportLabels},status)+'</select></label>'+
 '<label>Prioridade<select id="ticket-priority" data-support-filter="priority">'+supportOptions({all:'Todas',...supportLevels},priority)+'</select></label></div></div>'+
 '<div class="gateway-metrics">'+Object.entries(supportLabels).map(([key,label])=>'<div><small>'+label+'</small><strong>'+(data?data.counts[key]:'—')+'</strong></div>').join('')+'</div>'+
 '<p role="status" class="gateway-message">'+escaped(error||(loading?'Consultando tickets…':rows.length?'Página '+pages.length:data?'Nenhum ticket encontrado nesta página.':''))+'</p>'+
 (rows.length?'<div class="table-scroll"><table><thead><tr><th>Assunto</th><th>Seller</th><th>Prioridade</th><th>Status</th><th>Atualização</th><th>Ação</th></tr></thead><tbody>'+
 rows.map(row=>'<tr><td class="reference"><strong>'+escaped(row.subject)+'</strong><small>'+supportTopics[row.category]+'</small></td><td>'+escaped(row.merchant_name??'Conta')+'</td><td>'+supportLevels[row.priority]+'</td><td>'+badge(supportLabels[row.status],row.status!=='resolved')+'</td><td>'+formatDate(row.updated_at)+'</td><td><button data-support-open="'+row.owner+'/'+row.id+'">Atender</button></td></tr>').join('')+'</tbody></table></div>':'')+
 '<div class="table-footer actions">'+(pages.length>1?'<button data-support-page="previous">Página anterior</button>':'')+
 (data?.next_cursor?'<button data-support-page="next">Próxima página</button>':'')+'</div></section>'
}
async function loadSupportQueue(reset=false){
 const version=++supportQueue.version
 supportQueue.loading=true;supportQueue.error=''
 if(reset){supportQueue.data=null;dashboard()}
 const query=new URLSearchParams({status:supportQueue.status,priority:supportQueue.priority})
 if(supportQueue.pages.at(-1))query.set('cursor',supportQueue.pages.at(-1))
 try{
  const result=await api('tickets?'+query)
  if(version!==supportQueue.version)return
  supportQueue.data=result
  markUpdated('tickets')
 }catch{
  if(version!==supportQueue.version)return
  supportQueue.error='Não foi possível consultar os tickets.'
  markUpdateError('tickets')
 }finally{
  if(version===supportQueue.version){
   supportQueue.loading=false
   if(section==='tickets')dashboard()
  }
 }
}
function showSupportThread(ticket,path){
 document.querySelector('#support-thread-title').textContent=ticket.subject
 supportBody.innerHTML='<p><code>'+escaped(ticket.id)+'</code> · '+supportTopics[ticket.category]+'</p>'+
 '<div class="support-messages">'+ticket.entries.map(entry=>{
  const label=entry.action==='manage'?'Alteração de status e prioridade':entry.internal?'Nota interna':entry.actor==='support'?'Suporte':'Seller'
  return '<article class="'+(entry.internal?'support-internal':'')+'"><strong>'+label+'</strong><small>'+formatDate(entry.created_at)+'</small><p>'+
   escaped(entry.action==='manage'?supportLabels[entry.status]+' · '+supportLevels[entry.priority]:entry.text)+'</p></article>'
 }).join('')+'</div>'+
 '<form data-support-update="manage" data-support-path="'+escaped(path)+'"><div class="merchant-rule-grid">'+
 '<label>Status<select name="status">'+supportOptions(supportLabels,ticket.status)+'</select></label>'+
 '<label>Prioridade<select name="priority">'+supportOptions(supportLevels,ticket.priority)+'</select></label></div>'+
 '<p class="error" role="alert"></p><button type="submit">Salvar status e prioridade</button></form>'+
 '<form data-support-update="reply" data-support-path="'+escaped(path)+'"><label>Tipo<select name="action"><option value="reply">Resposta ao seller</option><option value="note">Nota interna</option></select></label>'+
 '<label>Mensagem<textarea name="message" rows="3" required maxlength="3000"></textarea></label><p class="error" role="alert"></p><button class="primary">Enviar</button></form>'
}
document.querySelector('#support-thread-close').addEventListener('click',()=>supportDialog.close())
supportDialog.addEventListener('close',()=>{if(!supportDialog.open)supportThreadVersion++})
mount.addEventListener('change',event=>{
 const key=event.target.dataset.supportFilter
 if(!key)return
 supportQueue[key]=event.target.value
 supportQueue.pages=['']
 loadSupportQueue(true)
})
mount.addEventListener('click',async event=>{
 const control=event.target.closest('[data-support-open],[data-support-page]')
 if(!control)return
 if(control.dataset.supportPage){
  if(control.dataset.supportPage==='next'&&supportQueue.data?.next_cursor)supportQueue.pages.push(supportQueue.data.next_cursor)
  if(control.dataset.supportPage==='previous'&&supportQueue.pages.length>1)supportQueue.pages.pop()
  loadSupportQueue(true)
  return
 }
 const version=++supportThreadVersion
 const path=control.dataset.supportOpen
 document.querySelector('#support-thread-title').textContent='Ticket de suporte'
 supportBody.textContent='Carregando histórico…'
 if(!supportDialog.open)supportDialog.showModal()
 try{
  const ticket=await api('tickets/'+path)
  if(version===supportThreadVersion&&supportDialog.open)showSupportThread(ticket,path)
 }catch{if(version===supportThreadVersion&&supportDialog.open)supportBody.textContent='Não foi possível abrir este ticket.'}
})
supportDialog.addEventListener('submit',async event=>{
 const form=event.target
 if(!form.dataset.supportUpdate)return
 event.preventDefault()
 const button=form.querySelector('button')
 if(button.disabled)return
 const input=Object.fromEntries(new FormData(form))
 input.action??=form.dataset.supportUpdate
 const fingerprint=JSON.stringify(input)
 if(form.dataset.fingerprint!==fingerprint){form.dataset.operation=crypto.randomUUID();form.dataset.fingerprint=fingerprint}
 input.operation_id=form.dataset.operation
 button.disabled=true
 const version=supportThreadVersion
 try{
  const ticket=await api('tickets/'+form.dataset.supportPath,input)
  if(version===supportThreadVersion&&supportDialog.open)showSupportThread(ticket,form.dataset.supportPath)
  loadSupportQueue()
 }catch{
  form.querySelector('[role=alert]').textContent='Não foi possível confirmar a alteração. Tente novamente.'
 }finally{button.disabled=false}
})

const quickSearch=document.querySelector('#quick-search')
const adminAvatar=document.querySelector('#admin-avatar')
const navToggle=document.querySelector('#nav-toggle')
const searchDialog=document.querySelector('#section-search')
const searchInput=document.querySelector('#section-search-input')
const searchResults=document.querySelector('#section-search-results')
const allSections=nav.flatMap(([group,items])=>items.map(([key,label])=>({key,label,group})))
const lastRefresh={}
const failedRefresh=new Set()
let autoRefresh=true,polling=false,auditBusy=false
const pollDelay=5000,pollStarts={}
let lastMerchantPoll=0,lastBalancePoll=0,balanceFollowup,merchantDirectoryDirty=true
const providerPollDelay=30000
let lastProviderRefresh=0
const normalizedSearch=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
function setConsoleTools(visible){
 quickSearch.hidden=!visible
 adminAvatar.hidden=!visible
 navToggle.hidden=!visible
 if(visible)navToggle.setAttribute('aria-controls','admin-navigation')
}
function markUpdated(...sections){
 for(const key of sections){lastRefresh[key]=new Date();failedRefresh.delete(key)}
 updateStatus()
}
function markUpdateError(key){
 failedRefresh.add(key)
 updateStatus()
}
const liveTopics={routes:['pix','merchant'],orders:['pix'],splits:['pix'],adjustments:['wallet'],reconcile:['pix'],refunds:['pix'],
 overview:['pix','wallet','merchant','support'],accounts:['merchant','pix','wallet'],treasury:['pix','wallet'],
 pending:['pix','wallet'],transactions:['pix','wallet'],charges:['pix'],payouts:['wallet'],reports:['pix','wallet'],
 tickets:['support'],kyc:['merchant'],credentials:['merchant'],audit:['audit']
}
let channel=null,revisions=null,liveConnected=false,liveTimer,reconnectTimer
const liveDirty=new Set()
const liveStarted={}
function disconnectLive(){
 clearTimeout(reconnectTimer)
 channel?.close()
 channel=null
 liveConnected=false
 updateStatus()
}
function connectLive(){
 if(!session||session.setup_required||!autoRefresh||document.hidden||navigator.onLine===false||!window.EventSource)return disconnectLive()
 if(channel)return
 const source=channel=new EventSource('/api/admin/events')
 source.onmessage=event=>{
  if(channel!==source)return
  let next
  try{next=JSON.parse(event.data)}catch{return}
  if(revisions){
   if(next.merchant!==revisions.merchant)merchantDirectoryDirty=true
   for(const [key,topics] of Object.entries(liveTopics)){
    if(topics.some(topic=>next[topic]!==revisions[topic]))liveDirty.add(key)
   }
  }
  revisions=next
  if(!liveConnected){liveConnected=true;updateStatus()}
  scheduleLive()
 }
 source.onerror=()=>{
  if(channel!==source)return
  disconnectLive()
  reconnectTimer=setTimeout(connectLive,2200)
 }
}
function scheduleLive(){
 if(liveTimer||!liveDirty.has(section)||!autoRefresh||document.hidden)return
 liveTimer=setTimeout(async()=>{
  liveTimer=null
  const key=section
  if(!liveDirty.has(key)||!autoRefresh||document.hidden||!session)return
  const delay=['treasury','accounts','reports','routes'].includes(key)?6000:2500
  if(polling||busyEditing()||Date.now()-(liveStarted[key]??0)<delay||
    (key==='accounts'&&merchantListLoading)||(key==='overview'&&financial.loading)||
    (key==='routes'&&routeConsole.loading)||(key==='pending'&&gateway.loading)||(key==='tickets'&&supportQueue.loading)||
    (key==='treasury'&&treasury.loading)||(Object.hasOwn(financeTitles,key)&&ledgerState(key).loading)){
   scheduleLive();return
  }
  liveStarted[key]=Date.now()
  liveDirty.delete(key)
  try{await refreshCurrent(false,true)}finally{scheduleLive()}
 },550)
}
window.addEventListener('offline',disconnectLive)
window.addEventListener('pagehide',disconnectLive)
window.addEventListener('pageshow',connectLive)

function updateStatus(){
 const element=document.querySelector('#update-status')
 if(!element)return
 const active=insightKeys.includes(section)||['treasury','overview','pending','tickets','accounts','kyc','credentials','transactions','charges','payouts','reports','pixup','audit','health','errorMonitor'].includes(section)
 if(!active){element.innerHTML='';return}
 const failed=failedRefresh.has(section)
 const time=lastRefresh[section]
 element.innerHTML='<span class="sync-pill '+(!autoRefresh||failed?'sync-paused':'')+'"><i></i>'+
  (!autoRefresh?'Atualização pausada':failed?'Falha na atualização':navigator.onLine===false?'Sem conexão':liveConnected&&liveTopics[section]?'Ao vivo':'Atualização automática')+'</span>'+
  (time?'<time datetime="'+time.toISOString()+'">'+time.toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'})+'</time>':'')+
  '<button class="sync-toggle" data-auto-refresh title="'+(autoRefresh?'Pausar atualização':'Retomar atualização')+'">'+(autoRefresh?'Pausar':'Retomar')+'</button>'
}
function closeAdminNav(){
 document.body.classList.remove('nav-open')
 navToggle.setAttribute('aria-expanded','false')
 navToggle.setAttribute('aria-label','Abrir menu')
 mount.querySelector('[data-admin-more]')?.setAttribute('aria-expanded','false')
}
function sectionFromHash(){
 const key=location.hash.slice(1)
 return allSections.some(item=>item.key===key)?key:'overview'
}
function navigateAdmin(next,writeHistory=true){
 if(!allSections.some(item=>item.key===next))return
 if(searchDialog.open)searchDialog.close()
 closeAdminNav()
 if(merchantSelected)leaveMerchantWorkspace()
 section=next;feedback=''
 expandAdminGroupFor(next)
 connectLive();scheduleLive()
 if(writeHistory&&sectionFromHash()!==next)history.pushState(null,'','#'+next)
 dashboard()
 if(writeHistory&&!document.body.classList.contains('sf-still')&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  mount.querySelector('main')?.animate([{opacity:.55,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:165,easing:'ease-out'})
 }
 mount.querySelector('.layout>main')?.scrollTo(0,0)
 window.scrollTo(0,0)
 if(next==='transactions'&&ledger.transactions?.paused)txLoad(ledger.transactions,false,true)
 else if(next==='overview'&&financial.attempted&&!financial.loading&&Date.now()-(lastRefresh.overview??0)>10000)loadFinancial(financial.days,true)
 else if(next==='accounts'&&(liveDirty.has('accounts')||Date.now()-lastBalancePoll>=20000))loadAllMerchants(true,true)
 else if(next==='routes')loadPaymentRoutes()
 else if(next==='treasury')loadTreasury()
 else if(next==='tickets')loadSupportQueue()
 else if(next==='pending'&&!gateway.data&&!gateway.loading)loadGatewayOperations()
 else if(next==='billing')loadPaymentPolicy()
 else if(next==='audit'&&!auditLoaded)loadAudit()
 else if(next==='health')loadOpsHealth()
 else if(next==='errorMonitor')loadErrorMonitor()
 else if(next==='financeAudit'&&!finAudit.data)loadFinanceAudit()
 else if(Object.hasOwn(financeTitles,next)&&!ledgerState(next).loaded)queryOperations(next,1)
 else if(next==='accounts'&&(!merchantListLoaded||merchantDirectoryDirty||Date.now()-lastMerchantPoll>=90000)||(['kyc','credentials'].includes(next)&&!lastRefresh[next]))refresh(true)
}
function renderSectionSearch(query=''){
 const value=normalizedSearch(query)
 const matches=value.length<2?[]:(merchants.length&&merchantListLoaded?merchants:Insights.stores()).filter(a=>normalizedSearch([a.name,a.email,a.id,a.access?.ip,a.access?.place].join(' ')).includes(value)).slice(0,6)
 const matchingSections=allSections.filter(item=>normalizedSearch(item.label+' '+item.group).includes(value))
 const groupResults=nav.map(([group])=>{
  const items=matchingSections.filter(item=>item.group===group)
  return items.length?'<div class="admin-search-group"><h3>'+group+'</h3>'+items.map(({key,label})=>'<button data-search-section="'+key+'">'+adminIcon(key)+'<span>'+label+'</span></button>').join('')+'</div>':''
 }).join('')
 searchResults.innerHTML=(value.length>=2?'<button data-order-search>'+adminIcon('orders')+'<span>Buscar nos pedidos e destinos</span><small>Referência ou ID</small></button>':'')+matches.map(a=>'<button data-find-store="'+escaped(a.id)+'">'+adminIcon('accounts')+'<span>'+escaped(a.name)+'</span><small>Seller</small></button>').join('')+groupResults||'<p>Nenhuma seção encontrada.</p>'
}
function openSectionSearch(){
 if(!session||session.setup_required||searchDialog.open||document.querySelector('dialog[open]'))return
 searchInput.value=''
 renderSectionSearch()
 searchDialog.showModal()
 Insights.indexSearch().catch(()=>{})
 searchInput.focus()
}
quickSearch.addEventListener('click',openSectionSearch)
document.querySelector('#section-search-close').addEventListener('click',()=>searchDialog.close())
searchInput.addEventListener('input',()=>renderSectionSearch(searchInput.value))
searchInput.addEventListener('keydown',event=>{
 if(event.key==='Enter'){event.preventDefault();(searchResults.querySelector('[data-find-store],[data-search-section]')||searchResults.querySelector('button'))?.click()}
})
searchResults.addEventListener('click',event=>{
 if(event.target.closest('[data-order-search]')){Insights.filter(searchInput.value);navigateAdmin('orders');return}
 const match=event.target.closest('[data-find-store]')
 if(match){if(!merchants.some(x=>x.id===match.dataset.findStore))merchants.push(...Insights.stores().filter(x=>x.id===match.dataset.findStore));searchDialog.close();navigateAdmin('accounts');openMerchantPreview(match.dataset.findStore);return}
 const control=event.target.closest('[data-search-section]')
 if(control)navigateAdmin(control.dataset.searchSection)
})
document.addEventListener('keydown',event=>{
 if(!document.querySelector('.sf-editor')&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'&&session&&!session.setup_required&&!document.querySelector('dialog[open]')){
  event.preventDefault();openSectionSearch()
 }
 if(event.key==='Escape'&&document.body.classList.contains('nav-open'))closeAdminNav()
})
navToggle.addEventListener('click',()=>{
 if(document.body.classList.contains('nav-open')){closeAdminNav();return}
 document.body.classList.add('nav-open')
 navToggle.setAttribute('aria-expanded','true')
 navToggle.setAttribute('aria-label','Fechar menu')
 mount.querySelector('[data-admin-more]')?.setAttribute('aria-expanded','true')
})
mount.addEventListener('change',event=>{
 if(event.target.id==='merchant-status'){filters.merchantStatus=event.target.value;filters.merchantFacet=event.target.value;dashboard()}
})
// Dedicated account view stays mounted. Update only financial indicators;
 // never replace an open editing form or alter the selected history page.
let merchantViewPolling=false
async function refreshMerchantView(){
 if(merchantViewPolling||!session||!autoRefresh||document.hidden||!merchantSelected||section!=='accounts'||
    merchantWorkspace.hidden||document.querySelector('dialog[open]'))return
 const account=merchantSelected,version=merchantRequest
 const preview=merchantPanel==='overview'&&merchantPreviewData
 const finance=merchantPanel==='finance'&&merchantWorkspaceContent.querySelector('[data-merchant-finance][data-revision]')
 if(!preview&&!finance)return
 const previous=preview?preview.revision:finance.dataset.revision
 merchantViewPolling=true
 try{
  const next=await api('accounts/'+account.id+'/finance/revision')
  if(next.revision===previous||version!==merchantRequest)return
  const data=await api('accounts/'+account.id+'/finance?summary=1')
  if(version!==merchantRequest||merchantWorkspace.hidden)return
  const f=data.financials,counts=data.withdrawal_counts
  if(preview&&merchantPanel==='overview'){
   const count=f.paid_count+f.pending_count
   const values=[adminFinanceMoney(data.balance_cents??data.available_cents),adminFinanceMoney(f.paid_cents),adminFinanceMoney(f.net_cents),adminFinanceMoney(f.fee_cents),f.paid_count,f.pending_count,
    new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1}).format(count?f.paid_count/count:0),counts.pending]
   const days=Number(merchantWorkspaceContent.querySelector('[data-preview-days][aria-pressed=true]')?.dataset.previewDays??30)
   merchantPreviewData={...merchantPreviewData,...data}
   merchantWorkspaceContent.querySelectorAll('.merchant-preview-metrics strong').forEach((cell,i)=>{if(values[i]!=null)cell.textContent=values[i]})
   merchantPreviewChart(days)
  }else if(finance?.isConnected&&merchantPanel==='finance'){
   finance.dataset.balance=data.balance_cents??data.available_cents
   finance.dataset.revision=data.revision??''
   const values=[adminFinanceMoney(data.balance_cents??data.available_cents),f.paid_count,f.pending_count,counts.pending]
   finance.querySelectorAll('.merchant-console-metrics strong').forEach((cell,i)=>{if(values[i]!=null)cell.textContent=values[i]})
  }
 }catch{}finally{merchantViewPolling=false}
}
setInterval(refreshMerchantView,5000)
function editingOperation(){
 const form=mount.querySelector('[data-form=operation]')
 if(!form)return false
 const data=ledgerState(section)
 return form.contains(document.activeElement)||['status','from','to'].some(name=>form.elements[name]?.value!==data[name])
}
function busyEditing(){
 return routeConsole.saving||!!merchantSelected||!!mount.querySelector('input:focus,textarea:focus,select:focus')||!!document.querySelector('dialog[open]')||!!mount.querySelector('.row-menu[open],.seller-menu-trigger[aria-expanded=true]')||editingOperation()
}
async function refreshCurrent(manual=false,live=false){
 if(!session||session.setup_required||polling||document.hidden||(!manual&&(!autoRefresh||busyEditing())))return
 if(!manual&&!live&&!['accounts','overview'].includes(section)){
  const interval=liveConnected&&liveTopics[section]?25000:9500
  if(Date.now()-(pollStarts[section]??0)<interval)return
  pollStarts[section]=Date.now()
 }
 polling=true
 try{
  if(insightKeys.includes(section)){if(manual||live||Date.now()-(lastRefresh[section]??0)>30000)await Insights.load(section,manual)}
  else if(section==='overview'){if(!financial.loading&&(manual||live||Date.now()-(lastRefresh.overview??0)>=(financial.data?.refreshing?4500:liveConnected?20000:10000)))await loadFinancial(financial.days,!manual,manual)}
  else if(section==='routes'&&(manual||live||Date.now()-(lastRefresh.routes??0)>=(routeConsole.data?.refreshing?5000:30000)))await loadPaymentRoutes()
  else if(section==='treasury'&&(live||manual||Date.now()-(lastRefresh.treasury??0)>=(treasury.data?.refreshing?5000:30000)))await loadTreasury(!manual)
  else if(section==='pending')await loadGatewayOperations()
  else if(section==='tickets')await loadSupportQueue()
  else if(Object.hasOwn(financeTitles,section))await queryOperations(section,ledgerState(section).page,!manual)
  else if(section==='audit')await loadAudit(!manual)
  else if(section==='health'&&(manual||Date.now()-(lastRefresh.health??0)>=30000))await loadOpsHealth(!manual)
  else if(section==='errorMonitor'&&(manual||Date.now()-(lastRefresh.errorMonitor??0)>=10000))await loadErrorMonitor()
  else if(section==='pixup'&&(manual||Date.now()-lastProviderRefresh>=providerPollDelay)){
   await refreshPixMonitor(!manual)
  }
  else if(section==='accounts'){
   const directory=manual||!merchantListLoaded||merchantDirectoryDirty||Date.now()-lastMerchantPoll>=90000
   if(directory)await loadAllMerchants(!manual,false,false)
   else if(live||Date.now()-lastBalancePoll>=20000)await loadAllMerchants(true,true)
  }
  else if(['kyc','credentials'].includes(section))await refresh(!manual)
 }finally{polling=false}
}
mount.addEventListener('click',event=>{
 const control=event.target.closest('[data-auto-refresh],[data-manual-refresh]')
 if(!control)return
 if(control.hasAttribute('data-auto-refresh')){
  autoRefresh=!autoRefresh
  connectLive();scheduleLive()
  updateStatus()
  if(section==='errorMonitor')renderErrorDesk()
  document.querySelector('[data-auto-refresh]')?.focus()
  if(autoRefresh)refreshCurrent()
 }else refreshCurrent(true)
})
window.addEventListener('popstate',()=>{if(session&&!session.setup_required)navigateAdmin(sectionFromHash(),false)})
setInterval(()=>refreshCurrent(),pollDelay)
document.addEventListener('visibilitychange',()=>{connectLive();if(!document.hidden){scheduleLive();refreshCurrent()}})
window.addEventListener('online',()=>{connectLive();refreshCurrent();scheduleLive()})

const routeConsole={days:30,data:null,loading:false,error:'',query:'',filter:'all',request:0,saving:false}
const routeNames={pixup:'SHILDREM ROUT1',asaas:'XGATE ROUTE 2',pingou:'PINGOU XGATE'}
const routeLabel=id=>routeNames[id]??'Não identificada'
function sellerRouteLabel(route){
 if(!route?.active_route)return '<small class="route-inline">Rota indisponível</small>'
 return '<small class="route-inline">'+escaped(routeLabel(route.active_route))+(route.planned_route?' · '+escaped(routeLabel(route.planned_route))+' planejada':'')+'</small>'
}
function routeChoice(route,id){
 if(!route?.active_route)return '<p role="alert">Atualize antes de alterar.</p>'
 return '<form data-route-assign="'+escaped(id)+'" class="route-assignment"><label><span class="sr-only">Rota de processamento</span><select name="route">'+Object.entries(routeNames).map(([key,name])=>'<option value="'+key+'" '+((route.planned_route??route.active_route)===key?'selected':'')+'>'+escaped(name)+(key===route.active_route?' · efetiva':routeConsole.data?.routes.find(r=>r.id===key)?.enabled?' · disponível':key==='pixup'?' · disponível':' · planejar')+'</option>').join('')+'</select></label><button type="submit">Salvar</button><span class="route-form-status" role="status"></span></form>'

}
function routeChart(route,kind){
 const values=route.series.map(d=>kind==='amount'?d.amount_cents:d.generated?d.approved/d.generated:0)
 const max=kind==='amount'?Math.max(1,...values):1
 const labels=route.series.filter((_,i)=>i===0||i===route.series.length-1||i%Math.ceil(route.series.length/5)===0)
 return '<div class="route-chart" role="group" aria-label="'+(kind==='amount'?'Volume aprovado por dia':'Conversão por dia')+'"><div class="route-chart-scale"><small>'+(kind==='amount'?formatMoney(max/100):'100%')+'</small><small>'+(kind==='amount'?formatMoney(max/200):'50%')+'</small><small>0</small></div><div class="route-chart-body"><div class="route-bars">'+route.series.map((d,i)=>{const value=kind==='amount'?formatMoney(d.amount_cents/100):d.generated?(d.approved/d.generated).toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:1}):'Sem cobranças';return '<div class="route-bar" title="'+escaped(d.date+' · '+value+' · '+d.approved+'/'+d.generated+' aprovadas')+'"><i style="height:'+Math.min(100,Math.max(0,values[i]/max*100)).toFixed(2)+'%"></i></div>'}).join('')+'</div><div class="route-chart-dates">'+labels.map(d=>'<small>'+escaped(d.date.slice(8)+'/'+d.date.slice(5,7))+'</small>').join('')+'</div></div></div>'
}
const routeNum=n=>Number(n).toLocaleString('pt-BR')
function routeSellersRows(){
 const list=(routeConsole.data?.sellers??[]).filter(s=>normalizedSearch([s.name,s.email,s.id].join(' ')).includes(normalizedSearch(routeConsole.query))&&(routeConsole.filter==='all'||(s.active_route===routeConsole.filter||s.planned_route===routeConsole.filter)))
 return list.length?list.map(s=>'<tr><td><div class="identity"><span class="avatar">'+escaped(initials(s.name))+'</span><div><strong>'+escaped(s.name)+'</strong><small>'+escaped(s.email)+'</small></div></div></td><td>'+badge(escaped(routeLabel(s.active_route)))+'</td><td>'+(s.planned_route?badge(escaped(routeLabel(s.planned_route)),true):'—')+'</td><td>'+routeChoice(s,s.id)+'</td><td><button type="button" data-bulletin="'+escaped(s.id)+'" data-bulletin-name="'+escaped(s.name)+'">Notificar</button></td></tr>').join(''):'<tr><td colspan="5" class="empty">Nenhum seller encontrado.</td></tr>'
}
const routeColors={pixup:'#fa9951',asaas:'#37bfa1',pingou:'#fbbe8c'}
const routeState=r=>r.config?.mode==='maintenance'?'Manutenção':r.enabled?'Ativa':r.config?.configured?.production?'Em homologação':'Não configurada'
function routeTotals(d){
 const sum=key=>d.routes.reduce((n,r)=>n+(r[key]||0),0)
 const conv=sum('generated')?sum('approved')/sum('generated'):null
 const metrics=[['Rotas ativas',d.routes.filter(r=>r.enabled).length+' / '+d.routes.length,'routes'],['Volume aprovado',formatMoney(sum('amount_cents')/100),'wallet'],['Pix aprovados',routeNum(sum('approved')),'transactions'],['Conversão geral',conv===null||d.partial?'—':conv.toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:1}),'audit']]
 return '<div class="route-kpis">'+metrics.map(([label,value,icon])=>'<article class="card route-kpi"><span class="route-kpi-icon">'+adminIcon(icon)+'</span><small>'+label+'</small><strong>'+value+'</strong></article>').join('')+'</div>'
}
function routeCombinedChart(d){
 const max=Math.max(1,...d.routes.flatMap(r=>r.series.map(v=>v.amount_cents)))
 const days=d.routes[0]?.series??[]
 return '<div class="route-chart"><div class="route-chart-scale"><small>'+formatMoney(max/100)+'</small><small>'+formatMoney(max/200)+'</small><small>0</small></div><div class="route-chart-body"><div class="route-bars route-combined-bars">'+days.map((day,i)=>'<div class="route-bar-group">'+d.routes.map(r=>'<i style="--route-color:'+routeColors[r.id]+';height:'+Math.min(100,100*r.series[i].amount_cents/max).toFixed(2)+'%" title="'+escaped(day.date+' · '+r.name+' · '+formatMoney(r.series[i].amount_cents/100))+'"></i>').join('')+'</div>').join('')+'</div><div class="route-chart-dates">'+days.filter((_,i)=>i===0||i===days.length-1||i%Math.ceil(days.length/5)===0).map(v=>'<small>'+escaped(v.date.slice(8)+'/'+v.date.slice(5,7))+'</small>').join('')+'</div></div></div><div class="route-legend">'+d.routes.map(r=>'<span><i style="background:'+routeColors[r.id]+'"></i>'+escaped(r.name)+'</span>').join('')+'</div>'
}
function routeDistribution(d){
 const total=d.routes.reduce((n,r)=>n+r.assigned,0)
 let position=0
 const colors=d.routes.map(r=>{const start=position;position+=total?r.assigned/total*100:0;return routeColors[r.id]+' '+start+'% '+position+'%'})
 return '<div class="route-distribution"><div class="route-donut" style="background:'+(total?'conic-gradient('+colors.join(',')+')':'var(--ae-border)')+'"><div><strong>'+routeNum(total)+'</strong><small>Sellers</small></div></div><div class="route-distribution-list">'+d.routes.map(r=>'<div><i style="background:'+routeColors[r.id]+'"></i><span>'+escaped(r.name)+'</span><strong>'+routeNum(r.assigned)+'</strong></div>').join('')+'</div></div>'
}
function routesView(){
 const d=routeConsole.data
 const period='<select id="route-period" aria-label="Período">'+[7,30,90].map(v=>'<option value="'+v+'" '+(routeConsole.days===v?'selected':'')+'>'+v+' dias</option>').join('')+'</select>'
 return '<section class="routes-console"><div class="page-header"><div><h1>Rotas de pagamento</h1><p>Adquirentes, desempenho e distribuição dos sellers.</p></div><div class="actions">'+period+'<button data-route-refresh '+(routeConsole.loading?'disabled':'')+'>'+adminIcon('audit')+' Atualizar</button></div></div>'+
 '<p class="route-read-status" role="status">'+escaped(routeConsole.error||(routeConsole.loading?'Consultando registros financeiros…':d?(d.refreshing?'Atualizando · última leitura ':'Atualizado ')+formatDate(d.updated_at)+' · '+d.from+' a '+d.to:'Aguardando consulta'))+'</p>'+
 (d?routeTotals(d)+'<div class="route-overview-grid route-three">'+d.routes.map(r=>'<article class="card route-card" style="--route-color:'+routeColors[r.id]+'"><div class="route-card-head"><span class="route-symbol">'+adminIcon('routes')+'</span><div><h2>'+escaped(r.name)+'</h2><small>'+escaped(r.provider)+'</small></div>'+badge(routeState(r),!r.enabled)+'</div><div class="route-volume"><small>Volume aprovado</small><strong>'+formatMoney(r.amount_cents/100)+(d.partial?' +':'')+'</strong><small>Emitido: '+formatMoney(r.issued_cents/100)+'</small></div><div class="route-quick-grid">'+[['Sellers',routeNum(r.assigned)],['Conversão',r.conversion===null||d.partial?'—':r.conversion.toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:1})],['Gerados',routeNum(r.generated)],['Aprovados',routeNum(r.approved)],['Pendentes',routeNum(r.pending)],['Encerrados',routeNum(r.closed)]].map(([label,v])=>'<div><small>'+label+'</small><strong>'+v+'</strong></div>').join('')+'</div><div class="route-card-footer"><small>'+escaped(r.config?.checks?.production?.checked_at?'Teste '+formatDate(r.config.checks.production.checked_at):r.id==='pixup'?'Rota principal existente':'Teste de conexão pendente')+'</small><button data-route-manage="'+r.id+'">Gerenciar</button></div></article>').join('')+'</div>'+
 '<div class="route-analytics"><article class="card route-chart-card"><h2>Volume processado por rota</h2><p class="route-note">Valores brutos aprovados por data de criação</p>'+routeCombinedChart(d)+'</article><article class="card route-chart-card"><h2>Distribuição dos sellers</h2>'+routeDistribution(d)+'</article></div>'+
 '<details class="card route-detail-charts"><summary>Conversão e desempenho diário por rota</summary><div class="route-overview-grid route-three">'+d.routes.map(r=>'<article class="route-chart-card" style="--route-color:'+routeColors[r.id]+'"><h2>'+escaped(r.name)+'</h2><h3>Conversão por dia</h3>'+routeChart(r,'conversion')+'<h3>Volume aprovado</h3>'+routeChart(r,'amount')+'</article>').join('')+'</div></details>'+
 '<p class="route-note">Conversão = Pix aprovados ÷ emitidos. Não representa saldo bancário. '+routeNum(d.unissued)+' tentativas sem ID da adquirente; '+routeNum(d.unknown)+' sem rota; '+routeNum(d.duplicates)+' duplicadas excluídas.'+(d.partial?' Leitura parcial: totais podem estar incompletos.':'')+'</p>'+
 '<section class="card route-sellers"><div class="table-toolbar"><div><h2>Distribuição de sellers</h2><p>Mudar a rota afeta somente cobranças futuras.</p></div><div class="actions"><input id="route-seller-search" type="search" placeholder="Buscar seller" aria-label="Buscar seller" value="'+escaped(routeConsole.query)+'"><select id="route-seller-filter" aria-label="Filtrar sellers"><option value="all">Todas as rotas</option>'+Object.entries(routeNames).map(([id,name])=>'<option value="'+id+'" '+(routeConsole.filter===id?'selected':'')+'>'+escaped(name)+'</option>').join('')+'</select></div></div><div class="table-scroll"><table class="admin-mobile-table route-table"><thead><tr><th>Seller</th><th>Rota efetiva</th><th>Rota planejada</th><th>Configurar rota</th><th>Ações</th></tr></thead><tbody data-route-rows>'+routeSellersRows()+'</tbody></table></div></section>':'<section class="card route-loading"><p>'+(routeConsole.loading?'Carregando as rotas…':'Clique em Atualizar para consultar as rotas.')+'</p></section>')+'</section>'
}
let routeDrawer=null,routeDrawerId=null,routeDrawerEnv='sandbox'
function renderRouteDrawer(config){
 const id=routeDrawerId,env=routeDrawerEnv,check=config.checks?.[env]
 const isPixup=id==='pixup'
 routeDrawer.innerHTML='<div class="route-drawer-header"><div><small>Configuração da adquirente</small><h2>'+escaped(routeLabel(id))+'</h2></div><button type="button" data-route-close aria-label="Fechar">✕</button></div><div class="route-drawer-content">'+
 (isPixup?'<div class="route-drawer-panel"><h3>Rota principal</h3><p>Credencial '+(config.configured?.production?'configurada':'indisponível')+'. As cobranças históricas permanecem nesta rota.</p><button data-edit-pixup-credentials>Gerenciar credenciais Pixup</button></div>':
 '<div class="route-drawer-panel"><div class="route-drawer-row"><h3>Ambiente</h3>'+badge(config.mode==='active'?'Ativa':config.mode==='maintenance'?'Manutenção':'Desativada',config.mode!=='active')+'</div><div class="route-environment"><button data-route-env="sandbox" class="'+(env==='sandbox'?'primary':'')+'">Sandbox</button><button data-route-env="production" class="'+(env==='production'?'primary':'')+'">Produção</button></div><p>Credencial '+(config.configured?.[env]?'salva e protegida':'não configurada')+'.</p><form data-route-credentials><label>Token de API<input type="password" name="access_token" autocomplete="new-password" required maxlength="1024" placeholder="Token da adquirente"></label><label>Segredo do webhook<input type="password" name="webhook_secret" autocomplete="new-password" required minlength="16" maxlength="256" placeholder="Mínimo de 16 caracteres"></label><button type="submit" class="primary">Salvar credenciais</button></form>'+
 '<label>URL do webhook de produção<input readonly value="'+'https://safirionpag.space/api/webhooks/routes/'+id+'"></label><button data-route-copy>Copiar URL</button><button data-route-action="test" '+(!config.configured?.[env]?'disabled':'')+'>Testar conexão</button><p class="route-probe">'+(check?(check.ok?'Conexão confirmada · '+routeNum(check.latency_ms)+' ms · Saldo consultado '+formatMoney(check.balance_cents/100):'Falha · '+escaped(check.code))+' · '+formatDate(check.checked_at):'Nenhum teste neste ambiente.')+'</p></div>'+
 '<div class="route-drawer-panel"><h3>Operação</h3><p>Ative após testar ambos os ambientes e homologar o Pix e o webhook em sandbox. Não será executado pagamento de teste real.</p><label class="route-check"><input type="checkbox" data-route-homologated> Confirmei a homologação em sandbox, incluindo o webhook.</label><div class="route-drawer-actions"><button class="primary" data-route-mode="active" '+(!config.checks?.sandbox?.ok||!config.checks?.production?.ok?'disabled':'')+'>Ativar rota</button><button data-route-mode="maintenance">Manutenção</button><button data-route-mode="disabled">Desativar</button></div><label class="route-check"><input type="checkbox" data-route-fallback '+(config.fallback_to_pixup?'checked':'')+'> Permitir SHILDREM para novas cobranças quando esta rota estiver desativada ou em manutenção.</label><p>Não redireciona cobranças que já foram reservadas.</p></div>'+
 '<div class="route-drawer-panel"><h3>Últimos eventos</h3>'+(config.last_error?'<p>Última falha: '+escaped(config.last_error.code)+' · '+formatDate(config.last_error.at)+'</p>':'')+(config.logs?.length?config.logs.map(log=>'<div class="route-log"><span>'+escaped(({save:'Credencial salva',test:'Teste de conexão',mode:'Modo atualizado',fallback:'Contingência atualizada'})[log.action]??log.action)+(log.environment?' · '+escaped(log.environment):'')+(log.code?' · '+escaped(log.code):'')+'</span><small>'+formatDate(log.at)+'</small></div>').join(''):'<p>Nenhum evento registrado.</p>')+'</div>')+
 '<p class="route-drawer-feedback" role="status"></p></div>'
 routeDrawer._config=config
}
async function openRouteDrawer(id){
 routeDrawerId=id;routeDrawerEnv='sandbox'
 if(!routeDrawer){
  routeDrawer=document.createElement('dialog');routeDrawer.className='route-admin-drawer';document.body.append(routeDrawer)
  routeDrawer.addEventListener('click',async e=>{
   const t=e.target.closest('button')
   if(!t)return
   if(t.matches('[data-route-close]'))return routeDrawer.close()
   if(t.matches('[data-edit-pixup-credentials]')){routeDrawer.close();const el=document.createElement('button');el.dataset.editPixupCredentials='';mount.append(el);el.click();el.remove();return}
   if(t.dataset.routeEnv){routeDrawerEnv=t.dataset.routeEnv;return renderRouteDrawer(routeDrawer._config)}
   if(t.matches('[data-route-copy]')){try{await navigator.clipboard.writeText('https://safirionpag.space/api/webhooks/routes/'+routeDrawerId);routeDrawer.querySelector('[role=status]').textContent='URL copiada.'}catch{}return}
   if(t.dataset.routeAction)return routeDrawerSave({action:'test',environment:routeDrawerEnv})
   if(t.dataset.routeMode){const confirmed=routeDrawer.querySelector('[data-route-homologated]')?.checked===true;if(t.dataset.routeMode==='active'&&!confirmed){routeDrawer.querySelector('[role=status]').textContent='Confirme a homologação antes de ativar.';return}return routeDrawerSave({action:'mode',mode:t.dataset.routeMode,confirm:confirmed})}
  })
  routeDrawer.addEventListener('submit',e=>{if(!e.target.matches('[data-route-credentials]'))return;e.preventDefault();const data=Object.fromEntries(new FormData(e.target));routeDrawerSave({action:'save',environment:routeDrawerEnv,...data})})
  routeDrawer.addEventListener('change',e=>{if(e.target.matches('[data-route-fallback]'))routeDrawerSave({action:'fallback',enabled:e.target.checked})})
 }
 const config=routeConsole.data?.routes.find(r=>r.id===id)?.config
 if(!config)return
 renderRouteDrawer(config);if(!routeDrawer.open)routeDrawer.showModal()
}
async function routeDrawerSave(payload){
 if(routeDrawer._busy)return
 routeDrawer._busy=true
 const id=routeDrawerId,feedback=routeDrawer.querySelector('[role=status]')
 feedback.textContent='Processando…'
 routeDrawer.querySelectorAll('button,input').forEach(el=>el.disabled=true)
 try{
  const config=await api('payment-routes/'+id,payload)
  renderRouteDrawer(config)
  routeDrawer.querySelector('[role=status]').textContent=payload.action==='test'?(config.checks?.[payload.environment]?.ok?'Conexão confirmada.':'A adquirente não confirmou a conexão.'):'Configuração atualizada.'
  const r=routeConsole.data?.routes.find(r=>r.id===id);if(r){r.config=config;r.enabled=config.enabled}
  if(section==='routes')dashboard()
 }catch(e){
  renderRouteDrawer(routeDrawer._config)
  routeDrawer.querySelector('[role=status]').textContent=({ROUTE_HOMOLOGATION_REQUIRED:'Teste ambos os ambientes antes de ativar.',ROUTE_PAUSE_BEFORE_ROTATION:'Coloque a rota em manutenção antes de trocar a credencial.',INVALID_ROUTE_CREDENTIALS:'Confira os campos das credenciais.',ROUTE_CHANGED:'Outra alteração foi salva. Atualize a página.'})[e.message]||'Não foi possível concluir. Confira a configuração e tente novamente.'
 }finally{routeDrawer._busy=false}
}
async function loadPaymentRoutes(){
 if(routeConsole.loading||routeConsole.saving)return
 const request=++routeConsole.request,days=routeConsole.days
 routeConsole.loading=true;routeConsole.error=''
 if(section==='routes'&&!routeConsole.data)dashboard()
 try{const data=await api('payment-routes?days='+days);if(request===routeConsole.request){routeConsole.data=data;markUpdated('routes')}}
 catch{if(request===routeConsole.request){routeConsole.error='Não foi possível consultar as rotas. Tente novamente.';markUpdateError('routes')}}
 finally{if(request===routeConsole.request){routeConsole.loading=false;if(section==='routes')dashboard()}}
}
async function saveSellerRouteForm(event){
 const form=event.target.closest('form[data-route-assign]')
 if(!form)return
 event.preventDefault()
 if(routeConsole.saving)return
 const id=form.dataset.routeAssign,choice=form.elements.route.value,status=form.querySelector('[role=status]'),button=form.querySelector('button')
 routeConsole.saving=true;button.disabled=true;status.textContent='Salvando…'
 try{
  const result=await api('accounts/'+id+'/payment-route',{route:choice})
  for(const a of merchants)if(a.id===id)a.payment_route=result
  if(merchantSelected?.id===id)merchantSelected.payment_route=result
  if(routeConsole.data){const seller=routeConsole.data.sellers.find(s=>s.id===id);if(seller)Object.assign(seller,result)}
  auditLoaded=false
  status.textContent=result.planned_route?'Planejada. '+routeLabel(result.active_route)+' continua ativa.':routeLabel(result.active_route)+' efetiva.'
  if(section==='routes'){routeConsole.saving=false;await loadPaymentRoutes()}
  else if(merchantSelected?.id===id){const target=merchantWorkspaceContent.querySelector('.seller-route-current');if(target)target.innerHTML=sellerRouteLabel(result)}
 }catch{status.textContent='Não foi possível salvar. Atualize e tente novamente.'}
 finally{routeConsole.saving=false;button.disabled=false}
}
mount.addEventListener('submit',saveSellerRouteForm)
mount.addEventListener('click',event=>{if(event.target.closest('[data-route-refresh]'))loadPaymentRoutes();const manage=event.target.closest('[data-route-manage]');if(manage)openRouteDrawer(manage.dataset.routeManage)})
mount.addEventListener('change',event=>{
 if(event.target.id==='route-period'){
  routeConsole.days=Number(event.target.value);routeConsole.request++;routeConsole.loading=false;routeConsole.data=null;loadPaymentRoutes()
 }else if(event.target.id==='route-seller-filter'){
  routeConsole.filter=event.target.value;mount.querySelector('[data-route-rows]').innerHTML=routeSellersRows()
 }
})
mount.addEventListener('input',event=>{if(event.target.id==='route-seller-search'){routeConsole.query=event.target.value;mount.querySelector('[data-route-rows]').innerHTML=routeSellersRows()}})

section=sectionFromHash()
api('session').then(result=>{
 session=result
 if(session.setup_required){setup();return}
 navigateAdmin(section,false)
 if(['pixup','billing'].includes(section))refresh(true)
}).catch(error=>{
 if(error.message==='NOT_SIGNED_IN'){login();return}
 mount.innerHTML='<section class="card center"><h1>Não foi possível abrir o painel</h1><p>Confira sua conexão e tente novamente.</p><button type="button" class="primary">Tentar novamente</button></section>'
 mount.querySelector('button').onclick=()=>location.reload()
}).finally(()=>document.body.classList.remove('console-boot'))

const pixupCredentialDialog=document.querySelector('#pixup-credentials')
const pixupCredentialForm=document.querySelector('#pixup-credentials-form')
const pixupCredentialError=document.querySelector('#pixup-credentials-error')
const pixupCredentialClose=document.querySelector('#pixup-credentials-close')
mount.addEventListener('click',event=>{
 if(!event.target.closest('[data-edit-pixup-credentials]'))return
 pixupCredentialForm.reset()
 pixupCredentialError.textContent=''
 pixupCredentialDialog.showModal()
 pixupCredentialForm.elements.client_id.focus()
})
pixupCredentialClose.addEventListener('click',()=>pixupCredentialDialog.close())
pixupCredentialDialog.addEventListener('close',()=>{
 pixupCredentialForm.reset()
 pixupCredentialError.textContent=''
})
pixupCredentialForm.addEventListener('submit',async event=>{
 event.preventDefault()
 const submit=pixupCredentialForm.querySelector('.primary')
 if(submit.disabled)return
 const values=Object.fromEntries(new FormData(pixupCredentialForm))
 const client_id=String(values.client_id??'').trim()
 const client_secret=String(values.client_secret??'').trim()
 if(!client_id||!client_secret){
  pixupCredentialError.textContent='Preencha o Client ID e o Client Secret.'
  return
 }
 submit.disabled=true;pixupCredentialClose.disabled=true
 pixupCredentialError.textContent=''
 try{
  settings={...settings,...await api('pixup/credentials',{client_id,client_secret})}
  pixupCredentialDialog.close()
  pixMonitor.snapshot=null
  pixMonitor.error=''
  financial.attempted=false
  auditLoaded=false
  feedback='Credenciais salvas.'
  await refreshPixMonitor(false,true)
 }catch(error){
  pixupCredentialError.textContent=({
   INVALID_PIXUP_CREDENTIALS:'Confira o formato das credenciais.',
   PIXUP_VAULT_UNAVAILABLE:'A configuração privada para salvar credenciais está indisponível.',
   NOT_SIGNED_IN:'Sua sessão expirou. Entre novamente.'
  })[error.message]??'Não foi possível salvar. Tente novamente.'
 }finally{
  pixupCredentialForm.elements.client_secret.value=''
  submit.disabled=false;pixupCredentialClose.disabled=false
 }
})


const passwordDialog=document.querySelector('#merchant-password')
const passwordForm=document.querySelector('#merchant-password-form')
const passwordError=passwordForm.querySelector('[role=alert]')
const passwordSubmit=passwordForm.querySelector('[type=submit]')
const passwordCancel=document.querySelector('#merchant-password-cancel')
let passwordAccount

document.querySelector('#merchant-password-open').addEventListener('click',()=>{
 if(!merchantSelected)return
 passwordAccount=merchantSelected
 document.querySelector('#merchant-password-account').textContent=passwordAccount.name+' · '+passwordAccount.email
 passwordError.textContent=''
 passwordDialog.showModal()
})
passwordCancel.addEventListener('click',()=>passwordDialog.close())
passwordDialog.addEventListener('cancel',event=>{
 if(passwordSubmit.disabled)event.preventDefault()
})
passwordDialog.addEventListener('close',()=>passwordForm.reset())
passwordForm.addEventListener('submit',async event=>{
 event.preventDefault()
 if(passwordSubmit.disabled)return
 const data=new FormData(passwordForm)
 const password=data.get('password')
 if(password!==data.get('confirmation')){
  passwordError.textContent='As senhas precisam ser iguais.'
  return
 }
 passwordError.textContent=''
 passwordSubmit.disabled=passwordCancel.disabled=true
 try{
  await api('accounts/'+passwordAccount.id+'/password',{password})
  auditLoaded=false
  feedback='Senha redefinida. As sessões anteriores foram encerradas.'
  passwordDialog.close()
  dashboard()
 }catch(error){
  passwordError.textContent=({
   PASSWORD_UNCHANGED:'Escolha uma senha diferente da atual.',
   INVALID_PASSWORD:'Informe uma senha de 12 a 128 caracteres.',
   ACCOUNT_CHANGED:'A conta foi atualizada. Tente novamente.',
   ACCOUNT_NOT_FOUND:'A conta não foi encontrada.'
  })[error.message]??'Não foi possível redefinir a senha.'
 }finally{
  passwordSubmit.disabled=passwordCancel.disabled=false
 }
})


const treasury={data:null,loading:false,error:''}
function auditPanel(data,stale){
 const c=data?.checks
 if(!c)return ''
 const notices=[]
 if(stale)notices.push('Atualização falhou. Os números abaixo são da leitura anterior.')
 if(data.partial)notices.push('Leitura parcial. Atualize antes de tomar decisões.')
 if(data.difference==null)notices.push('Cobertura de caixa sem confirmação.')
 else if(data.difference<0)notices.push('Caixa abaixo do total comprometido em '+adminFinanceMoney(-data.difference)+'.')
 if(c.duplicates)notices.push('IDs de pagamento repetidos em vendas aprovadas · '+c.duplicates)
 if(c.incomplete)notices.push('Aprovações com dados incompletos · '+c.incomplete)
 const sorted=timings.map(t=>t.ms).sort((a,b)=>a-b)
 const stats=[['Pix aprovados',c.approved],['Em aberto',c.open],['Pendente fora do saldo',adminFinanceMoney(c.open_cents)],['Respostas com erro',timings.filter(t=>!t.ok).length+' de '+timings.length],['Tempo mediano',sorted.length?sorted[Math.floor(sorted.length/2)]+' ms':'—']]
 return '<section class="card sf-audit"><h2>Conferência da tesouraria</h2><p>Última leitura em '+escaped(formatDate(data.updated_at))+'</p><div class="sf-numbers">'+stats.map(([label,n])=>'<div><small>'+label+'</small><strong>'+n+'</strong></div>').join('')+'</div><div role="status" class="'+(notices.length?'sf-warning':'')+'">'+(notices.map(t=>'<p>'+escaped(t)+'</p>').join('')||'Nenhuma inconsistência nos indicadores verificados.')+'</div><details><summary>Como interpretar</summary><p>O painel compara o caixa com carteiras e reservas e procura IDs repetidos, datas ausentes e valores inválidos nos registros internos. Não verifica cada pagamento com a adquirente. O tempo e os erros consideram até 50 chamadas do painel administrativo nesta aba.</p></details></section>'
}
function journalPanel(data){
 const j=data?.journal
 const valid=j&&j.balanced&&j.missing===0&&j.mismatched===0
 return '<section class="card sf-journal"><div class="ledger-head"><div><h2>Diário de recebimentos · Supabase</h2><p>Conferência independente de Pix confirmados, em centavos.</p></div>'+
 badge(j?(valid?'Conciliado':'Requer revisão'):'Indisponível',!valid)+'</div>'+
 (j?'<div class="sf-numbers">'+[['Pix confirmados no espelho',j.mirrored_paid],['Lançamentos únicos',j.journal_count],['Sem lançamento',j.missing],['Divergentes',j.mismatched]].map(([label,n])=>'<div><small>'+label+'</small><strong>'+escaped(Number(n).toLocaleString('pt-BR'))+'</strong></div>').join('')+'</div>'+
 '<p role="status">'+(j.balanced?'Débitos e créditos brutos equilibrados.':'Débitos e créditos não equilibrados.')+'</p>':'<p role="status">O diário ainda não devolveu a conferência.</p>')+
 '<p class="muted">Este diário compara o espelho de recebimentos com os lançamentos brutos no Supabase. Não representa saldo de saque, split, lucro ou confirmação independente pela Pixup.</p></section>'
}
function shadowFinancePanel(data){
 const v=data?.shadow
 const status=v?.status
 const label={matched:'Valores coincidem',different:'Diferenças encontradas',partial:'Conferência parcial'}[status]??'Indisponível'
 const metrics=[['Recebimentos brutos','gross'],['Tarifas de venda','fee'],['Comissão própria','commission'],['Split enviado','sent'],['Split recebido','received'],['Ajustes de saldo','adjustments'],['Reserva de saques','reserved'],['Saques confirmados (bruto)','withdrawn'],['Tarifas de saque','withdrawal_fee'],['Saldo contábil (sem piso)','balance']]
 const money=n=>Number.isSafeInteger(n)?adminFinanceMoney(n):'—'
 return '<section class="card sf-journal sf-shadow"><div class="ledger-head"><div><h2>Conciliação das carteiras · Supabase</h2><p>Compare o espelho financeiro com os registros operacionais da Fuego.</p></div>'+badge(label,status!=='matched')+'</div>'+
 (!v?'<p role="status">Espelho financeiro indisponível. O saldo operacional permanece separado.</p>':
 '<div class="sf-numbers">'+[['Objetos lidos',v.objects],['Sellers com diferença',v.mismatched_accounts],['Registros inválidos',v.invalid],['Repasses no espelho',v.split_count]].map(([label,n])=>'<div><small>'+escaped(label)+'</small><strong>'+escaped(Number(n).toLocaleString('pt-BR'))+'</strong></div>').join('')+'</div>'+
 '<div class="sf-shadow-table"><table><thead><tr><th>Movimentação</th><th>Operacional</th><th>Supabase</th><th>Diferença</th></tr></thead><tbody>'+metrics.map(([label,key])=>{const diff=v.live[key]-v.mirror[key];return '<tr><th scope="row">'+escaped(label)+'</th><td>'+money(v.live[key])+'</td><td>'+money(v.mirror[key])+'</td><td class="'+(diff?'sf-shadow-diff':'')+'">'+money(diff)+'</td></tr>'}).join('')+'</tbody></table></div>'+
 '<p role="status">'+escaped(status==='matched'?'Valores e contagens comparados coincidem por seller.':status==='partial'?'Existem dados incompletos ou inválidos. Não interprete os totais como definitivos.':'Os registros comparados ainda divergem. O espelho pode estar atrasado ou incompleto.')+' Leitura do espelho: '+escaped(formatDate(v.checked_at))+'</p>'+(v.journal_gap==null?'<p class="muted">Diário bruto indisponível para comparação.</p>':v.journal_gap?'<p class="sf-warning" role="status">Diferença de '+escaped(String(Math.abs(v.journal_gap)))+' Pix entre o espelho e o diário bruto.</p>':'<p class="muted">Quantidade de Pix coincide com o diário bruto.</p>'))+
 '<p class="muted">Consulta somente leitura; espelho assíncrono. Não autoriza saques, não altera carteiras e não substitui a conferência com a Pixup. MEDs, devoluções e custos externos não estão contabilizados nesta projeção.</p></section>'
}
function treasuryView(){
 const {data,loading,error}=treasury
 const money=value=>value==null?'—':adminFinanceMoney(value)
 const cards=[
  ['Carteiras dos sellers',data?.available,'Saldo disponível somado por conta.'],
  ['Reserva de saques',data?.reserve,'Valor bruto dos saques em aberto e aprovados manualmente sem envio.'],
  ['Disponível na Pixup',data?.provider?.available,'Saldo disponível da conta BRL.'],
  ['Caixa excedente estimado',data?.difference,'Saldo Pixup menos carteiras e reserva.']
 ]
 return '<div class="page-header"><div><h1>Tesouraria</h1><p>Conciliação das carteiras da Fuego com o saldo BRL da adquirente.</p></div>'+
 '<button class="primary" type="button" data-treasury-refresh '+(loading?'disabled':'')+'>'+(loading?'Consultando…':'Atualizar')+'</button></div>'+
 (data?.refreshing?'<p class="muted" role="status">Atualizando conciliação · última leitura '+escaped(formatDate(data.updated_at))+'</p>':'')+
 '<div class="gateway-metrics treasury-grid">'+cards.map(([title,value,hint])=>'<div class="card"><small>'+title+'</small><strong>'+money(value)+'</strong><p>'+hint+'</p></div>').join('')+'</div>'+
 auditPanel(data,error)+journalPanel(data)+shadowFinancePanel(data)+
 '<section class="card treasury-detail"><h2>Composição do saldo</h2><dl class="admin-detail-list">'+
 [['Total comprometido',data?.available==null?null:data.available+data.reserve],['Aprovados manualmente sem envio (incluídos na reserva)',data?.manual_approved_cents],['Pixup · Bloqueado',data?.provider?.blocked],['Pixup · Pendente',data?.provider?.pending],['Diferença de caixa',data?.difference]].map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+money(value)+'</dd></div>').join('')+'</dl>'+
 '<p>O excedente mede caixa estimado. A apuração de lucro exige custos, tributos e eventuais aportes ou ajustes externos. Saques em aberto são reservados integralmente por prudência.</p>'+
 '<p role="status">'+escaped(error||(loading?'Consultando saldos e movimentações…':data?.partial?'Leitura parcial das carteiras. Excedente indisponível.':data?.provider?.available==null?'Saldo BRL da Pixup indisponível.':data.difference<0?'Saldo disponível abaixo dos compromissos.':'Consulta concluída em '+formatDate(data.updated_at)))+'</p>'+
 '<div class="actions"><button data-treasury-ledger="charges">Extrato de cobranças</button><button data-treasury-ledger="withdrawals">Extrato de saques</button><button data-section="transactions">Extrato Pixup</button></div></section>'
}
async function loadTreasury(quiet=false){
 if(treasury.loading)return
 treasury.loading=true
 treasury.error=''
 if(!quiet&&section==='treasury')dashboard()
 try{treasury.data=await api('treasury');markUpdated('treasury')}
 catch{treasury.error='Não foi possível conciliar os saldos. Atualize para tentar novamente.';markUpdateError('treasury')}
 finally{treasury.loading=false;if(section==='treasury')dashboard()}
}
mount.addEventListener('click',event=>{
 if(event.target.closest('[data-treasury-refresh]'))loadTreasury()
 const ledger=event.target.closest('[data-treasury-ledger]')
 if(!ledger)return
 gateway.type=ledger.dataset.treasuryLedger
 gateway.status='all'
 gateway.pages=['']
 if(!gateway.data)gateway.loading=true
 navigateAdmin('pending')
 loadGatewayOperations(true)
})

function paintWalletTotal(){
 const element=mount.querySelector('[data-wallet-total]')
 if(!element)return
 const loaded=merchants.filter(a=>Number.isSafeInteger(a.finance?.balance))
 const ready=merchantListLoaded&&loaded.length===merchants.length
 element.textContent=ready?adminFinanceMoney(loaded.reduce((s,a)=>s+a.finance.balance,0)):'—'
 const stale=loaded.filter(a=>a.financeError||a.finance.refreshing||Date.now()-a.finance.generated_at>30000).length
 mount.querySelector('[data-wallet-progress]').textContent=ready?loaded.length+' contas · '+loaded.filter(a=>a.finance.balance<0).length+' em débito'+(stale?' · '+stale+' aguardando atualização':''):loaded.length+' de '+merchants.length+' saldos'
}

;(()=>{
 const sheet=document.querySelector('#wallet-sheet')
 const $=s=>sheet.querySelector(s),form=$('form'),amount=form.elements.amount,reason=form.elements.reason
 const title=$('#wallet-title'),next=$('#wallet-next'),back=$('#wallet-back'),note=$('#wallet-note'),negativeConfirm=form.elements.allow_negative,negativeBox=$('#wallet-negative-confirm')
 let account,sign,deposit,phase,before,request,epoch=0,actual
 const pendingOperations=new Map()
 const delta=()=>sign*Math.round(adminDecimal(amount.value,2)*100)
 const amountText=value=>Number.isSafeInteger(value)?adminFinanceMoney(value):'—'
 function preview(){
  $('#wallet-before').textContent=amountText(before)
  const d=delta()
  const predicted=Number.isSafeInteger(before)&&Number.isSafeInteger(d)&&d?before+d:null
  $('#wallet-after').textContent=amountText(predicted)
  $('#wallet-after').classList.toggle('wallet-negative-value',predicted<0)
  const needsConsent=!deposit&&d<0&&predicted<0
  negativeBox.hidden=!needsConsent
  if(!needsConsent)negativeConfirm.checked=false
  negativeConfirm.disabled=!needsConsent
 }
 function view(state,msg=''){
  phase=state
  sheet.dataset.state=state
  sheet.dataset.sign=String(sign)
  const editing=state==='edit',saving=state==='saving',done=state==='done',negative=sign===-1
  const kind=deposit?'depósito':negative?'débito':'crédito'
  const titles={edit:deposit?'Depósito manual':negative?'Remover saldo':'Adicionar saldo',review:'Revisar '+kind,saving:'Salvando ajuste',done:deposit?'Depósito registrado':negative?'Débito registrado':'Crédito registrado',unknown:'Confirmação pendente',failed:'Confirme o saldo negativo',changed:'Saldo alterado',loading:'Consultando saldo',offline:'Saldo indisponível'}
  title.textContent=titles[state]
  $('#wallet-icon').innerHTML=adminIcon(done?'check':['unknown','loading','saving'].includes(state)?'pending':'transactions')
  $('#wallet-editor').hidden=!editing
  amount.disabled=reason.disabled=!editing
  negativeConfirm.disabled=!editing||negativeBox.hidden
  $('.wallet-switch').hidden=deposit
  sheet.querySelectorAll('[data-sign]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.sign)===sign)))
  $('[data-wallet-close]').disabled=saving
  next.disabled=saving||state==='loading'
  back.hidden=saving||done
  back.textContent=state==='review'?'Editar':'Fechar'
  next.textContent=({edit:'Revisar '+kind,review:'Confirmar '+kind,saving:'Salvando…',done:'Voltar à conta',unknown:'Verificar com a mesma referência',failed:'Editar valor',changed:'Atualizar saldo',loading:'Consultando…',offline:'Tentar novamente'})[state]
  const box=$('#wallet-review')
  box.hidden=editing||['loading','offline'].includes(state)
  if(!box.hidden){
   const d=request.delta_cents
   const last=done?actual:state==='failed'||state==='changed'?'Não aplicado':state==='unknown'?'A conferir':amountText(before+d)
   box.innerHTML='<div class="wallet-breakdown">'+[['Saldo anterior',amountText(before)],[negative?'Débito':deposit?'Depósito':'Crédito',(negative?'− ':'+ ')+amountText(Math.abs(d))],[done?'Saldo atualizado':typeof last==='number'||state==='review'||saving?'Saldo previsto':'Situação',done?amountText(actual):last]].map(([k,v])=>'<div class="wallet-line">'+k+'<strong>'+v+'</strong></div>').join('')+'</div><small>Motivo</small><p>'+escaped(request.reason)+'</p>'
  }
  if(state==='review'&&before+request.delta_cents<0)msg+=' O saldo ficará negativo; não haverá valor disponível para retirada até a regularização.'
  note.textContent=msg
  if(editing)preview()
  if(sheet.open&&!editing)title.focus({preventScroll:true})
 }
 async function reloadBalance(){
  const key=++epoch
  view('loading')
  try{
   const response=await api('accounts?finance=only&fresh=1&ids='+account.id)
   if(key!==epoch||!sheet.open)return
   before=response.accounts.find(a=>a.id===account.id)?.finance?.balance
   if(!Number.isSafeInteger(before))throw Error()
   view('edit')
  }catch{if(key===epoch)view('offline','Não foi possível consultar o saldo. Tente novamente.')}
 }
 mount.addEventListener('click',event=>{
  const b=event.target.closest('[data-wallet]')
  if(!b||sheet.open)return
  account=merchants.find(a=>a.id===b.dataset.wallet)
  if(!account)return
  form.reset()
  const person=$('.wallet-person')
  person.querySelector('.avatar').textContent=initials(account.name)
  person.querySelector('strong').textContent=account.name
  person.querySelector('small').textContent=account.email
  $('#wallet-state').innerHTML=badge(account.suspended?'Suspensa':'Ativa',account.suspended)
  sign=1;deposit=b.hasAttribute('data-deposit')
  before=Number(b.closest('[data-merchant-finance]')?.dataset.balance??account.finance?.balance)
  request=pendingOperations.get(account.id)
  if(request){
   deposit=request.action==='manual_deposit';sign=Math.sign(request.delta_cents);before=request.expected_balance
   amount.value=(Math.abs(request.delta_cents)/100).toFixed(2).replace('.',',');reason.value=request.reason;negativeConfirm.checked=request.allow_negative===true
   view('unknown','Consulte a solicitação anterior antes de iniciar outro ajuste.')
  }else view(Number.isSafeInteger(before)?'edit':'loading')
  sheet.showModal()
  if(phase==='loading')reloadBalance()
 })
 sheet.addEventListener('cancel',e=>{if(phase==='saving')e.preventDefault()})
 sheet.addEventListener('close',()=>{epoch++})
 $('[data-wallet-close]').onclick=()=>{if(phase!=='saving')sheet.close()}
 back.onclick=()=>{if(phase==='review')view('edit');else if(phase!=='saving')sheet.close()}
 sheet.querySelectorAll('[data-sign]').forEach(b=>b.onclick=()=>{sign=Number(b.dataset.sign);view('edit')})
 amount.oninput=()=>{preview();note.textContent=''}
 form.onsubmit=async event=>{
  event.preventDefault()
  if(phase==='done'){sheet.close();return}
  if(phase==='failed'){view('edit');return}
  if(phase==='offline'||phase==='changed'){reloadBalance();return}
  if(phase==='edit'){
   const d=delta()
   if(!Number.isSafeInteger(d)||!d||Math.abs(d)>100000000){note.textContent='Informe de R$ 0,01 a R$ 1.000.000,00, sem pontos de milhar.';return}
   if(!reason.value.trim()){note.textContent='Informe o motivo do ajuste.';return}
   if(d<0&&before+d<0&&!negativeConfirm.checked){note.textContent='Marque Permitir saldo negativo para continuar.';negativeConfirm.focus();return}
   request={action:deposit?'manual_deposit':'adjustment',delta_cents:d,expected_balance:before,operation_id:crypto.randomUUID(),reason:reason.value.trim(),...(d<0&&before+d<0?{allow_negative:true}:{})}
   view('review','Confira os valores antes de confirmar.')
   return
  }
  if(!['review','unknown'].includes(phase))return
  pendingOperations.set(account.id,request)
  view('saving','Aguardando confirmação do servidor.')
  let result
  try{
   const response=await fetch('/api/admin/accounts/'+account.id+'/finance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(30000)})
   result=await response.json()
   if(!response.ok){
    if(['INSUFFICIENT_BALANCE','NEGATIVE_BALANCE_CONFIRMATION_REQUIRED','BALANCE_CHANGED','RETRY_SAME_REFERENCE'].includes(result.error)){
     pendingOperations.delete(account.id)
     view('changed','Houve outra movimentação. Confira o saldo e revise o ajuste novamente.')
     return
    }
    throw Error()
   }
   if(!Number.isSafeInteger(result?.finance?.balance))throw Error()
  }catch{
   view('unknown','A resposta não chegou. Verifique usando a mesma referência para evitar duplicidade.')
   return
  }
  pendingOperations.delete(account.id)
  const finance=result.finance
  actual=finance.balance
  walletUpdates.set(account.id,finance)
  account.finance=finance
  for(const row of merchants)if(row.id===account.id)row.finance=finance
  auditLoaded=false
  view('done','Registro financeiro · '+request.operation_id)
  if(merchantSelected?.id===account.id){
   merchantPreviewData=null
   const block=merchantWorkspaceContent.querySelector('[data-merchant-finance]')
   if(block){
    block.dataset.balance=actual
    const metrics=block.querySelectorAll('.merchant-console-metrics strong')
    metrics[0].textContent=amountText(actual)
    metrics[0].classList.toggle('wallet-negative-value',actual<0)
    metrics[1].textContent=finance.approved
    metrics[2].textContent=finance.pending
    block.querySelector('[data-adjustment-log]').innerHTML=adjustmentHistory(result)
   }
  }else if(section==='accounts'&&session&&!merchantSelected){
   const row=mount.querySelector('[data-wallet="'+account.id+'"]')?.closest('tr')
   if(row){
    const temp=document.createElement('tr')
    temp.innerHTML=merchantAmounts(account)
    row.cells[1].replaceWith(temp.cells[0])
    row.cells[2].replaceWith(temp.cells[0])
   }
   paintWalletTotal()
  }
 }
})()

const ipBox=document.querySelector('#ip-manager'),ipForm=document.querySelector('#ip-form'),ipList=document.querySelector('#ip-list'),ipMessage=document.querySelector('#ip-message'),ipReview=document.querySelector('#ip-review'),ipMore=document.querySelector('#ip-more'),ipConfirm=document.querySelector('#ip-confirm')
let ipCursor='',ipVersion=0,ipBusy=false
async function readBlocks(cursor=''){
 const version=++ipVersion
 ipMore.hidden=true
 if(!cursor)ipList.textContent='Consultando…'
 try{
  const data=await api('ip-blocks'+(cursor?'?cursor='+encodeURIComponent(cursor):''))
  if(version!==ipVersion)return
  document.querySelector('#ip-own').textContent='Seu IP atual · '+(data.currentIP||'Indisponível')
  if(!cursor)ipList.replaceChildren()
  for(const ip of data.items){
   const row=document.createElement('div'),label=document.createElement('span'),btn=document.createElement('button')
   label.textContent=ip;btn.textContent='Desbloquear';btn.onclick=()=>reviewIP(ip,'unblock')
   row.append(label,btn);ipList.append(row)
  }
  ipCursor=data.next;ipMore.hidden=!ipCursor
  if(!ipList.childElementCount)ipList.textContent='Nenhum IP bloqueado.'
 }catch{if(version===ipVersion){ipMessage.textContent='Falha na consulta. Feche e abra novamente.';if(!cursor)ipList.textContent='Lista indisponível.'}}
}
mount.addEventListener('click',e=>{
 if(!e.target.closest('[data-ip-manager]')||ipBusy)return
 ipReview.hidden=true;ipForm.reset();ipMessage.textContent='';ipBox.showModal();readBlocks()
})
document.querySelector('#ip-close').onclick=()=>ipBox.close()
ipMore.onclick=()=>readBlocks(ipCursor)
ipForm.onsubmit=e=>{e.preventDefault();reviewIP(ipForm.elements.ip.value.trim(),'block')}
ipForm.oninput=()=>{ipReview.hidden=true}
document.querySelector('#ip-cancel').onclick=()=>{ipReview.hidden=true}
function reviewIP(ip,action){
 if(ipBusy)return
 ipReview.hidden=false;ipMessage.textContent=''
 ipReview.querySelector('p').textContent=(action==='block'?'Bloquear ':'Desbloquear ')+ip+'?'
 ipConfirm.focus()
 ipConfirm.onclick=async()=>{
  if(ipBusy)return
  ipBusy=ipConfirm.disabled=true
  try{
   await api('ip-blocks',{ip,action})
   ipMessage.textContent=action==='block'?'IP bloqueado.':'IP desbloqueado.'
   ipForm.reset();ipReview.hidden=true;await readBlocks()
  }catch(e){ipMessage.textContent=({INVALID_IP:'Informe um IPv4 ou IPv6 válido.',SELF_BLOCK:'Não é possível bloquear seu próprio IP ou prosseguir sem identificar sua conexão.'})[e.message]||'Não foi possível confirmar. Consulte a lista antes de tentar novamente.'}
  finally{ipBusy=ipConfirm.disabled=false}
 }
}

document.addEventListener('click',async event=>{
 const trigger=event.target.closest('[data-bulletin]')
 if(!trigger)return
 const seller=trigger.dataset.bulletin
 if(seller&&!/^[a-f0-9]{64}$/.test(seller))return
 const bulletinPath=seller?'accounts/'+seller+'/bulletins':'bulletins'
 const audience=seller?trigger.dataset.bulletinName||seller:'Todos os sellers'
 const d=document.createElement('dialog')
 d.className='bulletin-dialog'
 d.innerHTML='<div class="bulletin"><h2>'+ (seller?'Notificação individual':'Comunicado geral') +'</h2><button type="button" aria-label="Fechar">Fechar</button></div><p role="status">Consultando público…</p><form hidden><label>Título<input name="subject" maxlength="70" required placeholder="Ex. Manutenção programada"></label><label>Mensagem<textarea name="message" rows="4" maxlength="320" required placeholder="Escreva o aviso aos sellers"></textarea></label><section class="card" hidden><strong></strong><p></p></section><div class="actions"><button type="button" hidden>Editar</button><button class="primary">Ver prévia</button></div></form><div data-history></div>'
 document.body.append(d)
 d.querySelector('button').onclick=()=>d.close()
 d.onclose=()=>d.remove()
 d.showModal()
 const status=d.querySelector('[role=status]'),form=d.querySelector('form'),history=d.querySelector('[data-history]')
 const title=form.elements.subject,body=form.elements.message,preview=form.querySelector('section'),edit=form.querySelector('button'),send=form.querySelector('.primary')
 let busy=false
 const id=crypto.randomUUID()
 const progress=row=>'Publicado no painel · Push aceitos ou enfileirados: '+row.ok+' · Falhas: '+row.failed
 async function publish(payload){
  if(busy)return
  busy=true;send.disabled=edit.disabled=true
  history.replaceChildren()
  status.textContent='Processando comunicado…'
  try{
   let row=await api(bulletinPath,payload)
   form.hidden=true
   while(!row.done){
    status.textContent=progress(row)+' · Enviando…'
    row=await api(bulletinPath,{id:payload.id,confirm:true,resume:true})
   }
   status.textContent=progress(row)
  }catch{
   status.textContent='Envio não confirmado. Confira o histórico antes de criar outro comunicado.'
   const retry=document.createElement('button')
   retry.textContent='Retomar o mesmo envio'
   retry.onclick=()=>publish(payload)
   history.append(retry)
  }finally{busy=false}
 }
 try{
  const result=await api(bulletinPath)
  status.textContent=(seller?'Destinatário exclusivo: '+audience:result.count+' contas ativas')+' · Os últimos 20 avisos ficam no painel. '+(result.push?'Push para dispositivos inscritos.':'Push indisponível. Apenas no painel.')
  form.hidden=false
  if(result.items.length)history.innerHTML='<h3>Últimos comunicados</h3>'
  for(const row of result.items){
   const item=document.createElement('details')
   item.innerHTML='<summary>'+escaped(row.title)+' · '+escaped(formatDate(row.date))+'</summary><p>'+escaped(row.body)+'</p><small>'+progress(row)+'</small>'
   if(!row.done){
    const resume=document.createElement('button')
    resume.textContent='Continuar envio push'
    resume.onclick=()=>publish({id:row.id.slice(7),confirm:true,resume:true})
    item.append(resume)
   }
   history.append(item)
  }
 }catch{status.textContent='Não foi possível carregar o público. Feche e tente novamente.';return}
 function review(on){
  title.readOnly=body.readOnly=on
  edit.hidden=preview.hidden=!on
  preview.querySelector('strong').textContent=title.value.trim()
  preview.querySelector('p').textContent=body.value.trim()
  send.textContent=on?(seller?'Confirmar envio ao seller':'Confirmar envio a todos'):'Ver prévia'
 }
 edit.onclick=()=>review(false)
 form.onsubmit=e=>{
  e.preventDefault()
  if(!title.value.trim()||!body.value.trim())return
  if(preview.hidden)return review(true)
  publish({id,title:title.value.trim(),body:body.value.trim(),confirm:true})
 }
})

// Operational sampling and read-only wallet audit. Never changes payment states.
const opsHealth={data:null,performance:null,performanceError:'',loading:false,error:''}
const finAudit={data:null,loading:false,error:'',filters:{kind:'',merchant:'',from:'',to:''},page:1}
const opsLabels={pixup_cashin:'Pixup · Cobranças',pixup_cashout:'Pixup · Saques',pixup_query:'Pixup · Consultas',pixup_account:'Pixup · Conta',pixup_med:'Pixup · MED',asaas_cashin:'XGATE ROUTE 2 · Cobranças',asaas_query:'XGATE ROUTE 2 · Consultas',pingou_cashin:'PINGOU XGATE · Cobranças',pingou_query:'PINGOU XGATE · Consultas',supabase_sync:'Supabase · Sincronização',supabase_read:'Supabase · Leitura',push:'Notificações push',utmify:'UTMify',xtracky:'Xtracky',vega:'Vega · Webhooks'}
const finKinds={adjustment:'Ajuste de saldo',manual_deposit:'Depósito manual',sale_review:'Revisão de venda',withdrawal:'Saque'}
const finStates={manual_approved:'Aprovado manualmente · sem envio',awaiting_approval:'Aguardando aprovação',pending:'Pendente',processing:'Processando',submitting:'Enviando',checking:'Em conferência',confirmed:'Confirmado',failed:'Falhou',rejected:'Recusado',review:'Em conferência',recorded:'Registrado',paid:'Pago',canceled:'Cancelado',refunded:'Devolvido'}
const opsTime=value=>value?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'—'
const opsNum=value=>value==null?'—':Number(value).toLocaleString('pt-BR')
const opsCents=value=>value==null?'—':formatMoney(value/100)
const perfMs=(value,upper=false)=>value==null?'—':(upper?'≤ ':'')+opsNum(value)+' ms'
const perfLabels={api_pix_create:'API Pix · Criar cobrança',api_pix_status:'API Pix · Status',api_pix_token:'API Pix · Token',api_pix_webhook:'Webhooks',api_cashout:'Saques',api_transfer:'Transferências',api_checkout:'Checkout',api_admin:'Painel administrativo',api_merchant:'Painel do seller',api_auth:'Autenticação',api_other:'Outras APIs'}
function performanceView(){
 const d=opsHealth.performance,t=d?.totals,rows=d?.endpoints??[]
 return '<section class="card ops-panel"><div class="ops-panel-head"><div><h2>Central de performance</h2><p>Latência observada nos últimos 60 minutos · '+(d?'Consulta em '+opsTime(d.updated_at):'Aguardando amostras reais')+'</p></div><span class="badge">Amostragem</span></div>'+
 (opsHealth.performanceError?'<p class="notice" role="alert">'+escaped(opsHealth.performanceError)+'</p>':'')+
 (d?.partial?'<p class="notice">Cobertura parcial das observações.</p>':'')+
 '<div class="ops-metrics">'+opsMetric('Latência média',perfMs(t?.average_ms))+opsMetric('P95 aproximado',perfMs(t?.p95_upper_ms,true),'Limite da faixa')+opsMetric('P99 aproximado',perfMs(t?.p99_upper_ms,true),'Limite da faixa')+opsMetric('Amostras de latência',opsNum(t?.latency_samples),'Desde a ativação do histograma')+'</div>'+
 '<div class="ops-table"><table><thead><tr><th>Serviço / endpoint</th><th>Amostras</th><th>Erros</th><th>Média</th><th>P95 aproximado</th><th>P99 aproximado</th><th>Máximo</th></tr></thead><tbody>'+
 rows.map(r=>'<tr><td data-label="Serviço"><strong>'+escaped(perfLabels[r.service]??opsLabels[r.service]??r.service)+'</strong><small class="ops-ref">'+escaped(r.method+' '+r.route)+'</small></td><td data-label="Amostras">'+opsNum(r.samples)+'</td><td data-label="Erros">'+opsNum(r.errors)+'</td><td data-label="Média">'+perfMs(r.average_ms)+'</td><td data-label="P95">'+perfMs(r.p95_upper_ms,true)+'</td><td data-label="P99">'+perfMs(r.p99_upper_ms,true)+'</td><td data-label="Máximo">'+perfMs(r.max_ms)+'</td></tr>').join('')+
 (!rows.length?'<tr><td colspan="7">Aguardando observações reais das consultas.</td></tr>':'')+'</tbody></table></div><p class="ops-foot">Percentis aproximados por faixas; amostras anteriores sem histograma não entram no cálculo. Nenhum dado de pagamento, IP, token ou identificador de seller é registrado aqui. Estas métricas não são SLA nem total de requisições.</p></section>'
}
function opsMetric(label,value,detail=''){return '<div class="ops-metric"><small>'+escaped(label)+'</small><strong>'+escaped(value)+'</strong>'+(detail?'<small>'+escaped(detail)+'</small>':'')+'</div>'}
function opsHealthView(){
 const {data:d,loading,error}=opsHealth,items=d?.items??[]
 const sum=key=>d?items.reduce((a,r)=>a+r[key],0):null
 const tags={ok:['Aceito','ok'],error:['Erro','error'],queued:['Em fila','queued']}
 const status=r=>{const [title,tone]=tags[r.last?.outcome]??['Sem amostras','empty'];return '<span class="ops-status '+tone+'">'+title+'</span>'}
 return '<section class="ops-page"><div class="ops-heading"><div><h1>Saúde operacional</h1><p>Amostras reais de chamadas às integrações. Últimas 24 janelas horárias e performance recente.</p></div><button data-ops-refresh '+(loading?'disabled':'')+'>'+ (loading?'Atualizando…':'Atualizar')+'</button></div>'+
 (error?'<p class="notice" role="alert">'+escaped(error)+'</p>':'')+(d?.partial?'<p class="notice">Leitura parcial. Alguns registros não puderam ser consultados.</p>':'')+
 '<div class="ops-metrics">'+opsMetric('Chamadas observadas',opsNum(sum('samples')),'Amostragem, não volume total')+opsMetric('Erros observados',opsNum(sum('error')))+opsMetric('Aceites',opsNum(sum('ok')),'Não equivale à liquidação')+opsMetric('Envios em fila',opsNum(sum('queued')),'Confirmação pendente')+'</div>'+
 performanceView()+
 '<section class="card ops-panel"><div class="ops-panel-head"><div><h2>Integrações</h2><p>'+ (d?'Consultado em '+opsTime(d.updated_at):loading?'Consultando registros…':'Aguardando dados reais') +'</p></div></div><div class="ops-table"><table><thead><tr><th>Serviço</th><th>Último resultado</th><th>Amostras</th><th>Erros</th><th>Latência média</th><th>Última leitura</th><th>Último erro</th></tr></thead><tbody>'+
 items.map(r=>'<tr><td data-label="Serviço"><strong>'+escaped(opsLabels[r.service]??r.service)+'</strong></td><td data-label="Último resultado">'+status(r)+'</td><td data-label="Amostras">'+opsNum(r.samples)+'</td><td data-label="Erros">'+opsNum(r.error)+'</td><td data-label="Latência média">'+(r.average_ms==null?'—':opsNum(r.average_ms)+' ms')+'</td><td data-label="Última leitura">'+opsTime(r.last?.at)+'</td><td data-label="Último erro">'+(r.last_error?'<strong>'+escaped(r.last_error.code)+'</strong><small>'+opsTime(r.last_error.at)+'</small>':'—')+'</td></tr>').join('')+
 (!items.length?'<tr><td colspan="7">'+(loading?'Carregando…':'Nenhum dado disponível.')+'</td></tr>':'')+'</tbody></table></div><p class="ops-foot">Sem amostras não significa serviço indisponível. Aceites de push ou saque não comprovam entrega ou pagamento final. A área não executa testes financeiros.</p></section></section>'
}
async function loadOpsHealth(quiet=false){
 if(opsHealth.loading)return
 opsHealth.loading=true
 if(!quiet&&section==='health')dashboard()
 try{
  const results=await Promise.allSettled([api('health'),api('performance')])
  if(results[0].status==='fulfilled'){opsHealth.data=results[0].value;opsHealth.error='';markUpdated('health')}
  else{opsHealth.error='Não foi possível consultar o monitoramento. Os dados anteriores foram preservados.';markUpdateError('health')}
  if(results[1].status==='fulfilled'){opsHealth.performance=results[1].value;opsHealth.performanceError=''}
  else opsHealth.performanceError='Não foi possível consultar a performance agora.'
 }
 finally{opsHealth.loading=false;if(section==='health'&&session)dashboard()}
}
function financeAuditView(){
 const {data:d,loading,error,filters:f}=finAudit
 const rows=d?.items??[]
 return '<section class="ops-page"><div class="ops-heading"><div><h1>Auditoria financeira</h1><p>Movimentações registradas nas carteiras dos sellers, sem alterar saldos.</p></div><button data-fin-audit-action="refresh" '+(loading?'disabled':'')+'>'+(loading?'Consultando…':'Atualizar')+'</button></div>'+
 (error?'<p class="notice" role="alert">'+escaped(error)+'</p>':'')+(d?.partial?'<p class="notice">Leitura parcial. Os totais representam somente os registros encontrados.</p>':'')+
 '<div class="ops-metrics">'+Object.entries(finKinds).map(([k,label])=>opsMetric(label,opsNum(d?.totals?.[k]))).join('')+'</div>'+
 '<section class="card ops-panel"><form class="ops-filter" data-finance-audit-filter><label>Tipo<select name="kind"><option value="">Todos</option>'+Object.entries(finKinds).map(([key,label])=>'<option value="'+key+'" '+(f.kind===key?'selected':'')+'>'+label+'</option>').join('')+'</select></label><label>ID do seller<input name="merchant" value="'+escaped(f.merchant)+'" placeholder="Todas as contas" maxlength="64" pattern="[0-9a-f]{64}"></label><label>De<input type="date" name="from" value="'+escaped(f.from)+'"></label><label>Até<input type="date" name="to" value="'+escaped(f.to)+'"></label><button class="primary" type="submit" '+(loading?'disabled':'')+'>Consultar</button></form></section>'+
 '<section class="card ops-panel"><div class="ops-panel-head"><div><h2>Registros de carteira</h2><p>'+(d?opsNum(d.count)+' registros · Página '+d.page+' · '+opsTime(d.updated_at):'Consulte os registros reais.')+'</p></div></div><div class="ops-table"><table><thead><tr><th>Data / referência</th><th>Seller</th><th>Tipo / status</th><th>Valor</th><th>Saldo anterior</th><th>Saldo posterior</th><th>Motivo / venda</th></tr></thead><tbody>'+
 rows.map(r=>'<tr><td data-label="Data / referência">'+opsTime(r.at)+'<small class="ops-ref">'+escaped(r.id)+'</small></td><td data-label="Seller"><strong>'+escaped(r.name)+'</strong><small class="ops-ref">'+escaped(r.merchant)+'</small></td><td data-label="Tipo / status"><strong>'+escaped(finKinds[r.kind]??r.kind)+'</strong><small>'+escaped(finStates[r.status]??r.status)+'</small></td><td data-label="Valor">'+opsCents(r.amount_cents)+(r.fee_cents!=null?'<small>Taxa: '+opsCents(r.fee_cents)+'</small>':'')+(r.net_cents!=null?'<small>Líquido: '+opsCents(r.net_cents)+'</small>':'')+'</td><td data-label="Saldo anterior">'+opsCents(r.before_cents)+'</td><td data-label="Saldo posterior">'+opsCents(r.after_cents)+'</td><td data-label="Motivo / venda">'+escaped(r.reason||'—')+(r.negative_authorized?'<small class="wallet-negative-value">Débito negativo autorizado</small>':'')+(r.sale_id?'<small class="ops-ref">'+escaped(r.sale_id)+'</small>':'')+'</td></tr>').join('')+
 (!rows.length?'<tr><td colspan="7">'+(loading?'Consultando…':d?'Nenhum registro encontrado.':'Sem dados para exibir.')+'</td></tr>':'')+'</tbody></table></div><div class="ops-pagination"><button data-fin-audit-action="prev" '+(!d||d.page<=1||loading?'disabled':'')+'>Anterior</button><button data-fin-audit-action="next" '+(!d?.next||loading?'disabled':'')+'>Próxima</button></div><p class="ops-foot">Saldo anterior/posterior: valores observados nos novos ajustes. Lançamentos antigos sem esses dados aparecem com “—”. Saques exibem seu estado atual; esta consulta não é um histórico completo de transições.</p></section></section>'
}
async function loadFinanceAudit(){
 if(finAudit.loading)return
 finAudit.loading=true
 if(section==='financeAudit')dashboard()
 const q=new URLSearchParams({...finAudit.filters,page:String(finAudit.page)})
 try{finAudit.data=await api('finance-audit?'+q);finAudit.error=''}
 catch{finAudit.error='Não foi possível consultar a auditoria. Confira os filtros e tente novamente.'}
 finally{finAudit.loading=false;if(section==='financeAudit'&&session)dashboard()}
}
mount.addEventListener('submit',e=>{
 const form=e.target.closest('[data-finance-audit-filter]')
 if(!form)return
 e.preventDefault();finAudit.filters=Object.fromEntries(new FormData(form));finAudit.page=1;loadFinanceAudit()
})
mount.addEventListener('click',e=>{
 if(e.target.closest('[data-ops-refresh]'))loadOpsHealth()
 const action=e.target.closest('[data-fin-audit-action]')?.dataset.finAuditAction
 if(!action||finAudit.loading)return
 if(action==='prev'&&finAudit.data?.page>1)finAudit.page=finAudit.data.page-1
 else if(action==='next'&&finAudit.data?.next)finAudit.page=finAudit.data.page+1
 else if(action!=='refresh')return
 loadFinanceAudit()
})

// Passive, admin-only incident center. Refresh only result content, not the
// navigation, filters or scroll position.

const frAdminErrors={ROUTING_OWNER_NOT_VERIFIED:'As duas contas precisam ter o mesmo CPF/CNPJ e KYC aprovado.',INVALID_ROUTING:'Confira o destino e informe entre 1 e 99 cobranças para o destino.',RETRY_SAME_REFERENCE:'A configuração mudou. Atualize e tente novamente.'}
function frAdminMarkup(host,rule){
 host.frRule=rule
 const target=rule?.target_email??'',count=rule?.target_count??30
 host.innerHTML=(rule?'<div class="seller-route-current"><strong>'+escaped(rule.active?'Ativa':rule.enabled?'Salva · aguardando autorizações':'Desativada')+'</strong><p>Origem: '+escaped(rule.source_email)+' · destino: '+escaped(rule.target_email)+'</p><p>Autorizações: origem '+(rule.consent.source?'confirmada':'pendente')+' · destino '+(rule.consent.target?'confirmada':'pendente')+'</p><p>Reservas nesta versão: '+rule.count+' · destinadas: '+rule.assigned_to_target+'</p></div>':'<p>Nenhuma regra cadastrada.</p>')+
 '<form data-fr-admin-form><div class="form-grid"><label>Conta de destino (e-mail)<input type="email" name="target" required list="fr-seller-emails" value="'+escaped(target)+'" placeholder="seller@empresa.com"><datalist id="fr-seller-emails">'+merchants.filter(a=>a.id!==host.closest('[data-fr-admin]').dataset.frAdmin).map(a=>'<option value="'+escaped(a.email)+'">'+escaped(a.name)+'</option>').join('')+'</datalist></label><label>Cobranças para o destino a cada 100<input type="number" name="target_count" required min="1" max="99" step="1" value="'+count+'"></label></div><p>O restante permanece na origem. Salvar define a regra imediatamente. Ela começa a rotear novas cobranças após as autorizações das duas contas. Alterações não recalculam cobranças anteriores.</p><p data-fr-admin-message role="status"></p><div class="actions"><button class="primary" type="submit">Salvar roteamento</button>'+(rule?.enabled?'<button type="button" data-fr-admin-disable>Desativar regra</button>':'')+'<button type="button" data-fr-admin-refresh>Atualizar</button></div></form>'
}
async function frAdminLoad(panel,payload){
 const host=panel.querySelector('[data-fr-admin-content]')
 if(!host)return
 for(const b of host.querySelectorAll('button'))b.disabled=true
 try{
  const data=await api('accounts/'+panel.dataset.frAdmin+'/fuego-routing',payload)
  if(panel.isConnected){
   frAdminMarkup(host,data.rule)
   if(payload?.action==='propose'){
    const message=host.querySelector('[data-fr-admin-message]')
    if(message)message.textContent=data.rule?.active?'Roteamento ativo.':'Regra salva. Aguardando as autorizações das contas.'
   }
  }
 }catch(error){
  if(!panel.isConnected)return
  const message=host.querySelector('[data-fr-admin-message]')
  if(message){message.textContent=frAdminErrors[error.message]??'Não foi possível salvar a regra.';for(const b of host.querySelectorAll('button'))b.disabled=false}
  else host.innerHTML='<p role="alert">Não foi possível consultar a regra.</p><button type="button" data-fr-admin-refresh>Atualizar</button>'
 }
}
// Saving an unchanged rule must not create a new version or discard existing
// consent/counters. Only a genuinely new proposal is submitted to the server.
function frAdminDecision(rule,email,count){
 if(!rule?.enabled)return 'save'
 if(rule.target_email?.trim().toLowerCase()===email&&rule.target_count===count)return 'unchanged'
 return 'confirm-change'
}
document.addEventListener('submit',async event=>{
 const form=event.target.closest('[data-fr-admin-form]')
 if(!form)return
 event.preventDefault();event.stopImmediatePropagation()
 if(form.dataset.frBusy==='1')return
 const panel=form.closest('[data-fr-admin]'),host=panel.querySelector('[data-fr-admin-content]')
 const data=new FormData(form),email=String(data.get('target')).trim().toLowerCase(),count=Number(data.get('target_count'))
 const decision=frAdminDecision(host.frRule,email,count)
 if(decision==='unchanged'){
  // Refresh read-only so external config changes are not overwritten.
  await frAdminLoad(panel)
  const message=host.querySelector('[data-fr-admin-message]')
  if(message&&!message.textContent)message.textContent='Nenhuma nova regra foi criada. Configuração atual consultada.'
  return
 }
 if(decision==='confirm-change'&&!window.confirm('Substituir a regra vigente? A nova configuração exige autorização das duas contas. Cobranças anteriores não serão alteradas.'))return
 form.dataset.frBusy='1'
 const submit=form.querySelector('button[type="submit"]')
 if(submit)submit.disabled=true
 try{
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email))
  const target=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
  await frAdminLoad(panel,{action:'propose',target,target_count:count})
 }catch{
  const message=host.querySelector('[data-fr-admin-message]')
  if(message)message.textContent='Não foi possível preparar a configuração. Tente novamente.'
 }finally{
  if(form.isConnected){form.dataset.frBusy='';if(submit)submit.disabled=false}
 }
},true)
document.addEventListener('click',event=>{
 const b=event.target.closest('[data-fr-admin-disable],[data-fr-admin-refresh]')
 if(!b)return
 if(b.hasAttribute('data-fr-admin-refresh')){void frAdminLoad(b.closest('[data-fr-admin]'));return}
 if(window.confirm('Desativar o roteamento para novas cobranças?'))void frAdminLoad(b.closest('[data-fr-admin]'),{action:'disable'})
})

const errorDesk={data:null,loading:false,error:'',period:60,service:'',severity:'',http:'',stage:'',sort:'recent',search:'',selected:'',page:1}
const errorServiceLabels={...opsLabels,api_pix_create:'API Pix · Geração',api_pix_status:'API Pix · Consulta',api_pix_token:'API Pix · Token',api_pix_webhook:'Webhooks recebidos',api_cashout:'API · Saques',api_transfer:'API · Transferências',api_checkout:'API · Checkout',api_auth:'Autenticação',api_admin:'Painel administrativo',api_merchant:'Painel do seller',api_other:'Outras rotas da API'}
const errorSeverityLabels={critical:'Crítico',error:'Erro',warning:'Atenção',info:'Rejeição / validação',ok:'Normal'}
const errorStageLabels={gateway:'Gateway Fuego',oauth:'Autenticação da adquirente (OAuth)',resource:'Operação na adquirente',storage:'Banco / armazenamento',delivery:'Entrega de integração',integration:'Integração',unknown:'Etapa não registrada'}
const errorHttpLabels={0:'Sem resposta HTTP',400:'Requisição inválida',401:'Não autenticado',403:'Acesso negado',404:'Não encontrado',409:'Conflito',422:'Validação recusada',429:'Muitas requisições',500:'Erro interno',502:'Resposta inválida do upstream',503:'Serviço indisponível',504:'Tempo esgotado'}
const errorHttpText=e=>e.status?e.status+' · '+(errorHttpLabels[e.status]??'Resposta HTTP'):'Sem resposta HTTP registrada'
const errorRate=(e,n)=>Number.isFinite(e)&&n>0?new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1}).format(e/n):'—'
const errorStateLabels={critical:'Crítico observado',warning:'Instabilidade possível',recovering:'Sinal de recuperação',observed:'Resposta observada',unknown:'Sem sinal recente'}
const errorStateTone={critical:'critical',warning:'warning',recovering:'warning',observed:'ok',unknown:'info'}
const errorCodeLabels={RATE_LIMIT:'Limite de requisições',HTTP_429:'Limite de requisições',TIMEOUT:'Tempo de resposta excedido',TRANSPORT:'Falha de comunicação',AUTH:'Falha de autenticação do provedor',INVALID_RESPONSE:'Resposta inesperada do provedor',UNAVAILABLE:'Serviço indisponível',SERVICE_UNAVAILABLE:'Serviço indisponível',ACQUIRER_CONNECTION_TIMEOUT:'Tempo de resposta da adquirente excedido',CHARGE_SERVICE_UNAVAILABLE:'Serviço de geração indisponível',CHARGE_NOT_CONFIRMED:'Cobrança ainda não confirmada',CHARGE_NOT_READY:'Cobrança ainda não disponível',ACQUIRER_DAILY_LIMIT:'Limite diário da adquirente',ACQUIRER_AMOUNT_LIMIT:'Limite de valor da adquirente',ACQUIRER_CASHIN_NOT_AUTHORIZED:'Entrada Pix não autorizada',INVALID_TOKEN:'Token inválido',NOT_SIGNED_IN:'Sessão não autenticada',MERCHANT_PIX_PAUSED:'Pix pausado para o seller',OK:'Resposta lenta',QUEUED:'Resposta em fila lenta',INSUFFICIENT_BALANCE:'Saldo disponível insuficiente',NEGATIVE_BALANCE_CONFIRMATION_REQUIRED:'Confirmação de débito negativo necessária',BALANCE_CHANGED:'Saldo alterado durante a revisão',RETRY_SAME_REFERENCE:'Conflito de gravação; conferir referência',REFERENCE_CONFLICT:'Referência já usada com outros dados',WALLET_LEDGER_INVALID:'Inconsistência no cálculo do ledger',TOO_MANY_ATTEMPTS:'Muitas tentativas de autenticação',WITHDRAWAL_UNAVAILABLE:'Saque indisponível',STORAGE_NOT_CONFIGURED:'Armazenamento indisponível'}
const errorLabel=r=>errorServiceLabels[r.service]??r.service
const errorDescription=e=>errorCodeLabels[e.code]??(e.status>=500?'Falha no processamento da requisição':e.status>=400?'Requisição rejeitada':e.outcome==='error'?'Falha registrada na integração':'Resposta acima do tempo esperado')
const errorMs=ms=>ms==null?'—':ms>=1000?(ms/1000).toLocaleString('pt-BR',{maximumFractionDigits:2})+' s':opsNum(ms)+' ms'
const errorTag=(tone,label)=>'<span class="err-tag '+escaped(tone)+'"><i></i>'+escaped(label)+'</span>'
function errorMonitorView(){
 const o=(value,label,current)=>'<option value="'+escaped(value)+'" '+(String(value)===String(current)?'selected':'')+'>'+escaped(label)+'</option>'
 return '<section class="ops-page err-center"><div class="ops-heading err-heading"><div><h1>Central de erros</h1><p>Monitoramento de requisições e integrações da Fuego Pay.</p></div><div class="err-actions"><label><span>Período</span><select data-err-period>'+[[15,'15 minutos'],[60,'Última hora'],[360,'6 horas'],[1440,'24 horas']].map(([v,l])=>o(v,l,errorDesk.period)).join('')+'</select></label><button type="button" data-err-refresh>'+adminIcon('reports')+' Atualizar</button></div></div>'+
 '<div class="err-results" data-err-overview>'+errorOverview()+'</div>'+
 '<section class="card ops-panel err-incidents"><div class="ops-panel-head"><div><h2>Registro de ocorrências</h2><p>Erros e lentidão agrupados por serviço e código.</p></div><button type="button" data-err-export>'+adminIcon('reports')+' Exportar CSV</button></div>'+
 '<div class="err-filters"><label>Pesquisar<input type="search" data-err-search placeholder="Código, serviço ou erro" maxlength="100" value="'+escaped(errorDesk.search)+'"></label><label>Serviço<select data-err-service>'+o('','Todos os serviços',errorDesk.service)+Object.entries(errorServiceLabels).map(([v,l])=>o(v,l,errorDesk.service)).join('')+'</select></label><label>Gravidade<select data-err-severity>'+o('','Todas',errorDesk.severity)+Object.entries(errorSeverityLabels).filter(([v])=>v!=='ok').map(([v,l])=>o(v,l,errorDesk.severity)).join('')+'</select></label><label>HTTP<select data-err-http>'+o('','Todos',errorDesk.http)+o('0','Sem resposta HTTP',errorDesk.http)+o('4xx','4xx · Cliente',errorDesk.http)+o('5xx','5xx · Servidor',errorDesk.http)+[...new Set([401,403,409,422,429,500,502,503,504,...(errorDesk.data?.http_statuses??[]).map(r=>r.status).filter(v=>v>0),...(Number(errorDesk.http)>0?[Number(errorDesk.http)]:[])])].sort((a,b)=>a-b).map(v=>o(v,String(v)+' · '+(errorHttpLabels[v]??'Resposta HTTP'),errorDesk.http)).join('')+'</select></label><label>Etapa<select data-err-stage>'+o('','Todas as etapas',errorDesk.stage)+Object.entries(errorStageLabels).map(([v,l])=>o(v,l,errorDesk.stage)).join('')+'</select></label><label>Ordenar<select data-err-sort>'+[['recent','Mais recentes'],['severity','Mais graves'],['count','Mais recorrentes'],['latency','Maior latência']].map(([v,l])=>o(v,l,errorDesk.sort)).join('')+'</select></label><button type="button" data-err-clear>Limpar filtros</button></div><div data-err-events>'+errorEvents()+'</div></section>'+
 '<p class="ops-foot">Monitoramento passivo por amostragem, com janelas de 5 minutos e retenção aproximada de 24 horas. Os totais são observações, não o volume exato de requisições; API e integrações podem registrar a mesma operação. A ausência de registros não garante disponibilidade. Nunca são exibidos tokens, IPs, chaves Pix, documentos ou corpos de requisição.</p></section>'
}
function errorOverview(){
 const d=errorDesk.data,t=d?.totals,services=d?.services??[],critical=services.filter(s=>s.state==='critical').length,warning=services.filter(s=>['warning','recovering'].includes(s.state)).length,observed=services.filter(s=>s.state==='observed').length
 const level=critical?'critical':warning?'warning':observed?'ok':'info'
 const status=critical?'Falha crítica observada':warning?'Sinais de instabilidade':observed?'Respostas recentes observadas':'Aguardando observações'
 let message=critical?critical+' serviço(s) com falha crítica recente. Verifique o registro.':warning?warning+' serviço(s) com erros, lentidão ou sinais de recuperação nos últimos 15 minutos.':observed?observed+' serviço(s) com respostas recentes; consulte os demais abaixo.':'Ainda não há sinal recente suficiente para avaliar a disponibilidade.'
 if(errorDesk.error)message='Falha ao atualizar. '+(d?'Os dados anteriores continuam visíveis.':'Tente novamente.')
 const stats=[['Erros críticos',opsNum(t?.critical),'Falhas de alto impacto','critical'],['Erros HTTP / integração',opsNum(t?.errors),'Inclui rejeições previstas','error'],['Alertas de atenção',opsNum(t?.warnings),'Limites e respostas lentas','warning'],['Latência média',errorMs(t?.average_ms),t?.max_ms==null?'Sem medições':'Pico '+errorMs(t.max_ms),'neutral'],['Chamadas observadas',opsNum(t?.samples),'Amostras, não volume total','neutral'],['Taxa de erros',errorRate(t?.errors,t?.samples),'Sobre as amostras do período','neutral']]
 const timeline=d?.timeline??[],max=Math.max(1,...timeline.map(x=>x.errors+x.warnings-(x.warning_errors??0))),time=at=>new Date(at).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'})
 const plot=timeline.map(x=>{const c=x.critical,other=Math.max(0,x.errors-c-(x.warning_errors??0)),warn=Math.max(0,x.warnings);return '<div class="err-bar-slot" title="'+escaped(time(x.at)+' · '+c+' críticas · '+x.errors+' erros · '+warn+' alertas')+'"><div class="err-bar-stack"><i class="err-bar-warn" style="height:'+Math.round(warn/max*100)+'%"></i><i class="err-bar-error" style="height:'+Math.round(other/max*100)+'%"></i><i class="err-bar-critical" style="height:'+Math.round(c/max*100)+'%"></i></div></div>'}).join('')
 const sorted=[...services].sort((a,b)=>({critical:0,warning:1,recovering:2,observed:3,unknown:4}[a.state]-{critical:0,warning:1,recovering:2,observed:3,unknown:4}[b.state])||b.errors-a.errors)
 return '<div class="err-signal '+level+'"><div class="err-signal-icon">'+adminIcon('errorMonitor')+'</div><div><strong>'+escaped(status)+'</strong><p>'+escaped(message)+'</p></div><div class="err-signal-time">'+errorTag(errorDesk.loading?'info':errorDesk.error?'warning':'ok',errorDesk.loading?'Consultando':errorDesk.error?'Leitura indisponível':autoRefresh?'Atualização automática':'Pausado')+'<small>'+ (d?'Última leitura: '+opsTime(d.updated_at):'Sem leitura registrada')+'</small></div></div>'+
 (d?.partial?'<p class="notice" role="alert">Leitura parcial: alguns registros não puderam ser consultados ou atingiram o limite de agregação.</p>':'')+
 '<div class="err-metrics">'+stats.map(([name,value,detail,tone])=>'<div class="ops-metric err-kpi '+tone+'"><small>'+name+'</small><strong>'+escaped(value)+'</strong><small>'+escaped(detail)+'</small></div>').join('')+'</div>'+
 '<div class="err-analysis"><section class="card ops-panel err-chart"><div class="ops-panel-head"><div><h2>Ocorrências ao longo do tempo</h2><p>Horário de Brasília · amostras agrupadas</p></div></div>'+(timeline.length?'<div class="err-chart-legend"><span><i class="err-bar-critical"></i>Críticos</span><span><i class="err-bar-error"></i>Outros erros</span><span><i class="err-bar-warn"></i>Alertas</span></div><div class="err-plot" aria-label="Histórico de ocorrências por horário">'+plot+'</div><div class="err-chart-axis"><span>'+time(timeline[0].at)+'</span><span>'+time(timeline[Math.floor(timeline.length/2)].at)+'</span><span>'+time(timeline.at(-1).at)+'</span></div>':'<div class="err-empty">Aguardando as primeiras medições.</div>')+'<div class="err-chart-footer"><span>Respostas com 5 s ou mais</span><strong>'+opsNum(t?.slow)+'</strong></div></section>'+
 '<section class="card ops-panel err-services"><div class="ops-panel-head"><div><h2>Estado dos serviços</h2><p>Últimos sinais dentro do período · até 15 min</p></div></div><div class="err-service-list">'+(sorted.length?sorted.map(s=>'<button type="button" class="err-service-row" data-err-service-pick="'+escaped(s.service)+'"><span><strong>'+escaped(errorLabel(s))+'</strong><small>'+opsNum(s.errors)+' erros · '+errorMs(s.average_ms)+'</small></span>'+errorTag(errorStateTone[s.state]??'info',errorStateLabels[s.state]??'Sem sinal')+'</button>').join(''):'<div class="err-empty">Nenhum serviço consultado.</div>')+'</div></section></div>'+errorBreakdown(d)
}
function errorBreakdown(d){
 const sections=[['Respostas HTTP',d?.http_statuses??[],r=>r.status?String(r.status)+' · '+(errorHttpLabels[r.status]??'Resposta HTTP'):'Sem resposta HTTP','http',r=>String(r.status)],['Etapas com falhas',d?.stages??[],r=>errorStageLabels[r.stage]??'Etapa desconhecida','stage',r=>r.stage]]
 return '<div class="err-breakdowns">'+sections.map(([title,rows,label,kind,key])=>'<section class="card ops-panel err-breakdown"><div class="ops-panel-head"><div><h2>'+title+'</h2><p>Distribuição dos erros amostrados no período</p></div></div>'+(rows.length?rows.slice(0,8).map(r=>'<button type="button" data-err-pick-kind="'+kind+'" data-err-pick-value="'+escaped(key(r))+'"><span>'+escaped(label(r))+'</span><strong>'+opsNum(r.count)+'</strong><span class="err-meter"><i style="width:'+Math.round(r.count/Math.max(1,d.totals.errors)*100)+'%"></i></span><small>'+errorRate(r.count,d.totals.errors)+'</small></button>').join(''):'<p class="err-empty">Sem erros registrados.</p>')+'</section>').join('')+'</div>'
}
function filteredErrors(){
 const q=errorDesk.search.trim().toLocaleLowerCase('pt-BR'),http=errorDesk.http
 const rank={critical:0,error:1,warning:2,info:3,ok:4}
 return (errorDesk.data?.events??[]).filter(e=>(!errorDesk.service||e.service===errorDesk.service)&&(!errorDesk.severity||e.severity===errorDesk.severity)&&(!errorDesk.stage||(e.stage??'unknown')===errorDesk.stage)&&(!http||(http==='4xx'?e.status>=400&&e.status<500:http==='5xx'?e.status>=500:e.status===Number(http)))&&(!q||[e.code,errorLabel(e),errorDescription(e),errorSeverityLabels[e.severity],e.status,e.method,e.route,e.provider_code,errorStageLabels[e.stage],...(e.observations??[]).map(x=>x.id)].join(' ').toLocaleLowerCase('pt-BR').includes(q))).sort((a,b)=>errorDesk.sort==='severity'?(rank[a.severity]-rank[b.severity]||b.last-a.last):errorDesk.sort==='count'?(b.count-a.count||b.last-a.last):errorDesk.sort==='latency'?(b.peak_ms-a.peak_ms||b.last-a.last):b.last-a.last)
}
function errorTriage(e){
 const code=e.provider_code??e.code
 if(['IP_BLOCKED_TEMPORARILY','IP_NOT_ALLOWED','IP_NOT_WHITELISTED'].includes(code))return ['Restrição de acesso informada pela adquirente','Verifique a política de IP autorizado, o prazo do bloqueio e o status da credencial. Não tente contornar o bloqueio.']
 if(e.status===429||['RATE_LIMIT','RATE_LIMIT_EXCEEDED','TOO_MANY_REQUESTS','LIMIT'].includes(code))return ['Limitação de tráfego observada','Compare o serviço e a etapa; verifique os limites e a taxa de chamadas. Consulte o prazo de nova tentativa quando fornecido pelo serviço.']
 if(e.stage==='oauth')return ['Falha observada na autenticação da adquirente','Verifique configuração, permissões e validade da credencial no backend e a resposta da adquirente. Não exponha o token.']
 if(['TIMEOUT','TRANSPORT','TRANSPORT_TIMEOUT','TRANSPORT_FAILURE','ACQUIRER_CONNECTION_TIMEOUT'].includes(code)||e.status===504)return ['Comunicação interrompida ou prazo excedido','Verifique a disponibilidade e latência da integração. Em operações financeiras sem confirmação, consulte a referência original e concilie antes de tentar novamente.']
 if(e.status>=500||e.severity==='critical')return ['Falha de processamento ou dependência','Compare a etapa, códigos e latência com o monitor de integrações. Consulte a conciliação antes de reprocessar qualquer pagamento. A localização exata da causa pode exigir logs adicionais.']
 if(e.status===409)return ['Conflito ou mudança concorrente','Consulte o estado mais recente da operação e preserve a referência original para evitar duplicidade.']
 if(e.status===401||e.status===403)return ['Rejeição de acesso','Verifique a sessão ou permissões da credencial na etapa indicada. Rejeições isoladas não comprovam indisponibilidade.']
 if(e.status===422||e.status===400||e.severity==='info')return ['Validação ou regra esperada','Confira os parâmetros e regras do serviço. Observe recorrência fora do padrão antes de tratar como falha crítica.']
 return ['Lentidão ou resultado inesperado','Compare as amostras e verifique a recorrência e o estado recente do serviço.']
}
function errorIncidentDetail(e){
 const [cause,action]=errorTriage(e),metrics=[['Serviço',errorLabel(e)],['Etapa',errorStageLabels[e.stage]??'Não registrada'],['Método e rota',(e.method??'—')+' '+(e.route??'Rota não registrada')],['Código Fuego / integração',e.code],['Código informado pela adquirente',e.provider_code??'Não informado / não registrado'],['HTTP',errorHttpText(e)],['Primeira observação',opsTime(e.first)],['Última observação',opsTime(e.last)],['Ocorrências amostradas',opsNum(e.count)],['Latência média',errorMs(e.average_ms)],['Menor latência registrada',errorMs(e.min_ms)],['Pico de latência',errorMs(e.peak_ms)],['Respostas de 5 s ou mais',opsNum(e.slow)],['Janela entre primeiro e último registro',errorMs(Math.max(0,e.last-e.first))]]
 return '<div class="err-detail err-detail-rich"><div><div class="err-detail-title">'+errorTag(e.severity,errorSeverityLabels[e.severity])+'<h3>'+escaped(errorDescription(e))+'</h3></div><p>'+escaped(errorLabel(e))+' · '+escaped(e.code)+'</p></div><div class="err-detail-actions"><button type="button" data-err-copy>Copiar diagnóstico</button><button type="button" data-err-close>Fechar detalhes</button></div><dl>'+metrics.map(([label,value])=>'<div><dt>'+escaped(label)+'</dt><dd>'+escaped(value)+'</dd></div>').join('')+'</dl><div class="err-triage"><h4>Interpretação do sinal</h4><p><strong>'+escaped(cause)+'</strong></p><p>'+escaped(action)+'</p></div><div class="err-trace"><h4>Amostras individuais recentes</h4><p>Referências internas do monitor (não são IDs de transação ou de requisição da adquirente).</p>'+((e.observations??[]).length?'<div class="err-trace-list">'+e.observations.map(r=>'<div><span>'+escaped(opsTime(r.at))+'</span><strong>'+escaped(errorMs(r.ms))+'</strong><code>'+escaped(r.id)+'</code></div>').join('')+'</div>':'<p>Detalhe individual não registrado nas amostras antigas.</p>')+'</div></div>'
}
function errorEvents(){
 const all=filteredErrors(),pages=Math.max(1,Math.ceil(all.length/15));errorDesk.page=Math.max(1,Math.min(pages,errorDesk.page))
 const e=all.find(r=>r.id===errorDesk.selected)
 const detail=e?errorIncidentDetail(e):''
 return (errorDesk.data?.truncated?'<p class="ops-foot">Exibindo os 150 grupos mais recentes; indicadores acima incluem todos os grupos lidos.</p>':'')+
 '<div class="err-event-summary"><span>'+all.length+' grupos encontrados</span><span>Página '+errorDesk.page+' de '+pages+'</span></div>'+detail+
 '<div class="ops-table err-event-table"><table><thead><tr><th>Gravidade</th><th>Serviço / código</th><th>HTTP</th><th>Amostras</th><th>Pico</th><th>Última ocorrência</th><th></th></tr></thead><tbody>'+
 all.slice((errorDesk.page-1)*15,errorDesk.page*15).map(r=>'<tr><td data-label="Gravidade">'+errorTag(r.severity,errorSeverityLabels[r.severity])+'</td><td data-label="Serviço / código"><strong>'+escaped(errorLabel(r))+'</strong><small>'+escaped(errorDescription(r))+' · '+escaped(r.code)+'</small>'+(r.route?'<small class="err-route">'+escaped((r.method??'')+' '+r.route)+'</small>':'')+(r.provider_code?'<small>'+escaped(r.provider_code)+'</small>':'')+'</td><td data-label="HTTP">'+(r.status||'—')+'</td><td data-label="Amostras">'+opsNum(r.count)+'</td><td data-label="Pico">'+errorMs(r.peak_ms)+'</td><td data-label="Última ocorrência">'+opsTime(r.last)+'</td><td data-label="Detalhes"><button type="button" data-err-detail="'+escaped(r.id)+'">Detalhes</button></td></tr>').join('')+
 (!all.length?'<tr><td colspan="7" class="err-empty">'+(errorDesk.loading?'Consultando registros…':errorDesk.error&&!errorDesk.data?'Não foi possível consultar os registros.':errorDesk.data?'Nenhuma ocorrência encontrada neste filtro.':'Aguardando dados reais.')+'</td></tr>':'')+'</tbody></table></div><div class="ops-pagination"><button type="button" data-err-page="-1" '+(errorDesk.page<=1?'disabled':'')+'>Anterior</button><button type="button" data-err-page="1" '+(errorDesk.page>=pages?'disabled':'')+'>Próxima</button></div>'
}
function renderErrorDesk(onlyEvents=false){
 if(section!=='errorMonitor'||!session)return
 const events=mount.querySelector('[data-err-events]'),overview=mount.querySelector('[data-err-overview]')
 if(events){const left=events.querySelector('.ops-table')?.scrollLeft??0;events.innerHTML=errorEvents();prepareAdminTables(events);const table=events.querySelector('.ops-table');if(table)table.scrollLeft=left}
 if(!onlyEvents&&overview){const top=overview.querySelector('.err-service-list')?.scrollTop??0;overview.innerHTML=errorOverview();const list=overview.querySelector('.err-service-list');if(list)list.scrollTop=top}
}
async function loadErrorMonitor(){
 if(errorDesk.loading)return
 errorDesk.loading=true;const period=errorDesk.period;if(!errorDesk.data)renderErrorDesk()
 try{const d=await api('error-monitor?minutes='+period);if(errorDesk.period===period){errorDesk.data=d;errorDesk.error='';markUpdated('errorMonitor')}}
 catch{if(errorDesk.period===period){errorDesk.error='CONSULT_FAILED';markUpdateError('errorMonitor')}}
 finally{errorDesk.loading=false;if(errorDesk.period!==period){if(section==='errorMonitor')void loadErrorMonitor()}else renderErrorDesk()}
}
mount.addEventListener('change',e=>{
 if(section!=='errorMonitor')return
 if(e.target.matches('[data-err-period]')){errorDesk.period=Number(e.target.value);errorDesk.data=null;errorDesk.error='';errorDesk.page=1;errorDesk.selected='';void loadErrorMonitor();renderErrorDesk()}
 for(const key of ['service','severity','http','stage','sort'])if(e.target.matches('[data-err-'+key+']')){errorDesk[key]=e.target.value;errorDesk.page=1;errorDesk.selected='';renderErrorDesk(true)}
})
mount.addEventListener('input',e=>{if(section==='errorMonitor'&&e.target.matches('[data-err-search]')){errorDesk.search=e.target.value;errorDesk.page=1;errorDesk.selected='';renderErrorDesk(true)}})
mount.addEventListener('click',e=>{
 if(section!=='errorMonitor')return
 const b=e.target.closest('button');if(!b)return
 if(b.hasAttribute('data-err-refresh'))void loadErrorMonitor()
 else if(b.hasAttribute('data-err-detail')){errorDesk.selected=b.dataset.errDetail;renderErrorDesk(true);mount.querySelector('.err-detail')?.scrollIntoView({block:'nearest',behavior:'instant'})}
 else if(b.hasAttribute('data-err-close')){errorDesk.selected='';renderErrorDesk(true)}
 else if(b.hasAttribute('data-err-page')){errorDesk.page+=Number(b.dataset.errPage);renderErrorDesk(true)}
 else if(b.hasAttribute('data-err-clear')){Object.assign(errorDesk,{service:'',severity:'',http:'',stage:'',sort:'recent',search:'',page:1,selected:''});for(const s of ['service','severity','http','stage','sort','search'])mount.querySelector('[data-err-'+s+']').value=errorDesk[s];renderErrorDesk(true)}
 else if(b.hasAttribute('data-err-service-pick')){errorDesk.service=b.dataset.errServicePick;errorDesk.page=1;errorDesk.selected='';mount.querySelector('[data-err-service]').value=errorDesk.service;renderErrorDesk(true);mount.querySelector('.err-incidents')?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}
 else if(b.hasAttribute('data-err-pick-kind')){const key=b.dataset.errPickKind;if(!['http','stage'].includes(key))return;const select=mount.querySelector('[data-err-'+key+']');if(!Array.from(select.options).some(o=>o.value===b.dataset.errPickValue)){const option=document.createElement('option');option.value=b.dataset.errPickValue;option.textContent=b.dataset.errPickValue;select.append(option)}errorDesk[key]=b.dataset.errPickValue;select.value=errorDesk[key];errorDesk.selected='';errorDesk.page=1;renderErrorDesk(true);mount.querySelector('.err-incidents')?.scrollIntoView({block:'start'})}
 else if(b.hasAttribute('data-err-copy')){const r=filteredErrors().find(e=>e.id===errorDesk.selected);if(!r)return;const report={service:errorLabel(r),severity:r.severity,method:r.method??null,route:r.route??null,stage:r.stage??null,code:r.code,provider_code:r.provider_code??null,status:r.status||null,samples:r.count,first:new Date(r.first).toISOString(),last:new Date(r.last).toISOString(),average_ms:r.average_ms??null,peak_ms:r.peak_ms,observations:r.observations??[]};navigator.clipboard.writeText(JSON.stringify(report,null,2)).then(()=>{b.textContent='Diagnóstico copiado'}).catch(()=>{b.textContent='Não foi possível copiar'})}
 else if(b.hasAttribute('data-err-export')){
  const rows=[['Gravidade','Serviço','Método','Rota','Etapa','Código','Código da adquirente','HTTP','Amostras','Primeira observação (UTC)','Última observação (UTC)','Média (ms)','Mínimo (ms)','Pico (ms)','Lentas'],...filteredErrors().map(r=>[errorSeverityLabels[r.severity],errorLabel(r),r.method??'',r.route??'',errorStageLabels[r.stage]??'',r.code,r.provider_code??'',r.status||'',r.count,new Date(r.first).toISOString(),new Date(r.last).toISOString(),r.average_ms??'',r.min_ms??'',r.peak_ms,r.slow])]
  const csv=rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(';')).join('\r\n'),href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=href;a.download='fuego-erros.csv';a.click();setTimeout(()=>URL.revokeObjectURL(href),1000)
 }
})
