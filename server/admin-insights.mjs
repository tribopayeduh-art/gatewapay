// Mounted only behind adminCurrent and completed admin setup.
const netCache=new Map()
const netKey=id=>'merchant-access/v1/'+id
async function netRows(env,id,obj){
 if(obj===undefined)obj=await env.KYC_BUCKET.get(netKey(id))
 if(!obj)return []
 return (await cxCrypt(env,'access/'+id,await obj.json(),true)).filter(r=>r.at>Date.now()-90*86400000)
}
async function recordNetwork(req,env,id,event='Painel',details){
 try{
  const ip=req.headers.get('CF-Connecting-IP'),at=Date.now(),last=netCache.get(id)
  if(!ip||!id||!/^[a-f0-9.:]{3,45}$/i.test(ip)||event==='Painel'&&last?.ip===ip&&at-last.at<600000)return
  const {place,device}=details||accessDetails(req)
  const key=netKey(id)
  for(let i=0;i<4;i++){
   const obj=await env.KYC_BUCKET.get(key),rows=await netRows(env,id,obj),old=rows.find(r=>r.ip===ip)
   if(old?.at>at)return
   const next=[{ip,at,event,device,first:old?.first||at,place:event==='Painel'&&old?.place&&(!place||place==='Brasil')?old.place:place||old?.place||''},...rows.filter(r=>r.ip!==ip)].sort((a,b)=>b.at-a.at)
   const body=await cxCrypt(env,'access/'+id,next)
   if(await env.KYC_BUCKET.put(key,JSON.stringify(body),{onlyIf:obj?{etagMatches:obj.etag}:{etagDoesNotMatch:'*'}})){
    if(netCache.size>=512)netCache.delete(netCache.keys().next().value)
    netCache.set(id,{ip,at});return
   }
  }
 }catch{console.warn('NETWORK_LOG_UNAVAILABLE')}
}
async function readInsights(request,env){
 const b=env.KYC_BUCKET,p=new URL(request.url).searchParams,view=p.get('view'),id=p.get('id')
 if(view==='securityDesk'){
  const factor=await readObject(b,factorKey('admin'))
  return liveJson({items:[{kind:view,at:new Date().toISOString(),name:'Administrador',ref:'Acesso ao painel',state:'Acesso integral',note:'Conta administrativa única'},{kind:view,at:new Date().toISOString(),name:'Administrador',ref:'Autenticação em dois fatores',state:factor?.secret?'Ativada':'Desativada',note:'Configurações'},{kind:view,at:new Date().toISOString(),name:'Lojista',ref:'Painel administrativo',state:'Sem acesso',note:'Sessão separada'}]})
 }
 if(['networks','plugins','deliveries','notifications','checkouts'].includes(view))return insightDirectory(b,env,view)
 if(view==='network'||view==='connections'){
  if(!/^[a-f0-9]{64}$/.test(id||'')||!await b.head('accounts/'+id))return liveError('NOT_FOUND',404)
  if(view==='network')return liveJson({items:await netRows(env,id)})
  const c=await cxConfig(env,id)
  const items=await Promise.all(['utm','x','vega'].map(async(service,i)=>{
   const data=await readObject(b,'connector-last/'+id+'/'+service)
   const last=Array.isArray(data)?data[0]:data
   return {name:['UTMify','Xtracky','Vega Checkout'][i],enabled:!![c.send,c.track,c.vega][i],query:i===0&&!!c.query,at:last?.at,result:last?.result,status:last?.status}
  }))
  return liveJson({items})
 }
 if(view==='defense'){
  if(!medId(id))return liveError('INVALID_ID',400)
  const d=await medRead(env,'/detail?id='+encodeURIComponent(id))
  if(d.id!==id)return liveError('NOT_FOUND',404)
  return liveJson({status:d.status,deadline:medDate(d.response_deadline),automatic:medDate(d.auto_lost_at),reason:String(d.description||'').slice(0,600),timeline:(d.timeline||[]).map(e=>({at:medDate(e.created_at),label:e.to_status_label||e.to_status})),responses:(d.responses||[]).map(e=>({at:medDate(e.created_at),files:e.evidence?.length||0}))})
 }
 if(!['orders','reconcile','adjustments','splits','med','refunds'].includes(view))return liveError('INVALID_VIEW',400)
 const {records,partial}=await adminLedger(b,p.get('fresh')==='1')
 const items=[],seen=new Map(),names=new Map()
 const sales=records.filter(r=>!r.cashout)
 for(const {row} of sales)if(row.provider_id)seen.set(row.provider_id,(seen.get(row.provider_id)||0)+1)
 if(view==='med'){
  const byId=new Map(sales.map(r=>[r.row.provider_id,r]))
  for(const d of (await medList(env,'30d')).values()){
   const match=seen.get(d.id)===1?byId.get(d.id):null
   items.push({merchant:match?.merchant,ref:match?.row.reference||d.id,provider:d.id,amount:liveCents(d.amount),at:medDate(d.created_at),state:d.status,responded:d.has_response===true})
  }
 }else for(const {merchant,cashout,row:r} of records){
  if(view==='adjustments'){
   if(cashout&&['manual_deposit','adjustment'].includes(r.kind))items.push({merchant,ref:r.id,amount:r.delta_cents,at:r.created_at,state:r.kind,note:r.reason})
   continue
  }
  if(cashout||view==='splits'&&!r.split?.length||view==='refunds'&&!['refunded','reversed'].includes(r.status))continue
  const sale=publicSale(r),split=splitTotal(r.split)
  const problem=!r.provider_id?'Sem ID da adquirente':seen.get(r.provider_id)>1?'ID duplicado':r.status==='paid'&&sale.fee_cents==null?'Tarifa ausente':r.status==='paid'&&sale.fee_cents+split+sale.commission_cents!==r.amount_cents?'Distribuição divergente':''
  if(view==='reconcile'&&!problem)continue
  items.push({merchant,ref:r.reference||r.id,local:r.id,provider:r.provider_id,external:r.external_id,amount:r.amount_cents,at:r.created_at,paid:r.approved_at,state:problem&&view==='reconcile'?problem:r.status==='pending'&&!isOpenCharge(r)?'expired':r.status,fee:sale.fee_cents,credit:r.status==='paid'?sale.commission_cents:null,split:(r.split||[]).map(s=>({email:s.email||s.username,amount:s.amount_cents}))})
 }
 for(const r of items)if(r.merchant)names.set(r.merchant,null)
 const ids=[...names.keys()]
 for(let n=0;n<ids.length;n+=16)await Promise.all(ids.slice(n,n+16).map(async key=>{
  const a=await readObject(b,'accounts/'+key)
  names.set(key,a?.name||a?.email)
 }))
 for(const r of items)r.name=names.get(r.merchant)||'Sem vínculo confirmado'
 items.sort((a,b)=>String(b.at).localeCompare(String(a.at)))
 return liveJson({items,partial,checked:sales.length})
}

async function insightDirectory(b,env,view){
 const prefix=({networks:'merchant-access/v1/',plugins:'merchant-connectors/v1/',deliveries:'connector-last/',notifications:'push-receipts/',checkouts:'pulse/v1/'+radarDay(Date.now())+'/'})[view]
 const items=[],accounts=new Map()
 let cursor,partial=false
 do{
  const result=await b.list({prefix,cursor,limit:128,include:['customMetadata']})
  for(let i=0;i<result.objects.length;i+=12){
   await Promise.all(result.objects.slice(i,i+12).map(async obj=>{
    const [merchant,sub]=obj.key.slice(prefix.length).split('/')
    if(!/^[a-f0-9]{64}$/.test(merchant))return
    if(!accounts.has(merchant))accounts.set(merchant,readObject(b,'accounts/'+merchant))
    const a=await accounts.get(merchant)
    if(!a)return
    const base={merchant,name:a.name||a.email,kind:view,at:obj.uploaded?new Date(obj.uploaded).toISOString():null}
    if(view==='networks'){
     const logs=await netRows(env,merchant)
     for(const row of logs)items.push({...base,at:new Date(row.at).toISOString(),ref:row.ip,extra:row.place||'Indisponível',state:Date.now()-row.first<86400000?'IP novo':'Conhecido',device:row.device})
    }else if(view==='plugins'){
     const c=await cxConfig(env,merchant)
     for(const [ref,on] of [['UTMify',c.send||c.query],['Xtracky',c.track],['Vega Checkout',c.vega]])items.push({...base,ref,state:on?'Configurado':'Inativo'})
    }else if(view==='checkouts'){
     if(!obj.customMetadata?.pulse){partial=true;return}
     const event=JSON.parse(decodeURIComponent(obj.customMetadata.pulse))
     items.push({...base,at:new Date(event.t).toISOString(),ref:sub.replace(/-[vp]$/,''),state:event.cents?'Venda':'Acesso',amount:event.cents||null,note:event.label})
    }else{
     const row=await readObject(b,obj.key)
     if(!row){partial=true;return}
     if(view==='notifications')items.push({...base,ref:obj.key.includes('/notice-')?'Comunicado geral':'Push de venda',state:row.accepted?'Aceito':row.started?'Sem confirmação':'Falhou'})
     else for(const log of Array.isArray(row)?row:[row])items.push({...base,at:new Date(log.at).toISOString(),ref:({utm:'UTMify',vega:'Vega Checkout',x:'Xtracky'})[sub]||'Conector',state:log.result||'Recebido',note:log.status})
    }
   }))
  }
  cursor=result.truncated?result.cursor:null
  if(result.truncated&&!cursor)partial=true
  if(accounts.size>256||items.length>=1500){partial=partial||!!cursor;break}
 }while(cursor)
 return liveJson({items:items.sort((a,b)=>String(b.at).localeCompare(String(a.at))),partial})
}

// Login alerts are independent of the deduplicated network summary.
// Only edge metadata, never location or forwarded IP supplied by the browser.
function loginRegion(req){
 const cf=req.cf||{}
 const clean=x=>radarText(x).replace(/^(unknown|null|undefined|n[ ]?a)$/i,'')
 const raw=String(cf.country||req.headers.get('CF-IPCountry')||'').toUpperCase()
 const country=/^[A-Z]{2}$/.test(raw)&&raw!=='XX'?raw:''
 const city=clean(cf.city)
 const region=clean(cf.region)||clean(cf.regionCode)
 const brazil=country==='BR'||(!country&&/^BR-/i.test(cf.regionCode||''))
 const point=radarPoint({cf:{country:brazil?'BR':country,city,region:clean(cf.region),regionCode:clean(cf.regionCode),latitude:cf.latitude,longitude:cf.longitude},headers:new Headers()})
 const uf=point.uf||''
 const state=uf?radarNames[uf]:brazil?'':region
 const place=[city,uf?state+' ('+uf+')':state,!uf&&(brazil?'Brasil':country)].filter(Boolean).join(' · ')
 return {city,state,uf,country:uf?'BR':country,place}
}
function accessDetails(req){
 const geo=loginRegion(req)
 const ua=req.headers.get('User-Agent')||''
 const os=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)?'iPad':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'Dispositivo não identificado'
 const browser=/Edg[A-Za-z]*\//.test(ua)?'Edge':/Firefox|FxiOS/.test(ua)?'Firefox':/OPR\//.test(ua)?'Opera':/Chrome|CriOS/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':''
 const ip=req.headers.get('CF-Connecting-IP')||''
 return {device:[os,browser].filter(Boolean).join(' · '),...geo,ip:/^[a-f0-9.:]{3,45}$/i.test(ip)?ip:''}
}
const loginLogKey=id=>'login-alerts/v1/'+id
async function loginHistory(env,id,obj){
 if(obj===undefined)obj=await env.KYC_BUCKET.get(loginLogKey(id))
 if(!obj)return []
 const entries=await cxCrypt(env,'login-alerts/'+id,await obj.json(),true)
 return entries.filter(r=>Date.parse(r.date)>Date.now()-90*86400000)
}
async function saveLoginAlert(env,id,entry){
 const key=loginLogKey(id),b=env.KYC_BUCKET
 for(let attempt=0;attempt<5;attempt++){
  const old=await b.get(key),rows=await loginHistory(env,id,old)
  const body=await cxCrypt(env,'login-alerts/'+id,[entry,...rows].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,25))
  if(await b.put(key,JSON.stringify(body),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}}))return
 }
 throw Error('LOGIN_ALERT_CONFLICT')
}
function loginNetwork(ip){
 const address=canonicalIP(ip)
 if(!address)return ''
 if(address.includes(':')){
  if(!/^[23][a-f0-9]{3}:/.test(address)||address.startsWith('2001:db8:'))return ''
  return address
 }
 const [a,b,c]=address.split('.').map(Number)
 if(!a||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0)||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113)return ''
 return address
}
async function completeLoginRegion(info){
 const fail=reason=>{console.warn('LOGIN_GEO_'+reason);return info}
 const network=loginNetwork(info.ip)
 if(!network)return fail('NO_PUBLIC_NETWORK')
 let next
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),3000)
 try{
  const res=await fetch('https://api.ipquery.io/'+network,{signal:ctrl.signal,redirect:'manual',headers:{Accept:'application/json'}})
  if(!res.ok)return fail('HTTP_'+res.status)
  const data=await res.json()
  if(data?.error)return fail('PROVIDER_ERROR')
  if(!data?.location||data.ip&&canonicalIP(data.ip)!==network)return fail('INVALID_NETWORK')
  const loc=data.location
  const name=String(loc.country||'').toUpperCase()
  const code=String(loc.country_code||loc.cc||(/^BRA[ZS]IL$/.test(name)?'BR':name)).toUpperCase()
  const country=/^[A-Z]{2}$/.test(code)?code:''
  if(!country&&info.country==='BR'&&name)return fail('COUNTRY_CONFLICT')
  next=loginRegion({cf:{country,city:loc.city,region:loc.state||loc.region,regionCode:loc.state_code,latitude:loc.latitude,longitude:loc.longitude},headers:new Headers()})
  if(!next.city&&!next.state)return fail('EMPTY')
 }catch{return fail(ctrl.signal.aborted?'TIMEOUT':'REQUEST_FAILED')}
 finally{clearTimeout(timer)}
 if(info.country&&next.country&&info.country!==next.country)return fail('COUNTRY_CONFLICT')
 if((!next.city||!next.state)&&info.city&&info.state)return info
 return {...info,...next,source:"ip"}
}
async function notifyLogin(request,env,id){
 const date=new Date().toISOString()
 const info=await completeLoginRegion(accessDetails(request))
 const entry={...info,id:'login-'+crypto.randomUUID(),date}
 const tasks=[recordNetwork(request,env,id,'Login',info),saveLoginAlert(env,id,entry)]
 if(env.FUEGO_PUSH_PRIVATE_KEY)tasks.push((async()=>{
  const devices=await registeredPushDevices(env.KYC_BUCKET,id)
  const msg={title:'Novo login na Fuego Pay',body:(info.city||info.state?'Local aproximado: '+info.place:'Cidade e estado indisponíveis'+(info.place?' ('+info.place+')':''))+' • '+info.device,tag:entry.id}
  await Promise.allSettled(devices.filter(d=>d.record.login!==false).map(d=>sendDevicePush(env,env.KYC_BUCKET,d,msg)))
 })())
 if((await Promise.allSettled(tasks)).some(r=>r.status==='rejected'))console.warn('LOGIN_ALERT_INCOMPLETE')
}
const kycDecision=(id,protocol)=>'kyc-decisions/v1/'+id+'/'+protocol
async function verifiedPacket(bucket,id,record){
 if(!record)return null
 const decision=await readObject(bucket,kycDecision(id,record.protocol))
 const approved=decision?.status==='approved'||record.status==='approved'
 return {protocol:record.protocol,files:record.files.filter(f=>slots.includes(f)),submitted_at:record.submitted_at,status:approved?'approved':'received',approved_at:approved?(decision?.at||record.approved_at||null):null}
}
async function packetFile(bucket,id,slot,protocol){
 if(!slots.includes(slot))return liveError('NOT_FOUND',404)
 const obj=await bucket.get('kyc/'+id)
 if(!obj)return liveError('NOT_FOUND',404)
 const record=JSON.parse(obj.customMetadata.record)
 if(protocol!==record.protocol||!record.files.includes(slot))return liveError('NOT_FOUND',404)
 const data=await new Response(obj.body,{headers:{'Content-Type':obj.httpMetadata.contentType}}).formData()
 const file=data.get(slot),type=file&&await detect(file)
 if(!type)return liveError('UNAVAILABLE',422)
 const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}[type]
 return new Response(file,{headers:{'Content-Type':type,'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-Type-Options':'nosniff','Content-Disposition':'attachment; filename="fuego-'+slot+'.'+ext+'"'}})
}
async function reviewPacket(request,bucket,id){
 const obj=await bucket.head('kyc/'+id)
 if(!obj)return liveError('NOT_FOUND',404)
 const record=JSON.parse(obj.customMetadata.record)
 const data=hardenedJSON(await (await bounded(request,1024)).text())
 if(data.protocol!==record.protocol||data.confirmed!==true||!['front','back','selfie'].every(f=>record.files.includes(f)))return liveError('CHECK_PACKET',409)
 const decision={status:'approved',at:new Date().toISOString()}
 const saved=await bucket.put(kycDecision(id,record.protocol),JSON.stringify(decision),{onlyIf:{etagDoesNotMatch:'*'}})
 if(saved)await writeAdminAudit(bucket,'kyc_approved',id+' · '+record.protocol)
 return liveJson(await verifiedPacket(bucket,id,record))
}

const bulletinKey='admin/bulletins/v1'
async function bulletinFeed(bucket,merchant){
 const [general,personal]=await Promise.all([readObject(bucket,bulletinKey),merchant?readObject(bucket,bulletinKey+'/'+merchant):null])
 return [...(general||[]),...(personal||[])].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,40).map(({id,title,body,date})=>({id,title,body,date,type:'announcement'}))
}
async function bulletinAdmin(request,env,merchant=null){
 const bucket=env.KYC_BUCKET
 if(merchant&&!await bucket.head('accounts/'+merchant))return liveError('ACCOUNT_NOT_FOUND',404)
 const storageKey=merchant?bulletinKey+'/'+merchant:bulletinKey
 if(request.method==='GET')return liveJson({items:await readObject(bucket,storageKey)||[],count:merchant?1:await activeAccounts(bucket),push:!!env.FUEGO_PUSH_PRIVATE_KEY})
 if(request.method!=='POST')return liveError('METHOD_NOT_ALLOWED',405)
 const data=hardenedJSON(await (await bounded(request,4096)).text())
 if(!/^[a-f0-9-]{36}$/.test(data.id)||data.confirm!==true)return liveError('INVALID_NOTICE',400)
 const id='notice-'+data.id
 const obj=await bucket.get(storageKey),list=obj?await obj.json():[]
 const save=()=>bucket.put(storageKey,JSON.stringify(list.slice(0,20)),{onlyIf:obj?{etagMatches:obj.etag}:{etagDoesNotMatch:'*'}})
 let row=list.find(x=>x.id===id)
 if(!row){
  if(data.resume||typeof data.title!=='string'||typeof data.body!=='string'||!data.title.trim()||!data.body.trim()||data.title.length>70||data.body.length>320)return liveError('INVALID_NOTICE',400)
  row={id,title:data.title.trim(),body:data.body.trim(),date:new Date().toISOString(),done:!env.FUEGO_PUSH_PRIVATE_KEY,ok:0,failed:0}
  list.unshift(row)
  if(!await save())return liveError('RETRY',409)
  await writeAdminAudit(bucket,merchant?'seller_notice_published':'notice_published',merchant?merchant+' · '+id:id)
  return liveJson(row)
 }
 if(row.done||!data.resume)return liveJson(row)
 const page=await bucket.list({prefix:merchant?'push-devices/'+merchant+'/':'push-devices/',limit:8,cursor:row.cursor})
 const outcomes=await Promise.allSettled(page.objects.map(async({key})=>{
  const [,ownerId,device]=key.split('/')
  if(merchant&&ownerId!==merchant)return 'skip'
  if(!ownerId||!device||await bucket.head('suspended/'+ownerId)||!await bucket.head('accounts/'+ownerId))return 'skip'
  const owner=await bucket.get('push-owners/'+device)
  if(!owner||await owner.text()!==ownerId)return 'skip'
  const record=await readObject(bucket,key)
  if(!record||record.announcements===false)return 'skip'
  const result=await deliverPaidPush(env,bucket,{key,record},{title:row.title,body:row.body,tag:id})
  return result.ok?'ok':'failed'
 }))
 for(const result of outcomes){
  if(result.value==='skip')continue
  if(result.value==='ok')row.ok++
  else row.failed++
 }
 row.done=!page.truncated
 if(!row.done&&(!page.cursor||page.cursor===row.cursor))return liveError('INVALID_CURSOR',503)
 row.cursor=page.cursor
 if(!await save())return liveError('RETRY',409)
 return liveJson(row)
}
