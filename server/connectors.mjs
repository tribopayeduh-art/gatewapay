// Fixed destinations only. Secrets and buyer fields stay outside public sale data.
const cxKey=id=>'merchant-connectors/v1/'+id
const cxNames=['src','sck','utm_source','utm_campaign','utm_medium','utm_content','utm_term']
const cxText=(v,n=160)=>typeof v==='string'?v.trim().slice(0,n):''
const cxTracking=t=>Object.fromEntries(cxNames.map(k=>[k,cxText(t?.[k])||null]))
async function cxCrypt(env,context,data,read=false){
 const key=await pixupVaultKey(env)
 const iv=read?vaultBytes(data.iv):crypto.getRandomValues(new Uint8Array(12))
 const params={name:'AES-GCM',iv,additionalData:vaultEncoder.encode('connectors/v1/'+context)}
 if(read)return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(params,key,vaultBytes(data.body))))
 return {iv:vaultHex(iv),body:vaultHex(new Uint8Array(await crypto.subtle.encrypt(params,key,vaultEncoder.encode(JSON.stringify(data)))))}
}
async function cxConfig(env,id){
 const raw=await readObject(env.KYC_BUCKET,cxKey(id))
 return raw?cxCrypt(env,id,raw,true):{}
}
async function cxBuyer(env,id,sale,input){
 const name=cxText(input?.customer?.name,100),email=cxText(input?.customer?.email,254)
 const tracking=cxTracking(input?.trackingParameters)
 if(!name&&!email&&!Object.values(tracking).some(Boolean))return null
 if((name||email)&&(!name||!/^\S+@[^@\s]+\.[^@\s]+$/.test(email)))throw Error('INVALID_BUYER')
 const prefs=await cxConfig(env,id)
 if(!prefs.send&&!prefs.track)return null
 return cxCrypt(env,id+'/'+sale,{...(prefs.send?{name,email}:{}),tracking:prefs.send?tracking:{utm_source:tracking.utm_source}})
}
async function cxPost(url,body,headers={}){
 const r=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(6500)})
 const d=await r.json().catch(()=>null)
 if(!r.ok||!d||d.success===false||d.error||d.result==='ERROR')throw Error('HTTP_'+r.status)
 return d
}
const cxDate=t=>new Date(t).toISOString().slice(0,19).replace('T',' ')
async function cxEvent(env,owner,row,onlyService=null){
 const status=({pending:'waiting_payment',paid:'paid',failed:'refused'})[row.status]
 if(!status)return
 const config=await cxConfig(env,owner)
 if(!config.send&&!config.track)return
 const b=env.KYC_BUCKET
 const info=row.campaign?await cxCrypt(env,owner+'/'+row.id,row.campaign,true):{}
 const track=cxTracking(info.tracking)
 const orderId=await sha(owner+'|'+row.id)
 const sale=publicSale(row)
 const amount=row.amount_cents
 async function send(service){
  const key='connector-events/'+owner+'/'+service+'/'+orderId+'/'+status
  const log='connector-last/'+owner+'/'+service
  const missing=service==='utm'?!info.name||!info.email:!track.utm_source
  if(missing)return b.put(log,JSON.stringify({status,at:Date.now(),result:service==='utm'?'buyer':'lead'}))
  const old=await b.get(key),prior=old?await old.json():null
  if(prior?.ok||prior?.until>Date.now())return
  if(status!=='paid'&&(await readObject(b,orderKey(owner,row.id)))?.status==='paid')return
  const claim=await b.put(key,JSON.stringify({until:Date.now()+35000}),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}})
  if(!claim)return
  let result='failed'
  const started=Date.now()
  for(let attempt=0;attempt<2;attempt++){
   try{
    if(attempt&&status!=='paid'&&(await readObject(b,orderKey(owner,row.id)))?.status==='paid')break
    if(service==='utm'){
     await cxPost('https://api.utmify.com.br/api-credentials/orders',{
      orderId,platform:'Fuego Pay',paymentMethod:'pix',status,createdAt:cxDate(row.created_at),
      approvedDate:status==='paid'?cxDate(row.approved_at):null,refundedAt:null,
      customer:{name:info.name,email:info.email,phone:null,document:null},
      products:[{id:await sha(row.description),name:row.description,quantity:1,planId:null,planName:null,priceInCents:amount}],
      trackingParameters:track,commission:{totalPriceInCents:amount,gatewayFeeInCents:sale.fee_cents,userCommissionInCents:sale.commission_cents,currency:'BRL'}
     },{'x-api-token':config.token})
    }else{
     const reply=await cxPost('https://api.xtracky.com/api/integrations/api',{orderId,amount,status:status==='refused'?'failed':status,utm_source:track.utm_source,platform:'CUSTOM',currency:'BRL'})
     if(reply.success!==true)throw Error('REJECTED')
    }
    result='sent';break
   }catch(e){
    result=/^HTTP_\d{3}$/.test(e.message)?e.message:'failed'
    if(/^HTTP_4/.test(result))break
   }
  }
  opsObserve(env,service==='utm'?'utmify':'xtracky',result==='sent'?'ok':'error',result==='sent'?'OK':result,Date.now()-started)
  const record={status,result,at:Date.now(),ok:result==='sent'}
  await b.put(key,JSON.stringify(record),{onlyIf:{etagMatches:claim.etag}})
  await b.put(log,JSON.stringify(record))
 }
 await Promise.allSettled([config.send&&(!onlyService||onlyService==='utm')&&send('utm'),config.track&&(!onlyService||onlyService==='x')&&send('x')])
}
async function cxIncoming(request,env){
 if(request.method!=='POST')return liveError('METHOD',405)
 const token=new URL(request.url).searchParams.get('key')
 if(!/^[a-f0-9]{64}$/.test(token||''))return liveError('INVALID',403)
 const b=env.KYC_BUCKET,owner=await readObject(b,'connector-routes/'+await sha(token))
 if(!owner|| (await cxConfig(env,owner)).vega!==token)return liveError('INVALID',403)
 const data=hardenedJSON(await (await bounded(request,131072)).text())
 const code=cxText(data.transaction_token||data.abandoned_cart_code)
 const status=cxText(data.status)
 if(!code||!['approved','pending','refused','charge_back','refunded','expired','in_process','in_dispute','abandoned_cart'].includes(status)||!/^\d{1,12}$/.test(String(data.total_price)))return liveError('INVALID_EVENT',422)
 const event={at:Date.now(),status,amount:Number(data.total_price),ref:code.slice(-8)}
 const k='connector-last/'+owner+'/vega'
 for(let n=0;n<3;n++){
  const obj=await b.get(k),list=obj?await obj.json():[]
  const hash=await sha(code+'|'+status)
  if(list.some(r=>r.hash===hash))return liveJson({received:true})
  if(await b.put(k,JSON.stringify([{...event,hash},...list].slice(0,20)),{onlyIf:obj?{etagMatches:obj.etag}:{etagDoesNotMatch:'*'}})){opsObserve(env,'vega','ok','OK',Date.now()-event.at);return liveJson({received:true})}
 }
 return liveError('RETRY',503)
}
async function cxManage(request,env,id){
 if(request.headers.get('X-Fuego-Account')!==id)return liveError('ACCOUNT_CHANGED',403)
 const b=env.KYC_BUCKET,key=cxKey(id)
 const obj=await b.get(key)
 const c=obj?await cxCrypt(env,id,await obj.json(),true):{}
 if(request.method==='GET'){
  const [utm,x,vega]=await Promise.all(['utm','x','vega'].map(k=>readObject(b,'connector-last/'+id+'/'+k)))
  return liveJson({send:!!c.send,track:!!c.track,query:!!c.query,vega:!!c.vega,dashboard:c.dashboard||'',utm,x,events:vega||[]})
 }
 if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin)return liveError('INVALID',403)
 const d=hardenedJSON(await (await bounded(request,4096)).text())
 let link
 if(d.action==='summary'&&c.query){
  const days=[7,30,90].includes(d.days)?d.days:7
  try{
   const data=await cxPost('https://query-api.utmify.com.br/public-api/v1/dashboards/'+c.dashboard+'/summary',{from:new Date(Date.now()-days*86400000).toISOString(),to:new Date().toISOString()},{'x-api-key':c.query})
   if(!data.orders||!data.revenue||!data.ads||!data.result)return liveError('QUERY_ERROR',502)
   return liveJson({approved:data.orders.approved,spend:data.ads.spend,gross:data.revenue.gross,roas:data.result.roas,currency:data.currency})
  }catch(e){return liveError(e.message==='HTTP_429'?'LIMIT':'QUERY_ERROR',502)}
 }
 if(!['utm','x','vega'].includes(d.service)||!['save','off'].includes(d.action))return liveError('INVALID',422)
 const off=d.action==='off'
 if(d.service==='utm'){
  if(off){delete c.token;delete c.query;delete c.dashboard;c.send=false}
  else{
   c.send=d.send===true
   if(d.token)c.token=cxText(d.token,512)
   if(d.queryKey)c.query=cxText(d.queryKey,512)
   if(d.removeQuery){delete c.query;delete c.dashboard}
   if(c.query)c.dashboard=cxText(d.dashboard)
   if(c.send&&!c.token||!c.send&&!c.query||c.query&&!/^[A-Za-z0-9_-]{1,96}$/.test(c.dashboard)||[c.token,c.query].some(t=>t&&!/^[!-~]{5,512}$/.test(t)))return liveError('CHECK_KEYS',422)
   if(!c.send)delete c.token
  }
 }else if(d.service==='x')c.track=!off
 else{
  if(off)delete c.vega
  else{
   c.vega=vaultHex(crypto.getRandomValues(new Uint8Array(32)))
   await b.put('connector-routes/'+await sha(c.vega),JSON.stringify(id))
   link=new URL('/api/webhooks/vega?key='+c.vega,request.url).href
  }
 }
 if(!await b.put(key,JSON.stringify(await cxCrypt(env,id,c)),{onlyIf:obj?{etagMatches:obj.etag}:{etagDoesNotMatch:'*'}}))return liveError('RELOAD',409)
 return liveJson({saved:true,link})
}
