;(()=>{
 const admin=document.body.classList.contains('admin-ui')
 const scope=document.body.dataset.accountScope
 const endpoint=admin?'/api/admin/2fa':'/api/onboarding/2fa'
 const errors={
  INVALID_LOGIN:'Confira a senha atual.',
  FACTOR_INVALID:'Código inválido ou já usado. Aguarde o próximo código ou use um de recuperação.',
  SETUP_EXPIRED:'Configuração expirada. Feche e inicie a ativação novamente.',
  TOO_MANY_ATTEMPTS:'Muitas tentativas. Aguarde 10 minutos.',
  ACCOUNT_CHANGED:'A conta mudou. Recarregue a página.',
  NOT_SIGNED_IN:'Sessão expirada. Entre novamente.'
 }
 async function api(data){
  const headers={'Content-Type':'application/json'}
  if(!admin)headers['X-Fuego-Account']=scope
  const r=await fetch(endpoint,{method:data?'POST':'GET',headers,cache:'no-store',body:data?JSON.stringify(data):undefined})
  const result=await r.json()
  if(!r.ok)throw Error(errors[result.error]||'Não foi possível confirmar. Feche e confira o estado da proteção.')
  return result
 }
 const modal=document.createElement('dialog')
 modal.id='factor-dialog'
 modal.setAttribute('aria-labelledby','factor-heading')
 document.body.append(modal)
 let busy=false,revision=0
 const $=q=>modal.querySelector(q)
 const controls=()=>document.querySelectorAll('[data-factor-settings]')
 async function passkeySettings(host,two){
  if(admin||location.origin!=='https://fuego-pay.eduhhotmart.chatgpt.site')return
  let card=host.parentElement.querySelector('[data-passkey-card]')
  if(!card){
   card=document.createElement('section')
   card.dataset.passkeyCard=''
   card.style.cssText='padding:20px 0;margin-top:16px;border-top:1px solid #a3988f44'
   host.after(card)
  }
  const call=async body=>{
   const r=await fetch('/api/onboarding/passkey',{method:'POST',headers:{'X-Fuego-Account':scope,'Content-Type':'application/json'},body:JSON.stringify(body)})
   const out=await r.json()
   if(!r.ok)throw Error(errors[out.error]||'Não foi possível confirmar. Confira sua senha e o código de segurança.')
   return out
  }
  try{
   const {enabled}=await call({action:'status'})
   card.innerHTML='<h3>Face ID e chaves de acesso</h3><p></p><button type="button"></button>'
   const btn=card.querySelector('button')
   card.querySelector('p').textContent=enabled?'Chave ativa. Você também pode entrar com sua senha.':'Use Face ID, digital ou o desbloqueio do seu aparelho. A senha continua disponível.'
   btn.textContent=enabled?'Remover chave':'Ativar chave de acesso'
   if(!enabled&&(!window.PublicKeyCredential||!window.SafPass)){btn.disabled=true;btn.textContent='Navegador incompatível'}
   btn.onclick=e=>{
    e.stopPropagation()
    screen('passkey',btn.textContent,'<p>Confirme sua identidade para '+(enabled?'desativar a chave nesta conta.':'cadastrar uma chave de acesso.')+'</p><label>Senha atual<input type="password" name="password" autocomplete="current-password" required></label>'+(two?'<label>Código 2FA ou de recuperação<input name="code" autocomplete="one-time-code" required></label>':''),'Confirmar')
    $('form').onsubmit=async ev=>{
     ev.preventDefault();ev.stopPropagation()
     if(busy)return
     busy=true
     const form=ev.target
     form.querySelector('button').disabled=true
     try{
      const result=await call({action:enabled?'remove':'register',...Object.fromEntries(new FormData(form))})
      form.reset()
      if(!enabled){
       const response=await SafPass.startRegistration({optionsJSON:result.options})
       await call({action:'save',response,ticket:result.ticket})
      }
      modal.close()
     }catch(error){form.querySelector('[role=alert]').textContent=error.name==='Error'?error.message:'Cadastro cancelado ou indisponível neste aparelho.'}
     finally{busy=false;form.querySelector('button').disabled=false}
    }
    if(!modal.open)modal.showModal()
   }
  }catch{card.textContent='Não foi possível consultar a chave de acesso. Reabra Segurança para tentar novamente.'}
 }
 function paint(status){
  for(const host of controls()){
   host.innerHTML='<div class="factor-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 2 3 6v6q1 6 9 10 8-4 9-10V6Z"/><path d="m8 12 3 3 5-6"/></svg></div><div><h3>Verificação em duas etapas</h3><p></p></div><button type="button"></button>'
   const btn=host.querySelector('button')
   host.querySelector('p').textContent=!status?'Não foi possível consultar a proteção.':status.enabled?'Ativa · Códigos de recuperação restantes — '+status.remaining:'Use um aplicativo autenticador para proteger seu acesso.'
   btn.className=status?.enabled?'':'primary'
   btn.textContent=!status?'Tentar novamente':status.enabled?'Desativar 2FA':'Ativar 2FA'
   btn.onclick=()=>status?open(status.enabled):refresh()
   if(status)passkeySettings(host,status.enabled)
  }
 }
 async function refresh(){
  const r=++revision
  try{const status=await api();if(r===revision)paint(status)}catch{if(r===revision)paint(null)}
 }
 const observer=new MutationObserver(()=>{
  const node=document.querySelector('[data-factor-settings]:not([data-ready])')
  if(node){node.dataset.ready='1';refresh()}
 })
 observer.observe(document.body,{subtree:true,childList:true})
 const initial=document.querySelector('[data-factor-settings]')
 if(initial){initial.dataset.ready='1';refresh()}
 modal.oncancel=e=>{if(busy)e.preventDefault()}
 modal.onclose=()=>{modal.replaceChildren();refresh()}
 const pin='<label>Código do aplicativo<input name="code" required autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" placeholder="000000" maxlength="6"></label>'
 function screen(action,title,body,caption){
  modal.innerHTML='<div class="factor-head"><h2 id="factor-heading">'+title+'</h2><button aria-label="Fechar" type="button">×</button></div><form>'+body+'<p role="alert"></p><button class="primary">'+caption+'</button></form>'
  $('.factor-head button').onclick=()=>{if(!busy)modal.close()}
  $('form').onsubmit=async e=>{
   e.preventDefault()
   e.stopPropagation()
   if(busy)return
   busy=true
   const button=$('form button.primary')
   button.disabled=true;button.textContent='Verificando…'
   try{
    const result=await api({action,...Object.fromEntries(new FormData(e.target))})
    if(action==='begin')setup(result)
    else{
     paint(result)
     modal.innerHTML='<h2 id="factor-heading">'+(result.enabled?'2FA ativado':'2FA desativado')+'</h2><p>'+(result.enabled?'No próximo acesso, informe a senha e um novo código do aplicativo.':'Seu próximo acesso usará apenas a senha.')+' As outras sessões foram encerradas.</p><button type="button" class="primary">Concluir</button>'
     $('button').onclick=()=>modal.close()
     $('button').focus()
    }
   }catch(err){
    if($('[role=alert]'))$('[role=alert]').textContent=errors[err.message]||err.message||'Tente novamente.'
    button.disabled=false;button.textContent=caption
   }finally{busy=false}
  }
 }
 function open(enabled){
  screen(enabled?'disable':'begin',enabled?'Desativar 2FA':'Ativar 2FA',
   '<p>'+(enabled?'Confirme sua senha e um código ainda não usado.':'Confirme sua senha para vincular o Google Authenticator, Microsoft Authenticator ou outro app TOTP.')+'</p><label>Senha atual<input type="password" name="password" required autocomplete="current-password" maxlength="128"></label>'+
   (enabled?'<label>Código do aplicativo ou de recuperação<input name="code" autocomplete="one-time-code" required maxlength="30"></label>':''),enabled?'Confirmar desativação':'Continuar')
  modal.showModal()
 }
 function setup(result){
  screen('confirm','Vincular aplicativo','<p>Escaneie o QR Code ou digite a chave no autenticador. A configuração expira em 10 minutos.</p><div class="factor-qr"></div><code class="factor-secret"></code><h3>Códigos de recuperação</h3><p>Guarde estes códigos em local seguro. Cada um funciona uma vez, no lugar do código do app.</p><div class="factor-codes"></div><button type="button" class="factor-download">Baixar códigos</button><label class="factor-check"><input required type="checkbox"> Guardei os códigos de recuperação</label>'+pin,'Confirmar ativação')
  const uri='otpauth://totp/Fuego%20Pag:'+encodeURIComponent(result.label)+'?secret='+result.secret+'&issuer=Fuego%20Pag&digits=6&period=30'
  try{$('.factor-qr').innerHTML=fuegoQrSvg(uri).replace('QR Code Pix','QR Code do autenticador')}catch{$('.factor-qr').textContent='Use a chave abaixo.'}
  $('.factor-secret').textContent=result.secret.match(/.{4}/g).join(' ')
  for(const value of result.codes){
   const item=document.createElement('code')
   item.textContent=value
   $('.factor-codes').append(item)
  }
  $('.factor-download').onclick=()=>{
   const a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob(['Fuego Pay — códigos de recuperação de uso único\n'+result.codes.join('\n')],{type:'text/plain;charset=utf-8'}))
   a.download='Fuego-recuperacao.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
  }
  modal.scrollTop=0
 }
})()
