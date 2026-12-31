;(()=>{
const el=id=>document.getElementById(id),field=document.querySelector('#manual input')
const preview=!location.hash&&new URLSearchParams(location.search).has('preview')
let seen=false,busy=false,timer,paid=false,range=null,creating=false,attemptState=null
let until=0,feedbackTimer,span=0
function tick(){
 const clock=el('countdown')
 if(!until){clock.hidden=true;return}
 const seconds=Math.max(0,Math.ceil((until-Date.now())/1000))
 if(!span||seconds>span)span=seconds
 clock.style.setProperty('--remaining',(seconds/Math.max(1,span)*360)+'deg')
 clock.classList.toggle('ending',seconds<=60)
 clock.hidden=!showTimer&&seconds>0
 clock.textContent=seconds?'Expira em '+[Math.floor(seconds/3600),Math.floor(seconds%3600/60),seconds%60].map(n=>String(n).padStart(2,'0')).slice(seconds>=3600?0:1).join(':'):'Prazo encerrado · verificando pagamento'
 if(!seconds){
 el('copy').disabled=true
 el('code').hidden=el('manual').hidden=true
 }
}
setInterval(tick,1000)
let themeApplied=false,copyLabel='Copiar código Pix',showTimer=true
function draw(data){
 const a=data.appearance||{}
 const receiverName=data.receiver_name||data.name||''
 if(!preview&&!themeApplied&&['night','day'].includes(a.theme)){
 themeApplied=true
 window.dispatchEvent(new CustomEvent('sf-initial-theme',{detail:a.theme==='night'}))
 }
 const root=document.documentElement
 root.dataset.shape=a.shape||'soft'
 root.classList.toggle('big-qr',a.qr==='large')
 root.classList.toggle('show-guide',a.guide!==false)
 root.classList.toggle('has-mark',a.mark===true&&!!receiverName)
 document.querySelector('.store-line i').textContent=a.mark&&receiverName?receiverName.trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]).join('').toUpperCase():''
 copyLabel=({short:'Copiar Pix',pix:'Pix Copia e Cola'})[a.copy]||'Copiar código Pix'
 if(!el('feedback').textContent||preview)el('copy').textContent=copyLabel
 showTimer=a.timer!==false

 const status=data.status,code=status==='pending'?data.code:null,choose=status==='choose_amount'
 range=choose?{min_cents:data.min_cents,max_cents:data.max_cents,requires_payer:data.requires_payer===true}:null
 el('payer-fields').hidden=!range?.requires_payer
 el('payer-name').required=el('payer-document').required=!!range?.requires_payer
 el('choose-amount').hidden=!choose
 if(choose){
  el('amount-range').textContent='De '+brl(range.min_cents)+' até '+brl(range.max_cents)+'.'
  restoreAttempt()
 }
 el('checkout-description-row').hidden=!data.description
 el('checkout-description').textContent=data.description||''
 el('amount').parentElement.hidden=choose
 paid=status==='paid'
 const changed=document.body.className!==status
 if(changed)document.body.className=status
 el('guide').hidden=!code||a.guide===false
 el('price-label').hidden=!Number.isFinite(data.amount)
 el('price-label').textContent=paid?'Valor pago':code?'Valor a pagar':'Valor do pedido'
 const end=code&&data.expires?new Date(data.expires).getTime():0
 if(end!==until)span=0
 until=end
 el('copy').disabled=false
 if(changed&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
 document.querySelector('aside section').animate([{opacity:.65,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:260,easing:'ease-out'})
 }

 document.querySelector('article').hidden=!receiverName
 el('store').textContent=el('receiver').textContent=receiverName||'Fuego Pay'
 el('merchant-name-info').hidden=!receiverName
 el('title').textContent=choose?'Escolha o valor do pagamento':paid?'Pagamento aprovado':status==='expired'?'Pix expirado':code?'Pagamento via Pix':'Pagamento Pix'
 el('total').textContent=el('amount').textContent=Number.isFinite(data.amount)?(data.amount/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):''
 if(/^#[a-f0-9]{6}$/i.test(data.color)){
 const rgb=data.color.slice(1).match(/../g).map(c=>parseInt(c,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
 const luminance=rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722
 document.documentElement.style.setProperty('--shop',data.color)
 document.documentElement.style.setProperty('--on-shop',luminance>.179?'#000':'#fff')
 }
 const message=({choose_amount:'Informe o valor para gerar um Pix exclusivo.',creating:'Preparando o Pix. Aguarde.',paid:({order:'Pedido pago com sucesso.',thanks:'Obrigado pela sua compra!'})[a.thanks]||'Pagamento recebido pela loja.',pending:'Aguardando pagamento',expired:'Pix expirado. Solicite uma nova cobrança.',failed:'Pagamento não concluído',cancelled:'Cobrança cancelada',invalid:'Link inválido ou expirado. Solicite outro à loja.',missing:'Abra o link enviado pela loja.',error:'Não foi possível atualizar o pagamento.'})[status]||'Verifique a situação com a loja.'
 if(el('state').textContent!==message)el('state').textContent=message
 el('retry').hidden=status!=='error'
 el('seal').hidden=el('receipt').hidden=!paid
 el('when').hidden=!paid||!Number.isFinite(Date.parse(data.paidAt))
 if(!el('when').hidden)el('date').textContent=new Date(data.paidAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})
 el('code').hidden=el('copy').hidden=!code
 el('manual').hidden=!code||preview
 if(code&&field.value!==code){
 field.value=code
 try{el('qr').innerHTML=fuegoQrSvg(code)}catch{el('qr').textContent='Use o código Pix abaixo.'}
 }
 if(!code){field.value='';el('qr').replaceChildren();el('feedback').textContent=''}
 tick()
 el('expiry').textContent=preview?'Exemplo sem valor de pagamento.':code&&data.expires?'Válido até '+new Date(data.expires).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' · Brasília':''
}
async function refresh(){
 if(busy||paid||preview||creating)return
 busy=true;clearTimeout(timer)
 try{
 if(!location.hash)return draw({status:'missing'})
 const res=await fetch('/api/checkout',{method:'POST',headers:seen?{}:{'X-Checkout-Visit':'1'},body:location.hash.slice(1),credentials:'omit',signal:AbortSignal.timeout(12000)})
 if(res.status===404||res.status===403)return draw({status:'invalid'})
 if(!res.ok)throw Error()
 const data=await res.json();seen=true;draw(data)
 if(['pending','creating'].includes(data.status)&&!document.hidden)timer=setTimeout(refresh,6000)
 }catch{draw({status:'error'})}
 finally{busy=false}
}
const brl=cents=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const amountInput=el('payment-amount')
const attemptKey=()=> 'sf-checkout-attempt:'+location.hash.slice(1)
function parseCents(value){
 const raw=String(value??'').trim()
 if(!/^\d{1,7}(?:[,.]\d{1,2})?$/.test(raw))return null
 const [whole,fraction='']=raw.replace(',','.').split('.')
 return Number(whole)*100+Number(fraction.padEnd(2,'0'))
}
function saveAttempt(value){
 attemptState=value
 try{if(value)sessionStorage.setItem(attemptKey(),JSON.stringify(value));else sessionStorage.removeItem(attemptKey())}catch{}
}
function restoreAttempt(){
 if(preview)return
 try{attemptState=attemptState??JSON.parse(sessionStorage.getItem(attemptKey())||'null')}catch{}
 if(attemptState&&(!/^[a-f0-9-]{36}$/.test(attemptState.attempt)||!Number.isSafeInteger(attemptState.amount_cents)||attemptState.amount_cents<1))saveAttempt(null)
 if(attemptState){
  amountInput.value=(attemptState.amount_cents/100).toFixed(2).replace('.',',')
  amountInput.readOnly=true
  if(!creating)el('generate-pix').textContent='Tentar gerar Pix novamente'
 }else{
  amountInput.readOnly=false;el('generate-pix').textContent='Gerar Pix'
 }
}
el('choose-amount').addEventListener('submit',async e=>{
 e.preventDefault()
 if(creating||!range)return
 if(preview){el('amount-feedback').textContent='Demonstração: nenhuma cobrança será criada.';return}
 const amount_cents=attemptState?.amount_cents??parseCents(amountInput.value)
 if(!Number.isSafeInteger(amount_cents)||amount_cents<range.min_cents||amount_cents>range.max_cents){
  if(attemptState)saveAttempt(null)
  amountInput.readOnly=false;el('generate-pix').textContent='Gerar Pix'
  el('amount-feedback').textContent='Informe um valor entre '+brl(range.min_cents)+' e '+brl(range.max_cents)+'.';return
 }
 if(!attemptState)saveAttempt({attempt:crypto.randomUUID(),amount_cents})
 const submit=el('generate-pix'),note=el('amount-feedback')
 creating=true;submit.disabled=true;amountInput.readOnly=true
 submit.textContent='Gerando Pix…';note.textContent='Aguarde a confirmação da cobrança.'
 try{
  const r=await fetch('/api/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:location.hash.slice(1),...attemptState,...(range.requires_payer?{customer:{name:el('payer-name').value,document:el('payer-document').value}}:{})}),credentials:'omit',signal:AbortSignal.timeout(30000)})
  const data=await r.json()
  if(!r.ok)throw Error(data.error)
  if(data.status==='creating'){note.textContent='O Pix ainda está sendo preparado. Tente novamente com o mesmo valor.';return}
  if(!/^[a-f0-9]{64}$/.test(data.token??''))throw Error('INVALID_RESPONSE')
  saveAttempt(null)
  location.hash=data.token
 }catch(error){
  const definitive=['INVALID_CHARGE','CHECKOUT_AMOUNT_LIMIT','MERCHANT_CHARGE_LIMIT','ACQUIRER_AMOUNT_LIMIT','INVALID_LINK','CHECKOUT_UNAVAILABLE','MERCHANT_PIX_PAUSED'].includes(error.message)
  if(definitive)saveAttempt(null)
  if(error.message==='ROUTE_PAYER_REQUIRED'){range.requires_payer=true;el('payer-fields').hidden=false;el('payer-name').required=el('payer-document').required=true}
  const messages={ROUTE_PAYER_REQUIRED:'Informe o nome e CPF/CNPJ do pagador.',PAYMENT_ROUTE_UNAVAILABLE:'O serviço de pagamento está temporariamente indisponível.',CHECKOUT_AMOUNT_LIMIT:'O valor está fora dos limites do link.',MERCHANT_CHARGE_LIMIT:'O valor está acima do limite da loja.',ACQUIRER_AMOUNT_LIMIT:'Valor não aceito pelo serviço Pix. Escolha outro valor.',RATE_LIMIT:'Muitas solicitações. Aguarde alguns minutos e tente novamente.',ACQUIRER_DAILY_LIMIT:'Limite diário atingido. Tente mais tarde.',INVALID_LINK:'Link inválido ou expirado. Solicite outro à loja.',CHECKOUT_UNAVAILABLE:'A loja não pode receber Pix neste momento.',MERCHANT_PIX_PAUSED:'A loja não pode receber Pix neste momento.'}
  note.textContent=messages[error.message]||'Não foi possível confirmar a geração do Pix. Tente novamente com o mesmo valor.'
 }finally{creating=false;submit.disabled=false;restoreAttempt()}
})
el('copy').onclick=async()=>{
 if(preview){el('feedback').textContent='Prévia sem código de pagamento.';return}
 try{await navigator.clipboard.writeText(field.value);el('feedback').textContent='Código Pix copiado';el('copy').textContent='✓ Copiado';clearTimeout(feedbackTimer);feedbackTimer=setTimeout(()=>{el('copy').textContent=copyLabel;el('feedback').textContent=''},2500)}
 catch{el('manual').open=true;field.focus();field.select();el('feedback').textContent='Copie o texto selecionado.'}
}
el('retry').onclick=refresh
el('receipt').onclick=()=>window.print()
if(preview){
 el('demo').hidden=false
 const sampleEnd=Date.now()+900000
 const sample={status:'pending',name:'Minha loja',amount:14990,code:'FUEGO PAY - DEMONSTRACAO'}
 draw(sample)
 addEventListener('message',e=>{
 if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='sf-preview')return
 document.documentElement.classList.toggle('night',!!e.data.dark)
 draw({...sample,appearance:e.data.appearance,expires:sampleEnd,name:String(e.data.name||'Minha loja').slice(0,48),receiver_name:String(e.data.receiver_name||e.data.name||'Minha loja').slice(0,48),color:e.data.color,...(e.data.status==='choose_amount'?{amount:null,min_cents:100,max_cents:100000,description:'Pagamento Pix'}:{}),status:['paid','expired','choose_amount'].includes(e.data.status)?e.data.status:'pending'})
 })
 if(parent!==window){
 document.querySelector('.sf-mode').hidden=true
 document.documentElement.classList.add('co-embedded')
 const size=()=>parent.postMessage({type:'sf-height',height:document.body.getBoundingClientRect().height,mobile:innerWidth<=760},location.origin)
 new ResizeObserver(size).observe(document.body)
 parent.postMessage('sf-ready',location.origin)
 }
}else{
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();else clearTimeout(timer)})
 refresh()
}
window.onhashchange=()=>location.reload()
})()
