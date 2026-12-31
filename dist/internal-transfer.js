(() => {
 const endpoint='/api/merchant/transfers'
 const draftKey=storageKey('internal-transfer-draft')
 let data=null, loading=false, submitting=false, draft=null, error=''
 try{draft=JSON.parse(sessionStorage.getItem(draftKey))}catch{}
 const saveDraft=value=>{draft=value;try{value?sessionStorage.setItem(draftKey,JSON.stringify(value)):sessionStorage.removeItem(draftKey)}catch{}}
 const safe=escapeHtml
 const fmt=cents=>money(cents/100)
 const messages={ACCOUNT_CHANGED:'Entre novamente para continuar.',NOT_SIGNED_IN:'Sua sessão expirou. Entre novamente.',RECIPIENT_UNAVAILABLE:'Código não encontrado ou conta indisponível.',RATE_LIMIT:'Muitas tentativas. Aguarde alguns minutos.',INSUFFICIENT_BALANCE:'Saldo disponível insuficiente.',TRANSFER_AUTH_INVALID:'Senha incorreta.',FACTOR_REQUIRED:'Informe o código do autenticador.',FACTOR_INVALID:'Código do autenticador inválido ou já utilizado. Use um novo.',TOO_MANY_ATTEMPTS:'Muitas tentativas. Aguarde alguns minutos.',RETRY_SAME_REFERENCE:'O saldo mudou durante a operação. Confirme novamente com a mesma referência.',REFERENCE_CONFLICT:'Referência em conflito. Consulte o histórico.',INVALID_TRANSFER:'Confira o código e o valor.'}
 const message=e=>messages[e.message]??'Não foi possível confirmar agora. Se você já enviou, consulte o histórico ou tente novamente com a mesma referência.'
 async function api(query='',body){
  const res=await fetch(endpoint+query,{cache:'no-store',headers:{'X-Fuego-Account':accountScope,...body?{'Content-Type':'application/json'}:{}},...body?{method:'POST',body:JSON.stringify(body)}:{}})
  const value=await res.json()
  if(!res.ok)throw Error(value.error)
  return value
 }
 function content(){
  const code=data?.code
  return '<div class="transfer-card-main"><div class="transfer-card-intro"><span class="transfer-icon">'+icon('wallet')+'</span><div><h2>Transferir saldo</h2><p>Envie e receba dinheiro entre contas Fuego Pay.</p></div></div><div class="transfer-code"><div><small>Seu código para receber</small><strong>'+ (code?safe(code):error?'Indisponível':'Consultando…')+'</strong></div><button type="button" data-action="transfer-copy" '+(!code?'disabled':'')+'>Copiar</button></div><div class="transfer-actions"><button class="primary" type="button" data-action="transfer-open">Transferir</button><button type="button" data-action="transfer-history">Histórico</button></div></div>'
 }
 function update(){
  const host=document.querySelector('#page [data-transfer-card]')
  if(host)host.innerHTML=content()
 }
 async function load(force=false){
  if(loading||data&&!force)return
  loading=true;error=''
  try{data=await api()}catch(e){error=message(e)}
  finally{loading=false;update()}
 }
 const prior=render
 render=function(){
  prior()
  if(!['Visão geral','Carteira'].includes(page))return
  const host=document.querySelector('#page')
  if(host.querySelector('[data-transfer-card]'))return
  const section=document.createElement('section');section.className='panel transfer-card';section.dataset.transferCard='';section.innerHTML=content()
  const walletTools=page==='Carteira'?host.querySelector('.wallet-tools'):null
  if(walletTools)walletTools.prepend(section)
  else{
   const anchor=host.querySelector('.merchant-summary-metrics')?.closest('section')??host.querySelector('.heading')
   if(anchor)anchor.after(section);else host.prepend(section)
  }
  void load()
 }
 function entry(){
  if(draft){confirm();return}
  show('Transferir saldo','<form data-transfer-form="lookup" class="transfer-form"><p>Saldo disponível: <strong>'+ (financials?fmt(financials.available_cents):'—')+'</strong></p><label>Código do destinatário<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000" autocomplete="off" required></label><label>Valor em reais<input name="amount" inputmode="decimal" placeholder="0,00" required></label><p class="transfer-help">Digite o código de seis dígitos da conta que vai receber. Confira o nome antes de enviar.</p><p data-transfer-message role="alert"></p><button type="submit" class="primary full">Continuar</button></form>')
 }
 function confirm(){
  show('Confirme a transferência','<div class="transfer-receipt"><small>Destinatário</small><strong>'+safe(draft.name)+'</strong><span>Código '+safe(draft.code)+'</span><small>Valor a transferir</small><strong class="transfer-value">'+fmt(draft.amount_cents)+'</strong><small>Taxa R$ 0,00 · Transferência interna</small></div><form data-transfer-form="confirm" class="transfer-form"><label>Confirme sua senha<input name="password" type="password" autocomplete="current-password" required></label><label>Autenticador (se habilitado)<input name="factor" autocomplete="one-time-code" inputmode="numeric" placeholder="Código 2FA"></label><p class="transfer-help">O valor será debitado do seu saldo e creditado na conta acima. Confira os dados antes de confirmar.</p><p data-transfer-message role="alert"></p><button type="submit" class="primary full">Confirmar transferência</button><button type="button" data-action="transfer-cancel">Cancelar / alterar dados</button></form>')
 }
 async function history(){
  show('Transferências internas','<p role="status">Consultando histórico…</p>')
  try{
   data=await api();if(draft&&data.history.some(row=>row.kind==='internal_transfer_sent'&&row.id===draft.operation_id))saveDraft(null);update()
   if(!dialog.open||document.querySelector('#dialog-title').textContent!=='Transferências internas')return
   show('Transferências internas',data.history.length?'<div class="live-sale-list transfer-history">'+data.history.map(row=>'<article><div><strong>'+ (row.kind==='internal_transfer_sent'?'Enviada':'Recebida')+'</strong><small>'+safe(row.peer_name??'Conta Fuego')+' · '+safe(saleDate(row.created_at))+'</small><small>'+safe(row.id)+'</small></div><strong class="'+(row.kind==='internal_transfer_sent'?'':'transfer-credit')+'">'+(row.kind==='internal_transfer_sent'?'−':'+')+fmt(row.amount_cents)+'</strong></article>').join('')+'</div>':'<p>Nenhuma transferência registrada.</p>')
  }catch(e){if(dialog.open&&document.querySelector('#dialog-title').textContent==='Transferências internas')show('Transferências internas','<p role="alert">'+safe(message(e))+'</p>')}
 }
 Object.assign(actions,{
  'transfer-open':entry,'transfer-history':history,
  'transfer-copy':async()=>{if(!data?.code)return;try{await navigator.clipboard.writeText(data.code);notify('Código copiado.')}catch{show('Seu código','<p class="transfer-value">'+safe(data.code)+'</p>')}},
  'transfer-cancel':()=>{if(submitting)return;if(draft?.attempted){show('Confira a operação','<p>Uma solicitação já foi enviada. Verifique o histórico ou repita a confirmação com a mesma referência antes de criar outra transferência.</p><div class="actions">'+button('Voltar à confirmação','transfer-open','primary')+button('Ver histórico','transfer-history')+'</div>');return}saveDraft(null);entry()}
 })
 document.addEventListener('submit',async event=>{
  const form=event.target
  if(!form.matches('[data-transfer-form]'))return
  event.preventDefault();event.stopImmediatePropagation()
  if(submitting)return
  const field=form.querySelector('[data-transfer-message]'),btn=form.querySelector('[type=submit]')
  const values=new FormData(form);btn.disabled=true;submitting=true;field.textContent=''
  try{
   if(form.dataset.transferForm==='lookup'){
    const code=String(values.get('code')),raw=String(values.get('amount')).trim().replace(',','.')
    if(!/^\d{6}$/.test(code)||!/^\d+(\.\d{1,2})?$/.test(raw))throw Error('INVALID_TRANSFER')
    const amount_cents=Math.round(Number(raw)*100)
    if(!Number.isSafeInteger(amount_cents)||amount_cents<1||amount_cents>100000000)throw Error('INVALID_TRANSFER')
    if(!financials||amount_cents>financials.available_cents)throw Error('INSUFFICIENT_BALANCE')
    const recipient=await api('?recipient='+encodeURIComponent(code))
    saveDraft({operation_id:crypto.randomUUID(),code,amount_cents,name:recipient.name})
    if(form.isConnected&&dialog.open)confirm()
   }else{
    if(!draft)return
    saveDraft({...draft,attempted:true,priorUncertain:!!draft.attempted})
    const row=await api('',{...draft,password:String(values.get('password')),factor:String(values.get('factor'))})
    saveDraft(null)
    if(Number.isSafeInteger(row.available_cents)&&financials&&row.wallet_changed_at>=(livePix.generatedAt??0)){
     financials={...financials,available_cents:row.available_cents,balance_cents:row.available_cents};livePix.generatedAt=row.wallet_changed_at;render()
    }
    if(dialog.open&&form.isConnected)show('Transferência concluída','<div class="transfer-receipt"><small>Enviado para</small><strong>'+safe(row.recipient_name)+'</strong><strong class="transfer-value">'+fmt(row.amount_cents)+'</strong><small>Protocolo: '+safe(row.id)+'</small></div>'+button('Concluir','close','primary full'))
    else notify('Transferência concluída.')
    void load(true);void pullLiveSales(true)
   }
  }catch(e){
   // Validation failures definitively did not commit. Network errors keep the
   // same reference, so retrying cannot create a second payment.
   if(draft&&!draft.priorUncertain&&['TRANSFER_AUTH_INVALID','FACTOR_REQUIRED','FACTOR_INVALID','TOO_MANY_ATTEMPTS','RATE_LIMIT','INSUFFICIENT_BALANCE','INVALID_TRANSFER','RECIPIENT_UNAVAILABLE','RETRY_SAME_REFERENCE'].includes(e.message))saveDraft({...draft,attempted:false})
   if(field.isConnected)field.textContent=message(e)
  }finally{submitting=false;if(btn.isConnected)btn.disabled=false}
 },true)
 render()
})()
