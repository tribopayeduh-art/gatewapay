;(()=>{
 const apps={
  utm:['UTMify','utmify.webp','Envie pedidos Pix e consulte receita, anúncios e ROAS.','https://docs.utmify.com.br/envio-de-vendas'],
  vega:['Vega Checkout','vega.webp','Receba webhooks de vendas, mudanças de status e carrinhos abandonados.','https://docs.vegacheckout.com.br/#f2ac78a8-7d3d-42fb-bf43-efd8cf61da70'],
  x:['xTracky','xtracky.svg','Atribua as conversões Pix ao clique de origem pelo LeadId.','https://docs.xtracky.com/scripts/visao-geral']
 }
 const fmt=t=>new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})
 const errors={LIMIT:'Limite de consultas atingido. Aguarde antes de tentar novamente.',QUERY_ERROR:'Não foi possível consultar. Confira a chave de consulta, o acesso ao dashboard e a disponibilidade da API.',CHECK_KEYS:'Confira as chaves e o identificador do dashboard.',RELOAD:'As configurações mudaram em outra aba. Atualize e tente novamente.'}
 const error=e=>errors[e.message]||'Não foi possível concluir. Verifique a conexão e tente novamente.'
 async function api(body){
  const res=await fetch('/api/merchant/connections',{method:body?'POST':'GET',cache:'no-store',headers:{'X-Fuego-Account':accountScope,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(18000)})
  const d=await res.json()
  if(!res.ok)throw Error(d.error)
  return d
 }
 function last(item){
  if(!item)return 'Sem evento registrado'
  const message={sent:'Aceito pela API',lead:'Faltou a origem do clique',buyer:'Faltaram nome e e-mail',failed:'Falha no envio'}
  const event={waiting_payment:'Pix gerado',paid:'Pix pago',refused:'Recusado'}
  return fmt(item.at)+' · '+(event[item.status]?event[item.status]+' · ':'')+(message[item.result]||item.result||'Recebido')
 }
 const link=(url,label)=>'<a class="doc-link" target="_blank" rel="noopener noreferrer" href="'+url+'">'+label+' ↗</a>'
 const enabled=(c,k)=>k==='utm'?c.send||c.query:k==='x'?c.track:c.vega
 async function loadHub(root){
  root.innerHTML='<p role="status">Consultando integrações…</p>'
  try{
   const c=await api()
   root.innerHTML='<div class="cx-title"><h2>Aplicativos da loja</h2><button data-sync>Atualizar</button></div><div class="cx-cards">'+Object.entries(apps).map(([k,[name,img,text]])=>{
    const on=enabled(c,k)
    return '<article><div class="cx-title"><img alt="" src="/'+img+'"><small class="'+(on?'cx-on':'')+'">'+(on?'Configurado':'Desativado')+'</small></div><h3>'+name+'</h3><p>'+text+'</p><small>'+escapeHtml(last(k==='vega'?c.events?.[0]:c[k]))+'</small><button data-cx="'+k+'">'+(on?'Gerenciar':'Configurar')+' →</button></article>'
   }).join('')+'</div>'
   root.querySelector('[data-sync]').onclick=()=>loadHub(root)
   root.querySelectorAll('[data-cx]').forEach(b=>b.onclick=()=>edit(root,c,b.dataset.cx))
  }catch(e){
   root.innerHTML='<p role="alert">'+error(e)+'</p><button>Atualizar</button>'
   root.querySelector('button').onclick=()=>loadHub(root)
  }
 }
 function edit(root,c,k){
  const [name,img,text,docs]=apps[k],on=enabled(c,k)
  const note='<p role="status" class="cx-note"></p>'
  const input=(label,id,saved)=>'<label>'+label+'<input type="password" autocomplete="new-password" data-key="'+id+'" placeholder="'+(saved?'Salva · deixe em branco para manter':'Informe a chave')+'" maxlength="512"></label>'
  const statuses={approved:'Aprovada',pending:'Pendente',refused:'Recusada',refunded:'Reembolsada',charge_back:'Chargeback',expired:'Expirada',in_process:'Em processamento',in_dispute:'Em disputa',abandoned_cart:'Carrinho abandonado'}
  let content=''
  if(k==='utm')content='<h3>Envio de vendas</h3><label class="cx-check"><input type="checkbox" data-send '+(c.send||!c.query?'checked':'')+'> Enviar Pix gerado, pago e falha confirmada</label><p>Envia nome, e-mail, descrição, valores e parâmetros da campanha. Informe nome e e-mail autorizados na cobrança ou via API.</p>'+input('Token de envio','token',c.send)+'<h3>Consulta de dados</h3><p>Opcional. Requer acesso à API Oficial da UTMify.</p>'+input('Chave de consulta','queryKey',c.query)+'<label>ID do dashboard<input data-key="dashboard" value="'+escapeHtml(c.dashboard||'')+'"></label>'+link('https://docs.utmify.com.br/consulta-de-dados','Guia de consulta')+
  (c.query?'<label class="cx-check"><input type="checkbox" data-remove> Remover acesso à consulta</label><label>Período<select><option value="7">7 dias</option><option value="30">30 dias</option><option value="90">90 dias</option></select></label><button data-summary>Consultar dashboard salvo</button><div class="cx-metrics" role="status"></div>':'')
  if(k==='vega')content='<h3>Webhook 2.0</h3><p>Gere uma URL e cadastre na Vega para vendas e carrinhos abandonados. Mantenha o link em segredo. Uma nova URL invalida a anterior.</p><p>Eventos externos são informativos. Não movimentam saldo nem confirmam pagamentos na Fuego.</p><h3>Últimos eventos recebidos</h3>'+(c.events.length?c.events.map(v=>'<div class="cx-event"><strong>'+escapeHtml(statuses[v.status])+' · '+money(v.amount/100)+'</strong><small>'+fmt(v.at)+' · …'+escapeHtml(v.ref)+'</small></div>').join(''):'<p>Nenhum evento recebido.</p>')
  if(k==='x')content='<h3>Atribuição de vendas</h3><p>1. Instale o <a class="doc-link" href="https://docs.xtracky.com/scripts/lead-system" target="_blank" rel="noopener noreferrer">script V2 da xTracky</a> na sua página de vendas com o ID do produto.</p><p>2. Ao criar o Pix, informe o LeadId no campo Origem ou em <code>trackingParameters.utm_source</code> na API.</p><p>3. Ao ativar, a Fuego envia o ID do pedido, a origem, o valor e o status do Pix gerado, pago ou com falha confirmada.</p>'
  show(name,'<section class="cx-editor"><p>'+text+'</p>'+link(docs,'Documentação oficial')+content+note+'<button class="primary" data-save>'+(k==='vega'?(on?'Substituir URL':'Gerar URL secreta'):k==='x'?'Ativar envio':'Salvar configurações')+'</button>'+(on?'<button data-off>Desconectar</button>':'')+'</section>')
  const panel=document.querySelector('.cx-editor'),q=s=>panel.querySelector(s),info=q('.cx-note')
  const summary=q('[data-summary]')
  if(summary)summary.onclick=async()=>{
   summary.disabled=true
   const box=q('.cx-metrics');box.textContent='Consultando…'
   try{
    const d=await api({action:'summary',days:Number(q('select').value)})
    const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:d.currency})
    box.textContent='Aprovados '+d.approved+' · Receita bruta '+currency.format(d.gross/100)+' · Anúncios '+currency.format(d.spend/100)+' · ROAS '+(d.roas??'—')
   }catch(e){box.textContent=error(e)}finally{summary.disabled=false}
  }
  async function save(action,b){
   if((action==='off'||on&&k==='vega')&&!b.dataset.confirm){b.dataset.confirm='yes';b.textContent=action==='off'?'Confirmar desconexão':'Confirmar substituição da URL';return}
   const data={action,service:k,send:!!q('[data-send]')?.checked,removeQuery:!!q('[data-remove]')?.checked}
   panel.querySelectorAll('[data-key]').forEach(n=>data[n.dataset.key]=n.value.trim())
   panel.querySelectorAll('button').forEach(n=>n.disabled=true)
   info.textContent='Salvando…'
   try{
    const result=await api(data)
    loadHub(root)
    if(!panel.isConnected||!dialog.open)return
    if(result.link){
     panel.innerHTML='<h3>Copie agora</h3><p>A URL só aparece uma vez. Cadastre-a na Vega e não compartilhe em mensagens.</p><textarea readonly aria-label="URL secreta"></textarea><button class="primary">Copiar URL</button>'+note
     q('textarea').value=result.link
     q('button').onclick=async()=>{try{await navigator.clipboard.writeText(result.link);q('.cx-note').textContent='URL copiada'}catch{q('textarea').select();q('.cx-note').textContent='Copie o texto selecionado.'}}
    }else{dialog.close();notify(action==='off'?'Integração desconectada':'Configuração salva')}
   }catch(e){info.textContent=error(e);panel.querySelectorAll('button').forEach(n=>n.disabled=false)}
  }
  q('[data-save]').onclick=e=>save('save',e.currentTarget)
  if(q('[data-off]'))q('[data-off]').onclick=e=>save('off',e.currentTarget)
  dialog.addEventListener('close',()=>panel.replaceChildren(),{once:true})
 }
 function mount(){
  const root=document.getElementById('cx-hub')
  if(root&&!root.dataset.loaded){root.dataset.loaded='1';loadHub(root)}
 }
 new MutationObserver(mount).observe(document.getElementById('page'),{subtree:true,childList:true})
 mount()
})()
