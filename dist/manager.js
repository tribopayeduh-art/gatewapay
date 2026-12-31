;(()=>{
const admin=location.pathname.startsWith('/admin')
let owner=admin?'':document.body.dataset.accountScope
if(!admin&&!owner)return
const host=document.createElement('div')
document.body.append(host)
const root=host.attachShadow({mode:'open'})
const $=s=>root.querySelector(s)
const icon=d=>'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>'
root.innerHTML=`<style>
:host{--bg:white;--soft:#f7f4f0;--line:#eae4df;--ink:#261e18;--muted:#746a61;--green:#08754e;font:14px/1.45 Inter,system-ui,sans-serif;color:var(--ink)}
:host(.dark){--bg:#1b1918;--soft:#2c2a27;--ink:#fefbf8;--line:#3a3734;--muted:#c6bfba;--green:#60e8ab}
*{box-sizing:border-box}[hidden]{display:none!important}
button,input,select,a{color:inherit;font:inherit;background:none;border:0;padding:0}
button,a{cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;min-height:40px;border-radius:13px}
button:hover,a:hover{filter:brightness(1.12);background-color:var(--soft)}
.blue,.blue:hover{color:white;background:linear-gradient(135deg,#f98c3d,#db6915);border-radius:50%;width:42px;height:42px;flex:none}
#launch,section{position:fixed;right:24px;z-index:9990;box-shadow:0 14px 46px #0003}
#launch{bottom:24px;width:58px;height:58px;transition:transform .2s}
#launch:hover{transform:translateY(-3px)}
#launch svg{width:29px;height:29px}
#count{position:absolute;right:-3px;top:-5px;border:2px solid var(--bg);border-radius:20px;background:#de3351;padding:1px 6px;font-weight:bold}
section{bottom:96px;width:min(414px,94vw);height:min(610px,100dvh - 115px);background:var(--bg);border:1px solid var(--line);border-radius:24px;overflow:hidden;display:flex;flex-direction:column;animation:slide .24s ease-out}
@keyframes slide{from{opacity:0;transform:translateY(22px)}}
header,form{display:flex;align-items:center;gap:10px;padding:16px;border-bottom:1px solid var(--line)}
header button,form button{width:38px;flex:none;font-size:22px}
header>div{flex:1;min-width:0}strong,small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
strong{font-size:16px}small,time{color:var(--muted);font-size:12px}
#avatar{border-radius:50%;background:var(--soft);width:44px;height:44px;display:grid;place-items:center;font-weight:700;position:relative}
.online:after{content:'';position:absolute;bottom:0;right:0;width:11px;height:11px;background:#38de8c;border-radius:50%;border:2px solid var(--bg)}
main{overflow:auto;overscroll-behavior:contain;flex:1;padding:16px;overflow-wrap:anywhere}
article{margin-bottom:16px;width:fit-content;max-width:86%}
article div{background:var(--soft);border-radius:17px 17px 17px 4px;padding:11px 15px;white-space:pre-wrap}
.mine{margin-left:auto}.mine div{background:#d96917;color:white;border-radius:17px 17px 4px 17px}
time{display:block;margin:4px 3px;font-size:11px}.mine time{text-align:right}
a{background:#13b8771c;border:1px solid #14bb7744;color:var(--green);margin:0 16px 12px;text-decoration:none;font-weight:650;min-height:48px}
form{padding:9px 12px;border-top:1px solid var(--line);border-bottom:none}
input,select{width:100%;min-width:0;background:var(--soft);border-radius:18px;padding:11px;font-size:16px}
#info,#note,#fileName,center{font-size:13px;text-align:center;color:var(--muted);padding:6px}
#note{color:var(--ink);background:var(--soft)}
#fileName{width:100%}
.row{display:block;text-align:left;width:100%;padding:12px;border-bottom:1px solid var(--line)}
b{color:var(--green);float:right}
#prefs{padding:14px;overflow:auto}label{display:block;margin-bottom:12px}
#save{background:#d4510a;color:white;width:100%}
img{width:100%;border-radius:10px}
@media(max-width:760px){
#launch{bottom:calc(90px + env(safe-area-inset-bottom));right:16px;width:54px;height:54px}
section{right:0;bottom:var(--offset,0px);width:100%;height:min(82dvh,var(--vh,82dvh));border-radius:26px 26px 0 0;box-shadow:0 0 0 200vh #0007;z-index:9991;padding-bottom:env(safe-area-inset-bottom)}
section:before{content:'';display:block;flex:none;width:42px;height:5px;border-radius:8px;background:var(--line);margin:9px auto 0}
}
@media(prefers-reduced-motion:reduce){section{animation:none}}
</style>
<button id="launch" class="blue" aria-label="Atendimento ao vivo" aria-expanded="false">${icon('M21 11.5A9 9 0 0 1 7 19L3 21l1.4-5A9 9 0 1 1 21 11.5Z')}<span id="count" hidden></span></button>
<section hidden role="dialog" aria-label="Atendimento">
<header><button hidden id="back" aria-label="Conversas">‹</button><span id="avatar">SP</span><div><strong>Atendimento</strong><small></small></div><button id="settings" hidden aria-label="Configurar gerente">⚙</button><button id="close" aria-label="Fechar">×</button></header>
<div id="note" role="status" hidden></div>
<div id="prefs" hidden><label>Nome do gerente<input id="manager" maxlength="60"></label><label>WhatsApp com DDI e DDD<input type="tel" id="phone" placeholder="+55 11 99999-9999"></label><button id="save">Salvar contato</button></div>
<main aria-live="polite"></main>
<div id="info"></div>
<a hidden target="_blank" rel="noopener noreferrer">${icon('M21 12a9 9 0 0 1-13 8l-5 1 1-5a9 9 0 1 1 17-4M8 7q-2 4 4 8t4-1l-2-1-1 1-4-4 1-1Z')}Chamar no WhatsApp</a>
<button hidden id="fileName"></button>
<form><input hidden type="file" accept="image/jpeg,image/png"><button type="button" id="clip" aria-label="Anexar imagem">${icon('M20 11L11 20A6 6 0 0 1 3 12L13 2A4 4 0 0 1 19 8L9 18A2 2 0 0 1 6 15L15 6')}</button><input id="text" maxlength="2000" aria-label="Mensagem" placeholder="Digite uma mensagem…" autocomplete="off"><button class="blue" aria-label="Enviar">${icon('M3 3L22 12 3 21 6 12Z M6 12H21')}</button></form></section>`
const win=$('section'),main=$('main'),msg=$('#text'),file=$('[type=file]')
let epoch=0,last=0,typing=0,history=[],signature='',busy=false,nonce,loading=false
function note(str=''){$('#note').hidden=!str;$('#note').textContent=str}
function el(tag,label,parent=main){const e=document.createElement(tag);e.textContent=label;parent.append(e);return e}
async function call(op,data={}){
 const r=await fetch('/api/'+(admin?'admin':'merchant')+'/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({owner,op,...data})})
 if(r.status===401||r.status===409){host.remove();clearTimeout(timer)}
 if(!r.ok)throw Error(r.status===429?'Muitas mensagens. Aguarde um minuto.':'Falha na conexão. Tente novamente.')
 return r.json()
}
function badge(n){$('#count').hidden=!n;$('#count').textContent=n>99?'99+':n}
function draw(d){
 const name=admin?d.merchant:d.manager
 $('strong').textContent=name||'Equipe Fuego'
 $('#avatar').textContent=(name||'Fuego Pay').split(' ').slice(0,2).map(x=>x[0]).join('').toUpperCase()
 $('#avatar').classList.toggle('online',!!d.online&&!admin)
 $('small').textContent=admin?d.manager||'Atendimento':d.online?'Gerente · Online':'Deixe sua mensagem'
 $('#info').textContent=d.typing?'Digitando…':''
 $('a').hidden=admin||!d.phone
 if(d.phone)$('a').href='https://wa.me/'+d.phone
 if($('#prefs').hidden){$('#manager').value=d.manager||'';$('#phone').value=d.phone||''}
 const items=d.items||[]
 const next=JSON.stringify([items,d.seen,history.length])
 if(next===signature)return
 const old=main.scrollHeight,top=main.scrollTop,follow=!signature||old-top-main.clientHeight<70
 signature=next
 main.replaceChildren()
 if(!items.length)el('center','Como podemos ajudar? Envie sua primeira mensagem.')
 const all=[...history,...items].filter((v,i,l)=>l.findIndex(x=>v.seq===x.seq)===i).sort((a,b)=>a.seq-b.seq)
 history.splice(0,history.length,...all.slice(0,Math.max(0,all.length-items.length)))
 if(all.length>=40&&!history.done)el('button','Mensagens anteriores').onclick=async()=>{
  const id=epoch
  try{const page=(await call('older',{seq:all[0].seq})).items||[]
   if(id!==epoch)return
   history=[...page,...all];history.done=page.length<40;signature='';draw(d);main.scrollTop=main.scrollHeight-old+top
  }catch(e){note(e.message)}
 }
 let day=''
 for(const m of all){
  const date=new Date(m.sent),label=date.toLocaleDateString('pt-BR')
  if(day!==label)el('center',day=label)
  const row=el('article',''),mine=m.staff===admin
  if(mine)row.className='mine'
  const body=el('div',m.body,row)
  if(m.file)el('button','Ver imagem',body).onclick=async e=>{
   const b=e.currentTarget
   try{const image=el('img','',body);image.alt='Imagem anexada';image.src=(await call('file',{seq:m.seq})).file;b.remove()}catch{note('Erro ao abrir imagem.')}
  }
  el('time',date.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+(mine?(d.seen>=m.seq?' ✓✓':' ✓'):''),row)
 }
 last=items.at(-1)?.seq||0
 if(follow)main.scrollTop=main.scrollHeight
}
let timer,contacts=[],rows=[]
function directory(){
 if(!$('#lookup')){
  main.replaceChildren()
  const search=el('input','');search.id='lookup';search.placeholder='Buscar lojista ou e-mail'
  search.oninput=directory
  el('div','').id='people'
 }
 const people=$('#people'),q=$('#lookup').value.toLowerCase()
 const group=new Map(rows.map(r=>[r.owner,r]))
 for(const c of contacts)group.set(c.id,{...group.get(c.id),owner:c.id,merchant:c.name,email:c.email})
 people.replaceChildren()
 for(const r of group.values()){
  if(![r.merchant,r.email].join(' ').toLowerCase().includes(q))continue
  const b=el('button','',people);b.className='row'
  if(r.unread)el('b',r.unread,b)
  el('strong',r.merchant||'Lojista',b)
  el('small',r.email||'',b)
  if(r.preview)el('small',r.preview,b)
  b.onclick=()=>open(r.owner)
 }
 if(!people.children.length)el('center','Nenhuma conversa encontrada.',people)
}
async function loadContacts(id){
 let cursor=''
 contacts=[]
 do{
  const r=await fetch('/api/admin/accounts?all=1&cursor='+encodeURIComponent(cursor),{cache:'no-store'})
  if(!r.ok)throw Error()
  const d=await r.json()
  if(epoch!==id)return
  contacts.push(...d.accounts);directory();cursor=d.cursor
 }while(cursor)
}
function schedule(){clearTimeout(timer);if(host.isConnected)timer=setTimeout(refresh,win.hidden?18000:owner?2500:6000)}
async function refresh(){
 const id=epoch
 if(host.hidden||document.hidden||busy||loading||!$('#prefs').hidden)return schedule()
 loading=true
 try{
  const d=await call(!owner?'list':win.hidden?'badge':'view',{seq:!win.hidden&&main.scrollTop+main.clientHeight>=main.scrollHeight-50?last:0})
  if(id!==epoch||busy)return
  if($('#note').dataset.offline){note();delete $('#note').dataset.offline}
  if(!owner){rows=d.rows;badge(rows.reduce((a,r)=>a+r.unread,0));if(!win.hidden)directory()}
  else{badge(d.unread);if(!win.hidden){draw(d);$('#settings').hidden=!admin}}
 }catch{if(id===epoch){note('Reconectando ao atendimento…');$('#note').dataset.offline='1';$('#avatar').classList.remove('online');$('small').textContent='Sem conexão'}}
 finally{if(id===epoch){loading=false;schedule()}}
}
function reset(){
 main.hidden=false;epoch++;loading=false;last=0;signature='';history=[];msg.value=file.value='';nonce=null
 $('#fileName').hidden=$('#prefs').hidden=$('a').hidden=$('#settings').hidden=true
 $('#avatar').className='';$('#avatar').textContent='SP';$('small').textContent=$('#info').textContent=''
 note();main.replaceChildren()
}
function open(key){
 if(busy)return
 reset();owner=key;win.hidden=false;$('#launch').setAttribute('aria-expanded','true')
 $('strong').textContent=owner?'Atendimento':'Conversas'
 $('#back').hidden=!admin||!owner
 $('form').hidden=!owner
 el('center','Carregando…')
 if(!owner){directory();loadContacts(epoch).catch(()=>note('Não foi possível listar todas as contas.'))}
 refresh()
}
function close(){
 if(busy)return
 reset();if(admin)owner=''
 win.hidden=true;$('#launch').setAttribute('aria-expanded','false');$('#launch').focus();refresh()
}
$('#launch').onclick=()=>win.hidden?open(owner):close()
$('#close').onclick=close
$('#back').onclick=()=>open('')
root.onkeydown=e=>{if(e.key==='Escape')close()}
$('#settings').onclick=()=>{
 const prefs=$('#prefs')
 prefs.hidden=!prefs.hidden;main.hidden=$('form').hidden=!prefs.hidden
 if(prefs.hidden)refresh()
}
$('#save').onclick=async()=>{
 const manager=$('#manager').value.trim(),phone=$('#phone').value.replace(/\D/g,'')
 if(!manager||phone&&!/^[1-9]\d{9,14}$/.test(phone))return note('Confira o nome e o número com código do país.')
 busy=true
 try{await call('config',{manager,phone});$('#settings').click();note('Contato salvo.')}catch(e){note(e.message)}finally{busy=false;refresh()}
}
$('#clip').onclick=()=>file.click()
file.onchange=()=>{
 nonce=null
 const f=file.files[0]
 if(f&&(f.size>1048576||!['image/jpeg','image/png'].includes(f.type))){file.value='';note('Use JPG ou PNG de até 1 MB.')}
 $('#fileName').hidden=!file.value;$('#fileName').textContent='Remover imagem ×'
}
$('#fileName').onclick=()=>{file.value='';file.onchange()}
msg.oninput=()=>{
 nonce=null
 if(msg.value&&Date.now()-typing>3000){typing=Date.now();call('type').catch(()=>{})}
}
$('form').onsubmit=async e=>{
 e.preventDefault()
 if(busy||!msg.value.trim()&&!file.value)return
 epoch++;loading=false;busy=msg.disabled=$('#clip').disabled=true;note()
 try{
  nonce ||=crypto.randomUUID()
  const image=file.value?await new Promise((ok,fail)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(file.files[0])}):null
  const d=await call('send',{body:msg.value,nonce,file:image})
  msg.value='';$('#fileName').click();draw(d);main.scrollTop=main.scrollHeight
 }catch(e){note(e.message||'Não foi possível enviar.')}
 finally{epoch++;loading=false;busy=msg.disabled=$('#clip').disabled=false;msg.focus();refresh()}
}
function theme(){host.classList.toggle('dark',document.documentElement.classList.contains('night'))}
new MutationObserver(theme).observe(document.documentElement,{attributes:true,attributeFilter:['class']});theme()
function fit(){
 if(!window.visualViewport)return
 win.style.setProperty('--vh',visualViewport.height+'px')
 win.style.setProperty('--offset',Math.max(0,innerHeight-visualViewport.height-visualViewport.offsetTop)+'px')
}
window.visualViewport?.addEventListener('resize',fit);fit()
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
if(admin){
 const button=document.body
 const sync=()=>{host.hidden=!button.classList.contains('admin-active');if(!host.hidden)refresh()}
 new MutationObserver(sync).observe(button,{attributes:true,attributeFilter:['class']});sync()
}else refresh()
})()
