function fuegoDatabaseConnection(env) {
  const target=fuegoSupabaseEndpoint(env,env.FUEGO_SUPABASE_SYNC_URL,'fuego-sync-v2')
  const key=env.FUEGO_SUPABASE_SYNC_KEY
  if(!target||!/^[a-f0-9]{64}$/.test(key??''))return null
  return {target,key}
}

async function mirrorPixRecord(env,merchant,row) {
  const started=Date.now()
  const result=await mirrorPixRecordCore(env,merchant,row)
  if(fuegoDatabaseConnection(env)&&row.status!=='creating')opsObserve(env,'supabase_sync',result?'ok':'error',result?'OK':'UNAVAILABLE',Date.now()-started)
  return result
}
async function mirrorPixRecordCore(env,merchant,row) {
  const connection=fuegoDatabaseConnection(env)
  if(!connection)return false
  if(row.status==='creating')return true
  const fee=row.gateway_fee_cents??row.fee_cents
  const revision=Math.max(Date.parse(row.created_at),row.last_checked??0)
  const payload={
    merchant_ref:merchant,charge_ref:row.id,amount_cents:row.amount_cents,
    fee_cents:Number.isSafeInteger(fee)&&fee>=0&&fee<=row.amount_cents?fee:null,
    status:row.status,revision_ms:revision,created_at:row.created_at,approved_at:row.approved_at??null
  }
  try{
    const response=await fetch(connection.target,{redirect:'error',
      method:'POST',
      headers:{'Content-Type':'application/json','X-Fuego-Sync':connection.key},
      body:JSON.stringify({payload}),
      signal:AbortSignal.timeout(4500)
    })
    if(!response.ok)console.warn(JSON.stringify({event:'fuego_supabase_sync_failed',status:response.status}))
    return response.ok
  }catch{
    console.warn(JSON.stringify({event:'fuego_supabase_sync_failed',status:'transport'}))
    return false
  }
}
async function fuegoDatabaseHealth(env) {
  const connection=fuegoDatabaseConnection(env)
  if(!connection)return {status:'not_configured'}
  try{
    const response=await fetch(connection.target,{redirect:'error',headers:{'X-Fuego-Sync':connection.key},signal:AbortSignal.timeout(4500)})
    if(!response.ok)return {status:'unavailable',http_status:response.status}
    const data=await response.json()
    return data.database==='online'?{status:'online',count:data.count,latest:data.latest}:{status:'unavailable'}
  }catch{return {status:'unavailable'}}
}


async function syncPixHistory(env) {
  const bucket=env.KYC_BUCKET
  const key='admin/supabase-pix-sync-progress-v2'
  if(!bucket||!fuegoDatabaseConnection(env))return {status:'not_configured'}
  const saved=await bucket.get(key)
  let progress=saved?await saved.json():{cursor:null,copied:0}
  if(progress.complete&&Date.now()-(progress.completed_at??0)<3600000)return {status:'complete',copied:progress.copied}
  if(progress.complete)progress={cursor:null,copied:0}
  const listing=await bucket.list({prefix:'pix-orders/',limit:8,cursor:progress.cursor??undefined})
  let copied=0
  for(const item of listing.objects){
    const entry=await bucket.get(item.key)
    if(!entry)continue
    const row=await entry.json()
    if(row.status==='creating')continue
    const merchant=item.key.split('/')[1]
    if(!await mirrorPixRecord(env,merchant,row))return {status:'pending',copied:progress.copied}
    copied++
  }
  const next={cursor:listing.truncated?listing.cursor:null,complete:!listing.truncated,copied:progress.copied+copied,completed_at:listing.truncated?null:Date.now()}
  const result=await bucket.put(key,JSON.stringify(next),{onlyIf:saved?{etagMatches:saved.etag}:{etagDoesNotMatch:'*'}})
  if(!result)return {status:'pending',copied:progress.copied}
  return {status:next.complete?'complete':'pending',copied:next.copied}
}

async function merchantPanelStore(env,id,record){
 const key=env.FUEGO_MIGRATION_KEY
 const target=fuegoMigrationTarget(env)
 if(!/^[a-f0-9]{64}$/.test(id)||!target)return null
 const response=await fetch(target.replace(/fuego-stage$/,'fuego-merchant-panel'),{redirect:'error',
  method:'POST',headers:{'Content-Type':'application/json','X-Fuego-Migration':key},
  body:JSON.stringify(record?{p_id:id,p_ms:record.generated_at,p_data:record.data}:{p_id:id}),
  signal:AbortSignal.timeout(record?5500:1200)
 })
 if(!response.ok)throw Error('PANEL_STORE_'+response.status)
 const value=await response.json()
 if(record)return value===true
 return value?.data?.account_id===id&&Number.isSafeInteger(value.generated_at)&&value.generated_at<=Date.now()&&Array.isArray(value.data.sales)?value:null
}

// Warm merchant summaries without calling payment, notification or reconciliation APIs.
async function seedMerchantPanels(env){
 const bucket=env.KYC_BUCKET
 const key='migration-control/merchant-panels-v1'
 const checkpoint=await bucket.get(key)
 const state=checkpoint?await checkpoint.json():{}
 if(state.done||state.until>Date.now())return
 const lease=await bucket.put(key,JSON.stringify({...state,until:Date.now()+35000}),{onlyIf:checkpoint?{etagMatches:checkpoint.etag}:{etagDoesNotMatch:'*'}})
 if(!lease)return
 const page=await bucket.list({prefix:'accounts/',limit:2,cursor:state.cursor})
 const results=await Promise.allSettled(page.objects.map(async account=>{
  const id=account.key.slice(9)
  if(!/^[0-9a-f]{64}$/.test(id))throw Error('INVALID_ACCOUNT')
  const generated_at=Date.now()
  const data=await buildLiveSales(env,{id},null)
  if(!await merchantPanelStore(env,id,{generated_at,data}))throw Error('PANEL_WRITE')
 }))
 const failed=results.filter(row=>row.status==='rejected').length
 if(failed){console.warn('fuego_panel_seed_retry',failed);return}
 const count=(state.count??0)+results.length
 await bucket.put(key,JSON.stringify({count,cursor:page.cursor,done:!page.truncated}),{onlyIf:{etagMatches:lease.etag}})
 console.log('fuego_panel_seed',count,!page.truncated)
}

// Independently deployed, read-only endpoint. It cannot authorize wallet operations.
async function fuegoJournalHealth(env){
  const conn=fuegoDatabaseConnection(env)
  if(!conn)return null
  const response=await fetch(conn.target.replace(/fuego-sync-v2$/,'fuego-journal-status'),{redirect:'error',
    headers:{'X-Fuego-Sync':conn.key},signal:AbortSignal.timeout(2200)
  })
  if(!response.ok)return null
  const data=await response.json()
  const fields=['mirrored_paid','journal_count','missing','mismatched']
  if(!fields.every(key=>Number.isSafeInteger(data[key])&&data[key]>=0)||typeof data.balanced!=='boolean')return null
  return Object.fromEntries([...fields,'balanced'].map(key=>[key,data[key]]))
}

// Read-only finance mirror. Never use this endpoint to authorize payments.
const shadowFinanceFields=['gross','fee','commission','sent','received','adjustments','reserved','withdrawn','withdrawal_fee','paid','open_withdrawals','confirmed_withdrawals','balance']
async function fuegoFinanceShadow(env){
  const started=Date.now()
  try{
    const result=await fuegoFinanceShadowCore(env)
    if(fuegoDatabaseConnection(env))opsObserve(env,'supabase_read',result?'ok':'error',result?'OK':'UNAVAILABLE',Date.now()-started)
    return result
  }catch(error){
    if(fuegoDatabaseConnection(env))opsObserve(env,'supabase_read','error','TRANSPORT',Date.now()-started)
    throw error
  }
}
async function fuegoFinanceShadowCore(env){
  const conn=fuegoDatabaseConnection(env)
  if(!conn)return null
  const response=await fetch(conn.target.replace(/fuego-sync-v2$/,'fuego-finance-shadow'),{redirect:'error',
    headers:{'X-Fuego-Sync':conn.key},signal:AbortSignal.timeout(4500)
  })
  if(!response.ok)return null
  const data=await response.json()
  const counts=['objects','invalid_objects','invalid_orders','invalid_wallet_rows','paid','split_count']
  if(!counts.every(key=>Number.isSafeInteger(data[key])&&data[key]>=0)||!Number.isFinite(Date.parse(data.checked_at))||!Array.isArray(data.rows)||data.rows.length>20000)return null
  const seen=new Set()
  for(const row of data.rows){
    if(!/^[a-f0-9]{64}$/.test(row.merchant)||seen.has(row.merchant)||!shadowFinanceFields.every(key=>Number.isSafeInteger(row[key])&&(['adjustments','balance'].includes(key)||row[key]>=0)))return null
    seen.add(row.merchant)
  }
  return data
}
