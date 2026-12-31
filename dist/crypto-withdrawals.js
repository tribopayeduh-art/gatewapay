(() => {
 'use strict'
 const endpoint='/api/merchant/crypto-withdrawals'
 const esc=escapeHtml
 const rails={
  USDT:{name:'Tether',symbol:'₮',networks:[
   {network:'TRC20',name:'TRON',standard:'TRC-20',logo:'tron',label:'TRON (TRC-20)',kind:'tron',hint:'Endereço iniciado por T'},
   {network:'ERC20',name:'Ethereum',standard:'ERC-20',logo:'ethereum',label:'Ethereum (ERC-20)',kind:'evm',hint:'Endereço iniciado por 0x'},
   {network:'BEP20',name:'BNB Smart Chain',standard:'BEP-20',logo:'bnb',label:'BNB Smart Chain (BEP-20)',kind:'evm',hint:'Endereço iniciado por 0x',note:'Contrato do token e provedor a confirmar.'},
   {network:'AVAX_C',name:'Avalanche',standard:'C-Chain',logo:'avax',label:'Avalanche C-Chain',kind:'evm',hint:'Endereço iniciado por 0x'},
   {network:'SOL',name:'Solana',standard:'SPL',logo:'solana',label:'Solana (SPL)',kind:'solana',hint:'Endereço da carteira Solana'}
  ]},
  BTC:{name:'Bitcoin',symbol:'₿',networks:[{network:'BTC',name:'Bitcoin',standard:'BTC · Rede principal',logo:'bitcoin',label:'Bitcoin (BTC)',kind:'btc',hint:'Endereço Bitcoin (1, 3 ou bc1)'}]}
 }
 const freshDraft=()=>({asset:'USDT',network:'TRC20',amount:'',address:''})
 let epoch=0, controller=null, config=null, draft=freshDraft()
 const selectedRail=(asset=draft.asset,network=draft.network)=>rails[asset]?.networks.find(n=>n.network===network)
 const availableNetworks=asset=>rails[asset].networks.filter(n=>!config||config.networks.some(r=>r.asset===asset&&r.network===n.network&&r.submission_available===false))
 const networkNote=rail=>rail.note??(rail.kind==='evm'?'Confirme a rede: endereços 0x são compartilhados por redes diferentes.':rail.kind==='solana'?'Confira cuidadosamente o endereço Solana.':'Envio aguarda integração do provedor.')
 function networkLogo(logo,extra=''){
  return '<span class="crypto-network-logo logo-'+logo+(extra?' '+extra:'')+'"><img src="/crypto-network-'+logo+'.png" width="96" height="96" alt="" decoding="async"></span>'
 }
 function networkIdentity(rail){
  return networkLogo(rail.logo)+'<span class="crypto-network-identity"><strong>'+esc(rail.name)+'</strong><small>'+esc(rail.standard)+'</small></span>'
 }
 function networkOptions(){
  return availableNetworks(draft.asset).map(n=>'<button type="button" data-crypto-network="'+n.network+'" aria-pressed="'+(n.network===draft.network)+'" class="crypto-network-row" '+(!config?'disabled':'')+'>'+networkIdentity(n)+'<span class="crypto-network-choice" aria-hidden="true">'+icons.check+'</span></button>').join('')
 }
 function networkPicker(rail){
  return '<fieldset class="crypto-network-field"><legend>Rede</legend><details class="crypto-network-picker" data-crypto-network-picker><summary id="crypto-network" aria-label="Rede selecionada: '+esc(rail.label)+'" aria-describedby="crypto-network-note"><span class="crypto-network-current" data-crypto-network-current>'+networkIdentity(rail)+'</span><span class="crypto-network-chevron" aria-hidden="true"></span></summary><div class="crypto-network-menu"><p class="crypto-network-menu-heading">Redes para revisão</p><div class="crypto-network-list" role="group" aria-label="Escolher rede">'+networkOptions()+'</div></div></details><small id="crypto-network-note" class="crypto-network-note" data-crypto-network-note>'+esc(networkNote(rail))+'</small></fieldset>'
 }

 const fmt=cents=>money(cents/100)
 const validBalance=()=>Number.isSafeInteger(financials?.available_cents)?financials.available_cents:null
 const messages={NOT_SIGNED_IN:'Sua sessão expirou. Entre novamente.',ACCOUNT_CHANGED:'Sua conta mudou. Atualize a página.',INVALID_CRYPTO_AMOUNT:'Informe um valor válido.',INVALID_CRYPTO_REQUEST:'Confira a moeda, a rede e o endereço.',CRYPTO_PROVIDER_NOT_CONFIGURED:'A integração de liquidação ainda está indisponível.'}
 const icons={
  wallet:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 8V6a2 2 0 0 0-2-2H6a3 3 0 0 0 0 6h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a3 3 0 0 1-3-3V7"/><path d="M22 13h-5a1 1 0 0 0 0 2h5"/></svg>',
  scan:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3"/></svg>',
  warning:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.3 4.2a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3z"/><path d="M12 9v4m0 4h.01"/></svg>',
  check:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>'
 }
 function cancel(){epoch++;controller?.abort();controller=null}
 function pending(){cancel();controller=new AbortController();return {id:epoch,signal:controller.signal}}
 function currentForm(){return dialog.open&&dialog.querySelector('[data-crypto-payout-form]')}
 async function api(body,signal){
  const response=await fetch(endpoint,{cache:'no-store',credentials:'same-origin',signal,
   headers:{'X-Fuego-Account':accountScope,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
  const data=await response.json()
  if(!response.ok)throw Error(data.error)
  return data
 }
 function amountCents(v){
  const raw=String(v??'').trim()
  if(!/^(?:\d{1,7}|\d{1,3}(?:\.\d{3}){1,2})(?:,\d{1,2})?$/.test(raw))return null
  const [whole,decimal='']=raw.replaceAll('.','').split(',')
  const result=Number(whole)*100+Number(decimal.padEnd(2,'0'))
  return Number.isSafeInteger(result)&&result>0&&result<=999999999?result:null
 }
 function feeFor(cents){return Number((BigInt(cents)*300n+5000n)/10000n)}
 function dataReady(){return config?.fee_bps===300&&config.submission_available===false&&!!selectedRail()&&config.networks?.some(n=>n.asset===draft.asset&&n.network===draft.network&&n.submission_available===false)}
 function feeSummary(cents){
  const fee=cents===null?null:feeFor(cents)
  return '<div class="crypto-payout-summary"><div><span>Valor solicitado</span><strong data-crypto-gross>'+ (cents===null?'—':fmt(cents)) +'</strong></div><div><span>Taxa de saque (3%)</span><strong data-crypto-fee>'+(fee===null?'—':fmt(fee))+'</strong></div><div class="crypto-payout-total"><span>Após a taxa de saque</span><strong data-crypto-net>'+(fee===null?'—':fmt(cents-fee))+'</strong></div><div><span>Cotação e taxa de rede</span><strong>A consultar</strong></div></div>'
 }
 function status(form,message,state=''){
  const result=form.querySelector('[data-crypto-validation]');result.textContent=message;result.dataset.state=state
 }
 function updateAmount(form){
  const cents=amountCents(form.elements.amount.value), balance=validBalance()
  const fee=cents===null?null:feeFor(cents)
  form.querySelector('[data-crypto-gross]').textContent=cents===null?'—':fmt(cents)
  form.querySelector('[data-crypto-fee]').textContent=fee===null?'—':fmt(fee)
  form.querySelector('[data-crypto-net]').textContent=fee===null?'—':fmt(cents-fee)
  const invalid=!!form.elements.amount.value.trim()&&cents===null
  const insufficient=cents!==null&&balance!==null&&cents>balance
  form.querySelector('[data-crypto-amount-message]').textContent=invalid?'Informe um valor válido em reais.':insufficient?'O valor excede seu saldo disponível.':''
  form.elements.amount.setAttribute('aria-invalid',String(invalid||insufficient))
  return cents!==null&&balance!==null&&!insufficient?cents:null
 }
 function assetButton(asset){
  const r=rails[asset],selected=draft.asset===asset
  return '<button type="button" role="radio" aria-checked="'+selected+'" data-crypto-asset="'+asset+'" class="crypto-asset-select'+(selected?' selected':'')+'">'+networkLogo(asset==='USDT'?'usdt':'bitcoin','crypto-token-mark')+'<span class="crypto-asset-text"><strong>'+asset+'</strong><small>'+r.name+'</small></span><span class="crypto-radio" aria-hidden="true"></span></button>'
 }
 function balanceCard(){
  const bal=validBalance()
  return '<div class="crypto-payout-balance"><span class="crypto-balance-icon">'+icons.wallet+'</span><div><span>Saldo disponível</span><strong data-crypto-balance>'+(bal===null?'—':fmt(bal))+'</strong></div></div>'
 }
 function draw(loading=false,error=''){
  const rail=selectedRail(), ready=dataReady()&&!loading&&!error,bal=validBalance()
  const form='<section class="crypto-payout-shell" aria-label="Saque em cripto">'+balanceCard()+
   '<form class="crypto-payout-form" data-crypto-payout-form data-ready="'+(ready?'1':'0')+'">'+
   '<fieldset class="crypto-payout-fieldset"><legend>Criptomoeda</legend><div class="crypto-payout-grid" role="radiogroup" aria-label="Criptomoeda" >'+assetButton('USDT')+assetButton('BTC')+'</div></fieldset>'+
   networkPicker(rail)+
   '<label for="crypto-amount">Valor do saque</label><div class="crypto-payout-input"><span aria-hidden="true">R$</span><input name="amount" id="crypto-amount" inputmode="decimal" placeholder="0,00" maxlength="14" autocomplete="off" value="'+esc(draft.amount)+'" required><button type="button" data-crypto-max '+(bal===null||bal<=0?'disabled':'')+'>Máximo</button></div><small data-crypto-amount-message role="status"></small>'+
   '<label for="crypto-address">Endereço da carteira</label><div class="crypto-payout-input crypto-address-input"><input name="address" id="crypto-address" type="text" maxlength="90" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="'+esc(rail.hint)+'" value="'+esc(draft.address)+'" required><button type="button" data-crypto-scan aria-label="Ler QR Code de carteira" title="Ler QR Code">'+icons.scan+'</button></div>'+
   '<input class="crypto-qr-file" type="file" accept="image/*" capture="environment" data-crypto-file aria-label="Imagem do QR Code" hidden>'+
   '<p class="crypto-payout-help">'+icons.warning+'<span>Confira a rede antes de continuar.</span></p>'+
   '<div class="crypto-validation-message" data-crypto-validation role="status" aria-live="polite"></div>'+
   feeSummary(amountCents(draft.amount))+
   '<button type="submit" class="primary full crypto-primary" '+(!ready?'disabled':'')+'>'+(loading?'Consultando…':'Revisar saque')+'</button>'+
   '<p class="crypto-no-debit">'+(error?esc(error):'Cotação confirmada antes do envio.')+'</p>'+
   '<p class="crypto-provider-note">Liquidação ainda indisponível. A revisão não reserva saldo.</p>'+
   (error?'<button type="button" class="crypto-secondary" data-crypto-retry>Tentar novamente</button>':'')+
   '</form></section>'
  show('Saque em cripto',form)
  const f=currentForm();if(f)updateAmount(f)
 }
 function readDraft(form){draft.amount=form.elements.amount.value;draft.address=form.elements.address.value.trim()}
 function back(){cancel();draw(false)}
 function renderReview(result){
  const r=selectedRail(result.asset,result.network), a=esc(draft.address)
  const checked=result.verification==='format_and_checksum'
  show('Revisar saque em cripto','<section class="crypto-payout-shell crypto-review">'+balanceCard()+
   '<div class="crypto-review-notice"><span class="crypto-check-mark">'+icons.check+'</span><div><strong>'+(checked?'Formato e checksum verificados':'Formato verificado')+'</strong><p>'+(checked?'A titularidade e a compatibilidade da rede não foram verificadas.':'Checksum não verificado. Confira o endereço, a titularidade e a rede.')+'</p></div></div>'+
   '<div class="crypto-payout-summary crypto-review-destination"><div><span>Criptomoeda</span><strong>'+result.asset+' · '+rails[result.asset].name+'</strong></div><div><span>Rede</span><strong class="crypto-review-network">'+networkLogo(r.logo)+'<span>'+esc(r.label)+'</span></strong></div><div class="crypto-address-review"><span>Endereço da carteira</span><strong>'+a+'</strong></div></div>'+
   feeSummary(result.amount_cents)+'<div class="crypto-provider-note crypto-review-pending"><strong>Envio indisponível</strong><p>Aguardando conexão do provedor para cotação e taxa de rede reais.</p><p>Nenhum valor foi reservado ou debitado.</p></div>'+
   '<button type="button" class="primary full crypto-primary" disabled>Confirmar envio</button><button type="button" class="crypto-secondary" data-crypto-back>Editar saque</button></section>')
 }
 async function open(reset=true){
  const task=pending()
  if(reset){draft=freshDraft();config=null}
  draw(true)
  try{
   const value=await api(null,task.signal)
   if(task.id!==epoch||!currentForm())return
   readDraft(currentForm());config=value
   if(config.fee_bps!==300||config.submission_available!==false||!Array.isArray(config.networks)||!Object.entries(rails).every(([asset,r])=>r.networks.every(n=>config.networks.some(x=>x.asset===asset&&x.network===n.network&&x.submission_available===false))))throw Error('INVALID_CONFIG')
   draw()
  }catch(e){
   if(task.id!==epoch||!currentForm()||e.name==='AbortError')return
   readDraft(currentForm());config=null;draw(false,messages[e.message]??'Não foi possível consultar a disponibilidade. Tente novamente.')
  }
 }
 actions['crypto-withdraw-open']=()=>open()
 dialog.addEventListener('close',()=>{cancel();config=null;draft=freshDraft();dialog.classList.remove('crypto-payout-dialog')})
 // QR image decoding never uploads the image. Ignore payment URI amounts and
 // reject all schemes except an address or the matching wallet URI.
 function readQRAddress(raw,rail){
  let value=String(raw??'').trim()
  if(value.length>512||!rail)return null
  const match=value.match(/^([a-z][a-z0-9+.-]*):([^?]+)(?:\?.*)?$/i)
  if(match){
   // EVM transaction URIs can encode token contracts, chain IDs and method
   // calls. Accept plain 0x addresses only instead of guessing the recipient.
   const accepted=rail.kind==='btc'?['bitcoin']:rail.kind==='tron'?['tron','usdt']:rail.kind==='solana'?['solana']:[]
   if(!accepted.includes(match[1].toLowerCase()))return null
   value=match[2]
  }
  if(rail.kind==='btc')return /^(?:[13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1[0-9a-z]{11,87})$/i.test(value)?value:null
  if(rail.kind==='tron')return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)?value:null
  if(rail.kind==='evm')return /^0x[0-9a-fA-F]{40}$/.test(value)?value:null
  if(rail.kind==='solana')return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)?value:null
  return null
 }
 async function decodeQR(file){
  if(!file||!file.type.startsWith('image/')||file.size>12*1024*1024)throw Error('INVALID_IMAGE')
  let image,url
  try{
   if(typeof createImageBitmap==='function'){image=await createImageBitmap(file)}
   else {url=URL.createObjectURL(file);image=new Image();image.src=url;await image.decode()}
   const w=image.width,h=image.height;if(!w||!h)throw Error('INVALID_IMAGE')
   const scale=Math.min(1,1600/Math.max(w,h)),canvas=document.createElement('canvas')
   canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale))
   const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,canvas.width,canvas.height)
   if(typeof window.jsQR==='function'){
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
    return window.jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'attemptBoth'})?.data??null
   }
   if(typeof BarcodeDetector==='function')return (await new BarcodeDetector({formats:['qr_code']}).detect(canvas))[0]?.rawValue??null
   throw Error('SCANNER_UNAVAILABLE')
  }finally{image?.close?.();if(url)URL.revokeObjectURL(url)}
 }
 function chooseNetwork(form,network){
  if(!config||!availableNetworks(draft.asset).some(n=>n.network===network))return
  if(network!==draft.network){
   readDraft(form);cancel();draft.network=network;draft.address=''
   const rail=selectedRail()
   form.elements.address.value='';form.elements.address.placeholder=rail.hint
   form.elements.address.removeAttribute('aria-invalid')
   form.querySelector('[data-crypto-network-note]').textContent=networkNote(rail)
   status(form,'')
   const control=form.querySelector('.crypto-primary');control.disabled=!dataReady();control.textContent='Revisar saque'
  }
  const rail=selectedRail(),picker=form.querySelector('[data-crypto-network-picker]'),summary=picker.querySelector('summary')
  form.querySelector('[data-crypto-network-current]').innerHTML=networkIdentity(rail)
  summary.setAttribute('aria-label','Rede selecionada: '+rail.label)
  for(const row of picker.querySelectorAll('[data-crypto-network]'))row.setAttribute('aria-pressed',String(row.dataset.cryptoNetwork===network))
  picker.open=false;summary.focus({preventScroll:true})
 }
 document.addEventListener('click',event=>{
  const control=event.target.closest?.('[data-crypto-asset],[data-crypto-network],[data-crypto-max],[data-crypto-scan],[data-crypto-back],[data-crypto-retry]')
  if(!control||!dialog.contains(control)||control.disabled)return
  if(control.hasAttribute('data-crypto-back')){back();return}
  const form=currentForm();if(!form)return
  if(control.hasAttribute('data-crypto-retry')){readDraft(form);open(false);return}
  if(control.hasAttribute('data-crypto-network')){chooseNetwork(form,control.dataset.cryptoNetwork);return}
  if(control.hasAttribute('data-crypto-asset')){
   readDraft(form)
   const next=control.dataset.cryptoAsset
   if(!rails[next]||next===draft.asset)return
   draft.asset=next;draft.network=(availableNetworks(next)[0]??rails[next].networks[0]).network;draft.address=''
   if(config){cancel();draw();currentForm()?.querySelector('[data-crypto-asset="'+next+'"]')?.focus()}
   else open(false)
  }else if(control.hasAttribute('data-crypto-max')){
   const balance=validBalance();if(balance===null||balance<=0)return
   form.elements.amount.value=(Math.min(balance,999999999)/100).toFixed(2).replace('.',',')
   readDraft(form);updateAmount(form)
  }else if(control.hasAttribute('data-crypto-scan')){form.querySelector('[data-crypto-file]').click()}
 })
 document.addEventListener('keydown',event=>{
  const picker=event.target.closest?.('[data-crypto-network-picker]')
  if(picker?.open){
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();picker.open=false;picker.querySelector('summary').focus({preventScroll:true});return}
   const row=event.target.closest?.('[data-crypto-network]')
   if(row&&['ArrowUp','ArrowDown','Home','End'].includes(event.key)){
    event.preventDefault()
    const rows=[...picker.querySelectorAll('[data-crypto-network]:not(:disabled)')],index=rows.indexOf(row)
    const next=event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowUp'?-1:1)+rows.length)%rows.length
    rows[next]?.focus();return
   }
  }
  const choice=event.target.closest?.('[data-crypto-asset]')
  if(choice&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
   event.preventDefault();choice.parentElement.querySelector('[data-crypto-asset="'+(choice.dataset.cryptoAsset==='USDT'?'BTC':'USDT')+'"]')?.click()
  }
 })
 document.addEventListener('input',event=>{
  const form=event.target.closest?.('[data-crypto-payout-form]');if(!form)return
  if(event.target.name==='amount'||event.target.name==='address'){
   readDraft(form)
   if(config){cancel();form.querySelector('.crypto-primary').disabled=!dataReady();form.querySelector('.crypto-primary').textContent='Revisar saque'}
   status(form,'');if(event.target.name==='amount')updateAmount(form);else form.elements.address.removeAttribute('aria-invalid')
  }
 })
 document.addEventListener('change',async event=>{
  const input=event.target
  if(!input.matches?.('[data-crypto-file]'))return
  const form=input.closest('[data-crypto-payout-form]'),file=input.files?.[0];input.value=''
  if(!file||!form)return
  const task=pending(),asset=draft.asset,network=draft.network,rail=selectedRail()
  if(!config){open(false);return}
  const reviewControl=form.querySelector('.crypto-primary');reviewControl.disabled=true
  status(form,'Lendo QR Code…','waiting')
  try{
   const raw=await decodeQR(file),address=readQRAddress(raw,rail)
   if(task.id!==epoch||!form.isConnected||draft.asset!==asset||draft.network!==network)return
   if(!address){status(form,'QR Code não contém um endereço da rede selecionada.','error');return}
   form.elements.address.value=address;readDraft(form)
   status(form,'Endereço lido. Confira e revise o saque.','valid')
  }catch(e){
   if(task.id===epoch&&form.isConnected)status(form,e.message==='INVALID_IMAGE'?'Escolha uma imagem de até 12 MB.':'Não foi possível ler o QR Code. Cole o endereço manualmente.','error')
  }finally{if(task.id===epoch&&form.isConnected)reviewControl.disabled=!dataReady()}
 })
 document.addEventListener('submit',async event=>{
  const form=event.target;if(!form.matches?.('[data-crypto-payout-form]'))return
  event.preventDefault();event.stopImmediatePropagation()
  const control=form.querySelector('.crypto-primary');if(control.disabled||!dataReady())return
  readDraft(form)
  const cents=updateAmount(form)
  if(cents===null){status(form,validBalance()===null?'Aguarde a atualização do saldo.':'Confira o valor e o saldo disponível.','error');form.elements.amount.focus();return}
  if(!draft.address){status(form,'Informe o endereço da carteira.','error');form.elements.address.focus();return}
  const task=pending(),asset=draft.asset,rail=selectedRail()
  control.disabled=true;control.textContent='Validando…';status(form,'')
  try{
   const data=await api({action:'review',asset,network:rail.network,address:draft.address,amount_cents:cents},task.signal)
   if(task.id!==epoch||!form.isConnected)return
   if(!data.valid||data.asset!==asset||data.network!==rail.network||data.amount_cents!==cents||data.fee_bps!==300||data.fee_cents!==feeFor(cents)||data.after_fee_cents!==cents-feeFor(cents)||data.submission_available!==false||!['format_only','format_and_checksum'].includes(data.verification))throw Error('INVALID_REVIEW')
   renderReview(data)
  }catch(e){
   if(task.id!==epoch||!form.isConnected||e.name==='AbortError')return
   const msg=e.message==='INVALID_CRYPTO_ADDRESS'?'Endereço inválido para '+rail.label+'. Confira o formato e a rede.':messages[e.message]??'Não foi possível revisar agora. Tente novamente.'
   status(form,msg,'error')
   if(e.message==='INVALID_CRYPTO_ADDRESS'){form.elements.address.setAttribute('aria-invalid','true');form.elements.address.focus()}
  }finally{if(task.id===epoch&&form.isConnected){control.disabled=false;control.textContent='Revisar saque'}}
 },true)
})()
