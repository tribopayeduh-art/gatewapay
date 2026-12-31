import { secureJSONVendor, ipAddressVendor } from './vendor/security-libraries.mjs'

// Parse only untrusted request bodies, not established storage records.
export function hardenedJSON(text) {
  const value=secureJSONVendor.parse(text, {protoAction:'error',constructorAction:'error'})
  if(value===null||typeof value!=='object'||Array.isArray(value))throw new SyntaxError('Invalid JSON request')
  // Avoid deeply nested objects and excessive traversal work downstream.
  const stack=[[value,0]]
  let nodes=0
  while(stack.length){
    const [v,depth]=stack.pop()
    if(++nodes>30000||depth>48)throw new SyntaxError('JSON complexity limit')
    for(const key of Object.keys(v)){
      const child=v[key]
      if(child!==null&&typeof child==='object')stack.push([child,depth+1])
    }
  }
  return value
}

// Reject non-standard IPv4 shorthand/octal, scopes, CIDRs and forwarded lists.
export function hardenedIP(raw) {
  if(typeof raw!=='string')return ''
  const s=raw.trim()
  if(s.length>45||!s||!/^[0-9a-fA-F:.]+$/.test(s))return ''
  try{
    if(!s.includes(':')&&!ipAddressVendor.IPv4.isValidFourPartDecimal(s))return ''
    if(s.includes('.')&&!ipAddressVendor.IPv4.isValidFourPartDecimal(s.slice(s.lastIndexOf(':')+1)))return ''
    const ip=ipAddressVendor.process(s)
    return ip.kind()==='ipv6'?ip.toRFC5952String():ip.toString()
  }catch{return ''}
}

// Only the hosting platform's connecting IP is trusted. IPv6 login windows
// aggregate /64 prefixes so rotating addresses does not reset throttling.
export function authClientIP(request) {
  const ip=hardenedIP(request.headers.get('CF-Connecting-IP'))
  if(!ip)return 'site'
  if(!ip.includes(':'))return ip
  const parts=ipAddressVendor.parse(ip).parts
  return parts.slice(0,4).map(n=>n.toString(16)).join(':')+'::/64'
}

export function safeDigestEqual(a,b) {
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false
  const e=new TextEncoder(),left=e.encode(a),right=e.encode(b)
  if(left.length!==right.length)return false
  if(typeof crypto.subtle.timingSafeEqual==='function')return crypto.subtle.timingSafeEqual(left,right)
  let difference=0
  for(let i=0;i<left.length;i++)difference|=left[i]^right[i]
  return difference===0
}

const safeMethods=new Set(['GET','HEAD','OPTIONS'])
const machinePaths=new Set(['/api/merchant/push/outbox','/api/merchant/push/transport-check'])

// Browser control-plane writes must originate on the same origin. Machine
// endpoints, public Pix APIs, externally embedded radar and webhooks keep
// their existing authentication / CORS rules.
export function browserWriteRejected(request,pathname) {
  if(safeMethods.has(request.method)||machinePaths.has(pathname)||pathname.startsWith('/api/admin/desk/worker/'))return false
  if(!/^\/api\/(?:admin|merchant|onboarding)\//.test(pathname))return false
  return request.headers.get('Origin')!==new URL(request.url).origin||
    request.headers.get('Sec-Fetch-Site')==='cross-site'
}

export function securityResponse(request,response,pathname) {
  const headers=new Headers(response.headers)
  headers.set('X-Content-Type-Options','nosniff')
  headers.set('Referrer-Policy','no-referrer')
  headers.set('Permissions-Policy','microphone=(), accelerometer=(), gyroscope=(), magnetometer=(), usb=()')
  if(new URL(request.url).protocol==='https:')headers.set('Strict-Transport-Security','max-age=31536000')
  if(pathname.startsWith('/api/')){
    headers.set('Cache-Control','no-store')
    // Preserve no-transform for SSE and its streaming behavior.
    if(response.headers.get('Content-Type')?.includes('text/event-stream'))headers.set('Cache-Control','private, no-store, no-transform')
  }
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers})
}
