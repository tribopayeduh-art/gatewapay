import { current, adminCurrent, bounded, readObject, reserveAttempt } from './onboarding.mjs'

const supportCategories = ['pagamentos', 'saques', 'integracao', 'conta', 'outro']
const supportStatuses = ['open', 'in_progress', 'waiting_customer', 'resolved']
const supportPriorities = ['normal', 'high', 'urgent']
const supportId = /^[0-9]{13}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const supportOperation = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const supportJson = (data, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'no-store'}})
const supportError = (error, status) => supportJson({error}, status)
const supportRoot = 'support-tickets/'

function supportSummary(ticket){
  const {id, owner, subject, category, status, priority, created_at, updated_at, last_public_at} = ticket
  return {id, owner, subject, category, status, priority, created_at, updated_at, last_public_at}
}

function supportView(ticket, admin){
  if(admin)return ticket
  const entries=ticket.entries.filter(entry=>!entry.internal).map(({id,actor,text,created_at})=>({id,actor,text,created_at}))
  return {...supportSummary(ticket),updated_at:ticket.last_public_at,entries}
}

async function listSupportTickets(bucket, owner, query){
  const admin=!owner
  const status=query.get('status')||'all'
  const priority=query.get('priority')||'all'
  const cursor=query.get('cursor')||undefined
  if((status!=='all'&&!supportStatuses.includes(status))||(priority!=='all'&&!supportPriorities.includes(priority))||cursor?.length>2048){
    return supportError('INVALID_FILTERS',400)
  }
  const page=await bucket.list({prefix:supportRoot+(owner?owner+'/':''),cursor,limit:24})
  const raw=await Promise.all(page.objects.map(({key})=>readObject(bucket,key)))
  const tickets=raw.filter(Boolean)
  const counts=Object.fromEntries(supportStatuses.map(value=>[value,tickets.filter(ticket=>ticket.status===value).length]))
  const filtered=tickets.filter(ticket=>(status==='all'||ticket.status===status)&&(priority==='all'||ticket.priority===priority))
    .sort((a,b)=>b.last_public_at.localeCompare(a.last_public_at))
  const owners=new Map(admin?await Promise.all([...new Set(filtered.map(ticket=>ticket.owner))].map(async id=>{
    const account=await readObject(bucket,'accounts/'+id)
    return [id,account?.name??null]
  })):[])
  return supportJson({tickets:filtered.map(ticket=>({...supportSummary(ticket),...(admin?{merchant_name:owners.get(ticket.owner)}:{updated_at:ticket.last_public_at})})),
    counts,next_cursor:page.truncated?page.cursor:null})
}

async function createSupportTicket(bucket,owner,data){
  const subject=typeof data?.subject==='string'?data.subject.trim():''
  const message=typeof data?.message==='string'?data.message.trim():''
  const {id,category}=data??{}
  if(!supportId.test(id??'')||subject.length<3||subject.length>100||!message||message.length>3000||!supportCategories.includes(category)){
    return supportError('INVALID_TICKET',400)
  }
  const key=supportRoot+owner+'/'+id
  if(!await bucket.head(key)&&!await reserveAttempt(bucket,'support-create|'+owner))return supportError('SUPPORT_RATE_LIMIT',429)
  const now=new Date().toISOString()
  const ticket={id,owner,subject,category,status:'open',priority:'normal',created_at:now,updated_at:now,last_public_at:now,
    entries:[{id:crypto.randomUUID(),actor:'merchant',text:message,created_at:now}]}
  if(await bucket.put(key,JSON.stringify(ticket),{onlyIf:{etagDoesNotMatch:'*'}}))return supportJson(supportView(ticket,false),201)
  const existing=await readObject(bucket,key)
  return existing?.subject===subject&&existing.category===category&&existing.entries[0].text===message
    ?supportJson(supportView(existing,false)):supportError('TICKET_CONFLICT',409)
}

async function updateSupportTicket(bucket,key,data,admin){
  const {operation_id,action}=data??{}
  const text=typeof data?.message==='string'?data.message.trim():''
  if(!supportOperation.test(operation_id??'')||!['reply','note','manage'].includes(action)||(!admin&&action!=='reply')){
    return supportError('INVALID_TICKET_ACTION',400)
  }
  if(action==='manage'&&(!supportStatuses.includes(data.status)||!supportPriorities.includes(data.priority)))return supportError('INVALID_TICKET_ACTION',400)
  if(action!=='manage'&&(!text||text.length>3000))return supportError('INVALID_TICKET_ACTION',400)
  for(let attempt=0;attempt<4;attempt++){
    const object=await bucket.get(key)
    if(!object)return supportError('TICKET_NOT_FOUND',404)
    const ticket=await object.json()
    const previous=ticket.entries.find(entry=>entry.id===operation_id)
    if(previous){
      const same=previous.actor===(admin?'support':'merchant')&&previous.action===action&&
        (action==='manage'?previous.status===data.status&&previous.priority===data.priority:previous.text===text)
      return same?supportJson(supportView(ticket,admin)):supportError('TICKET_CONFLICT',409)
    }
    if(!admin&&ticket.status==='resolved')return supportError('TICKET_RESOLVED',409)
    if(ticket.entries.length>=200)return supportError('TICKET_THREAD_LIMIT',409)
    const now=new Date().toISOString()
    const entry={id:operation_id,actor:admin?'support':'merchant',action,text,created_at:now,internal:action!=='reply'}
    if(action==='manage'){
      entry.status=data.status
      entry.priority=data.priority
      ticket.status=data.status
      ticket.priority=data.priority
      ticket.last_public_at=now
    }else if(action==='reply'){
      if(!admin)ticket.status='open'
      else if(ticket.status!=='resolved')ticket.status='waiting_customer'
      ticket.last_public_at=now
    }
    ticket.updated_at=now
    ticket.entries.push(entry)
    if(await bucket.put(key,JSON.stringify(ticket),{onlyIf:{etagMatches:object.etag}}))return supportJson(supportView(ticket,admin))
  }
  return supportError('RETRY_TICKET_ACTION',409)
}

export async function ticketRoutes(request,env,path){
  const bucket=env.KYC_BUCKET
  if(!bucket)return supportError('SUPPORT_UNAVAILABLE',503)
  const admin=path.startsWith('/api/admin/')
  const base=admin?'/api/admin/tickets':'/api/merchant/tickets'
  const url=new URL(request.url)
  if(request.method==='POST'){
    if(request.headers.get('Origin')!==url.origin)return supportError('ORIGIN_NOT_ALLOWED',403)
    if(!request.headers.get('content-type')?.startsWith('application/json'))return supportError('INVALID_REQUEST',415)
  }
  try{
    const session=admin?await adminCurrent(request,bucket,env):await current(request,bucket)
    if(!session||session.bootstrap)return supportError('NOT_SIGNED_IN',401)
    const expected=request.headers.get('X-Fuego-Account')
    if(!admin&&expected&&expected!==session.id)return supportError('ACCOUNT_CHANGED',409)
    if(path===base){
      if(request.method==='GET')return await listSupportTickets(bucket,admin?null:session.id,url.searchParams)
      if(request.method==='POST'&&!admin)return await createSupportTicket(bucket,session.id,hardenedJSON(await (await bounded(request,8192)).text()))
      return supportError('METHOD_NOT_ALLOWED',405)
    }
    const parts=path.slice(base.length+1).split('/')
    const [owner,id]=admin?parts:[session.id,parts[0]]
    if(parts.length!==(admin?2:1)||!supportId.test(id??'')||!/^[a-f0-9]{64}$/.test(owner??''))return supportError('TICKET_NOT_FOUND',404)
    const key=supportRoot+owner+'/'+id
    if(request.method==='GET'){
      const ticket=await readObject(bucket,key)
      return ticket?supportJson(supportView(ticket,admin)):supportError('TICKET_NOT_FOUND',404)
    }
    if(request.method==='POST')return await updateSupportTicket(bucket,key,hardenedJSON(await (await bounded(request,8192)).text()),admin)
    return supportError('METHOD_NOT_ALLOWED',405)
  }catch(error){
    if(error instanceof SyntaxError||error instanceof RangeError)return supportError('INVALID_REQUEST',400)
    return supportError('SUPPORT_UNAVAILABLE',503)
  }
}

export async function managerChat(request,env,path,context){
 const staff=path==='/api/admin/chat',bucket=env.KYC_BUCKET
 if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||!request.headers.get('Content-Type')?.startsWith('application/json'))return supportError('FORBIDDEN',403)
 try{
  const user=staff?await adminCurrent(request,bucket,env):await current(request,bucket)
  if(!user||user.bootstrap)return supportError('NOT_SIGNED_IN',401)
  const d=hardenedJSON(await (await bounded(request,1420000)).text())
  const {op,seq=0}=d,owner=staff?d.owner:user.id
  if(!staff&&d.owner!==owner)return supportError('ACCOUNT_CHANGED',409)
  if(!['view','older','type','badge','file','send',...(staff?['list','config']:[])].includes(op)||!Number.isSafeInteger(seq)||seq<0||op!=='list'&&!/^[a-f0-9]{64}$/.test(owner||''))return supportError('INVALID',400)
  const p={staff,owner,op,seq}
  if(op==='config'){
   if(typeof d.manager!=='string'||!d.manager.trim()||d.manager.length>60||typeof d.phone!=='string'||d.phone&&!/^[1-9]\d{9,14}$/.test(d.phone))return supportError('INVALID',400)
   p.manager=d.manager.trim()
   p.phone=d.phone
  }
  if(op==='send'){
   if(!supportOperation.test(d.nonce)||typeof d.body!=='string'||d.body.length>2000||!d.body.trim()&&!d.file)return supportError('INVALID',400)
   p.nonce=d.nonce
   p.body=d.body.trim()
   if(d.file){
    if(typeof d.file!=='string'||d.file.length>1400000||!/^data:image\/(png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)[a-zA-Z0-9+/]*={0,2}$/.test(d.file))return supportError('INVALID_FILE',400)
    p.file=d.file
   }
  }
  if(['type','send','config'].includes(op)||staff&&op==='view'){
   const account=await readObject(bucket,'accounts/'+owner)
   if(!account)return supportError('NOT_FOUND',404)
   p.merchant=account.name
  }
  const conn=fuegoDatabaseConnection(env)
  if(!conn)throw Error()
  const r=await fetch(conn.target.replace('fuego-sync-v2','fuego-chat'),{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Fuego-Sync':conn.key},body:JSON.stringify(p),signal:AbortSignal.timeout(12000)})
  if(!r.ok)throw Error()
  const out=await r.json()
  if(out.limited)return supportError('LIMIT',429)
  if(staff&&out.added&&context?.waitUntil)context.waitUntil(registeredPushDevices(bucket,owner).then(devices=>Promise.allSettled(devices.map(device=>sendDevicePush(env,bucket,device,{title:'Fuego Pay',body:'Sua gerência enviou uma mensagem.',tag:'chat-'+out.added})))).catch(()=>{}))
  return supportJson(out)
 }catch(e){return supportError('CHAT_UNAVAILABLE',e instanceof RangeError?413:503)}
}
