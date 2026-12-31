const pixupCredentialKey='admin/pixup-credentials-v1'
const credentialCache=new WeakMap()
const vaultEncoder=new TextEncoder()
const vaultContext=vaultEncoder.encode(pixupCredentialKey)
const vaultHex=bytes=>Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('')
const vaultBytes=value=>Uint8Array.from(value.match(/../g),byte=>Number.parseInt(byte,16))

class PixupCredentialConfigurationError extends Error {
  constructor(){
    super('Configuração das credenciais Pixup indisponível.')
    this.code='INVALID_ENV_BINDING'
  }
}

async function pixupVaultKey(env){
  const key=env.FUEGO_PIXUP_CONFIG_KEY
  if(!/^[a-f0-9]{64}$/.test(key??''))throw new PixupCredentialConfigurationError()
  return crypto.subtle.importKey('raw',vaultBytes(key),{name:'AES-GCM'},false,['encrypt','decrypt'])
}

function validPixupLogin(clientId,clientSecret){
  return typeof clientId==='string'&&/^[!-~]{1,256}$/.test(clientId)&&!clientId.includes(':')&&
    typeof clientSecret==='string'&&/^[!-~]{1,512}$/.test(clientSecret)
}

async function readPixupConfiguration(env) {
  const obj=await env.KYC_BUCKET?.get(pixupCredentialKey)
  if(!obj){
    const clientId=env.FUEGO_PIXUP_CLIENT_ID?.trim?.()
    const clientSecret=env.FUEGO_PIXUP_CLIENT_SECRET?.trim?.()
    return validPixupLogin(clientId,clientSecret)?{clientId,clientSecret,source:'environment',version:'environment'}:null
  }
  try{
    const saved=await obj.json()
    const key=await pixupVaultKey(env)
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:vaultBytes(saved.iv),additionalData:vaultContext},key,vaultBytes(saved.ciphertext))
    const credentials=JSON.parse(new TextDecoder().decode(plain))
    if(!validPixupLogin(credentials.clientId,credentials.clientSecret))throw new PixupCredentialConfigurationError()
    return {...credentials,source:'admin',version:saved.iv,updated_at:saved.updated_at}
  }catch{throw new PixupCredentialConfigurationError()}
}

async function getPixupCredentials(env){
  const cached=credentialCache.get(env.cacheIdentity??env)
  if(cached?.until>Date.now())return cached.value
  if(cached?.pending)return cached.pending
  const pending=readPixupConfiguration(env)
  credentialCache.set(env.cacheIdentity??env,{pending})
  try{
    const value=await pending
    if(credentialCache.get(env.cacheIdentity??env)?.pending===pending)credentialCache.set(env.cacheIdentity??env,{value,until:Date.now()+1500})
    return value
  }catch(error){
    if(credentialCache.get(env.cacheIdentity??env)?.pending===pending)credentialCache.delete(env.cacheIdentity??env)
    throw error
  }
}

async function savePixupCredentials(env,clientId,clientSecret){
  if(!validPixupLogin(clientId,clientSecret))return false
  const key=await pixupVaultKey(env)
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:vaultContext},key,
    vaultEncoder.encode(JSON.stringify({clientId,clientSecret})))
  await env.KYC_BUCKET.put(pixupCredentialKey,JSON.stringify({
    iv:vaultHex(iv),ciphertext:vaultHex(new Uint8Array(ciphertext)),updated_at:new Date().toISOString()
  }))
  credentialCache.delete(env.cacheIdentity??env)
  return true
}

async function pixupConfigurationStatus(env){
  const editable=/^[a-f0-9]{64}$/.test(env.FUEGO_PIXUP_CONFIG_KEY??'')
  try{
    const credentials=await getPixupCredentials(env)
    return {configured:!!credentials,editable,source:credentials?.source??null,
      client_id_suffix:credentials?.clientId.slice(-4)??null,updated_at:credentials?.updated_at??null}
  }catch(error){
    if(!(error instanceof PixupCredentialConfigurationError))throw error
    return {configured:false,editable,source:'admin',error:error.code}
  }
}

async function pixupIsConfigured(env){
  try{return !!await getPixupCredentials(env)}
  catch(error){if(error instanceof PixupCredentialConfigurationError)return false;throw error}
}

export { getPixupCredentials, pixupIsConfigured, pixupConfigurationStatus, savePixupCredentials, PixupCredentialConfigurationError }
