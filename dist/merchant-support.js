const merchantTicketStatuses={open:'Aberto',in_progress:'Em atendimento',waiting_customer:'Aguardando sua resposta',resolved:'Resolvido'}
const merchantTicketTopics={pagamentos:'Pagamentos',saques:'Saques',integracao:'Integração',conta:'Conta',outro:'Outro'}
const merchantTicketState={data:null,pages:[''],version:0,error:''}
const merchantSupportRender=render
const merchantSupportMessages={
 NOT_SIGNED_IN:'Sua sessão expirou. Entre novamente para acessar o suporte.',
 ACCOUNT_CHANGED:'A conta ativa mudou. Atualize o painel.',
 INVALID_TICKET:'Informe um assunto e uma mensagem válidos.',
 TICKET_RESOLVED:'Este ticket foi resolvido. Abra outro chamado se ainda precisar de ajuda.',
 SUPPORT_RATE_LIMIT:'Aguarde alguns minutos antes de abrir outro ticket.'
}

async function merchantTicketApi(path='',body){
 const headers={'X-Fuego-Account':accountScope}
 if(body)headers['Content-Type']='application/json'
 const response=await fetch('/api/merchant/tickets'+path,{cache:'no-store',headers,method:body?'POST':'GET',body:body&&JSON.stringify(body)})
 const data=await response.json()
 if(!response.ok)throw Error(data.error)
 return data
}
function showMerchantTickets(){
 const host=document.querySelector('#merchant-tickets')
 if(!host)return
 const data=merchantTicketState.data
 const rows=data?.tickets??[]
 host.innerHTML='<p role="status">'+escapeHtml(merchantTicketState.error||(data?rows.length?'':'Nenhum ticket aberto.':'Consultando tickets…'))+'</p>'+
 '<div class="merchant-ticket-list">'+rows.map(ticket=>'<button type="button" data-merchant-ticket="'+escapeHtml(ticket.id)+'"><span><strong>'+escapeHtml(ticket.subject)+'</strong><small>'+merchantTicketTopics[ticket.category]+' · '+saleDate(ticket.updated_at)+'</small></span><span class="badge '+(ticket.status==='resolved'?'':'pending')+'">'+merchantTicketStatuses[ticket.status]+'</span></button>').join('')+'</div>'+
 '<div class="action-line">'+(merchantTicketState.pages.length>1?'<button data-merchant-ticket-page="previous">Página anterior</button>':'')+
 (data?.next_cursor?'<button data-merchant-ticket-page="next">Próxima página</button>':'')+'</div>'
}
async function loadMerchantTickets(){
 if(!document.querySelector('#merchant-tickets'))return
 const version=++merchantTicketState.version
 const cursor=merchantTicketState.pages.at(-1)
 try{
  const result=await merchantTicketApi(cursor?'?cursor='+encodeURIComponent(cursor):'')
  if(version!==merchantTicketState.version)return
  merchantTicketState.data=result
  merchantTicketState.error=''
 }catch(error){
  if(version!==merchantTicketState.version)return
  merchantTicketState.error=merchantSupportMessages[error.message]??'Não foi possível carregar os tickets.'
 }
 showMerchantTickets()
}
render=function(){
 merchantSupportRender()
 if(document.querySelector('#merchant-tickets')){
  showMerchantTickets()
  loadMerchantTickets()
 }
}
actions['new-ticket']=()=>show('Novo ticket','<form data-merchant-ticket-action="create">'+
 '<label>Assunto<input name="subject" required minlength="3" maxlength="100"></label>'+
 '<label>Categoria<select name="category">'+Object.entries(merchantTicketTopics).map(([key,title])=>'<option value="'+key+'">'+title+'</option>').join('')+'</select></label>'+
 '<label>Mensagem<textarea name="message" rows="4" required maxlength="3000"></textarea></label><p role="alert" class="form-error"></p>'+footer('Abrir ticket')+'</form>')

let merchantThreadVersion=0
function showMerchantThread(ticket){
 show(ticket.subject,'<p>'+merchantTicketStatuses[ticket.status]+'</p><p>Protocolo <code>'+escapeHtml(ticket.id)+'</code></p><div class="merchant-ticket-thread">'+
 ticket.entries.map(entry=>'<article><strong>'+(entry.actor==='support'?'Suporte':'Você')+'</strong><small>'+saleDate(entry.created_at)+'</small><p>'+escapeHtml(entry.text)+'</p></article>').join('')+'</div>'+
 (ticket.status==='resolved'?'<p>Atendimento encerrado.</p>':'<form data-merchant-ticket-action="reply" data-ticket-id="'+escapeHtml(ticket.id)+'"><label>Responder<textarea name="message" rows="3" required maxlength="3000"></textarea></label><p class="form-error" role="alert"></p>'+footer('Enviar resposta')+'</form>'))
}
dialog.addEventListener('close',()=>{if(!dialog.open)merchantThreadVersion++})
document.addEventListener('click',async event=>{
 const pageControl=event.target.closest('[data-merchant-ticket-page]')
 if(pageControl){
  if(pageControl.dataset.merchantTicketPage==='next'&&merchantTicketState.data?.next_cursor)merchantTicketState.pages.push(merchantTicketState.data.next_cursor)
  if(pageControl.dataset.merchantTicketPage==='previous'&&merchantTicketState.pages.length>1)merchantTicketState.pages.pop()
  loadMerchantTickets()
  return
 }
 const control=event.target.closest('[data-merchant-ticket]')
 if(!control)return
 const version=++merchantThreadVersion
 show('Ticket de suporte','<p role="status">Carregando histórico…</p>')
 try{
  const ticket=await merchantTicketApi('/'+control.dataset.merchantTicket)
  if(version===merchantThreadVersion&&dialog.open)showMerchantThread(ticket)
 }catch(error){
  if(version===merchantThreadVersion&&dialog.open)show('Ticket de suporte','<p role="alert">'+escapeHtml(merchantSupportMessages[error.message]??'Não foi possível abrir o ticket.')+'</p>')
 }
})
document.addEventListener('submit',async event=>{
 const form=event.target
 const action=form.dataset.merchantTicketAction
 if(!action)return
 event.preventDefault()
 const button=form.querySelector('button')
 if(button.disabled)return
 const data=Object.fromEntries(new FormData(form))
 const fingerprint=JSON.stringify(data)
 if(form.dataset.fingerprint!==fingerprint){
  form.dataset.operation=crypto.randomUUID()
  form.dataset.fingerprint=fingerprint
  form.dataset.ticketId=action==='create'?String(9999999999999-Date.now())+'-'+form.dataset.operation:form.dataset.ticketId
 }
 const body=action==='create'?{...data,id:form.dataset.ticketId}:{...data,action,operation_id:form.dataset.operation}
 button.disabled=true
 try{
  const ticket=await merchantTicketApi(action==='create'?'':'/'+form.dataset.ticketId,body)
  if(dialog.open&&form.isConnected)showMerchantThread(ticket)
  if(action==='create')merchantTicketState.pages=['']
  loadMerchantTickets()
 }catch(error){
  form.querySelector('[role=alert]').textContent=merchantSupportMessages[error.message]??'Não foi possível confirmar a operação. Tente novamente.'
 }finally{button.disabled=false}
})
setInterval(()=>{if(!document.hidden)loadMerchantTickets()},15000)
