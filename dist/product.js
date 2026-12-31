const baseRender=render
const baseShow=show
const baseNavigate=navigate
Object.assign(pages,{'Clientes':'home','Reembolsos e contestação':'arrows','Integrações':'layers','Notificações e suporte':'bell'})
let draft=load('fuego-draft',{amount:'R$ 149,90',description:'',method:'Pix',expiry:'30'})
let filters={text:'',method:'',status:'',period:'',from:'',until:''}
let activeTab={}
let generated
const groups={
 Operação:['Visão geral','Transações','Cobranças','Checkout','Clientes'],
 Financeiro:['Carteira','Relatórios','Reembolsos e contestação'],
 Ajustes:['Integrações','Notificações e suporte','Configurações']
}
const statuses=['Pago','Pendente','Não creditado','Pix expirado','Recusado','Reembolsado']
const demo= '<p class="demo-note">Ambiente de teste · Dados fictícios</p>'
function menu(){
 return Object.entries(groups).map(([title,items])=>'<div class="nav-group">'+title+'</div>'+items.map(name=>{const label=name==='Cobranças'?'Cobranças e comprovantes':name;return '<button class="plain merchant-nav-item" type="button" title="'+label+'" aria-label="'+label+'" data-page="'+name+'" '+(name===page?'aria-current="page"':'')+'>'+icon(({Clientes:'users','Reembolsos e contestação':'refund'})[name]||pages[name])+'<span class="merchant-nav-label">'+label+'</span></button>'}).join('')).join('')
}
function list(items){
 return '<ul class="detail-list">'+items.map(item=>'<li>'+item+'</li>').join('')+'</ul>'
}
function totals(items){
 return '<div class="summary">'+items.map(([label,value])=>'<div><small>'+label+'</small><strong>'+value+'</strong></div>').join('')+'</div>'
}
function choices(name,items,value=''){
 return '<select aria-label="'+name+'" data-filter="'+name+'">'+items.map(([val,label])=>'<option value="'+val+'" '+(val===value?'selected':'')+'>'+label+'</option>').join('')+'</select>'
}
function txItems(){
 const cutoff={'7':7,'30':30,'90':90}[filters.period]
 const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'})
 const within=item=>{
  if(!cutoff&&!filters.from&&!filters.until)return true
  const stamp=Date.parse(item[6])
  if(!Number.isFinite(stamp))return false
  const day=date.format(stamp)
  if(filters.from||filters.until)return (!filters.from||day>=filters.from)&&(!filters.until||day<=filters.until)
  return day>=date.format(Date.now()-(cutoff-1)*86400000)&&day<=date.format(Date.now())
 }
 return [...charges,...seed].filter(item=>
  (!filters.method||item[2]===filters.method)&&
  (!filters.status||item[4]===filters.status||(filters.status==='Não creditado'&&item[8]==='not_credited_here')||(filters.status==='Pix expirado'&&item[4]==='Expirado')||(filters.status==='Pago'&&item[4]==='Paga · manual')||(filters.status==='Pendente'&&item[4]==='Pendente · manual'))&&
  within(item)&&
  item.join(' ').toLowerCase().includes(filters.text.toLowerCase())
 )
}
function filtersMarkup(){
 const search='<input data-filter="text" type="search" aria-label="Buscar cobrança" placeholder="Buscar cobrança" value="'+escapeHtml(filters.text)+'">'
 const segments=[['','Todas'],['Pago','Aprovadas'],['Pendente','Pendentes']]
 const extra='<label>Método'+choices('method',[['','Todos'],['Pix','Pix'],['Cartão','Cartão'],['Link','Link']],filters.method)+'</label>'+
  '<label>Status'+choices('status',[['','Todos'],...statuses.map(status=>[status,status])],filters.status)+'</label>'+
  '<label>Período'+choices('period',[['','Todo o período'],['7','7 dias'],['30','30 dias'],['90','90 dias']],filters.period)+'</label>'+
  '<label>De<input type="date" data-filter="from" value="'+filters.from+'"></label><label>Até<input type="date" data-filter="until" value="'+filters.until+'"></label><button type="button" data-clear-sales>Limpar</button>'+button('Exportar CSV','export')
 return '<div class="filterbar"><label class="sale-search">'+icon('search')+search+'</label><div class="sale-segments" aria-label="Status da venda">'+
  segments.map(([value,label])=>'<button type="button" data-sale-filter="'+value+'" aria-pressed="'+(filters.status===value)+'">'+label+'</button>').join('')+
  '</div><details class="sale-filter-options"><summary>Mais filtros</summary><div>'+extra+'</div></details></div>'
}
let chargeMetadata=load('fuego-charge-meta',{})
let refundRecords=load('fuego-refunds',[])
let webhook=load('fuego-webhook','')
let payout
let selectedTransaction
let enrollment=0
let notificationRead=load('fuego-notice-read',false)
const clients=[]
const save=(key,value)=>localStorage.setItem(storageKey(key),JSON.stringify(value))
function tabset(section,names){
 const selected=activeTab[section]??names[0]
 return '<div class="subnav" role="tablist" aria-label="'+section+'">'+names.map(name=>'<button role="tab" aria-selected="'+(selected===name)+'" data-tab="'+name+'">'+name+'</button>').join('')+'</div>'
}
const formInput=(label,name,type='text',value='',extra='')=>'<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+escapeHtml(value)+'" '+extra+' required></label>'
const footer=label=>'<div class="flow-footer"><button class="primary full">'+label+'</button></div>'
const area={
 'Clientes':()=>panel('Clientes','<input id="client-search" class="search" placeholder="Buscar cliente" aria-label="Buscar cliente"><div id="clients">'+clientRows('')+'</div>'),
 'Reembolsos e contestação':()=>{
  const tabs=tabset(page,['Reembolsos','Contestações'])
  return tabs+(activeTab[page]==='Contestações'?panel('Contestações Pix (MED)','<div id="med-center" data-case-view="med"></div>'):panel('Histórico de reembolsos','<div id="med-center" data-case-view="refunds"></div>'))
 },
 'Integrações':()=>tabset(page,['Aplicativos','Chaves de API','Webhooks'])+
  (!activeTab[page]||activeTab[page]==='Aplicativos'?'<section id="cx-hub"></section>':activeTab[page]==='Webhooks'?'':panel('Credencial de produção','<p>Use o token da sua conta para criar e consultar cobranças Pix.</p>'+button('Gerenciar credencial de produção','fuego-pix-token','primary'))),
 'Configurações':()=>tabset(page,['Perfil','Empresa','Segurança','Dados bancários','Notificações'])+settingsPanel(),
 'Checkout':()=>panel('Cobranças Pix','<p>Gere uma cobrança no painel ou use a API para integrar o pagamento ao seu checkout.</p><div class="action-line">'+button('Criar cobrança','charge','primary')+'<a class="doc-link" href="/api-documentacao.html">Ver documentação da API</a></div>')
}
function clientRows(query){
 const matches=clients.filter(c=>c.join(' ').toLowerCase().includes(query.toLowerCase()))
 return matches.length?matches.map(c=>'<p><button data-client="'+clients.indexOf(c)+'">'+c[0]+' · '+c[1]+'</button></p>').join(''):'<p>Nenhum cliente encontrado.</p>'
}
function settingsPanel(){
 const tab=activeTab[page]??'Perfil'
 if(tab==='Perfil'||tab==='Empresa')return panel(tab,'<form data-form="settings">'+formInput('Nome da loja','name','text',preferences.name)+formInput('E-mail de contato','email','email',preferences.email)+footer('Salvar alterações')+'</form>')
 if(tab==='Dados bancários')return panel(tab,'<p>Gerencie os destinos de saque na carteira.</p>'+button('Gerenciar chaves Pix','wallet-keys'))
 if(tab==='Segurança')return panel(tab,'<section data-factor-settings role="region" aria-label="Verificação em duas etapas">Consultando proteção…</section><p>Gerencie os documentos vinculados à conta.</p><a class="doc-link" href="/acesso?cadastro=1">Meus documentos</a>')
 return panel(tab,button('Preferências de alertas','alert-preferences'))
}
render=function(){
 baseRender()
 document.querySelector('.nav').innerHTML=menu()
 const main=document.querySelector('main')
 if(!main.querySelector('.topbar')){
  const top=document.createElement('div')
  top.className='topbar'
  top.innerHTML='<strong></strong>'+button('Buscar','search')+button('','notices','plain','bell')+button('Perfil','profile')
  top.querySelector('[data-action=notices]').setAttribute('aria-label','Notificações')
  main.insertBefore(top,document.querySelector('#page'))
 }
 main.querySelector('.topbar strong').textContent=preferences.name
 const host=document.querySelector('#page')
 if(area[page])host.innerHTML='<div class="heading"><h1>'+page+'</h1></div>'+area[page]()
 if(page==='Visão geral'){
  const mobile=document.createElement('p')
  mobile.className='merchant-mobile'
  mobile.textContent=preferences.name
  host.prepend(mobile)
 }
 if(page==='Transações'){
  host.querySelector('.search').outerHTML=filtersMarkup()
  host.querySelector('.sale-filter-options').open=matchMedia('(min-width:761px)').matches
  visibleRows=txItems()
  host.querySelector('#rows').innerHTML=transactionRows(visibleRows)
 }
}
show=function(title,html){
 dialog.classList.toggle('drawer',title==='Detalhes da transação')
 baseShow(title,html)
}
function copy(value,message){
 navigator.clipboard.writeText(value).then(()=>{
  notify(message)
  const status=document.createElement('p')
  status.setAttribute('role','status')
  status.textContent=message
  if(dialog.open)document.querySelector('#dialog-content').append(status)
 }).catch(()=>show('Copiar manualmente','<input aria-label="Código para copiar" readonly value="'+escapeHtml(value)+'">'))
}
function chargeForm(){
 return '<form data-extra="pix">'+amountInput(escapeHtml(draft.amount))+'<label>Método<select name="method">'+['Pix','Link','Cartão'].map(m=>'<option '+(m===draft.method?'selected':'')+'>'+m+'</option>').join('')+'</select></label>'+formInput('Descrição','description','text',draft.description,'maxlength="100"')+'<label>Vencimento<select name="expiry">'+[['15','15 minutos'],['30','30 minutos'],['60','1 hora'],['1440','1 dia']].map(([v,l])=>'<option value="'+v+'" '+(v===draft.expiry?'selected':'')+'>'+l+'</option>').join('')+'</select></label><p class="form-error" role="alert"></p>'+footer(draft.method==='Pix'?'Gerar Pix':'Criar cobrança')+'</form>'
}
function chargeResult(entry){
 const [date,description,method,value,status]=entry
 const meta=chargeMetadata[entry[5]]??{}
 generated={entry,meta,code:method==='Pix'?'FUEGO-TESTE-SIMULACAO':(location.origin+location.pathname+'?checkout=demo')}
 const expired=meta.expires&&Date.now()>=meta.expires
 if(expired&&entry[4]==='Pendente'){
  entry[4]='Expirado'
  save('fuego-charges',charges)
 }
 const pix=method==='Pix'
 show(pix?'Pix gerado':'Cobrança gerada','<h2>'+money(value)+'</h2><p>'+escapeHtml(description)+' · '+escapeHtml(meta.id??'Demonstração')+'</p><p><span class="badge '+(entry[4]==='Pago'?'':'pending')+'">'+(entry[4]==='Pendente'?'Aguardando pagamento':entry[4])+'</span></p>'+(pix&&entry[4]==='Pendente'?'<img class="qr" src="pix-demo.svg" alt="QR de demonstração"><p>Expira em <strong id="expiry-timer"></strong></p>':'')+(entry[4]==='Pendente'?'<div class="action-line">'+button(pix?'Copiar código':'Copiar link','copy-charge','primary')+button('Simular pagamento','simulate-paid')+'</div>':'')+demo)
 updateExpiry()
}
function updateExpiry(){
 const timer=document.querySelector('#expiry-timer')
 if(!timer||!generated?.meta.expires)return
 const seconds=Math.max(0,Math.ceil((generated.meta.expires-Date.now())/1000))
 timer.textContent=Math.floor(seconds/60)+' min '+String(seconds%60).padStart(2,'0')+' s'
 if(!seconds)chargeResult(generated.entry)
}
setInterval(updateExpiry,1000)
function transactionDetail(entry){
 selectedTransaction=entry
 const [date,description,method,value,status]=entry
 const id=chargeMetadata[entry[5]]?.id??('TX-'+(description.match(/\d+/)?.[0]??'7840'))
 const fee=Math.round(value*.023*100)/100
 show('Detalhes da transação','<h2>'+escapeHtml(description)+'</h2><p>'+escapeHtml(id)+' · '+escapeHtml(method)+' · '+escapeHtml(date)+'</p><p><span class="badge '+(status==='Pago'?'':'pending')+'">'+escapeHtml(status)+'</span></p>'+totals([['Valor bruto',money(value)],['Taxas',money(fee)],['Valor líquido',money(value-fee)]])+'<h2>Comprador</h2><p>M. Souza · mar•••@exemplo.com</p><h2 style="margin-top:15px">Linha do tempo</h2>'+list(['Transação criada · '+escapeHtml(date),escapeHtml(status)])+'<div class="action-line">'+button('Copiar ID','copy-id')+button('Ver comprovante','receipt')+(status==='Pago'?button('Iniciar reembolso','refund','primary'):'')+(charges.includes(entry)?button('Abrir cobrança','charge-details'):'')+'</div>')
}
Object.assign(actions,{
 charge:()=>show('Criar cobrança',chargeForm()),
 all:()=>navigate('Transações'),
 more:()=>show('Mais','<div class="nav">'+menu()+button('Criar cobrança','charge','primary','plus')+'</div>'),
 notices:()=>navigate('Notificações e suporte'),
 profile:()=>navigate('Configurações'),
 'toggle-balance':()=>{
  balanceHidden=!balanceHidden
  document.querySelectorAll('#page[data-screen=overview] [data-balance-value]').forEach(value=>value.textContent=balanceHidden?'••••••':liveMoney(accountBalance()))
  document.querySelectorAll('#page[data-screen=overview] .wallet-debt-note').forEach(note=>{note.hidden=balanceHidden})
  document.querySelectorAll('.balance-visibility').forEach(control=>{control.setAttribute('aria-pressed',String(balanceHidden));control.setAttribute('aria-label',balanceHidden?'Mostrar saldo':'Ocultar saldo')})
 },
 search:()=>{navigate('Transações');document.querySelector('[data-filter=text]').focus()},
 'copy-charge':()=>copy(generated.code,generated.entry[2]==='Pix'?'Código Pix copiado':'Link copiado'),
 'simulate-paid':()=>{generated.entry[4]='Pago';save('fuego-charges',charges);render();chargeResult(generated.entry)},
 'charge-details':()=>chargeResult(selectedTransaction),
 'copy-id':()=>copy(chargeMetadata[selectedTransaction[5]]?.id??('TX-'+(selectedTransaction[1].match(/\d+/)?.[0]??'7840')),'ID copiado'),
 receipt:()=>show('Comprovante de demonstração','<h2>'+money(selectedTransaction[3])+'</h2><p>'+escapeHtml(selectedTransaction[1])+' · '+escapeHtml(selectedTransaction[4])+'</p><p>'+escapeHtml(selectedTransaction[0])+'</p>'),
 refund:()=>show('Iniciar reembolso','<form data-extra="refund-review">'+formInput('Motivo','reason')+'<p>Valor da transação · '+money(selectedTransaction[3])+'</p>'+footer('Revisar reembolso')+'</form>'),
 'confirm-refund':()=>{
  selectedTransaction[4]='Reembolsado'
  refundRecords.unshift({description:selectedTransaction[1],amount:selectedTransaction[3]})
  save('fuego-refunds',refundRecords);save('fuego-charges',charges);render()
  show('Reembolso solicitado','<p>'+money(selectedTransaction[3])+' · Solicitação simulada.</p>'+button('Concluir','close','primary full'))
 },
 withdraw:()=>show('Sacar','<p>Saldo disponível '+money(available())+'</p><form data-extra="withdraw-review">'+amountInput()+'<label>Destino Pix<select name="destination"><option>Chave cadastrada · •••@exemplo.com</option><option>Novo destino</option></select></label><label>Nova chave Pix de teste<input name="key" placeholder="Preencha se escolher novo destino"></label><p class="form-error" role="alert"></p>'+footer('Revisar saque')+'</form>'),
 'confirm-withdraw':()=>{
  if(!payout)return
  withdrawals.unshift({date:now(),amount:payout.value,destination:payout.destination})
  save('fuego-withdrawals',withdrawals)
  const protocol='SQ-'+Date.now().toString().slice(-8)
  payout=null
  render()
  show('Saque solicitado','<p>Protocolo '+protocol+' · Pendente</p>'+demo+button('Concluir','close','primary full'))
 },
 evidence:()=>show('Enviar documentos','<form data-extra="evidence"><label>Arquivo<input name="doc" type="file" required></label>'+footer('Enviar para análise')+'</form>'),
 'read-notice':()=>{notificationRead=true;save('fuego-notice-read',true);render()},
 'alert-preferences':()=>{activeTab['Notificações e suporte']='Preferências';navigate('Notificações e suporte')}
})
document.addEventListener('click',event=>{
 const control=event.target.closest('button')
 if(!control)return
 if(control.hasAttribute('data-clear-sales')){
  for(const key in filters)filters[key]=''
  render();return
 }
 if(control.dataset.row!==undefined){
  event.stopImmediatePropagation()
  if(page==='Transações')return
  const entry=visibleRows[Number(control.dataset.row)]
  const sale=livePix.sales.find(row=>row.id===entry?.[5])
  if(sale)openLiveSale(sale)
  else if(page==='Carteira'){const withdrawal=withdrawals.find(row=>row.id===entry?.[5]);if(withdrawal)openWithdrawal(withdrawal)}
 }
 if(control.hasAttribute('data-sale-filter')){
  const status=document.querySelector('[data-filter="status"]')
  status.value=control.dataset.saleFilter
  filterChange({target:status})
 }
 if(control.dataset.tab){
  activeTab[page]=control.dataset.tab
  render()
  if(page==='Configurações'){
   const next=document.querySelector('.pref-menu [aria-pressed=true]')
   next?.focus({preventScroll:true})
   if(matchMedia('(max-width:760px)').matches)document.querySelector('.pref-detail')?.scrollIntoView({block:'nearest'})
  }
  if(page==='Notificações e suporte')document.querySelector('.notice-tabs [aria-pressed="true"]')?.focus({preventScroll:true})
 }
 if(control.dataset.client!==undefined){
  const [name,email,order]=clients[Number(control.dataset.client)]
  show(name,'<p>'+email+'</p><h2>Histórico de pagamentos</h2>'+list([order+' · Pago'])+'<h2>Cobranças vinculadas</h2><p>'+order+'</p>')
 }
},true)
function filterChange(event){
 const field=event.target.dataset.filter
 if(field){
  filters[field]=event.target.value
  const clear=k=>{filters[k]='';document.querySelector('[data-filter="'+k+'"]').value=''}
  if(field==='period'){clear('from');clear('until')}
  if(field==='from'||field==='until')clear('period')
  const end=document.querySelector('[data-filter="until"]')
  end.min=filters.from||''
  if(filters.from&&filters.until&&filters.from>filters.until){end.reportValidity();clear('until')}
  if(field==='status')document.querySelectorAll('[data-sale-filter]').forEach(button=>{
   button.setAttribute('aria-pressed',String(button.dataset.saleFilter===filters.status))
  })
  visibleRows=txItems()
  document.querySelector('#rows').innerHTML=transactionRows(visibleRows)
 }
 if(event.target.id==='client-search')document.querySelector('#clients').innerHTML=clientRows(event.target.value)
 if(event.target.form?.dataset.extra==='pix'){
  draft[event.target.name]=event.target.value
  save('fuego-draft',draft)
  event.target.form.querySelector('button').textContent=draft.method==='Pix'?'Gerar Pix':'Criar cobrança'
  event.stopImmediatePropagation()
 }
}
document.addEventListener('input',filterChange,true)
document.addEventListener('change',filterChange,true)
function readAmount(value){
 const raw=String(value).replace(/R\$|\s/g,'')
 const str=raw.includes(',')?raw.replaceAll('.','').replace(',','.'):raw
 return /^\d+(\.\d{1,2})?$/.test(str)?Number(str):NaN
}
document.addEventListener('submit',event=>{
 const form=event.target
 const task=form.dataset.extra
 if(!task)return
 event.preventDefault()
 event.stopImmediatePropagation()
 const data=Object.fromEntries(new FormData(form))
 const fail=message=>form.querySelector('.form-error').textContent=message
 if(task==='pix'||task==='withdraw-review'){
  const value=readAmount(data.amount)
  if(!Number.isFinite(value)||value<=0){fail('Informe um valor válido maior que zero.');return}
  if(task==='withdraw-review'){
   if(value>available()){fail('O valor ultrapassa o saldo disponível.');return}
   if(data.destination==='Novo destino'&&!data.key.trim()){fail('Informe a nova chave Pix.');return}
   payout={value}
   show('Revisar saque',totals([['Valor',money(value)],['Tarifa',money(0)],['Valor líquido',money(value)]])+'<p>'+escapeHtml(data.key?'Nova chave Pix informada':data.destination)+'</p>'+button('Confirmar saque','confirm-withdraw','primary full'))
   return
  }
  if(!data.description.trim()){fail('Preencha a descrição.');return}
  const submit=form.querySelector('button')
  if(submit.disabled)return
  submit.disabled=true
  submit.textContent='Gerando…'
  setTimeout(()=>{
   const date=now()
   const id='CB-'+Date.now().toString().slice(-9)
   const entry=[date,data.description.trim(),data.method,value,'Pendente',id]
   charges.unshift(entry)
   chargeMetadata[id]={id,created:Date.now(),expires:Date.now()+Number(data.expiry)*60000,date}
   save('fuego-charges',charges)
   save('fuego-charge-meta',chargeMetadata)
   draft={amount:'R$ 149,90',description:'',method:'Pix',expiry:'30'}
   save('fuego-draft',draft)
   render()
   chargeResult(entry)
  },300)
  return
 }
 if(task==='refund-review'){show('Revisar reembolso','<p>'+money(selectedTransaction[3])+' · '+escapeHtml(data.reason)+'</p>'+button('Confirmar reembolso','confirm-refund','primary full'));return}
 if(task==='checkout-design'){Object.assign(preferences,{checkout:data.name,color:data.color,method:data.method,document:!!data.document});save('fuego-preferences',preferences)}
 if(task==='webhook'){try{const url=new URL(data.url);if(url.protocol!=='https:')throw Error();webhook=url.href;save('fuego-webhook',webhook)}catch{notify('Informe um endereço HTTPS válido.');return}}
 if(task==='alerts')save('fuego-alerts',!!data.email)
 if(task==='enroll')enrollment++
 if(task==='access'){notify('Etapa de acesso simulada.');return}
 if(task==='evidence'){show('Documentos enviados','<p>'+escapeHtml(data.doc.name)+' · Envio simulado.</p>');return}
 render()
 notify(task==='invite'?'Convite simulado.':'Alterações salvas na demonstração.')
},true)
render()
