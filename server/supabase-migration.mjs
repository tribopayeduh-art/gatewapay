// The approved project ref is explicit and independent of the function URLs.
 // Reject the original Safirion database even if the runtime is misconfigured.
 const FUEGO_BLOCKED_SUPABASE_PROJECT = 'humusyinebbvevrzafxm'
 function fuegoSupabaseEndpoint(env,target,endpoint){
   const ref=env.FUEGO_SUPABASE_PROJECT_REF
   return typeof ref==='string'&&/^[a-z0-9]{20}$/.test(ref)&&
     ref!==FUEGO_BLOCKED_SUPABASE_PROJECT&&
     target==='https://'+ref+'.supabase.co/functions/v1/'+endpoint
     ?target:null
 }
 function fuegoMigrationTarget(env){
   return /^[a-f0-9]{64}$/.test(env.FUEGO_MIGRATION_KEY??'')?
     fuegoSupabaseEndpoint(env,env.FUEGO_MIGRATION_URL,'fuego-stage'):null
 }

const migrationReply = (data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const migrationHash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('')
const migrationBase64=bytes=>{
  let raw=''
  for(let offset=0;offset<bytes.length;offset+=8192)raw+=String.fromCharCode(...bytes.subarray(offset,offset+8192))
  return btoa(raw)
}

async function stageGatewayPage(request,env,record=null){
  const secret=env.FUEGO_MIGRATION_KEY
  const token=request.headers.get('X-Fuego-Migration')??''
  if(!/^[a-f0-9]{64}$/.test(secret??'')||!/^[a-f0-9]{64}$/.test(token))return migrationReply({error:'NOT_FOUND'},404)
  let mismatch=0
  for(let i=0;i<64;i++)mismatch|=secret.charCodeAt(i)^token.charCodeAt(i)
  if(mismatch)return migrationReply({error:'NOT_FOUND'},404)
  if(request.method!=='POST')return migrationReply({error:'METHOD_NOT_ALLOWED'},405)
  const target=fuegoMigrationTarget(env)
  if(!target||!env.KYC_BUCKET){
    return migrationReply({error:'MIGRATION_NOT_CONFIGURED'},503)
  }
  const url=new URL(request.url)
  const cursor=url.searchParams.get('cursor')||undefined
  const limit=Number(url.searchParams.get('limit')??16)
  if(!Number.isInteger(limit)||limit<1||limit>256||cursor?.length>4096)return migrationReply({error:'INVALID_PAGE'},400)
  async function send(kind,data){
    const response=await fetch(target,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',
      'X-Fuego-Migration':secret,'X-Fuego-Stage':kind},body:JSON.stringify(data),signal:AbortSignal.timeout(14000)})
    if(!response.ok)throw Error('STAGING_'+response.status)
    return kind==='check'?response.json():null
  }
  try{
    const supplied=record?(Array.isArray(record)?record:[record]):null
    const page=supplied?{objects:supplied,truncated:false}:await env.KYC_BUCKET.list({cursor,limit})
    let copied=0,bytes=0,changed=0,matched=0
    let objects=supplied??page.objects.filter(item=>! /^(migration-control|panel-snapshots|panel-finance-index)\//.test(item.key))
    if(url.searchParams.get('verify')==='1'){
      const missing=new Set(await send('check',{p_items:objects.map(item=>({
        key:item.key,etag:item.etag,uploaded:item.uploaded.getTime(),size:item.size
      }))}))
      objects=objects.filter(item=>missing.has(item.key))
      matched=page.objects.filter(item=>! /^(migration-control|panel-snapshots|panel-finance-index)\//.test(item.key)).length-objects.length
    }
    const chunkSize=262144
    let batch=[],batchBytes=0
    async function flush(){
      if(!batch.length)return
      await send('batch',{p_items:batch})
      copied+=batch.length
      bytes+=batch.reduce((size,item)=>size+item.p_size,0)
      batch=[];batchBytes=0
    }
    for(let offset=0;offset<objects.length;offset+=8){
      const entries=supplied?objects.slice(offset,offset+8):await Promise.all(objects.slice(offset,offset+8).map(meta=>env.KYC_BUCKET.get(meta.key)))
      for(const [index,item] of entries.entries()){
        if(!item||item.etag!==objects[offset+index].etag){changed++;continue}
        const body=new Uint8Array(await item.arrayBuffer())
        const identity={p_key:item.key,p_etag:item.etag}
        const record={...identity,p_uploaded:item.uploaded.getTime(),p_size:body.length,
          p_sha:await migrationHash(body),p_custom:item.customMetadata??{},p_http:item.httpMetadata??{}}
        if(body.length<=chunkSize){
          record.p_body=migrationBase64(body)
          const size=new TextEncoder().encode(JSON.stringify(record)).length
          if(batch.length===256||batchBytes+size>786432)await flush()
          batch.push(record);batchBytes+=size
          continue
        }
        for(let start=0;start<body.length;start+=chunkSize){
          const chunk=body.subarray(start,start+chunkSize)
          await send('part',{...identity,p_part:start/chunkSize,p_body:migrationBase64(chunk),p_sha:await migrationHash(chunk)})
        }
        await send('seal',record)
        copied++;bytes+=body.length
      }
    }
    await flush()
    return migrationReply({copied,bytes,changed,matched,cursor:page.truncated?page.cursor:null})
  }catch(error){
    return migrationReply({error:/^STAGING_\d+$/.test(error.message)?error.message:'STAGING_UNAVAILABLE'},502)
  }
}

// Resumable online copy. A conditional lease keeps concurrent workers on one page.
async function advanceFuegoCopy(env){
 const bucket=env.KYC_BUCKET, key='migration-control/online-v2'
 if(!bucket||!fuegoMigrationTarget(env))return
 const prior=await bucket.get(key)
 const state=prior?await prior.json():{page:0,pass:1,copied:0,matched:0}
 if(state.done||state.until>Date.now())return
 let lease=await bucket.put(key,JSON.stringify({...state,until:Date.now()+42000}),{onlyIf:prior?{etagMatches:prior.etag}:{etagDoesNotMatch:'*'}})
 if(!lease)return
 const start=Date.now()
 while(Date.now()-start<14500){
  const url=new URL('https://internal.invalid/api/internal/supabase-migration?verify=1&limit='+ (state.pass===2?256:64))
  if(state.cursor)url.searchParams.set('cursor',state.cursor)
  const result=await stageGatewayPage(new Request(url,{method:'POST',headers:{'X-Fuego-Migration':env.FUEGO_MIGRATION_KEY}}),env)
  const data=await result.json()
  if(!result.ok){console.error('fuego_copy',data.error);return}
  state.page++
  state.copied+=data.copied
  state.matched+=data.matched
  state.cursor=data.cursor
  if(!state.cursor){
   if(state.pass===2)state.done=true
   else state.pass++
  }
  console.log('fuego_copy',state.page,state.pass,state.copied,state.matched,!!state.done)
  lease=await bucket.put(key,JSON.stringify({...state,until:Date.now()+42000}),{onlyIf:{etagMatches:lease.etag}})
  if(!lease||state.done)return
 }
 await bucket.put(key,JSON.stringify({...state,until:0}),{onlyIf:{etagMatches:lease.etag}})
}

// Persistent retry markers cover failed backup/mirror work only. Monetary
// mutations never depend on them. They contain storage references, not bodies.
const mirrorRetryPrefix='migration-control/mirror-retry/v1/'
const mirrorEligible=key=>/^(accounts|kyc|pix-orders|pix-references|pix-withdrawals|internal-transfer-code|internal-transfer-owner|internal-transfer-incoming|merchant-pix-keys|split-incoming|admin|support-tickets|push-devices|push-owners|push-goals|push-receipts|push-outbox|pix-api-keys|api-keys|suspended|sessions|merchant-policy)\//.test(key)
function mirrorRequest(env){
 return new Request('https://internal.invalid/api/internal/supabase-migration',{method:'POST',headers:{'X-Fuego-Migration':env.FUEGO_MIGRATION_KEY}})
}
async function storeMirrorRetry(bucket,refs){
 if(!refs.length)return
 const data={refs:refs.map(([key,etag])=>({key,etag})),attempts:0,next_attempt:Date.now(),lease_until:0}
 await bucket.put(mirrorRetryPrefix+crypto.randomUUID(),JSON.stringify(data))
}
// Bounded retry on existing maintenance requests. Leases prevent two isolates
// from draining one marker simultaneously. Never delete source records.
async function advanceFuegoMirrorRetries(env){
 const bucket=env.KYC_BUCKET
 if(!bucket||!fuegoMigrationTarget(env))return
 let cursor,processed=0
 for(let pg=0;pg<2&&processed<4;pg++){
  const listing=await bucket.list({prefix:mirrorRetryPrefix,limit:16,cursor})
  for(const item of listing.objects){
   if(processed>=4)break
   const prior=await bucket.get(item.key)
   if(!prior)continue
   const state=await prior.json()
   if(!Array.isArray(state.refs)||state.refs.length<1||state.refs.length>16||
      state.refs.some(r=>typeof r?.key!=='string'||!mirrorEligible(r.key))||
      !Number.isSafeInteger(state.attempts)||!Number.isFinite(state.next_attempt)||!Number.isFinite(state.lease_until))continue
   if(state.done===true){await bucket.delete(item.key).catch(()=>{});continue}
   if(state.next_attempt>Date.now()||state.lease_until>Date.now())continue
   const claim=await bucket.put(item.key,JSON.stringify({...state,lease_until:Date.now()+90000}),{onlyIf:{etagMatches:prior.etag}})
   if(!claim)continue
   processed++
   try{
    const records=(await Promise.all(state.refs.map(ref=>bucket.get(ref.key)))).filter(Boolean)
    if(records.length){
     // Mirror the current authoritative version, including newer versions.
     const reply=await stageGatewayPage(mirrorRequest(env),env,records)
     if(!reply.ok)throw Error('MIRROR_RETRY_FAILED')
    }
    // A stale lease holder must never remove a newer retry claim.
    const done=await bucket.put(item.key,JSON.stringify({...state,done:true,lease_until:Number.MAX_SAFE_INTEGER}),{onlyIf:{etagMatches:claim.etag}})
    if(done)await bucket.delete(item.key)
   }catch{
    const attempts=state.attempts+1
    await bucket.put(item.key,JSON.stringify({...state,attempts,lease_until:0,next_attempt:Date.now()+Math.min(3600000,15000*2**Math.min(attempts,8))}),{onlyIf:{etagMatches:claim.etag}}).catch(()=>{})
   }
  }
  if(!listing.truncated||!listing.cursor)break
  cursor=listing.cursor
 }
}
function mirrorGatewayWrites(env,context){
 const bucket=env.KYC_BUCKET
 // Coalesce only mirrors of the SAME key/version inside this request, with
 // small bounded batches. The authoritative write always happens first.
 let queued=new Map(),scheduled=false
 function enqueueMirror(key,etag){
  queued.set(key,etag)
  if(scheduled)return
  scheduled=true
  const drain=async()=>{
   try{
    await new Promise(resolve=>setTimeout(resolve,12))
    while(queued.size){
     const work=queued;queued=new Map()
     const keys=[...work]
     for(let start=0;start<keys.length;start+=16){
      const group=keys.slice(start,start+16)
      try{
       const records=(await Promise.all(group.map(async([key,etag])=>{
        const obj=await bucket.get(key)
        return obj?.etag===etag?obj:null
       }))).filter(Boolean)
       if(!records.length)continue
       const result=await stageGatewayPage(mirrorRequest(env),env,records)
       if(!result.ok)throw Error('MIRROR_FAILED')
      }catch{
       console.warn('fuego_online_mirror_pending')
       // Keep a durable pointer for another maintenance request to retry.
       await storeMirrorRetry(bucket,group).catch(()=>console.warn('fuego_retry_marker_pending'))
      }
     }
    }
   }finally{scheduled=false}
  }
  try{context.waitUntil(drain().catch(()=>console.warn('fuego_online_mirror_pending')))}catch{}
 }
 const mirrored={
  cacheIdentity:bucket,
  get:(...args)=>bucket.get(...args),head:(...args)=>bucket.head(...args),
  list:(...args)=>bucket.list(...args),
  async delete(...args){
   const result=await bucket.delete(...args)
   const keys=[args[0]].flat()
   for(const key of keys)signalAdminChange(bucket,context,key)
   // Only revocations affect this recovery inventory.
   try{if(fuegoMigrationTarget(env)&&keys.some(key=>/^(admin\/sessions|sessions|suspended|api-keys|pix-api-keys|push-devices|push-outbox)\//.test(key)))context.waitUntil(refreshRevocableInventory(env).catch(()=>console.warn('inventory_pending')))}catch{}
   return result
  },
  async put(key,value,options){
   const saved=await bucket.put(key,value,options)
   if(saved)signalAdminChange(bucket,context,key,value)
   if(!saved||!fuegoMigrationTarget(env)||!mirrorEligible(key))return saved
   enqueueMirror(key,saved.etag)
   return saved
  }
 }
 return Object.create(env,{KYC_BUCKET:{value:mirrored},cacheIdentity:{value:env},opsContext:{value:context}})
}

async function refreshRevocableInventory(env,once=false){
 const bucket=env.KYC_BUCKET
 if(!bucket||!fuegoMigrationTarget(env))return
 const key='migration-control/revocable-v1'
 if(once&&await bucket.head(key+'/verified'))return
 const anchor=await bucket.put(key+'/start',crypto.randomUUID())
 const inventory={}
 const roots=['admin/sessions/','sessions/','suspended/','api-keys/','pix-api-keys/','push-devices/','push-outbox/']
 await Promise.all(roots.map(async prefix=>{
  let cursor
  do{
   const page=await bucket.list({prefix,limit:500,cursor})
   for(const item of page.objects)inventory[item.key]=item.etag
   cursor=page.truncated?page.cursor:undefined
  }while(cursor)
 }))
 const bytes=new TextEncoder().encode(JSON.stringify({roots,inventory}))
 const record={key,uploaded:anchor.uploaded,etag:await migrationHash(bytes),arrayBuffer:async()=>bytes.buffer}
 const request=new Request('https://internal.invalid/api/internal/supabase-migration',{method:'POST',headers:{'X-Fuego-Migration':env.FUEGO_MIGRATION_KEY}})
 const response=await stageGatewayPage(request,env,record)
 if(!response.ok||(await response.json()).copied!==1)throw Error('INVENTORY_FAILED')
 if(once)await bucket.put(key+'/verified','1')
}

// Single opaque revision per topic. No merchant identifiers or amounts in the stream.
function signalAdminChange(bucket,context,key,value){
 const [root,merchant]=key.split('/')
 let topic, row
 if(root==='pix-orders'){
  try{
   row=JSON.parse(value)
   if(row.status==='creating'||row.status==='pending'&&row.last_checked)return
  }catch{return}
  topic='pix'
 }else if(root==='pix-withdrawals')topic='wallet'
 else if(root==='support-tickets')topic='support'
 else if(key.startsWith('admin/payment-routes/'))topic='merchant'
 else if(key.startsWith('admin/audit/'))topic='audit'
 else if(['accounts','kyc','suspended','merchant-pix-keys','pix-api-keys','api-keys'].includes(root))topic='merchant'
 if(!topic)return
 // This contains only read-only admin display results. A write invalidates
 // the isolate's view immediately; sensitive decisions never use this cache.
 if(['pix','wallet'].includes(topic)&&typeof adminLedgerCache!=='undefined')adminLedgerCache.delete(bucket)
 const affected=new Set()
 if(['pix-orders','pix-withdrawals'].includes(root)&&/^[a-f0-9]{64}$/.test(merchant??''))affected.add(merchant)
 if(root==='pix-orders'&&row?.status==='paid')for(const recipient of row.split??[]){
  if(/^[a-f0-9]{64}$/.test(recipient.recipient??''))affected.add(recipient.recipient)
 }
 // Opaque signals only; financial writes and balance authorization are unchanged.
 try{context.waitUntil(Promise.allSettled([
  bucket.put('admin-revisions/'+topic,crypto.randomUUID()),
  ...[...affected].map(id=>bucket.put('merchant-revisions/'+id,crypto.randomUUID()))
 ]))}catch{}
}
