const root=document.querySelector('#account')
const modeParam=new URLSearchParams(location.search).get('modo')
let mode=({cadastro:'signup',recuperar:'recover',redefinir:'reset'})[modeParam]||'login'
let resetToken=mode==='reset'?new URLSearchParams(location.hash.slice(1)).get('token')||'':''
if(mode==='reset'&&location.hash)history.replaceState(null,'',location.pathname+location.search)
let profile,step=1
const identity={person:'individual',documentType:'RG',document:'',companyName:''}
const files={},previews={}
const maxFile=5*1024*1024
const labels={front:'Frente do RG ou CNH',back:'Verso do RG ou CNH',selfie:'Selfie do titular',company:'Documento da empresa'}
const clean=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const errors={
 FACTOR_REQUIRED:'Digite o código do autenticador para continuar.',
 FACTOR_INVALID:'Código inválido ou já usado. Tente o próximo código.',
 STORAGE_NOT_CONFIGURED:'O armazenamento de documentos ainda está indisponível.',
 INVALID_LOGIN:'Confira o e-mail e a senha.',
 ACCOUNT_SUSPENDED:'O acesso desta conta está suspenso.',
 ADMIN_ACCOUNT_RESERVED:'Este e-mail já tem acesso. Use a opção Entrar.',
 ACCOUNT_EXISTS:'Já existe uma conta com esse e-mail. Entre para continuar.',
 INVALID_ACCOUNT:'Confira os dados e use uma senha de 12 a 128 caracteres.',
 TOO_MANY_ATTEMPTS:'Muitas tentativas. Aguarde alguns minutos.',
 UPLOAD_TOO_LARGE:'O envio excedeu o limite. Use arquivos de até 5 MB.',
 INVALID_IDENTITY:'Confira o CPF ou CNPJ e o tipo de documento.',
 ALREADY_SUBMITTED:'Já existe um envio para esta conta. Atualize a página para consultar.',
 NOT_SIGNED_IN:'Sua sessão expirou. Entre novamente.',
 RECOVERY_UNAVAILABLE:'A recuperação por e-mail ainda está indisponível. Entre em contato com seu gerente ou a central de ajuda.',
 RESET_INVALID:'O link expirou, já foi usado ou não é válido. Solicite outro link ou fale com seu gerente.',
 PASSWORD_UNCHANGED:'Escolha uma senha diferente da atual.',
 INVALID_PASSWORD:'Use uma senha de 12 a 128 caracteres.'
}
async function api(path,body){
 const options=body===undefined?{}:{method:'POST',body:body instanceof FormData?body:JSON.stringify(body),headers:body instanceof FormData?{}:{'Content-Type':'application/json'}}
 const response=await fetch('/api/onboarding/'+path,options)
 const data=await response.json()
 if(!response.ok)throw Error(data.error)
 return data
}
function field(label,name,options=''){return '<label>'+label+'<input name="'+name+'" '+options+' required></label>'}
function actions(primary,back){return '<div class="actions">'+(back?'<button type="button" data-back>Voltar</button>':'')+'<button class="primary">'+primary+'</button></div>'}
function errorRegion(){return '<p class="error" role="alert"></p>'}
function showError(message){root.querySelector('.error').textContent=message}
const requiredFiles=()=>identity.person==='company'?['front','back','selfie','company']:['front','back','selfie']
const uiIcons={
 email:'<path d="M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z"/><path d="m4 8 8 5 8-5"/>',
 person:'<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
 lock:'<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/>',
 eye:'<path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.7"/><path class="eye-strike" d="m4 4 16 16"/>'
}
const accessIcon=key=>'<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+uiIcons[key]+'</svg>'
let loginEmail='',signupName=''
function authField(label,name,glyph,options,button=''){
 return '<div class="auth-field"><label for="access-'+name+'">'+label+'</label><div class="field-box"><span class="field-icon">'+accessIcon(glyph)+'</span><input id="access-'+name+'" name="'+name+'" '+options+' required>'+button+'</div></div>'
}
function passwordControl(name){return '<button type="button" class="password-toggle" data-password="'+name+'" aria-label="Mostrar senha" aria-pressed="false">'+accessIcon('eye')+'</button>'}
function strength(){return '<div class="password-strength" aria-live="polite"><i></i><i></i><i></i><span>Força da senha</span></div>'}
function recovery(){
 document.body.classList.remove('account-active','register')
 const heading=(title,subtitle)=>'<div class="auth-heading"><h1 tabindex="-1">'+title+'</h1><p>'+subtitle+'</p></div>'
 const back='<p class="switch"><button type="button" data-mode="login">Voltar ao login</button></p>'
 if(mode==='recovery-sent'||mode==='reset-done'){
  root.innerHTML='<section class="recovery-result"><div class="recovery-icon" aria-hidden="true">✓</div>'+heading(mode==='reset-done'?'Senha redefinida':'Confira seu e-mail',mode==='reset-done'?'Sua senha foi atualizada. Entre novamente para acessar sua conta.':'Se a conta estiver apta à recuperação, você receberá um link no e-mail cadastrado. Se ele não chegar, consulte a caixa de spam ou fale com seu gerente.')+'<button class="primary" type="button" data-mode="login">Voltar ao login</button>'+(mode==='recovery-sent'?'<p class="switch"><button type="button" data-mode="recover">Solicitar outro link</button></p>':'')+'</section>'
  return
 }
 if(mode==='recover'){
  root.innerHTML=heading('Esqueceu sua senha?','Informe o e-mail da sua conta Safirion Pag. Sua senha será atualizada nas duas marcas.')+'<form data-form="recover" class="auth-form">'+authField('E-mail','email','email','type="email" autocomplete="email" inputmode="email" maxlength="254" placeholder="Seu e-mail" value="'+clean(loginEmail)+'"')+errorRegion()+actions('Enviar link de recuperação')+'</form>'+back+'<p class="switch"><a href="/ajuda">Preciso de ajuda</a></p>'
  return
 }
 if(!/^[a-f0-9]{64}$/.test(resetToken)){
  root.innerHTML=heading('Link inválido ou expirado','Solicite um novo link para redefinir sua senha.')+'<button class="primary" type="button" data-mode="recover" style="margin-top:24px">Solicitar novo link</button>'+back
  return
 }
 root.innerHTML=heading('Crie uma nova senha','Escolha uma senha forte para proteger sua conta.')+'<form data-form="reset" class="auth-form">'+authField('Nova senha','password','lock','type="password" autocomplete="new-password" minlength="12" maxlength="128" placeholder="Mínimo de 12 caracteres"',passwordControl('password'))+strength()+authField('Confirmar nova senha','confirm','lock','type="password" autocomplete="new-password" minlength="12" maxlength="128" placeholder="Repita sua senha"',passwordControl('confirm'))+errorRegion()+actions('Redefinir senha')+'</form>'+back
}
function login(){
 if(!['login','signup'].includes(mode)){recovery();return}
 const signup=mode==='signup'
 document.body.classList.remove('account-active')
 document.body.classList.toggle('register',signup)
 const name=signup?authField('Nome completo','name','person','autocomplete="name" minlength="3" maxlength="100" placeholder="Como aparece no documento" value="'+clean(signupName)+'"'):''
 const email=authField('E-mail','email','email','type="email" autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false" maxlength="254" placeholder="Seu e-mail" value="'+clean(loginEmail)+'"')
 const visibility=passwordControl('password')
 const password=authField('Senha','password','lock','type="password" '+(signup?'minlength="12" aria-describedby="password-hint" ':'')+'maxlength="128" autocomplete="'+(signup?'new-password':'current-password')+'" placeholder="'+(signup?'Crie uma senha':'Sua senha')+'"',visibility)
 root.innerHTML='<div class="auth-heading"><h1 tabindex="-1">'+(signup?'Crie sua conta':'<span class="desktop-title">Boas-vindas de volta</span><span class="mobile-title">Acesse sua conta</span>')+'</h1><p>'+(signup?'Comece com os dados do titular.':'Use sua conta Safirion Pag para gerenciar sua loja na Fuego.')+'</p></div>'+
 '<form data-form="'+mode+'" class="auth-form">'+name+email+password+(signup?strength()+'<p class="hint" id="password-hint">Use pelo menos 12 caracteres. Sua conta também poderá ser acessada na Safirion Pag.</p>'+authField('Confirmar senha','confirm','lock','type="password" autocomplete="new-password" minlength="12" maxlength="128" placeholder="Repita sua senha"',passwordControl('confirm'))+'<label class="terms-check"><input type="checkbox" name="accepted_terms" required><span>Aceito os <a href="/termos" target="_blank" rel="noopener">termos de uso</a>.</span></label>':'<button type="button" class="forgot" data-mode="recover">Esqueci minha senha</button>')+errorRegion()+actions(signup?'Criar conta':'Entrar no painel')+'</form>'+
 '<p class="switch">'+(signup?'Já tem conta? <button data-mode="login">Entrar</button>':'Não tem conta? <button data-mode="signup">Criar conta</button>')+'</p>'
 if(!signup&&window.SafPass&&window.PublicKeyCredential&&location.origin==='https://fuego-pay.eduhhotmart.chatgpt.site'){
  const btn=document.createElement('button')
  btn.type='button'
  btn.className='secondary'
  btn.innerHTML='<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3m0 8v3q0 2-2 2h-3m-8 0H5q-2 0-2-2v-3M8 9v1m8-1v1m-4-1v4h-1m-3 2q4 4 8 0"/></svg>Entrar com Face ID ou passkey'
  const form=root.querySelector('.auth-form')
  form.after(btn)
  btn.onclick=async()=>{
   btn.disabled=true
   showError('')
   try{
    const {ticket,options}=await api('passkey',{action:'options'})
    const response=await SafPass.startAuthentication({optionsJSON:options})
    await api('passkey',{action:'verify',ticket,response,code:form.elements.code?.value})
    location.assign('/painel')
   }catch(e){
    if(e.message.startsWith('FACTOR_')){
     if(!form.elements.code)form.querySelector('.error').insertAdjacentHTML('beforebegin','<label>Código do aplicativo ou de recuperação<input name="code" autocomplete="one-time-code" maxlength="30" required></label>')
     form.elements.code.focus()
     showError('Informe o código de duas etapas e toque novamente em Entrar com Face ID ou passkey.')
    }else showError(errors[e.message]||'Acesso não concluído. Use a senha ou ative uma chave em Configurações → Segurança.')
   }finally{btn.disabled=false}
  }
 }
}
function progress(){
 return '<p class="counter">Verificação · etapa '+step+' de 3</p><div class="progress" aria-hidden="true">'+[1,2,3].map(i=>'<i class="'+(i<=step?'filled':'')+'"></i>').join('')+'</div>'
}
function fileCard(key){
 const company=key==='company'
 return '<div class="file"><label>'+labels[key]+'<input data-file="'+key+'" type="file" accept="image/jpeg,image/png,image/webp'+(company?',application/pdf':'')+'"></label>'+(files[key]?'<small>'+clean(files[key].name)+'</small>'+(previews[key]?'<img src="'+previews[key]+'" alt="Prévia do arquivo selecionado">':'')+'<button class="remove" type="button" data-remove="'+key+'">Remover arquivo</button>':'')+'</div>'
}
function view(){
 if(!profile){login();return}
 document.body.classList.add('account-active')
 const logout='<div class="actions"><a class="access-button" href="/painel">Acessar painel</a><button data-logout>Sair da conta</button></div>'
 if(profile.verification){
  const record=profile.verification
  root.innerHTML='<span class="status">Conta ativa</span><h2>Documentos recebidos</h2><p>Seu acesso já está liberado e os documentos foram registrados.</p><div class="summary"><p>Protocolo <strong>'+clean(record.protocol)+'</strong></p><p>Enviado em '+new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(record.submitted_at))+'</p></div>'+errorRegion()+logout
  return
 }
 if(step===1)root.innerHTML=progress()+'<h2>Identificação</h2><p>Sua conta já pode acessar o painel. Complete estes dados para registrar seus documentos.</p><form data-form="identity"><label>Tipo de conta<select name="person"><option value="individual">Pessoa física</option><option value="company" '+(identity.person==='company'?'selected':'')+'>Pessoa jurídica</option></select></label>'+field(identity.person==='company'?'CNPJ':'CPF','document','inputmode="numeric" maxlength="18" value="'+clean(identity.document)+'"')+(identity.person==='company'?field('Razão social','companyName','maxlength="150" value="'+clean(identity.companyName)+'"'):'')+'<label>Documento do responsável<select name="documentType"><option>RG</option><option '+(identity.documentType==='CNH'?'selected':'')+'>CNH</option></select></label>'+errorRegion()+actions('Continuar')+'</form>'+logout
 if(step===2)root.innerHTML=progress()+'<h2>Envie os documentos</h2><p>Use imagens nítidas, com o documento inteiro visível. Até 5 MB por arquivo. JPG, PNG ou WebP. Para o documento da empresa, PDF também é aceito.</p><form data-form="files">'+requiredFiles().map(fileCard).join('')+errorRegion()+actions('Revisar envio',true)+'</form>'
 if(step===3)root.innerHTML=progress()+'<h2>Revise seu cadastro</h2><div class="summary"><p>'+clean(profile.name)+'</p><p>'+(identity.person==='company'?'CNPJ':'CPF')+' final '+clean(identity.document.slice(-4))+' · '+clean(identity.documentType)+'</p>'+(identity.person==='company'?'<p>'+clean(identity.companyName)+'</p>':'')+'</div><ul class="review-list">'+requiredFiles().map(key=>'<li>'+labels[key]+' · '+clean(files[key]?.name)+'</li>').join('')+'</ul><form data-form="submit"><label><span><input type="checkbox" style="width:auto;min-height:0" required> Confirmo que os documentos pertencem ao titular ou representante da conta.</span></label>'+errorRegion()+actions('Enviar documentos',true)+'</form>'
}
function remember(form){
 const data=new FormData(form)
 for(const name of Object.keys(identity))if(data.has(name))identity[name]=String(data.get(name))
}
function clearFile(name){
 if(previews[name])URL.revokeObjectURL(previews[name])
 delete previews[name]
 delete files[name]
}
root.addEventListener('change',event=>{
 const target=event.target
 if(target.name==='person'){remember(target.form);identity.document='';view();return}
 if(!target.dataset.file)return
 const key=target.dataset.file,file=target.files[0]
 if(!file)return
 const supported=['image/jpeg','image/png','image/webp',...(key==='company'?['application/pdf']:[])]
 if(!file.size||file.size>maxFile||!supported.includes(file.type)){target.value='';showError('Selecione um arquivo no formato indicado, de até 5 MB.');return}
 clearFile(key)
 files[key]=file
 if(file.type.startsWith('image/'))previews[key]=URL.createObjectURL(file)
 view()
})
root.addEventListener('click',async event=>{
 const control=event.target.closest('button')
 if(!control)return
 const {mode:next,remove}=control.dataset
 if(next){
  if(next===mode)return
  const form=root.querySelector('.auth-form')
  if(form?.querySelector('.primary').disabled)return
  loginEmail=form?.elements.email?.value??loginEmail
  if(form?.elements.name)signupName=form.elements.name.value
  mode=next
  const url=new URL(location.href)
  const param=({signup:'cadastro',recover:'recuperar',reset:'redefinir'})[mode]
  if(param)url.searchParams.set('modo',param)
  else url.searchParams.delete('modo')
  if(mode!=='reset')resetToken=''
  url.hash=''

  history.replaceState(null,'',url)
  view()
  root.querySelector('h1').focus({preventScroll:true})
  return
 }
 if('password' in control.dataset){
  const input=document.getElementById('access-'+control.dataset.password)
  if(!input)return
  const reveal=input.type==='password'
  input.type=reveal?'text':'password'
  control.setAttribute('aria-pressed',String(reveal))
  control.setAttribute('aria-label',reveal?'Ocultar senha':'Mostrar senha')
  return
 }
 if(remove){clearFile(remove);view()}
 if('back' in control.dataset){step--;view()}
 if('logout' in control.dataset){
  control.disabled=true
  try{await api('logout',{});profile=null;step=1;Object.keys(files).forEach(clearFile);view()}
  catch{showError('Não foi possível encerrar a sessão.');control.disabled=false}
 }
})
root.addEventListener('submit',async event=>{
 event.preventDefault()
 const form=event.target,kind=form.dataset.form,control=form.querySelector('.primary')
 if(control.disabled)return
 if(['signup','reset'].includes(kind)&&form.elements.password.value!==form.elements.confirm.value){showError('As senhas não coincidem.');form.elements.confirm.focus();return}
 if(kind==='identity'){
  remember(form)
  identity.document=identity.document.replace(/\D/g,'')
  if(identity.document.length!==(identity.person==='company'?14:11)||/^([0-9])\1+$/.test(identity.document)){showError('Informe o CPF ou CNPJ com a quantidade correta de dígitos.');return}
  step=2;view();return
 }
 if(kind==='files'){
  if(requiredFiles().some(key=>!files[key])){showError('Selecione todos os arquivos solicitados.');return}
  step=3;view();return
 }
 control.disabled=true
 form.setAttribute('aria-busy','true')
 showError('')
 const caption=control.textContent
 control.textContent=kind==='submit'?'Enviando documentos…':'Aguarde…'
 try{
  if(kind==='submit'){
   const data=new FormData()
   for(const [key,value] of Object.entries(identity))data.set(key,value)
   for(const key of requiredFiles())data.set(key,files[key])
   profile.verification=await api('kyc',data)
   Object.keys(files).forEach(clearFile)
  }else if(kind==='recover'){
   loginEmail=form.elements.email.value
   await api('recover',{email:loginEmail})
   mode='recovery-sent';view();return
  }else if(kind==='reset'){
   await api('reset-password',{token:resetToken,password:form.elements.password.value,code:form.elements.code?.value})
   resetToken='';mode='reset-done';view();return
  }else{
   const account=Object.fromEntries(new FormData(form))
   delete account.confirm

   const result=await api(kind,account)
   if(kind==='login'&&result.redirect_to){location.assign(result.redirect_to==='/admin'&&!result.setup_required&&new URLSearchParams(location.search).get('next')==='desk'?'/desk':result.redirect_to);return}
   if(kind==='login'&&!new URLSearchParams(location.search).has('cadastro')){location.assign('/painel');return}
   profile=await api('status')
  }
  view()
 }catch(failure){
  if(['FACTOR_REQUIRED','FACTOR_INVALID'].includes(failure.message)){
   if(!form.elements.code){
    const field=document.createElement('label')
    field.innerHTML='Código do aplicativo ou de recuperação<input name="code" autocomplete="one-time-code" placeholder="6 dígitos ou código de recuperação" maxlength="30" required>'
    form.querySelector('.error').before(field)
   }
   form.elements.code.value=''
   form.elements.code.focus()
  }
  showError(errors[failure.message]??(failure.message.startsWith('INVALID_FILE')?'Um dos arquivos não passou na validação. Revise o formato e o tamanho.':'Não foi possível concluir. Tente novamente.'))
  control.disabled=false
  form.removeAttribute('aria-busy')
  control.textContent=caption
 }
})
root.addEventListener('input',event=>{
 if(event.target.name!=='password')return
 const meter=root.querySelector('.password-strength')
 if(!meter)return
 const value=event.target.value
 const score=Number(value.length>=12)+Number(value.length>=16&&/[a-z]/.test(value)&&/[A-Z]/.test(value))+Number(value.length>=16&&/\d/.test(value)&&/[^a-zA-Z0-9]/.test(value))
 meter.querySelectorAll('i').forEach((el,i)=>el.classList.toggle('active',i<score))
 meter.querySelector('span').textContent=value.length?['Fraca','Básica','Boa','Forte'][score]:'Força da senha'
})
function loadAccessStatus(){
 if(['recover','reset','recovery-sent','reset-done'].includes(mode)){view();return}
 api('status').then(data=>{profile=new URLSearchParams(location.search).get('next')==='desk'?null:data;view()}).catch(error=>{
  if(error.message==='NOT_SIGNED_IN'){view();return}
  root.innerHTML='<h1>Não foi possível verificar sua sessão</h1><p>Tente consultar novamente.</p><button class="primary" type="button" data-retry-session>Tentar novamente</button>'
 })
}
root.addEventListener('click',event=>{
 if(event.target.closest('[data-retry-session]'))loadAccessStatus()
})
loadAccessStatus()

const accessInfo={
 privacy:['Privacidade','Para proteger sua conta, a Fuego registra o IP, o sistema do dispositivo e a região aproximada dos acessos. Após o login, o servidor consulta a IPQuery com o IP público completo para estimar cidade e estado. Os documentos enviados no cadastro são usados para identificação do titular. Para tratar de seus dados, abra um ticket em Notificações e suporte.'],
 forgot:['Recuperar acesso','A redefinição é feita pela administração após a confirmação da identidade. Se ainda estiver conectado em outro dispositivo, abra o chat do painel. Caso contrário, fale com seu gerente pelo contato que você já utiliza. Nunca compartilhe senhas ou códigos de autenticação.']
}
const accessDialog=document.querySelector('dialog')
document.addEventListener('click',event=>{
 const info=accessInfo[event.target.closest('[data-info]')?.dataset.info]
 if(!info)return
 accessDialog.querySelector('h2').textContent=info[0]
 accessDialog.querySelector('p').textContent=info[1]
 accessDialog.showModal()
})
