(() => {
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
 const money=cents=>Number.isSafeInteger(cents)?new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100):'—'
 const date=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'}):'—'
 const duration=ms=>Number.isFinite(ms)&&ms>=0?ms<1000?ms+' ms':ms<60000?(ms/1000).toLocaleString('pt-BR',{maximumFractionDigits:1})+' s':Math.floor(ms/60000)+' min '+Math.floor(ms/1000%60)+' s':'—'
 const statuses={paid:'Pago',pending:'Pendente',creating:'Em criação',cancelled:'Cancelado',expired:'Pix expirado',failed:'Falhou',confirmed:'Confirmado',OPENED:'Aberta',AWAITING_RESPONSE:'Aguardando defesa',RESPONDED:'Em análise',WON:'Defesa aceita',LOST:'Defesa rejeitada',CANCELED:'Cancelada'}
 const stateLabels={verified:'Conferido',partial:'Parcial',unavailable:'Indisponível',pending:'Pendente',divergent:'Divergência',error:'Falha na consulta',limited:'Limite atingido',not_found:'Não localizada',loading:'Consultando…',idle:'Aguardando'}
 const stageInfo=[
  ['origin','Origem do acesso','Consultando dados de origem do IP','globe'],
  ['gateway','Gateway Fuego','Verificando o registro financeiro','gateway'],
  ['acquirer','Adquirente','Consultando a confirmação na adquirente','bank'],
  ['settlement','Crédito na carteira','Conferindo comissão e taxas','wallet'],
  ['webhooks','Webhooks e integrações','Verificando os registros de entrega','webhook']
 ]
 const tabs=[['overview','Visão geral'],['finance','Financeiro'],['route','Rastreabilidade'],['webhooks','Webhooks'],['med','Contestações']]
 const labelMap={location:'Localização aproximada',city:'Cidade',state:'Estado',country:'País',first_access_at:'Primeiro acesso',device:'Dispositivo / navegador',id:'ID Fuego',reference:'Referência do pedido',status:'Situação',local_status:'Situação no gateway',created_at:'Criada em',approved_at:'Confirmada em',confirmed_at:'Confirmada na adquirente',last_checked_at:'Última verificação',provider_id:'ID na adquirente',external_id:'Referência externa',e2e_id:'End-to-End Pix',institution:'Instituição financeira',amount_cents:'Valor',fee_cents:'Taxa Fuego',commission_cents:'Comissão',split_amount_cents:'Split',provider_fee_cents:'Custo da adquirente',gross_margin_cents:'Margem bruta direta',fee_percent:'Taxa contratada',http_status:'HTTP',error_code:'Código de erro',request_id:'Protocolo da consulta',webhook_at:'Webhook recebido em',confirmation_source:'Origem da confirmação',reason:'Motivo',opened_at:'Abertura',deadline:'Prazo de resposta',responses:'Respostas registradas'}
 const dateKeys=new Set(['first_access_at','created_at','approved_at','confirmed_at','last_checked_at','webhook_at','opened_at','deadline'])
 const centKeys=new Set(['amount_cents','fee_cents','commission_cents','split_amount_cents','provider_fee_cents','gross_margin_cents'])
 const confirmation={provider_query:'Consulta à adquirente',provider_response:'Resposta de criação',webhook:'Webhook da adquirente'}
 const icons={globe:'<span class="tx-glyph tx-globe" aria-hidden="true">◎</span>',gateway:'<span class="tx-glyph" aria-hidden="true">▧</span>',bank:'<span class="tx-glyph" aria-hidden="true">▥</span>',wallet:'<span class="tx-glyph" aria-hidden="true">▭</span>',webhook:'<span class="tx-glyph" aria-hidden="true">↯</span>'}
 const valid=val=>val!==null&&val!==undefined&&val!==''
 function fieldValue(key,val){
  if(!valid(val))return '—'
  if(dateKeys.has(key))return date(val)
  if(centKeys.has(key))return money(val)
  if(key==='fee_percent')return val.toLocaleString('pt-BR',{maximumFractionDigits:2})+'%'
  if(key==='confirmation_source')return confirmation[val]??'Não registrada'
  if(key==='status')return statuses[val]??val
  return String(val)
 }
 const line=(label,value,copy=false)=>'<div class="tx-field"><dt>'+esc(label)+'</dt><dd><span>'+esc(valid(value)?value:'—')+'</span>'+(copy&&valid(value)?'<button type="button" class="tx-copy" data-tx-copy="'+esc(value)+'" aria-label="Copiar '+esc(label)+'">Copiar</button>':'')+'</dd></div>'
 const fields=(obj={},all=false)=>'<dl class="tx-fields">'+Object.entries(obj).filter(([k,v])=>labelMap[k]&&(all||valid(v))).map(([k,v])=>line(labelMap[k],fieldValue(k,v),['id','provider_id','external_id','reference','e2e_id','request_id'].includes(k))).join('')+'</dl>'
 const section=(title,content)=>'<section class="tx-section"><h3>'+esc(title)+'</h3>'+content+'</section>'
 const badge=(state,label)=>'<span class="tx-state" data-state="'+esc(state)+'">'+esc(label??stateLabels[state]??state)+'</span>'
 function financeMarkup(f={},admin=false){
  const amount=f.amount_cents,fee=f.fee_cents,net=f.commission_cents,split=f.split_amount_cents??0
  const ratios=Number.isSafeInteger(amount)&&amount>0&&[fee,net,split].every(v=>Number.isSafeInteger(v)&&v>=0)&&fee+net+split===amount
  const bar=ratios?'<div class="tx-distribution" role="img" aria-label="Distribuição da venda: comissão '+esc(money(net))+', taxa '+esc(money(fee))+', split '+esc(money(split))+'"><i style="flex:'+net+'"></i><i style="flex:'+fee+'"></i>'+(split?'<i style="flex:'+split+'"></i>':'')+'</div>':''
  const inner='<div class="tx-net"><small>'+(f.status==='paid'?'Sua comissão':'Comissão prevista')+'</small><strong>'+esc(money(net))+'</strong></div>'+bar+
   '<dl class="tx-fields tx-finance-fields">'+line('Valor original',money(amount))+line('Taxa Fuego'+(valid(f.fee_percent)?' ('+fieldValue('fee_percent',f.fee_percent)+')':''),Number.isSafeInteger(fee)?'− '+money(fee):'—')+
   (split>0?line(f.routing?.routed?'Crédito destinado por roteamento':'Split previsto', '− '+money(split)):'')+line(f.status==='paid'?'Comissão registrada':'Comissão prevista',money(net))+'</dl>'+
   (Array.isArray(f.split)&&f.split.length?'<div class="tx-splits">'+f.split.map(s=>line(s.email??s.username??'Destinatário',money(s.amount_cents))).join('')+'</div>':'')+
   (admin?'<div class="tx-admin-finance">'+line('Custo da adquirente',money(f.provider_fee_cents))+line('Margem bruta direta',money(f.gross_margin_cents))+'<p>Margem antes de despesas operacionais e demais custos. Não representa lucro disponível.</p></div>':'')
  return '<section class="tx-section tx-finance"><h3>Composição financeira</h3>'+inner+'</section>'
 }
 function timeline(t={}){
  const source=confirmation[t.confirmation_source]
  const items=[
   [t.created_at,'Cobrança criada','Registro Fuego'],
   [t.approved_at,'Pagamento confirmado',source??'Data registrada no ledger'],
   [t.webhook_at,'Webhook recebido','Notificação validada da adquirente']
  ].filter(([when])=>when).sort((a,b)=>Date.parse(a[0])-Date.parse(b[0]))
  return items.length?'<ol class="tx-timeline">'+items.map(([when,title,detail])=>'<li><i aria-hidden="true"></i><div><strong>'+esc(title)+'</strong><small>'+esc(detail)+'</small><time>'+esc(date(when))+'</time></div></li>').join('')+'</ol>':'<p class="tx-muted">Nenhum horário registrado para esta cobrança.</p>'
 }
 function mount(root,options){
  if(!root||!options?.id)return
  const isAdmin=options.admin===true
  let row=options.row??{},overview={id:options.id,description:row.description,status:row.status,created_at:row.created_at,approved_at:row.approved_at,expires_at:row.expires_at,reference:row.reference,routing:row.routing,finance:{...row,split_amount_cents:row.split_amount_cents??0}}
  let active='overview',loadingOverview=true,running=false,closed=false,message='',loadError='',confirmRetry=null,retryBusy=false
  const states={},reports={}
  const abort=new AbortController()
  const alive=()=>root.isConnected&&!closed
  const observer=new MutationObserver(()=>{if(!alive()){closed=true;abort.abort();observer.disconnect()}})
  observer.observe(document.body,{childList:true,subtree:true})
  const dlg=root.closest('dialog')
  dlg?.addEventListener('close',()=>{closed=true;abort.abort();observer.disconnect()},{once:true})
  const query=stage=>'/api/'+(isAdmin?'admin':'merchant')+'/transaction-detail?'+new URLSearchParams({sale:options.id,stage,...isAdmin?{merchant:options.merchant}:{}})
  async function request(stage,body){
   const res=await fetch(query(stage),{cache:'no-store',signal:abort.signal,headers:{...!isAdmin?{'X-Fuego-Account':options.account}:{},...body?{'Content-Type':'application/json'}:{}},...body?{method:'POST',body:JSON.stringify(body)}:{}})
   const data=await res.json()
   if(!res.ok)throw Error(data.error??'DETAIL_UNAVAILABLE')
   return data
  }
  function overviewContent(){
   const t=overview,f=t.finance??{}
   const live=reports.acquirer?.fields??{}
   return '<div class="tx-hero"><div class="tx-hero-top"><div class="tx-method"><span class="tx-brandmark"><img src="/fuego-logo.png" alt="" /></span><span>Pagamento Pix<small>BRL · Real brasileiro</small></span></div>'+badge(t.status==='paid'?'verified':t.status==='pending'||t.status==='creating'?'pending':'unavailable',statuses[t.status]??'Consultando')+'</div>'+
    '<div class="tx-hero-value">'+esc(money(f.amount_cents))+'</div><div class="tx-description">'+esc(t.description??'Cobrança Pix')+'</div>'+
    '<div class="tx-hero-bottom"><span>Criação <strong>'+esc(date(t.created_at))+'</strong></span><span>Confirmação <strong>'+esc(date(t.approved_at))+'</strong></span></div></div>'+
    '<div class="tx-quick">'+(isAdmin?'<button type="button" class="primary tx-route-main" data-tx-route><span class="tx-route-dot">◎</span>Consultar rota completa</button>':'')+'<button type="button" data-tx-print>'+(t.status==='paid'?'Comprovante PDF':'Detalhes em PDF')+'</button></div>'+(!isAdmin&&t.status==='pending'&&row.pix_code?'<div class="tx-quick"><button type="button" data-tx-payment>Ver QR Code / link</button></div>':'')+
    (loadingOverview?'<p class="tx-muted" role="status">Consultando dados complementares…</p>':loadError?'<p class="tx-warning" role="alert">'+esc(loadError)+' <button data-tx-overview-retry type="button">Tentar novamente</button></p>':'')+
    (t.routing?.routed?section('Roteamento do crédito',badge(t.status==='paid'?'unavailable':'pending',t.status==='paid'?'Não creditado nesta conta':'Destino programado')+'<p>Pagamento: '+esc(statuses[t.status]??t.status)+' · Destino: '+esc(t.routing.destination_email)+'</p><p>Valor líquido destinado: '+esc(money(t.routing.amount_cents))+'</p>'):'')+financeMarkup(f,isAdmin)+section('Identificação da transação','<dl class="tx-fields">'+line('ID Fuego',t.id,true)+line('Referência do pedido',t.reference,true)+line('ID na adquirente',t.provider_id,true)+line('Referência externa',t.external_id,true)+line('End-to-End Pix',live.e2e_id,true)+line('Instituição financeira',live.institution)+line('Canal de criação',t.channel)+line('Tempo até confirmação',duration(t.confirmation_ms))+line('Expiração',date(t.expires_at))+(isAdmin&&t.merchant?line('Lojista',t.merchant.name)+line('Conta',t.merchant.email):'')+'</dl>')+
    section('Linha do tempo',timeline(t))+
    '<div class="tx-quick tx-secondary-actions"><button type="button" data-tx-json>Exportar JSON</button>'+(!isAdmin?'<button type="button" data-tx-support>Reportar problema</button>':'')+'</div>'
  }
  function renderResult(result){
   if(!result)return ''
   const f=result.fields??{}
   return '<p class="tx-step-message">'+esc(result.message??'')+'</p>'+fields(f)+
   (f.tracking&&Object.keys(f.tracking).length?'<dl class="tx-fields">'+Object.entries(f.tracking).map(([k,v])=>line(k,v)).join('')+'</dl>':'')+
   (result.checked_at?'<p class="tx-checked">Consulta: '+esc(date(result.checked_at))+' · '+esc(duration(result.provider_ms??result.elapsed_ms))+'</p>':'')
  }
  function routeContent(){
   const done=stageInfo.filter(([id])=>states[id]&&states[id]!=='loading').length
   return '<section class="tx-section tx-route-head"><div class="tx-route-banner"><div><h3>Rota da transação</h3><p>Consulta de diagnóstico, sem modificar o saldo.</p></div><strong>'+done+'/5</strong></div><div class="tx-progress" aria-label="'+done+' de 5 etapas concluídas"><i style="width:'+done*20+'%"></i></div>'+(isAdmin?'<button type="button" class="primary" data-tx-route '+(running?'disabled':'')+'>'+(running?'Consultando rota…':done?'Consultar novamente':'Consultar rota completa')+'</button>':'')+'</section>'+
    '<div class="tx-steps" aria-live="polite">'+stageInfo.map(([id,title,waiting,symbol])=>{
     const state=states[id]??'idle'
     return '<section class="tx-step" data-step="'+esc(state)+'"><span class="tx-step-icon">'+(state==='loading'?'<i class="tx-spinner"></i>':state==='verified'?'<span aria-hidden="true">✓</span>':icons[symbol])+'</span><div class="tx-step-content"><div class="tx-step-header"><h3>'+esc(title)+'</h3>'+badge(state)+'</div>'+
      (state==='loading'?'<p class="tx-step-message">'+esc(waiting)+'…</p>':state==='idle'?'<p class="tx-muted">Aguardando consulta.</p>':renderResult(reports[id]))+(!isAdmin&&state!=='loading'?'<button type="button" data-tx-load="'+esc(id)+'">'+(state==='idle'?'Consultar etapa':'Atualizar etapa')+'</button>':'')+'</div></section>'
    }).join('')+'</div>'
  }
  function webhooksContent(){
   const report=reports.webhooks
   return section('Confirmação e integrações','<p class="tx-muted">Entregas vinculadas a esta cobrança, sem disparo de operações financeiras.</p><button type="button" data-tx-load="webhooks" '+(states.webhooks==='loading'?'disabled':'')+'>'+(states.webhooks==='loading'?'Consultando…':report?'Atualizar entregas':'Consultar entregas')+'</button>'+
    (report?'<div class="tx-inbound">'+badge(report.state)+renderResult(report)+'</div>':'')+
    (report?.fields?.deliveries??[]).map(d=>'<div class="tx-delivery"><div><strong>'+esc(d.name)+'</strong><small>'+esc(date(d.at))+'</small></div>'+badge(d.state==='delivered'?'verified':d.state==='failed'?'error':d.state==='processing'?'loading':'unavailable',({delivered:'Entregue',failed:'Falhou',processing:'Processando',not_configured:'Não configurado',unavailable:'Sem registro'})[d.state])+
      (d.result?'<small>'+esc(d.result)+'</small>':'')+(d.can_retry?confirmRetry===d.service?'<div class="tx-retry-confirm"><p>Reenviar apenas a integração '+esc(d.name)+' desta cobrança?</p><button type="button" class="primary" data-tx-retry-confirm="'+esc(d.service)+'" '+(retryBusy?'disabled':'')+'>Confirmar reenvio</button><button type="button" data-tx-retry-cancel>Cancelar</button></div>':'<button type="button" data-tx-retry="'+esc(d.service)+'">Reenviar entrega</button>':'')+'</div>').join(''))
  }
  function medContent(){
   const report=reports.med,f=report?.fields
   return section('Infrações Pix (MED)','<p class="tx-muted">Consulta individual, vinculada ao ID desta cobrança na adquirente.</p><button type="button" class="primary" data-tx-load="med" '+(states.med==='loading'?'disabled':'')+'>'+(states.med==='loading'?'Consultando…':report?'Consultar novamente':'Consultar contestação')+'</button>'+
    (report?'<div class="tx-inbound">'+badge(report.state)+renderResult(report)+'</div>':'')+
    (Array.isArray(f?.timeline)&&f.timeline.length?'<ol class="tx-timeline">'+f.timeline.map(t=>'<li><i></i><div><strong>'+esc(statuses[t.status]??t.status)+'</strong><time>'+esc(date(t.at))+'</time></div></li>').join('')+'</ol>':'')+
    (!isAdmin?'<button type="button" data-tx-support>Falar com suporte sobre esta venda</button>':''))
  }
  function paint(){
   if(!alive())return
   const content=root.querySelector('[data-tx-content]')
   if(!content)return
   for(const b of root.querySelectorAll('[data-tx-tab]')){b.setAttribute('aria-selected',String(b.dataset.txTab===active));b.tabIndex=b.dataset.txTab===active?0:-1}
   content.innerHTML=active==='overview'?overviewContent():active==='finance'?financeMarkup(overview.finance,isAdmin)+section('Confirmação do crédito','<p class="tx-muted">A comissão de uma cobrança confirmada compõe os créditos da carteira; não é o saldo disponível atual.</p>'+(reports.settlement?badge(reports.settlement.state)+renderResult(reports.settlement):'<button type="button" data-tx-load="settlement">Verificar registro financeiro</button>')):active==='route'?routeContent():active==='webhooks'?webhooksContent():medContent()
   const payment=root.parentElement?.querySelector('[data-transaction-payment-actions]')
   if(payment)payment.hidden=active!=='overview'
   const status=root.querySelector('[data-tx-feedback]')
   if(status)status.textContent=message
  }
  function select(tab){
   active=tab;message='';paint()
   const selected=root.querySelector('[data-tx-tab="'+tab+'"]')
   selected?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  async function readOverview(){
   loadingOverview=true;loadError='';paint()
   try{const res=await request('overview');if(res.transaction)overview=res.transaction}
   catch{if(alive())loadError='Não foi possível carregar os dados complementares.'}
   finally{loadingOverview=false;paint()}
  }
  async function loadStage(id){
   if(!alive()||states[id]==='loading')return
   states[id]='loading';paint()
   const started=Date.now()
   let result
   try{result=await request(id)}catch{result={state:'error',message:'Consulta indisponível. Tente novamente.',checked_at:null}}
   // A short visual transition, not an invented provider delay. The displayed
   // time is the actual server measurement, when present.
   const remaining=260-(Date.now()-started);if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining))
   if(!alive())return
   reports[id]=result;states[id]=result.state??'error';paint()
  }
  async function route(){
   if(running)return
   running=true
   for(const [id] of stageInfo){delete states[id];delete reports[id]}
   select('route')
   for(const [id] of stageInfo){if(!alive())break;await loadStage(id)}
   running=false;paint()
  }
  const exportData=()=>({transaction:overview,diagnostics:reports})
  function download(){
   const blob=new Blob([JSON.stringify(exportData(),null,2)],{type:'application/json'})
   const url=URL.createObjectURL(blob),a=document.createElement('a')
   a.href=url;a.download='fuego-transacao-'+options.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  function print(){
   // Native print dialog offers Save as PDF; content is locally generated and
   // contains only fields already authorized and returned to this session.
   const t=overview,f=t.finance??{}
   const frame=document.createElement('iframe')
   frame.title='Comprovante de pagamento';frame.style.cssText='position:fixed;width:1px;height:1px;left:-9999px;top:0;border:0'
   frame.srcdoc='<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Comprovante Fuego</title><style>body{font:15px Arial,sans-serif;color:#211c19;padding:32px;max-width:740px;margin:auto}h1{font-size:25px;color:#d4510a}h2{font-size:18px}dl{margin:0}dl>div{display:flex;justify-content:space-between;border-bottom:1px solid #ddd;padding:10px 0;gap:14px}dt{color:#555}dd{margin:0;text-align:right;overflow-wrap:anywhere;max-width:62%}button{display:none}.tx-distribution,.tx-brandmark{display:none}small{color:#555}p{line-height:1.5}</style><body><h1>Fuego Pay</h1><h2>'+esc(t.status==='paid'?'Comprovante de transação':'Detalhes da cobrança — não comprova pagamento')+'</h2><h2>'+esc(money(f.amount_cents))+'</h2><p>'+esc(t.description??'Cobrança Pix')+' · '+esc(statuses[t.status]??'Indisponível')+'</p>'+fields({id:t.id,reference:t.reference,created_at:t.created_at,approved_at:t.approved_at,provider_id:t.provider_id,e2e_id:reports.acquirer?.fields?.e2e_id,amount_cents:f.amount_cents,fee_cents:f.fee_cents,commission_cents:f.commission_cents,split_amount_cents:f.split_amount_cents})+'<p>Emitido em '+esc(date(new Date().toISOString()))+' (horário de Brasília). Este documento reflete os dados registrados na Fuego.</p></body></html>'
   frame.onload=()=>{try{frame.contentWindow.focus();frame.contentWindow.print();setTimeout(()=>frame.remove(),60000)}catch{frame.remove();message='Não foi possível abrir a impressão.';paint()}}
   document.body.append(frame)
  }
  function support(){
   if(typeof actions==='undefined'||!actions['new-ticket'])return
   actions['new-ticket']()
   const form=document.querySelector('[data-merchant-ticket-action=create]')
   if(form){form.elements.subject.value='Transação Pix: '+options.id;form.elements.category.value='pagamentos';form.elements.message.value='Preciso de ajuda com a transação '+options.id+'.\n\nDescreva o problema: '}
  }
  root.innerHTML='<nav class="tx-tabs" role="tablist" aria-label="Detalhes da transação">'+tabs.map(([id,label])=>'<button type="button" role="tab" data-tx-tab="'+id+'" aria-selected="'+(id===active)+'" tabindex="'+(id===active?0:-1)+'">'+label+'</button>').join('')+'</nav><p class="tx-feedback" data-tx-feedback role="status"></p><div data-tx-content role="tabpanel"></div>'
  root.addEventListener('keydown',event=>{
   const tab=event.target.closest('[data-tx-tab]')
   if(!tab||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
   event.preventDefault()
   let index=tabs.findIndex(([id])=>id===tab.dataset.txTab)
   index=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowLeft'?-1:1)+tabs.length)%tabs.length
   select(tabs[index][0]);root.querySelector('[data-tx-tab="'+tabs[index][0]+'"]')?.focus()
  })
  root.addEventListener('click',async event=>{
   const b=event.target.closest('button');if(!b||!root.contains(b))return
   if(b.dataset.txTab){select(b.dataset.txTab);return}
   if(b.hasAttribute('data-tx-route')){if(isAdmin)void route();return}
   if(b.dataset.txLoad){if(!running||!stageInfo.some(([id])=>id===b.dataset.txLoad))void loadStage(b.dataset.txLoad);return}
   if(b.hasAttribute('data-tx-overview-retry')){void readOverview();return}
   if(b.dataset.txCopy!==undefined){try{await navigator.clipboard.writeText(b.dataset.txCopy);message='Identificador copiado.'}catch{message='Não foi possível copiar. Selecione o identificador manualmente.'}paint();return}
   if(b.hasAttribute('data-tx-payment')){root.parentElement?.querySelector('[data-transaction-payment-actions]')?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});return}
   if(b.hasAttribute('data-tx-print')){print();return}
   if(b.hasAttribute('data-tx-json')){download();return}
   if(b.hasAttribute('data-tx-support')){support();return}
   if(b.dataset.txRetry){confirmRetry=b.dataset.txRetry;paint();return}
   if(b.hasAttribute('data-tx-retry-cancel')){confirmRetry=null;paint();return}
   if(b.dataset.txRetryConfirm&&!retryBusy){
    retryBusy=true;paint()
    try{const result=await request('webhooks',{action:'retry',service:b.dataset.txRetryConfirm});reports.webhooks=result;states.webhooks=result.state;message='Consulta da entrega atualizada.'}
    catch{message='Não foi possível reenviar a integração. Confira o resultado antes de tentar novamente.'}
    finally{retryBusy=false;confirmRetry=null;paint()}
   }
  })
  paint();void readOverview()
 }
 window.sfTransactionDetail={mount}
})()
