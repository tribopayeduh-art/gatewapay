// A brand-specific authenticated transport, not an authentication credential for a user.
const wlFront='https://fuego-pay.eduhhotmart.chatgpt.site'
const wlCustom='https://fuegopay.space'
const wlFronts=new Set([wlFront,wlCustom])
const wlBackend='https://safirionpag.space'
const wlPrefix='/__fuego_bridge/v1'
const wlEncoder=new TextEncoder()
const wlDecoder=new TextDecoder()
const wlSafe=new Set(['GET','HEAD','OPTIONS'])
const wlMaxBody=21*1024*1024
const wlSignedHeaders=['authorization','content-type','x-safirion-account','x-checkout-visit']
const wlMethods=new Set(['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'])
const wlHex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
const wlUnhex=hex=>Uint8Array.from(hex.match(/../g),h=>parseInt(h,16))
const wlHash=async bytes=>wlHex(await crypto.subtle.digest('SHA-256',bytes))
const wlKey=secret=>/^[a-f0-9]{64}$/.test(secret??'')?crypto.subtle.importKey('raw',wlUnhex(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']):null
const wlError=(code,status=503)=>Response.json({error:code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const wlEncode=value=>btoa(String.fromCharCode(...wlEncoder.encode(JSON.stringify(value)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const wlDecode=value=>JSON.parse(wlDecoder.decode(Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))))
const wlCookie=raw=>['__Host-safirion_session','__Host-safirion_admin'].map(name=>{
 const matches=(raw??'').split(';').map(p=>p.trim()).filter(p=>p.startsWith(name+'='))
 return matches.length===1&&/^[a-f0-9]{64}$/.test(matches[0].slice(name.length+1))?matches[0]:''
}).filter(Boolean).join('; ')
function wlAllowed(path){
 if(path.startsWith('//')||path.includes('\\')||/%(?:2f|5c|2e|00)/i.test(path))return false
 if(path==='/api/white-label/health'||path==='/api/webhooks/vega')return true
 if(path==='/api/merchant/push/outbox'||path==='/api/merchant/push/transport-check')return false
 return /^\/api\/(?:onboarding\/|merchant\/|admin\/|v1\/pix\/|radar(?:\/|$)|checkout$|integrations\/)/.test(path)||
  /^\/(?:|acesso(?:\.html)?|painel|index\.html|admin(?:\.html)?|desk(?:\.html)?|radar(?:\.html|\/)?|admin\.js|admin\.css|insights\.js|desk\.js)$/.test(path)
}
async function wlBody(request){
 if(wlSafe.has(request.method)||!request.body)return new Uint8Array()
 const length=request.headers.get('content-length')
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>wlMaxBody))throw new RangeError('BODY_TOO_LARGE')
 const reader=request.body.getReader(),parts=[]
 let size=0
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>wlMaxBody){await reader.cancel();throw new RangeError('BODY_TOO_LARGE')}parts.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0
 for(const part of parts){bytes.set(part,offset);offset+=part.byteLength}
 return bytes
}
const wlClean=(v,n)=>typeof v==='string'&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v)?v:''
function wlMeta(request,now){
 const cf=request.cf??{},h=request.headers
 // The central bridge uses the established brand origin. Normalize only a verified same-origin request from the new Fuego hostname.
 const requestOrigin=new URL(request.url).origin
 const browserOrigin=h.get('origin')
 const bridgeOrigin=wlFronts.has(requestOrigin)&&browserOrigin===requestOrigin?wlFront:browserOrigin
 const num=value=>typeof value==='string'||typeof value==='number'?wlClean(String(value),24):''
 return {t:now,n:crypto.randomUUID(),ip:wlClean(h.get('CF-Connecting-IP'),45),origin:wlClean(bridgeOrigin,512),site:wlClean(h.get('sec-fetch-site'),24),ua:wlClean(h.get('user-agent'),512),accept:wlClean(h.get('accept'),512),
   country:wlClean(cf.country??h.get('CF-IPCountry'),3),region:wlClean(cf.regionCode??h.get('CF-Region-Code'),10),city:wlClean(cf.city??h.get('CF-IPCity'),120),lat:num(cf.latitude??h.get('CF-IPLatitude')),lon:num(cf.longitude??h.get('CF-IPLongitude'))}
}
const wlPayload=(method,target,encoded,headers,hash)=>wlEncoder.encode(JSON.stringify(['fuego-bridge-v1',method,target,encoded,wlCookie(headers.get('cookie')),...wlSignedHeaders.map(h=>headers.get(h)??''),hash]))
async function wlMake(request,secret,now=Date.now()){
 const url=new URL(request.url),key=await wlKey(secret)
 if(!key||!wlFronts.has(url.origin)||!wlAllowed(url.pathname)||!wlMethods.has(request.method))throw Error('BRIDGE_NOT_ALLOWED')
 const body=await wlBody(request),target=url.pathname+url.search
 const headers=new Headers()
 const cookie=wlCookie(request.headers.get('cookie'))
 if(cookie)headers.set('cookie',cookie)
 for(const h of wlSignedHeaders){const value=h==='x-safirion-account'?(request.headers.get('x-fuego-account')??request.headers.get(h)):request.headers.get(h);if(value)headers.set(h,value)}
 const encoded=wlEncode(wlMeta(request,now))
 headers.set('x-fuego-bridge-meta',encoded)
 const bodyHash=await wlHash(body)
 headers.set('x-fuego-bridge-body',bodyHash)
 headers.set('x-fuego-bridge-mac',wlHex(await crypto.subtle.sign('HMAC',key,wlPayload(request.method,target,encoded,headers,bodyHash))))
 const init={method:request.method,headers,redirect:'manual'}
 if(!wlSafe.has(request.method))init.body=body
 return new Request(wlBackend+wlPrefix+target,init)
}

// Fuego has no second ledger, credential vault, seller auth or provider client.
// The branded UI is local; every financial and admin operation uses Safirion.
const wlProtectedAssets=new Set(['admin.js','admin.css','insights.js','desk.js'])
const wlPrivateHtml=new Set(['index.html','admin.html','desk.html','radar.html','acesso.html'])
function wlAssetName(path){
 return ({'/':'landing.html','/acesso':'acesso.html','/painel':'index.html','/admin':'admin.html','/desk':'desk.html','/radar':'radar.html','/p':'checkout.html','/termos':'termos.html','/ajuda':'ajuda.html'})[path]??path.slice(1)
}
function wlAsset(request,asset,name,{scope,adminRadar=false,guarded=false}={}){
 const [type,encoded,scriptHashes=[]]=asset
 const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
 const html=type.startsWith('text/html'),isPrivate=guarded||wlPrivateHtml.has(name)||wlProtectedAssets.has(name)
 const headers=new Headers({'Content-Type':type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Strict-Transport-Security':'max-age=31536000','Cache-Control':isPrivate?'private, no-store':name==='fuego-sw.js'?'no-cache':'public, max-age=300'})
 if(isPrivate){headers.set('X-Robots-Tag','noindex, nofollow');headers.set('X-Frame-Options','DENY');headers.set('Vary','Cookie')}
 if(html)headers.set('Content-Security-Policy',"script-src 'self'"+(scriptHashes.length?' '+scriptHashes.join(' '):'')+"; object-src 'none'; base-uri 'self'; form-action 'self'"+(isPrivate?"; frame-ancestors 'none'":''))
 let body=bytes
 if(html&&(scope||name==='radar.html')){
  body=wlDecoder.decode(bytes)
  if(scope)body=body.replace('data-account-scope=""','data-account-scope="'+scope+'"')
  if(name==='radar.html'&&!adminRadar)body=body.replace(/<!--demo-start-->[\s\S]*?<!--demo-end-->/g,'')
 }
 return new Response(request.method==='HEAD'?null:body,{headers})
}
function wlRelay(response,request){
 const headers=new Headers(response.headers)
 for(const name of Array.from(headers.keys()))if(name.toLowerCase().startsWith('x-fuego-bridge-'))headers.delete(name)
 headers.delete('content-length')
 headers.set('Cache-Control',headers.get('Content-Type')?.includes('text/event-stream')?'private, no-store, no-transform':'no-store')
 const location=headers.get('location')
 if(location){const to=new URL(location,wlBackend);if(to.origin!==wlBackend&&!wlFronts.has(to.origin))return wlError('UPSTREAM_REDIRECT_REJECTED',502);headers.set('Location',to.pathname+to.search+to.hash)}
 if(headers.get('x-safirion-push-queued'))headers.set('x-fuego-push-queued',headers.get('x-safirion-push-queued'))
 return new Response(request.method==='HEAD'?null:response.body,{status:response.status,statusText:response.statusText,headers})
}
function wlHosted(assets,fetcher=fetch){
 return {async fetch(request,env){
  try{
   const url=new URL(request.url),path=url.pathname,name=wlAssetName(path)
   if(!wlFronts.has(url.origin))return wlError('INVALID_HOST',421)
   const api=path.startsWith('/api/')
   if(path.startsWith(wlPrefix)||path.startsWith('/api/internal/')||(path.startsWith('/api/webhooks/')&&path!=='/api/webhooks/vega'))return wlError('USE_CENTRAL_WEBHOOK',404)
   const guarded=wlAllowed(path)&&!api
   if(!api&&!guarded){
    if(!['GET','HEAD'].includes(request.method))return wlError('METHOD_NOT_ALLOWED',405)
    if(!Object.hasOwn(assets,name)||!Array.isArray(assets[name]))return new Response('Página não encontrada.',{status:404})
    return wlAsset(request,assets[name],name)
   }
   if(!wlAllowed(path))return wlError('NOT_FOUND',404)
   if(!api&&!['GET','HEAD'].includes(request.method))return wlError('METHOD_NOT_ALLOWED',405)
   if(!wlSafe.has(request.method)&&/^\/api\/(admin|merchant|onboarding)\//.test(path)&&!path.startsWith('/api/admin/desk/worker/')&&(request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'))return wlError('ORIGIN_NOT_ALLOWED',403)
   // Non-session public pages are still served locally during an upstream outage;
   // all account-bearing pages must pass the central authorization check.
   if((path==='/'||path==='/acesso'||path==='/acesso.html')&&!wlCookie(request.headers.get('cookie'))&&!(path==='/'&&url.searchParams.has('view')))return wlAsset(request,assets[name],name)
   if(!env.FUEGO_SAFIRION_BRIDGE_KEY)return wlError('CENTRAL_BACKEND_NOT_CONFIGURED')
   const upstream=await wlMake(request,env.FUEGO_SAFIRION_BRIDGE_KEY)
   const response=await fetcher(upstream,{redirect:'manual'})
   if(response.headers.get('x-fuego-bridge-verified')!=='v1'){await response.body?.cancel();return wlError('CENTRAL_BACKEND_UNAVAILABLE',502)}
   if(api||response.status!==200)return wlRelay(response,request)
   if(!Object.hasOwn(assets,name)||!Array.isArray(assets[name]))return wlRelay(response,request)
   if(!assets[name][0].startsWith('text/html')){await response.body?.cancel();return wlAsset(request,assets[name],name,{guarded:true})}
   if(request.method==='HEAD')return wlAsset(request,assets[name],name,{guarded:true})
   const original=await response.text()
   const scope=original.match(/data-account-scope="([a-f0-9]{64})"/)?.[1]
   if(name==='index.html'&&!scope)return wlError('SESSION_UNAVAILABLE',503)
   return wlAsset(request,assets[name],name,{scope,adminRadar:original.includes('<!--demo-start-->'),guarded:true})
  }catch(e){return wlError(e instanceof RangeError?'UPLOAD_TOO_LARGE':'CENTRAL_BACKEND_UNAVAILABLE',e instanceof RangeError?413:503)}
 }}
}
export {wlHosted,wlMake,wlFront,wlCustom,wlBackend,wlPrefix,wlAllowed}
