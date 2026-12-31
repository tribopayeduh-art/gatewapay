import { opsCategory, opsObserve, pixupIncidentDetail } from './ops-monitor.mjs'
import { getPixupCredentials, PixupCredentialConfigurationError } from './pixup-credentials.mjs'
const ORIGIN = 'https://api.pixupbr.com'
const tokenCache = new WeakMap()

const providerIdentifier=(value,pattern)=>typeof value==='string'&&pattern.test(value)?value:null

export class ProviderError extends Error {
  constructor(response,payload,stage) {
    super('Pixup indisponível ou operação recusada.')
    this.status=response.status
    this.stage=stage
    this.code=providerIdentifier(payload?.error?.code,/^[A-Z][A-Z0-9_]{0,79}$/)
    this.requestId=providerIdentifier(payload?.request_id??payload?.meta?.request_id??response.headers.get('x-request-id')??response.headers.get('cf-ray'),/^[a-zA-Z0-9_-]{1,96}$/)
  }
}

class PixupTransportError extends Error {
  constructor(stage,code){
    super('Não foi recebida uma resposta HTTP da Pixup.')
    this.stage=stage
    this.code=code
  }
}

async function fetchPixup(request,url,options,stage,delay=15000){
  const controller=new AbortController()
  const deadline=setTimeout(()=>controller.abort(),delay)
  try{
    const response=await request(url,{...options,signal:controller.signal})
    const payload=await response.json().catch(error=>{
      if(controller.signal.aborted)throw error
      return null
    })
    return {response,payload}
  }catch{
    throw new PixupTransportError(stage,controller.signal.aborted?'TRANSPORT_TIMEOUT':'TRANSPORT_FAILURE')
  }finally{clearTimeout(deadline)}
}

export function providerDiagnostic(failure){
  if(failure instanceof PixupTransportError)return {provider_status:null,provider_stage:failure.stage,provider_code:failure.code}
  if(failure instanceof PixupCredentialConfigurationError)return {provider_status:null,provider_stage:'oauth',provider_code:failure.code}
  if(!(failure instanceof ProviderError))return {provider_status:null,provider_code:'ADAPTER_FAILURE'}
  return {provider_status:failure.status,provider_stage:failure.stage,provider_code:failure.code,request_id:failure.requestId}
}

async function token(env, request) {
  const credentials=await getPixupCredentials(env)
  if(!credentials)throw new PixupTransportError('oauth','INVALID_ENV_BINDING')
  const current=tokenCache.get(env.cacheIdentity??env)
  const cached=current?.version===credentials.version?current:null
  if (cached && cached.expires > Date.now()) return cached.token
  if(cached?.pending)return cached.pending
  if(cached?.error&&cached.retryAt>Date.now())throw cached.error
  const pending=(async()=>{
    const {response,payload}=await fetchPixup(request,ORIGIN+'/v2/oauth/token',{
      method:'POST',
      headers:{Authorization:'Basic '+btoa(credentials.clientId+':'+credentials.clientSecret),'Content-Type':'application/json'},
      body:JSON.stringify({grant_type:'client_credentials'})
    },'oauth',10000)
    if(!response.ok||typeof payload?.access_token!=='string')throw new ProviderError(response,payload,'oauth')
    const lifetime=Math.max(0,Number(payload.expires_in||0)-60)
    if(tokenCache.get(env.cacheIdentity??env)?.pending===pending)tokenCache.set(env.cacheIdentity??env,{version:credentials.version,token:payload.access_token,expires:Date.now()+lifetime*1000})
    return payload.access_token
  })()
  tokenCache.set(env.cacheIdentity??env,{version:credentials.version,pending})
  try{return await pending}
  catch(failure){
    if(tokenCache.get(env.cacheIdentity??env)?.pending===pending){
      if(failure instanceof ProviderError&&[401,403,429].includes(failure.status)){
        tokenCache.set(env.cacheIdentity??env,{version:credentials.version,error:failure,retryAt:Date.now()+(failure.code==='IP_BLOCKED_TEMPORARILY'?300000:60000)})
      }else if(failure instanceof PixupTransportError){
        tokenCache.set(env.cacheIdentity??env,{version:credentials.version,error:failure,retryAt:Date.now()+20000})
      }else tokenCache.delete(env.cacheIdentity??env)
    }
    throw failure
  }
}

export async function pixup(env, path, body, request = fetch, retry = true, timeout = 15000) {
  const started=Date.now(),service=opsCategory(path)
  try{
    const result=await pixupCore(env,path,body,request,retry,timeout)
    opsObserve(env,service,'ok','OK',Date.now()-started,Date.now(),pixupIncidentDetail(path,body===undefined?'GET':'POST'))
    return result
  }catch(error){
    const d=providerDiagnostic(error)
    const code=d.provider_status===200?'INVALID_RESPONSE':d.provider_status??(d.provider_code==='TRANSPORT_TIMEOUT'?'TIMEOUT':d.provider_code==='TRANSPORT_FAILURE'?'TRANSPORT':d.provider_stage==='oauth'?'AUTH':'UNAVAILABLE')
    opsObserve(env,service,'error',code,Date.now()-started,Date.now(),pixupIncidentDetail(path,body===undefined?'GET':'POST',d))
    throw error
  }
}
async function pixupCore(env, path, body, request, retry, timeout) {
  const bearer = await token(env, request)
  const {response,payload} = await fetchPixup(request,ORIGIN + path, {
    method: body===undefined?'GET':'POST',
    headers: { Authorization: 'Bearer ' + bearer, ...(body===undefined?{}:{'Content-Type':'application/json'}) },
    ...(body===undefined?{}:{body:JSON.stringify(body)})
  }, 'resource', timeout)
  if (response.status === 401 && retry && ['INVALID_TOKEN','TOKEN_EXPIRED'].includes(payload?.error?.code)) {
    if(tokenCache.get(env.cacheIdentity??env)?.token===bearer)tokenCache.delete(env.cacheIdentity??env)
    return pixupCore(env, path, body, request, false, timeout)
  }
  if (!response.ok || !payload?.data) throw new ProviderError(response,payload,'resource')
  return payload.data
}

export function createCashin(env, charge, payer) {
  return pixup(env, '/v2/transactions/cashin', {
    currency: 'BRL',
    amount: charge.amount_cents / 100,
    external_id: charge.id,
    payer,
    postback_url: new URL('/api/webhooks/pixup', env.FUEGO_ORIGIN).href
  })
}

export async function lookup(env, charge, transactionId = charge.provider_id) {
  const result = await pixup(env, '/v2/account/transactions/list', {
    currency: 'BRL',
    transaction_id: transactionId,
    external_id: charge.id
  })
  return result.items?.find(item =>
    item.transaction_id === transactionId &&
    item.external_id === charge.id &&
    item.currency === 'BRL' &&
    Number(item.amount) * 100 >= charge.amount_cents - 0.00001 &&
    Number(item.amount) * 100 <= charge.amount_cents + 0.00001
  )
}
