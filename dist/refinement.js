const originalWalletRender=render
const originalModal=show
const originalIntegration=area.Integrações
let pixKeys=[]
let pixKeysLoaded=false
let pixKeysBusy=false
let pixKeysError=''
const legacyPixKeys=load('fuego-pix-keys',[])
async function pixKeysRequest(action,data={}){
 const headers={'X-Fuego-Account':accountScope}
 const options={headers,cache:'no-store'}
 if(action){
  options.method='POST'
  headers['Content-Type']='application/json'
  options.body=JSON.stringify({action,...data})
 }
 const response=await fetch('/api/onboarding/pix-keys',options)
 const result=await response.json()
 if(!response.ok)throw Error(result.error??'PIX_KEYS_UNAVAILABLE')
 pixKeys=result.keys
 pixKeysLoaded=true
 return result
}
async function loadPixKeys(){
 if(pixKeysBusy)return
 pixKeysBusy=true
 pixKeysError=''
 try{
  if(Array.isArray(legacyPixKeys)&&legacyPixKeys.length){
   const result=await pixKeysRequest('import',{keys:legacyPixKeys})
   if(result.rejected){
    notify('Algumas chaves antigas têm formato inválido. Cadastre-as novamente.')
   }else{
    localStorage.removeItem(storageKey('fuego-pix-keys'))
    legacyPixKeys.length=0
   }
  }else await pixKeysRequest()
 }catch{pixKeysError='Não foi possível consultar as chaves Pix.'}
 finally{pixKeysBusy=false;render()}
}
async function changePixKeys(action,data,message){
 if(pixKeysBusy)return
 pixKeysBusy=true
 const controls=[...dialog.querySelectorAll('button')].filter(button=>!button.disabled)
 controls.forEach(button=>button.disabled=true)
 try{
  await pixKeysRequest(action,data)
  dialog.close()
  render()
  notify(message)
 }catch(error){
  const message=error.message==='PIX_KEY_EXISTS'?'Essa chave já está cadastrada.':'Não foi possível salvar a alteração. Tente novamente.'
  const status=dialog.querySelector('.form-error')
  if(status)status.textContent=message
  else notify(message)
 }finally{pixKeysBusy=false;controls.forEach(button=>button.disabled=false)}
}
let pendingRemoval
let activeSaqueValue=''
const pixTypes=['E-mail','Telefone','CPF','CNPJ','Chave aleatória']
const logoMarkup='<img src="fuego-logo.png" alt="">'
document.querySelectorAll('.logo').forEach(element=>element.innerHTML=logoMarkup+'<span>Fuego Pay</span>')
show=function(title,html){
 originalModal(title,'<div class="modal-brand" aria-hidden="true">'+logoMarkup+'</div>'+html)
 const target=dialog.querySelector('input:not([type=file]),select')
 if(target&&matchMedia('(pointer:fine)').matches)target.focus({preventScroll:true})
}
function maskPix(key){
 if(key.type==='E-mail'){
  const [local,host]=key.value.split('@')
  return local.slice(0,2)+'•••@'+host
 }
 return '••••••'+key.value.slice(-4)
}
function keyBlock(wallet=false){
 const items=pixKeys.map(key=>'<div class="key-row"><span class="key-icon">'+icon('pix')+'</span><div><strong>'+escapeHtml(key.label)+'</strong><small>'+key.type+' · '+escapeHtml(maskPix(key))+(key.primary?' · Principal':'')+'</small></div><button class="plain" aria-label="Gerenciar '+escapeHtml(key.label)+'" data-action="key-options" data-pix-id="'+key.id+'">'+icon('more')+'</button></div>').join('')
 return '<section class="panel '+(wallet?'wallet-keys-card':'content-panel wallet-desktop-keys')+'"><div class="'+(wallet?'wallet-section-head':'heading')+'"><h2>Chaves Pix</h2>'+button('Cadastrar chave','key-new','primary','plus')+'</div><p>Destinos de saque cadastrados na sua conta.</p><div class="key-list">'+(items||'<p>'+escapeHtml(pixKeysError||(!pixKeysLoaded?'Carregando chaves Pix…':'Nenhuma chave cadastrada.'))+'</p>')+(pixKeysError?button('Tentar novamente','key-retry'):'')+'</div></section>'
}
render=function(){
 originalWalletRender()
 if(page==='Carteira'){
  const host=document.querySelector('#page')
  host.querySelector('.wallet-tools')?.insertAdjacentHTML('beforeend',keyBlock(true))
 }
}
function keyForm(){
 show('Cadastrar chave Pix','<p>Adicione uma chave para receber saques.</p><form data-refine="pix-key"><label>Tipo de chave<select name="type">'+pixTypes.map(type=>'<option>'+type+'</option>').join('')+'</select></label>'+formInput('Chave Pix','key','text','','maxlength="120" autocomplete="off"')+formInput('Apelido','label','text','','maxlength="32" placeholder="Ex.: Conta principal"')+'<p class="form-error" role="alert"></p>'+footer('Salvar chave')+'</form>')
}
function normalizeKey(type,input){
 const value=input.trim()
 const digits=value.replace(/\D/g,'')
 if(type==='E-mail')return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)?value.toLowerCase():null
 if(type==='CPF'||type==='CNPJ')return /^[\d./-]+$/.test(value)&&digits.length===(type==='CPF'?11:14)?digits:null
 if(type==='Telefone')return /^[+\d()\s-]+$/.test(value)&&[10,11,12,13].includes(digits.length)?(digits.length<=11?'+55':'+')+digits:null
 return /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)?value.toLowerCase():null
}
function docsPayload(){
 return {
  orderId:'FUEGO-TESTE-7842',platform:'FuegoPay',paymentMethod:'pix',status:'waiting_payment',
  createdAt:new Date().toISOString().slice(0,19).replace('T',' '),approvedDate:null,refundedAt:null,
  customer:{name:'Cliente de teste',email:'cliente@example.com',phone:null,document:null,country:'BR'},
  products:[{id:'produto-demo',name:'Produto de demonstração',planId:null,planName:null,quantity:1,priceInCents:14990}],
  trackingParameters:{src:null,sck:null,utm_source:'demo',utm_campaign:null,utm_medium:null,utm_content:null,utm_term:null},
  commission:{totalPriceInCents:14990,gatewayFeeInCents:345,userCommissionInCents:14645},isTest:true
 }
}
const docsUrl='https://docs.utmify.com.br/envio-de-vendas'
function docsLink(){return '<a class="doc-link" href="'+docsUrl+'" target="_blank" rel="noopener noreferrer">Abrir documentação oficial completa</a>'}
function docsBody(){
 const example=JSON.stringify(docsPayload(),null,2)
 return '<div class="docs"><p>Envio de eventos de venda da Fuego Pay para a UTMify.</p><div class="action-line">'+docsLink()+button('Copiar exemplo JSON','utm-copy')+'</div><details open><summary>Credencial e requisição</summary><p>Na UTMify, crie a credencial em Integrações › Webhooks › Credenciais de API. No servidor, use <code>POST https://api.utmify.com.br/api-credentials/orders</code> e informe o cabeçalho <code>x-api-token</code>.</p></details><details><summary>Eventos e datas</summary><p>Use os estados <code>waiting_payment</code>, <code>paid</code>, <code>refused</code>, <code>refunded</code> e <code>chargedback</code>. Preserve a data de criação ao atualizar um pedido e envie datas em UTC.</p></details><details><summary>Comprador, produtos, UTMs e taxas</summary><p>O corpo inclui <code>customer</code>, <code>products</code>, <code>trackingParameters</code> e <code>commission</code>. Envie valores em centavos e os parâmetros de atribuição capturados na URL do checkout.</p></details><details><summary>Exemplo de payload</summary><pre><code>'+escapeHtml(example)+'</code></pre><p><code>isTest: true</code> valida a requisição sem gravar a venda. O JSON acima usa dados fictícios.</p></details><details><summary>Validação e erros</summary><p>A resposta da API identifica campos inválidos. <code>API_CREDENTIAL_NOT_FOUND</code> indica que a credencial está ausente ou incorreta. Consulte o Resumo na UTMify para confirmar pedidos registrados.</p></details><p class="demo-note">Referência para implementação. Este protótipo não envia eventos nem guarda tokens da UTMify.</p></div>'
}
area.Integrações=function(){
 const content=originalIntegration()
 return activeTab[page]==='Webhooks'?content+panel('UTMify · Envio de vendas',docsBody()):content
}
Object.assign(actions,{
 'key-new':()=>{if(pixKeysLoaded&&!pixKeysBusy)keyForm();else notify('Aguarde a consulta das chaves Pix.')},
 'key-retry':()=>{dialog.close();loadPixKeys()},
 'open-wallet-keys':()=>show('Chaves Pix',keyBlock().replace('wallet-desktop-keys','wallet-key-dialog')),
 'wallet-keys':()=>navigate('Carteira'),
 'key-options':()=>{},
 'utm-copy':()=>copy(JSON.stringify(docsPayload(),null,2),'Exemplo JSON copiado'),
 withdraw:()=>{
  if(!pixKeysLoaded||pixKeysBusy){notify(pixKeysError||'Carregando chaves Pix…');return}
  if(!pixKeys.length){
   show('Sacar','<p>Cadastre uma chave Pix para escolher o destino do saque.</p>'+button('Cadastrar chave','key-new','primary full'))
   return
  }
  const options=pixKeys.map(key=>'<option value="'+key.id+'" '+(key.primary?'selected':'')+'>'+escapeHtml(key.label)+' · '+escapeHtml(maskPix(key))+'</option>').join('')
  show('Sacar','<p>Saldo disponível '+money(available())+'</p><form data-refine="wallet-review">'+amountInput(escapeHtml(activeSaqueValue))+'<label>Chave de destino<select name="destination">'+options+'</select></label><p class="form-error" role="alert"></p>'+footer('Revisar saque')+'</form>'+button('Cadastrar outra chave','key-new','plain link'))
 },
 'withdraw-back':()=>actions.withdraw(),
 'key-delete-confirm':()=>{
  const removed=pixKeys.find(key=>key.id===pendingRemoval)
  if(!removed)return
  changePixKeys('remove',{id:removed.id},'Chave removida.')
 }
})
document.addEventListener('click',event=>{
 const control=event.target.closest('[data-pix-id]')
 if(!control)return
 event.stopImmediatePropagation()
 const key=pixKeys.find(item=>item.id===control.dataset.pixId)
 if(!key)return
 if(control.dataset.action==='key-options'){
  show('Gerenciar chave Pix','<p>'+escapeHtml(key.label)+' · '+escapeHtml(maskPix(key))+'</p><div class="action-line">'+(key.primary?'':'<button class="primary" data-action="key-primary" data-pix-id="'+key.id+'">Tornar principal</button>')+'<button data-action="key-delete" data-pix-id="'+key.id+'">Remover chave</button></div>')
 }
 if(control.dataset.action==='key-primary'){
  changePixKeys('primary',{id:key.id},'Chave principal atualizada.')
 }
 if(control.dataset.action==='key-delete'){
  pendingRemoval=key.id
  show('Remover chave Pix?','<p>'+escapeHtml(key.label)+' será retirada dos destinos de saque.</p>'+button('Confirmar remoção','key-delete-confirm','primary full'))
 }
},true)
document.addEventListener('submit',event=>{
 const form=event.target
 const kind=form.dataset.refine
 if(!kind)return
 event.preventDefault()
 event.stopImmediatePropagation()
 const data=Object.fromEntries(new FormData(form))
 const fail=message=>form.querySelector('.form-error').textContent=message
 if(kind==='pix-key'){
  const value=normalizeKey(data.type,data.key)
  if(!value||!data.label.trim()){fail('Confira o formato da chave e informe um apelido.');return}
  if(pixKeys.some(key=>key.value===value)){fail('Essa chave já está cadastrada.');return}
  changePixKeys('create',{key:{id:crypto.randomUUID(),type:data.type,value,label:data.label.trim()}},'Chave Pix cadastrada.')
 }
 if(kind==='wallet-review'){
  activeSaqueValue=data.amount
  const value=readAmount(data.amount)
  const key=pixKeys.find(item=>item.id===data.destination)
  if(!key||!Number.isFinite(value)||value<=0){fail('Confira o valor e a chave selecionada.');return}
  if(value>available()){fail('O valor ultrapassa o saldo disponível.');return}
  const cents=Math.round(value*100)
  const same=payout?.amount_cents===cents&&payout?.key===key.value&&payout?.type===key.type
  const fee_bps=250
  const fee_cents=Math.floor((cents*fee_bps+5000)/10000)
  payout={id:same?payout.id:crypto.randomUUID(),amount_cents:cents,key:key.value,type:key.type,fee_bps}
  show('Revisar saque',totals([['Valor do saque',money(cents/100)],['Taxa (2,5%)',money(fee_cents/100)],['Você recebe',money((cents-fee_cents)/100)]])+'<p>O pedido será enviado para aprovação.</p>'+'<p>Destino · '+escapeHtml(key.label)+' · '+escapeHtml(maskPix(key))+'</p><p class="form-error" data-withdraw-error role="alert"></p><div class="action-line">'+button('Voltar','withdraw-back')+button('Confirmar saque','confirm-withdraw','primary')+'</div>')
 }
},true)
render()

const integrationWithUtmify=area.Integrações
area.Integrações=()=>{
 return integrationWithUtmify()+panel('API Pix da Fuego Pay','<p>Integre a geração e a consulta de cobranças Pix ao seu servidor com a credencial de produção.</p><div class="action-line"><a class="doc-link" href="api-documentacao.html">Ver documentação da API</a></div>')
}
render()

let revealedFuegoToken=''
let tokenRequest=0
let selectedTokenId=null
const settingsMenu=[
 ['Perfil','home','Nome e contato'],['Checkout','cart','Identidade e pagamento'],['Aparência','layers','Tema do painel'],
 ['Roteamento Pix','arrows','Autorizações e créditos'],['KYC','bill','Documentos e aprovação'],['Segurança','shield','Acessos e verificação'],['Dados bancários','bank','Chaves Pix e saques'],
 ['Notificações','bell','Vendas e acessos'],['Credenciais','key','API de produção'],['Empresa','bill','Cadastro e documentos']
]
area.Configurações=()=>{
 const selected=activeTab[page]||'Perfil'
 const menu=settingsMenu.map(([title,symbol,caption])=>'<button type="button" data-tab="'+title+'" aria-pressed="'+(title===selected)+'">'+icon(symbol)+'<span>'+title+'<small>'+caption+'</small></span></button>').join('')
 const screens={
 Perfil:()=>panel('Perfil da loja','<p>Dados usados neste navegador. O e-mail de acesso continua o mesmo.</p><form data-form="settings">'+formInput('Nome da loja','name','text',preferences.name,'maxlength="48"')+formInput('E-mail de contato','email','email',preferences.email,'autocomplete="email"')+footer('Salvar perfil')+'</form>'),
 'Roteamento Pix':()=>panel('Roteamento por quantidade','<p>Somente contas aprovadas do mesmo titular. Os pagamentos e seus destinos são identificados e não há crédito duplicado.</p><div data-fr-merchant aria-live="polite"><button type="button" data-fr-refresh>Consultar regras e cobranças recebidas</button></div>'),
 KYC:()=>panel('Verificação de identidade','<section data-kyc-panel aria-live="polite"></section>'),
 Segurança:()=>settingsPanel()+panel('Histórico de logins','<p>Últimos 25 logins em até 90 dias. Horários de Brasília. A localização por IP é aproximada.</p><div data-login-history>Consultando acessos…</div>'),
 Empresa:()=>panel('Cadastro da empresa','<p>Consulte os dados do titular e acompanhe os documentos enviados para a Fuego.</p><a class="doc-link" href="/acesso?cadastro=1">Abrir cadastro e documentos ↗</a>'),
 Checkout:()=>panel('Página de pagamento','<p>Escolha a identidade da loja, o estilo do Pix e a mensagem de confirmação. Confira o resultado em celular e computador antes de salvar.</p><button class="primary" data-page="Checkout">Personalizar checkout</button>'),
 Aparência:()=>panel('Tema do painel','<p>Escolha como você quer visualizar o painel neste navegador. O checkout tem seu próprio tema.</p><div class="pref-themes">'+['Claro','Escuro'].map((t,i)=>'<button data-tone-mode="'+i+'" aria-pressed="'+(!!i===document.documentElement.classList.contains('night'))+'"><span></span>'+t+'</button>').join('')+'</div>'),
 Credenciais:()=>panel('Credenciais da API','<p>Crie e revogue tokens de produção desta conta. Guarde cada token em um local seguro ao gerá-lo.</p>'+button('Gerenciar credenciais','fuego-pix-token','primary')+'<a class="doc-link" href="/api-documentacao.html">Documentação da API ↗</a>'),
 Notificações:()=>panel('Alertas de vendas e segurança','<p>Escolha os avisos de login, Pix gerado e venda aprovada neste dispositivo.</p>'+button('Preferências de alertas','alert-preferences','primary'))
 }
 return '<div class="pref-layout"><div class="pref-menu" role="group" aria-label="Seções de configurações">'+menu+'</div><div class="pref-detail">'+(screens[selected]?.()||settingsPanel())+'<div class="pref-session"><span>'+icon('shield')+' Sessão neste dispositivo</span>'+button('Sair da conta','fuego-signout')+'</div></div></div>'
}
function updateThemeButtons(){
 document.querySelectorAll('[data-tone-mode]').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.toneMode==='1')===document.documentElement.classList.contains('night'))))
}
new MutationObserver(updateThemeButtons).observe(document.documentElement,{attributes:true,attributeFilter:['class']})
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-tone-mode]')
 if(b&&b.getAttribute('aria-pressed')!=='true')document.querySelector('.sf-mode')?.click()
})
async function fuegoTokenRequest(action){
 const options={credentials:'same-origin',cache:'no-store',headers:{'X-Fuego-Account':accountScope}}
 if(action){
  options.method='POST'
  options.headers['Content-Type']='application/json'
  options.body=JSON.stringify({action,token_id:selectedTokenId})
 }
 const response=await fetch('/api/onboarding/pix-token',options)
 const result=await response.json()
 if(!response.ok)throw Error(result.error)
 return result
}
function fuegoTokenDialog(record){
 revealedFuegoToken=record.token??''
 const tokens=record.tokens??[]
 selectedTokenId=null
 show('Credenciais de produção','<p>'+tokens.length+' de '+record.limit+' tokens ativos.</p>'+
 (record.token?'<label>Token de produção<input readonly autocomplete="off" spellcheck="false" value="'+escapeHtml(record.token)+'"></label><p>Copie o token agora.</p>'+button('Copiar token','fuego-token-copy','primary full'):'')+
 (tokens.length?'<label>Selecionar token<select data-production-token>'+tokens.map(token=>'<option value="'+escapeHtml(token.id)+'">•••• '+escapeHtml(token.suffix)+' · '+saleDate(token.created_at)+'</option>').join('')+'</select></label>':'<p>Nenhuma credencial de produção ativa.</p>')+
 '<div class="action-line">'+(tokens.length<record.limit?button('Gerar credencial de produção','fuego-token-create','primary'):'')+
 (tokens.length?button('Revogar token selecionado','fuego-token-revoke'):'')+'</div>')
}
async function fuegoTokenAction(action){
 const version=++tokenRequest
 revealedFuegoToken=''
 show('Credencial de produção','<p role="status">'+(action?'Salvando…':'Consultando…')+'</p>')
 try{
  const record=await fuegoTokenRequest(action)
  if(version===tokenRequest&&dialog.open)fuegoTokenDialog(record)
 }catch(error){
  if(version!==tokenRequest||!dialog.open)return
  const messages={
   NOT_SIGNED_IN:'Sua sessão de lojista expirou. Entre novamente para gerenciar a credencial.',
   ACCOUNT_CHANGED:'A conta ativa mudou em outra aba. Reabra o painel para usar a conta certa.',
   TOKEN_CHANGED:'A credencial mudou em outra aba. Atualize esta janela antes de continuar.',
   TOKEN_LIMIT_REACHED:'Você atingiu o limite de 10 tokens ativos. Revogue um token para criar outro.',
   ORIGIN_NOT_ALLOWED:'A origem da solicitação foi recusada. Reabra o painel no mesmo endereço em que você entrou.'
  }
  show('Credencial de produção','<p role="alert">'+escapeHtml(messages[error.message]??'Não foi possível concluir a operação. Tente consultar a credencial novamente.')+'</p>'+
   (error.message==='NOT_SIGNED_IN'?'<a class="doc-link" href="/acesso">Entrar</a>':
    error.message==='ACCOUNT_CHANGED'?'<a class="doc-link" href="/painel">Reabrir painel</a>':button('Atualizar credencial','fuego-pix-token','primary')))
 }
}
Object.assign(actions,{
 'fuego-pix-token':()=>fuegoTokenAction(),
 'fuego-token-create':()=>fuegoTokenAction('create'),
 'fuego-token-copy':()=>{if(revealedFuegoToken)copy(revealedFuegoToken,'Token copiado')},
 'fuego-token-revoke':()=>{
  selectedTokenId=dialog.querySelector('[data-production-token]')?.value
  if(!selectedTokenId)return
  revealedFuegoToken=''
  show('Revogar token?','<p>O token atual deixará de funcionar imediatamente.</p>'+button('Confirmar revogação','fuego-token-remove','primary full'))
 },
 'fuego-token-remove':()=>fuegoTokenAction('revoke'),
 'fuego-signout':async()=>{
  try{
   await updatePushSubscription('remove').catch(()=>{})
   salePreferences.remote=false
   save('fuego-sale-notifications',salePreferences)
   const response=await fetch('/api/onboarding/logout',{method:'POST'})
   if(!response.ok&&response.status!==401)throw Error()
   location.assign('/acesso')
  }catch{notify('Não foi possível encerrar a sessão.')}
 }
})
dialog.addEventListener('close',()=>{
 if(!dialog.open)tokenRequest++
 if(revealedFuegoToken){revealedFuegoToken='';document.querySelector('#dialog-content').replaceChildren()}
})
render()

loadPixKeys()

const frMerchantErrors={ROUTING_OWNER_NOT_VERIFIED:'A titularidade não está aprovada ou a regra foi desativada.',ROUTING_RULE_CHANGED:'A regra foi alterada. Atualize e confira antes de autorizar.',RETRY_SAME_REFERENCE:'A regra mudou. Tente novamente.'}
async function frMerchantRefresh(action,cursor){
 const host=document.querySelector('[data-fr-merchant]')
 if(!host)return
 for(const b of host.querySelectorAll('button'))b.disabled=true
 try{
  const headers={'X-Fuego-Account':accountScope,'Content-Type':'application/json'}
  if(action){
   const r=await fetch('/api/merchant/fuego-routing',{method:'POST',headers,body:JSON.stringify(action)})
   const data=await r.json();if(!r.ok)throw Error(data.error)
  }
  const response=await fetch('/api/merchant/fuego-routing'+(cursor?'?cursor='+encodeURIComponent(cursor):''),{headers,cache:'no-store'})
  const data=await response.json();if(!response.ok)throw Error(data.error)
  if(!host.isConnected)return
  const rules=(data.rules??[]).map(r=>{
   const role=r.source===accountScope?'source':'target',approved=r.consent[role]===true
   return '<article class="panel" style="margin:12px 0;padding:15px"><h3>'+escapeHtml(r.active?'Roteamento ativo':r.enabled?'Aguardando autorização':'Roteamento desativado')+'</h3><p>Origem: <strong>'+escapeHtml(r.source_email)+'</strong></p><p>Destino: <strong>'+escapeHtml(r.target_email)+'</strong></p><p>A cada 100 novas cobranças: '+(100-r.target_count)+' na origem, '+r.target_count+' no destino. O valor líquido integral de cada cobrança roteada será creditado no destino.</p><p>Autorizações: origem '+(r.consent.source?'confirmada':'pendente')+' · destino '+(r.consent.target?'confirmada':'pendente')+'</p><p>Reservas nesta regra: '+r.count+' · destino: '+r.assigned_to_target+'</p>'+(r.enabled?'<button type="button" class="'+(approved?'':'primary')+'" data-fr-action="'+(approved?'revoke':'authorize')+'" data-fr-source="'+escapeHtml(r.source)+'" data-fr-version="'+escapeHtml(r.version)+'">'+(approved?'Revogar minha autorização':'Autorizar esta regra')+'</button>':'')+'</article>'
  }).join('')
  const credits=(data.incoming??[]).map(r=>'<article class="panel" style="margin:10px 0;padding:12px"><strong>'+escapeHtml(r.description??'Cobrança roteada')+'</strong><p>'+escapeHtml(({paid:'Pago',pending:'Pendente',creating:'Em criação',cancelled:'Cancelado',expired:'Pix expirado',failed:'Falhou'})[r.status]??r.status)+' · '+money(r.amount_cents/100)+'</p><p>Origem: '+escapeHtml(r.routing.origin_email)+' · destino: '+escapeHtml(r.routing.destination_email)+'</p><p>'+ (r.status==='paid'?'Crédito recebido: '+money(r.routing.amount_cents/100):'Sem crédito confirmado')+'</p><small>Referência: '+escapeHtml(r.reference??r.id)+'</small></article>').join('')
  host.innerHTML='<button type="button" data-fr-refresh>Atualizar</button><p role="status">'+(action?'Autorização atualizada.':'')+'</p>'+(rules||'<p>Nenhuma regra vinculada a esta conta.</p>')+'<h3>Cobranças recebidas por roteamento</h3>'+(credits||'<p>Nenhuma cobrança roteada para esta conta.</p>')+(data.incoming_cursor?'<button type="button" data-fr-next="'+escapeHtml(data.incoming_cursor)+'">Próxima página</button>':'')
 }catch(error){if(host.isConnected)host.innerHTML='<p role="alert">'+escapeHtml(frMerchantErrors[error.message]??'Não foi possível consultar o roteamento. Tente novamente.')+'</p><button type="button" data-fr-refresh>Atualizar</button>'}
}
document.addEventListener('click',event=>{
 const b=event.target.closest('[data-fr-refresh],[data-fr-action],[data-fr-next]')
 if(!b)return
 if(b.hasAttribute('data-fr-refresh')){void frMerchantRefresh();return}
 if(b.hasAttribute('data-fr-next')){void frMerchantRefresh(null,b.dataset.frNext);return}
 const approve=b.dataset.frAction==='authorize'
 if(!window.confirm(approve?'Autoriza o roteamento integral dos créditos conforme esta regra, para novas cobranças?':'Revogar autorização para novas cobranças?'))return
 void frMerchantRefresh({action:b.dataset.frAction,source:b.dataset.frSource,version:b.dataset.frVersion})
})
