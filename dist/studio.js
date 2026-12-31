;(()=>{
 if(document.body.matches('.docs-ui')){
 const menu=document.createElement('nav')
 menu.setAttribute('aria-label','Índice da documentação')
 document.querySelectorAll('main section').forEach((section,i)=>{
 section.id||='guia-'+i
 const a=document.createElement('a')
 a.href='#'+section.id
 a.textContent=section.querySelector('h2').textContent
 menu.append(a)
 })
 document.querySelector('main header').after(menu)
 return
 }
 let period=7
 const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'})
 function trends(){
 if(!financials?.days)return '<p>Aguardando o histórico de vendas.</p>'
 const now=Date.now()
 const dates=Array.from({length:period*2},(_,i)=>dayFormat.format(now-(period*2-1-i)*86400000))
 const series=dates.map(d=>financials.days[d]||0),previous=series.slice(0,period),current=series.slice(period)
 const peak=Math.max(1,...series)
 const sum=a=>money(a.reduce((x,y)=>x+y,0)/100)
 function curve(values){
 const step=600/(period-1)
 let y=159-150*values[0]/peak,path='M0 '+y
 values.slice(1).forEach((v,i)=>{
 const mid=(i+.5)*step,n=159-150*v/peak
 path+=' C'+mid+' '+y+' '+mid+' '+n+' '+(i+1)*step+' '+n
 y=n
 })
 return path
 }
 const line=curve(current),pct=conversionText(),{paid_count:p,pending_count:q}=financials
 const approved=Number(financials.paid_cents), goalAvailable=Number.isFinite(approved)&&approved>=0, goal=goalAvailable?(Math.floor(approved/5000000)+1)*5000000:0, progress=goalAvailable?Math.floor(100*approved/goal):0
 const label=i=>dates[period+i].slice(5).split('-').reverse().join('/')
 window.sfSeries={labels:current.map((_,i)=>label(i)),current,previous}
 return `<section class="sheet"><div class="srow"><h2>Vendas aprovadas</h2><div class="seg">${[7,30,90].map(n=>'<button aria-pressed="'+(period===n)+'" data-span="'+n+'">'+n+'D</button>').join('')}</div></div>
 <strong class="volume">${sum(current)}</strong><small>Últimos ${period} dias · Período anterior ${sum(previous)}</small>
 <svg class="trend" viewBox="0 0 600 165" preserveAspectRatio="none" role="img" aria-label="Vendas em azul, período anterior tracejado"><defs><linearGradient id="wash" x2="0" y2="1"><stop stop-color="#d4510a" stop-opacity=".21"/><stop offset="1" stop-color="#d4510a" stop-opacity=".01"/></linearGradient></defs>
 <path d="${line} L600 165 H0Z" fill="url(#wash)"/><path d="${curve(previous)}" stroke="#bfb1a6" stroke-dasharray="6 6" fill="none" stroke-width="2"/><path d="${line}" stroke="#d4510a" stroke-width="3" vector-effect="non-scaling-stroke" fill="none"/></svg>
 <div class="srow">${Array.from({length:5},(_,i)=>'<small>'+label(Math.round(i*(period-1)/4))+'</small>').join('')}</div>
 <details><summary>Valores diários</summary>${current.map((v,i)=>'<div class="srow">'+label(i)+'<b>'+money(v/100)+'</b></div>').join('')}</details></section>
 <div class="horizon-chart-side">${page==='Visão geral'&&goalAvailable?'<section class="sheet horizon-goal"><div class="horizon-goal-head"><h2>Próxima conquista</h2>'+icon('trophy')+'</div><div class="horizon-emblem"><img src="/fuego-logo.png" alt=""></div><small>Meta de vendas aprovadas</small><strong>'+money(goal/100)+'</strong><div class="horizon-goal-progress"><small>'+money(approved/100)+' alcançados</small><b>'+progress+'%</b></div><div class="horizon-progress" role="progressbar" aria-label="Progresso da meta" aria-valuenow="'+progress+'" aria-valuemin="0" aria-valuemax="100"><span style="width:'+progress+'%"></span></div></section>':''}<section class="sheet approval"><h2>Aprovação geral</h2><div class="ring" style="--rate:${p+q?100*p/(p+q):0}%"><b>${p+q?pct:'—'}</b></div><div class="srow">Pix aprovados<b>${p}</b></div><div class="srow">Pix pendentes<b>${q}</b></div></section></div>`
 }
 const original=merchantFinancialSummary
 merchantFinancialSummary=()=>original()+'<div class="trends">'+trends()+'</div>'+(page==='Visão geral'?'<div data-pulse-host></div>':'')
 const defaults={theme:'auto',shape:'soft',qr:'regular',copy:'standard',thanks:'standard',guide:true,timer:true,mark:false}
 let savedStyle
 const templates={
  safira:{color:'#d4510a',theme:'auto',shape:'soft'},
  aurora:{color:'#c77028',theme:'night',shape:'round',mark:true,thanks:'thanks'},
  essencial:{color:'#087967',theme:'day',shape:'straight',qr:'large',copy:'short',thanks:'order'}
 }
 const versions=()=>{const list=load('checkout-versions',[]);return Array.isArray(list)?list.filter(v=>v?.style&&Number.isFinite(v.at)).slice(0,5):[]}
 function versionList(){
  const menu=control('co-version')
  menu.replaceChildren(new Option('Recuperar visual anterior…',''))
  versions().forEach((v,i)=>menu.add(new Option((i+1)+' · '+new Date(v.at).toLocaleString('pt-BR')+' · '+v.style.color,i)))
  menu.disabled=menu.options.length===1
  menu.onchange=()=>{
   const old=versions()[Number(menu.value)]
   if(menu.value!==''&&old){populate({...old.style,name:control('link-name').value});control('co-note').textContent='Visual recuperado na prévia. Salve para aplicar.'}
   menu.value=''
  }
 }
 function brand(){
 if(savedStyle)return savedStyle
 const config=load('link-style',{})
 return {...defaults,name:String(config?.name||preferences.name||'Minha loja').slice(0,48),color:/^#[a-f0-9]{6}$/i.test(config?.color)?config.color:'#d4510a'}
 }
 const tones=['#d4510a','#c77028','#ad3875','#bc4622','#087967','#362b22']
 const control=id=>document.getElementById(id)
 const options={
 theme:['Tema inicial',['auto','Preferência do visitante'],['day','Claro'],['night','Escuro']],
 shape:['Estilo do botão',['soft','Suave'],['round','Cápsula'],['straight','Reto']],
 qr:['QR Code',['regular','Padrão'],['large','Ampliado']],
 copy:['Botão de cópia',['standard','Copiar código Pix'],['short','Copiar Pix'],['pix','Pix Copia e Cola']],
 thanks:['Após a confirmação',['standard','Pagamento recebido pela loja.'],['thanks','Obrigado pela sua compra!'],['order','Pedido pago com sucesso.']]
 }
 function fields(){
 const switches={mark:'Iniciais da loja',guide:'Instruções de pagamento',timer:'Contagem regressiva'}
 return Object.entries(options).map(([k,[label,...list]])=>'<label>'+label+'<select data-style="'+k+'">'+list.map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('')+'</select></label>').join('')+
 Object.entries(switches).map(([k,label])=>'<label class="co-switch">'+label+'<input type="checkbox" role="switch" data-style="'+k+'"></label>').join('')
 }
 function draftStyle(){
 const config={name:control('link-name').value.trim(),color:control('link-color').value}
 document.querySelectorAll('.co-config [data-style]').forEach(e=>config[e.dataset.style]=e.type==='checkbox'?e.checked:e.value)
 return config
 }
 function populate(config){
 control('link-name').value=config.name;control('link-color').value=config.color
 document.querySelectorAll('.co-config [data-style]').forEach(e=>{if(e.type==='checkbox')e.checked=config[e.dataset.style];else e.value=config[e.dataset.style]})
 control('co-theme').setAttribute('aria-pressed','false')
 syncSample()
 }
 async function updateStyle(config){
 const editor=control('co-fields'),note=control('co-note')
 editor.disabled=true;control('co-retry').hidden=true
 note.textContent=config?'Salvando…':'Carregando preferências…'
 try{
 const r=await fetch('/api/merchant/checkout',{method:config?'PUT':'GET',headers:{'X-Fuego-Account':accountScope,'Content-Type':'application/json'},cache:'no-store',body:config?JSON.stringify(config):undefined,signal:AbortSignal.timeout(10000)})
 const result=await r.json()
 if(!r.ok||!Object.hasOwn(result,'appearance')||(config&&!result.appearance))throw Error()
 if(!editor.isConnected)return
 if(config){
  const {name,...style}=brand()
  try{localStorage.setItem(storageKey('checkout-versions'),JSON.stringify([{at:Date.now(),style},...versions()].slice(0,5)))}catch{}
 }
 versionList()
 savedStyle=result.appearance;populate(brand());editor.disabled=false
 note.textContent=config?'Salvo na conta. Os links anteriores mantêm o visual original.':'As mudanças valem para novos links desta conta.'
 if(config)notify('Checkout salvo')
 }catch{
 if(!editor.isConnected)return
 editor.disabled=!config;control('co-retry').hidden=!!config
 note.textContent=config?'Erro ao salvar. Confira a conexão e salve novamente.':'Não foi possível carregar as preferências da conta.'
 }
 }
 area.Checkout=()=>{
 const {name,color}=brand(),mobile=matchMedia('(max-width:760px)').matches
 return `<div class="designer">
 <div class="co-left">
 <section class="sheet co-editor">
 <div class="co-title"><span class="co-symbol">${icon('layers')}</span><div><h2>Identidade da loja</h2><p>Personalize a página de pagamento.</p></div></div>
 <fieldset id="co-fields" disabled><div class="sf-themes"><button type="button" aria-label="Modelo Safira" data-template="safira">Safira</button><button type="button" data-template="aurora">Aurora</button><button type="button" data-template="essencial">Essencial</button></div><label for="link-name">Nome exibido no checkout</label>
 <input id="link-name" autocomplete="off" maxlength="48" required value="${escapeHtml(name)}">
 <div class="co-color-title"><label for="link-color">Cor da marca</label><output id="co-hex">${color.toUpperCase()}</output></div>
 <div class="co-palette">${tones.map((tone,i)=>'<button data-tone="'+tone+'" style="--tone:'+tone+'" aria-pressed="'+(tone===color)+'" aria-label="'+['Safira','Violeta','Amora','Terracota','Esmeralda','Marinho'][i]+'"></button>').join('')}
 <label class="co-custom" title="Cor personalizada">${icon('plus')}<input type="color" id="link-color" aria-label="Cor personalizada" value="${color}"></label></div>
 <div class="co-config"><h3>Experiência de pagamento</h3>${fields()}</div>
 <label>Últimos visuais neste navegador<select id="co-version"></select></label><button type="button" id="co-reset">Restaurar padrão</button>
 <div class="co-save"><button type="button" id="save-link" class="primary">Salvar checkout</button><button id="co-revert" type="button" disabled>Desfazer</button></div>
 </fieldset><small id="co-note" role="status"></small><button type="button" id="co-retry" hidden>Tentar novamente</button>
 </section>
 <section class="sheet co-next co-value-links"><div class="co-title"><span class="co-symbol">${icon('cart')}</span><div><h2>Links de pagamento</h2><p>Escolha como o cliente informa o valor.</p></div></div>
 <div class="co-link-option"><h3>Valor fixo</h3><p>Defina o valor antes de compartilhar.</p>${button('Criar cobrança','charge','co-open','plus')}</div>
 <div class="co-link-option"><h3>Valor livre</h3><p>O cliente escolhe quanto pagar. Cada pagamento gera um Pix único.</p>
 <form id="co-variable-form">
 <label for="co-receiver-name">Nome comercial exibido no link</label><input id="co-receiver-name" name="receiver_name" maxlength="48" autocomplete="off" placeholder="Usar o nome padrão do checkout"><small>Vale apenas para este link. Não altera o titular bancário do Pix.</small>
 <label for="co-description">Descrição do pagamento</label><input id="co-description" name="description" maxlength="100" value="Pagamento Pix" required>
 <div class="co-value-limits"><label>Valor mínimo (R$)<input name="min" inputmode="decimal" placeholder="0,01" maxlength="12" autocomplete="off"></label>
 <label>Valor máximo (R$)<input name="max" inputmode="decimal" placeholder="Limite da conta" maxlength="12" autocomplete="off"></label></div>
 <label>Validade do link<select name="days"><option value="30">30 dias</option><option value="7">7 dias</option><option value="1">24 horas</option></select></label>
 <button type="submit" class="primary full">Gerar link de valor livre</button>
 <p id="co-variable-note" role="status"></p>
 </form>
 <div id="co-variable-result" hidden><label for="co-variable-url">Link reutilizável</label><input readonly id="co-variable-url" aria-label="Link de pagamento com valor livre"><button type="button" id="co-copy-variable" class="full">Copiar link</button><small id="co-variable-receiver"></small><small id="co-variable-expiry"></small></div>
 </div><small>Os limites da conta continuam valendo. O visual do link segue a aparência salva.</small>
 <a href="/api-documentacao.html">Documentação da API</a></section>
 </div>
 <section class="sheet co-preview"><div class="co-title"><h2>Prévia do checkout</h2><div class="seg" role="group" aria-label="Dispositivo"><button data-layout="wide" aria-pressed="${!mobile}">Desktop</button><button data-layout="small" aria-pressed="${mobile}">Celular</button></div></div>
 <div class="co-states" role="group" aria-label="Simular pagamento"><button data-stage="pending" aria-pressed="true">Pendente</button><button data-stage="paid" aria-pressed="false">Aprovado</button><button data-stage="expired" aria-pressed="false">Expirado</button><button data-stage="choose_amount" aria-pressed="false">Valor livre</button></div>
 <div class="co-stage"><div class="sf-sample${mobile?' compact':''}"><iframe title="Prévia do checkout" src="/checkout.html?preview=1"></iframe></div></div>
 <div class="co-caption"><small>Demonstração sem valor de pagamento</small><button id="co-theme" type="button" aria-pressed="false">Inverter tema</button></div></section></div>`
 }
 function checkoutCents(value){
 const raw=String(value??'').trim()
 if(!raw)return null
 if(!/^\d{1,7}(?:[,.]\d{1,2})?$/.test(raw))return NaN
 const [whole,fraction='']=raw.replace(',','.').split('.')
 return Number(whole)*100+Number(fraction.padEnd(2,'0'))
 }
 function showVariableLink(record){
 const box=control('co-variable-result')
 if(!box||!record||typeof record.token!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(record.token)||Date.parse(record.expires_at)<=Date.now())return
 control('co-variable-url').value=location.origin+'/p#'+record.token
 control('co-variable-receiver').textContent=record.receiver_name?'Nome exibido: '+record.receiver_name:''
 control('co-variable-expiry').textContent='Disponível até '+new Date(record.expires_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' · Brasília'
 box.hidden=false
 }
 document.addEventListener('submit',async e=>{
  const form=e.target
  if(form.id!=='co-variable-form')return
  e.preventDefault();e.stopImmediatePropagation()
  const note=control('co-variable-note'),submit=form.querySelector('[type=submit]')
  if(submit.disabled)return
  const fd=new FormData(form),min=checkoutCents(fd.get('min')),max=checkoutCents(fd.get('max')),description=String(fd.get('description')??'').trim(),receiver=String(fd.get('receiver_name')??'').trim()
  if(!description||min!==null&&(!Number.isSafeInteger(min)||min<1)||max!==null&&(!Number.isSafeInteger(max)||max<1||max>100000000)||min!==null&&max!==null&&max<min){
    note.textContent='Informe valores válidos, com até duas casas decimais, e máximo igual ou superior ao mínimo.';return
  }
  submit.disabled=true;note.textContent='Gerando link…'
  try{
    const r=await fetch('/api/merchant/checkout',{method:'POST',headers:{'Content-Type':'application/json','X-Fuego-Account':accountScope},body:JSON.stringify({...brand(),mode:'variable',...(receiver?{receiver_name:receiver}:{}),description,min_cents:min,max_cents:max,days:Number(fd.get('days'))}),signal:AbortSignal.timeout(12000)})
    const data=await r.json()
    if(!r.ok)throw Error(data.error)
    if(typeof data.token!=='string'||!data.expires_at)throw Error('INVALID_RESPONSE')
    try{localStorage.setItem(storageKey('last-variable-checkout'),JSON.stringify(data))}catch{}
    if(!form.isConnected)return
    showVariableLink(data);note.textContent='Link criado. Nenhuma cobrança foi gerada.'
  }catch(error){if(form.isConnected)note.textContent=({CHECKOUT_UNAVAILABLE:'A conta não pode receber Pix com esses limites.',INVALID_CHECKOUT_LIMITS:'Confira os valores e a descrição.',INVALID_CHECKOUT_RECEIVER:'Confira o nome comercial (até 48 caracteres).',RATE_LIMIT:'Muitas solicitações. Aguarde alguns minutos.'})[error.message]||'Não foi possível gerar o link. Tente novamente.'}
  finally{submit.disabled=false}
 },true)
 function syncSample(){
 const iframe=document.querySelector('.sf-sample iframe')
 if(!iframe)return
 const color=control('link-color').value,name=control('link-name').value.trim()
 const old=brand(),appearance=draftStyle(),changed=Object.keys(appearance).some(k=>old[k]!==appearance[k])
 control('co-revert').disabled=!changed
 control('co-hex').textContent=color.toUpperCase()
 document.querySelectorAll('[data-tone]').forEach(t=>t.setAttribute('aria-pressed',String(t.dataset.tone===color)))
 const status=document.querySelector('[data-stage][aria-pressed=true]').dataset.stage
 const dark=(appearance.theme==='auto'?document.documentElement.classList.contains('night'):appearance.theme==='night')!==(control('co-theme').getAttribute('aria-pressed')==='true')
 iframe.contentWindow?.postMessage({type:'sf-preview',name,color,status,dark,appearance,...(status==='choose_amount'?{receiver_name:control('co-receiver-name')?.value.trim()||name}:{})},location.origin)
 }
 const fit=target=>{
 const compact=target.classList.contains('compact'),frame=target.querySelector('iframe')
 const ratio=Math.min(1,target.clientWidth/(compact?390:980))
 frame.style.width=(compact?390:980)+'px'
 const height=Number(target.dataset[compact?'mobileHeight':'desktopHeight'])||(compact?864:850)
 frame.style.height=height+'px'
 frame.style.transform='scale('+ratio+')'
 target.style.height=(Math.ceil(height*ratio)+2)+'px'
 }
 const resize=new ResizeObserver(entries=>entries.forEach(e=>fit(e.target)))
 let sampleNode
 new MutationObserver(()=>{
 const node=document.querySelector('.sf-sample')
 if(node===sampleNode)return
 resize.disconnect();sampleNode=node
 if(node){resize.observe(node);fit(node);populate(brand());updateStyle();showVariableLink(load('last-variable-checkout',null))}
 }).observe(document.querySelector('#page'),{childList:true,subtree:true})
 window.addEventListener('message',e=>{
 if(e.origin!==location.origin||!sampleNode||e.source!==sampleNode.querySelector('iframe').contentWindow)return
 if(e.data==='sf-ready')syncSample()
 if(e.data?.type==='sf-height'&&Number.isFinite(e.data.height)){
 const key=e.data.mobile?'mobileHeight':'desktopHeight'
 const size=String(Math.min(2400,Math.max(540,Math.ceil(e.data.height)+2)))
 if(sampleNode.dataset[key]!==size){sampleNode.dataset[key]=size;fit(sampleNode)}
 }
 })
 new MutationObserver(syncSample).observe(document.documentElement,{attributes:true,attributeFilter:['class']})
 document.addEventListener('input',e=>{
 if(e.target.matches('#co-receiver-name')){
  document.querySelectorAll('[data-stage]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.stage==='choose_amount')))
  syncSample()
 }
 if(e.target.matches('.co-config [data-style],#link-name,#link-color')){
 if(e.target.dataset.style==='theme')control('co-theme').setAttribute('aria-pressed','false')
 control('co-note').textContent='Prévia atualizada. Salve para aplicar aos novos links.';syncSample()}})
 document.addEventListener('click',async e=>{
 const b=e.target.closest('button')
 if(!b)return
 if(Object.hasOwn(templates,b.dataset.template)){
  populate({...defaults,...templates[b.dataset.template],name:control('link-name').value})
  control('co-note').textContent=b.textContent+' aplicado à prévia. Salve para confirmar.'
 }
 if(b.dataset.tone){control('link-color').value=b.dataset.tone;control('link-color').dispatchEvent(new Event('input',{bubbles:true}))}
 if(b.dataset.stage){document.querySelectorAll('[data-stage]').forEach(s=>s.setAttribute('aria-pressed',String(b===s)));syncSample()}
 if(b.id==='co-theme'){b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));syncSample()}
 if(b.id==='co-retry')updateStyle()
 if(b.id==='co-reset'){populate({...defaults,name:preferences.name.slice(0,48),color:'#d4510a'});control('co-note').textContent='Padrão aplicado à prévia. Salve para confirmar.'}
 if(b.id==='co-revert'){populate(brand());control('co-note').textContent='Alterações desfeitas.'}
 if(b.dataset.span){
 period=Number(b.dataset.span)
 const box=b.closest('.trends')
 box.innerHTML=trends()
 box.querySelector('[aria-pressed=true]').focus({preventScroll:true})
 }
 if(b.dataset.layout){
 const sample=document.querySelector('.sf-sample');sample.classList.toggle('compact',b.dataset.layout==='small');fit(sample)
 document.querySelectorAll('[data-layout]').forEach(a=>a.setAttribute('aria-pressed',String(a===b)))
 }
 if(b.id==='save-link'){
 const name=document.querySelector('#link-name').value.trim()
 if(!name){control('link-name').focus();return notify('Preencha o nome da loja.')}
 await updateStyle(draftStyle())
 }
 if(b.id==='co-copy-variable'){
 const field=control('co-variable-url')
 try{await navigator.clipboard.writeText(field.value);control('co-variable-note').textContent='Link copiado!'}
 catch{field.focus();field.select();control('co-variable-note').textContent='Selecione e copie o link.'}
 return
 }
 if(b.hasAttribute('data-copy-fixed-link')){
  const editor=b.closest('[data-fixed-link-editor]'),field=editor.querySelector('[data-fixed-link-url]')
  try{await navigator.clipboard.writeText(field.value);editor.querySelector('[data-fixed-link-note]').textContent='Link copiado!'}
  catch{field.focus();field.select();editor.querySelector('[data-fixed-link-note]').textContent='Selecione e copie o link.'}
  return
 }
 if(!b.hasAttribute('data-share-checkout'))return
 const editor=b.closest('[data-fixed-link-editor]'),field=editor.querySelector('[data-link-receiver]')
 const result=editor.querySelector('[data-fixed-link-result]'),note=editor.querySelector('[data-fixed-link-note]')
 const receiver=field.value.trim()
 b.disabled=true;field.disabled=true;note.textContent='Gerando link…'
 try{
  const r=await fetch('/api/merchant/checkout',{method:'POST',headers:{'Content-Type':'application/json','X-Fuego-Account':accountScope},body:JSON.stringify({...brand(),sale:b.closest('[data-live-sale-detail]').dataset.liveSaleDetail,...(receiver?{receiver_name:receiver}:{})}),signal:AbortSignal.timeout(12000)})
  const data=await r.json()
  if(!r.ok)throw Error(data.error)
  if(!/^[A-Za-z0-9_-]{22}$/.test(data.token??''))throw Error('INVALID_RESPONSE')
  if(!editor.isConnected)return
  editor.querySelector('[data-fixed-link-url]').value=location.origin+'/p#'+data.token
  result.hidden=false;note.textContent='Link criado. Nome exibido: '+data.receiver_name
  b.textContent='Gerar outro link'
 }catch(error){
  if(editor.isConnected)note.textContent=({INVALID_CHECKOUT_RECEIVER:'Confira o nome comercial (até 48 caracteres).',NOT_OPEN:'Esta cobrança não está mais disponível para pagamento.'})[error.message]||'Não foi possível gerar o link. Tente novamente.'
 }finally{b.disabled=false;field.disabled=false}

 })
 render()
})()
