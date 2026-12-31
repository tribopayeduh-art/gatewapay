/**
 * Node.js host for the existing Fuego Worker.
 * Default: isolated, public-page design preview with no connection to Safirion.
 * Authorized hosting: only the original, explicitly approved Fuego origins.
 */
import {createServer} from 'node:http'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {extname} from 'node:path'
import worker from '../dist/server/index.js'
import {wlFront,wlCustom} from './white-label-proxy.mjs'

const approvedOrigins=new Set([wlFront,wlCustom])
const publicPages=new Set(['/','/landing.html','/acesso','/acesso.html','/termos','/termos.html','/ajuda','/ajuda.html','/api-documentacao.html'])
const publicAssets=new Set([
 '/home.css','/home.js','/landing.css','/landing.js','/acesso.css','/mode.css','/mode.js',
 '/reading.css','/api-documentacao.js','/design.css','/pulse.css','/responsive.css','/studio.css','/studio.js',
 '/fuego-logo.png','/fuego-fox.webp','/fuego-icon-192.png','/fuego-icon-512.png','/fuego-social.jpg','/fuego-acesso.webp',
 '/access-ember.webp','/mark-day.webp','/mark-night.webp','/Inter_400Regular.woff','/Inter_700Bold.woff',
 '/Manrope_700Bold.woff','/geist.woff2','/geistmono.woff2','/robots.txt','/pix-demo.svg'
])
const requestHeaders=new Set(['authorization','cookie','content-type','content-length','x-fuego-account','x-safirion-account','x-checkout-visit','origin','sec-fetch-site','user-agent','accept'])
const hopHeaders=new Set(['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade','content-encoding','set-cookie'])
const safeMethods=new Set(['GET','HEAD'])
const allowedMethods=new Set(['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'])
const maxBody=21*1024*1024
const previewBanner='<div role="status" style="padding:10px 16px;text-align:center;background:#fff4e8;color:#68320c;font:600 13px/1.4 system-ui,sans-serif;border-bottom:1px solid #eed3b8;position:relative;z-index:1000">Prévia de desenvolvimento · nenhum saldo, login ou pagamento real é acessado neste ambiente.</div>'
const unavailable=()=>Response.json({error:'PREVIEW_FINANCIAL_OPERATIONS_DISABLED',message:'Este ambiente é apenas uma prévia. Nenhuma operação ou leitura financeira está disponível.'},{status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const error=(code,status)=>Response.json({error:code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})

export function readStudioConfig(env=process.env,{forcePreview=false}={}){
 const mode=forcePreview?'preview':env.FUEGO_NODE_MODE||'preview'
 if(mode==='preview')return Object.freeze({mode})
 if(mode!=='authorized')throw new Error('FUEGO_NODE_MODE deve ser preview ou authorized.')
 const origin=env.FUEGO_PUBLIC_ORIGIN
 if(!approvedOrigins.has(origin))throw new Error('Origem não autorizada pela configuração existente da Fuego.')
 const bridgeKey=env.FUEGO_SAFIRION_BRIDGE_KEY
 if(!/^[a-f0-9]{64}$/.test(bridgeKey??''))throw new Error('Configure o segredo exclusivamente no servidor autorizado.')
 return Object.freeze({mode,origin,bridgeEnv:Object.freeze({FUEGO_SAFIRION_BRIDGE_KEY:bridgeKey})})
}
function parseTarget(target){
 if(typeof target!=='string'||!target.startsWith('/')||target.startsWith('//'))throw new Error('INVALID_PATH')
 const raw=target.split('?')[0]
 if(/[\\\x00-\x1f\x7f]/.test(raw)||/%(?:2f|5c|2e|00)/i.test(raw)||/(?:^|\/)\.{1,2}(?:\/|$)/.test(raw))throw new Error('INVALID_PATH')
 return new URL(target,wlCustom)
}
const previewFileNames={
 '/':'landing.html','/acesso':'acesso.html','/termos':'termos.html','/ajuda':'ajuda.html'
}
const previewMime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8'}
function previewHeaders(type,html){
 const headers=new Headers({'Content-Type':type,'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'})
 if(html!==undefined){
  // Only public design-preview HTML is embeddable. The authorized Worker's
  // private pages continue to enforce the original frame restrictions.
  const hashes=[...html.replace(/\r\n?/g,'\n').matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m=>"'sha256-"+createHash('sha256').update(m[1]).digest('base64')+"'")
  headers.set('Content-Security-Policy',[
   "default-src 'self'","script-src 'self' "+hashes.join(' '),"style-src 'self' 'unsafe-inline'","img-src 'self' data:","font-src 'self' data:","object-src 'none'","base-uri 'self'","form-action 'none'","connect-src 'none'"
  ].join('; '))
 }
 return headers
}
function blockedPage(path){
 // No private HTML, account data or simulated financial rows.
 const html='<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fuego Pay · Prévia</title><style>body{background:#121212;color:#f4f4f4;font:16px system-ui;margin:0;display:grid;min-height:100vh;place-items:center}main{box-sizing:border-box;max-width:520px;padding:32px}img{width:44px}a{color:#ffab73}p{line-height:1.6;color:#aaa}</style><main><img src="/fuego-logo.png" alt="Fuego Pay"><h1>Ambiente de prévia</h1><p>Esta seção exige uma sessão autorizada no backend financeiro. Nenhum dado de produção está conectado aqui.</p><p><a href="/">Voltar à página inicial</a></p></main></html>'
 return new Response(html,{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff'}})
}
async function servePreview(req,target){
 const path=target.pathname
 if(!safeMethods.has(req.method)||path.startsWith('/api/'))return unavailable()
 if(path==='/healthz')return Response.json({ok:true,mode:'preview',financial_backend:'disabled'},{headers:{'Cache-Control':'no-store'}})
 if(!publicPages.has(path)&&!publicAssets.has(path)){
  if(['/painel','/admin','/index.html','/admin.html','/desk','/desk.html','/radar','/radar.html','/p','/checkout.html'].includes(path))return blockedPage(path)
  return error('NOT_FOUND',404)
 }
 // Static preview reads the allowlisted files from disk on each request,
 // so editing in AI Studio does not require regenerating the Worker.
 // No credentials or Worker invocation are involved in this mode.
 const filename=previewFileNames[path]??path.slice(1)
 let bytes
 try{bytes=await readFile(new URL('../dist/'+filename,import.meta.url))}catch{return error('NOT_FOUND',404)}
 const type=previewMime[extname(filename)]??'application/octet-stream'
 if(!publicPages.has(path))return new Response(req.method==='HEAD'?null:bytes,{headers:previewHeaders(type)})
 let html=bytes.toString('utf8')
 html=html.replace(/<body\b[^>]*>/i,m=>m+previewBanner)
 if(['/acesso','/acesso.html'].includes(path)){
  // Do not allow credentials to be entered or the actual auth client to run.
  html=html.replace(/<script\b[^>]*src=["']\/(?:passkeys|acesso)\.js[^"']*["'][^>]*><\/script>/gi,'')
  html=html.replace(/<div id="account">[\s\S]*?<\/div>/,'<div id="account"><div class="auth-heading"><h1>Boas-vindas de volta</h1><p>Acesso desativado na prévia de desenvolvimento.</p></div><form aria-label="Formulário ilustrativo e desativado" inert><label>E-mail<input type="email" disabled placeholder="E-mail"></label><label>Senha<input type="password" disabled placeholder="Senha"></label><button type="button" class="primary" disabled>Entrar no painel</button></form></div>')
  html=html.replace(/<button type="button" data-info="privacy">Privacidade<\/button>/i,'<span>Privacidade</span>')
 }
 return new Response(req.method==='HEAD'?null:html,{headers:previewHeaders(type,html)})
}
function authorizedRequest(req,target,config){
 if(req.headers.host!==new URL(config.origin).host)throw Object.assign(new Error('INVALID_HOST'),{status:421})
 const headers=new Headers()
 for(const name of requestHeaders){
  const value=req.headers[name]
  if(typeof value==='string')headers.set(name,value)
 }
 // Deliberately ignore caller-supplied forwarding, proxy and geo headers.
 // No unverified client IP or location is asserted to Safirion.
 const length=headers.get('content-length')
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>maxBody))throw Object.assign(new Error('UPLOAD_TOO_LARGE'),{status:413})
 const init={method:req.method,headers}
 if(!safeMethods.has(req.method)){init.body=Readable.toWeb(req);init.duplex='half'}
 return new Request(new URL(target.pathname+target.search,config.origin),init)
}
async function sendResponse(req,res,response){
 res.statusCode=response.status
 for(const [k,v] of response.headers)if(!hopHeaders.has(k.toLowerCase()))res.setHeader(k,v)
 const cookies=response.headers.getSetCookie?.()??[]
 if(cookies.length)res.setHeader('Set-Cookie',cookies)
 if(req.method==='HEAD'||!response.body){await response.body?.cancel();res.end();return}
 await pipeline(Readable.fromWeb(response.body),res)
}
export function createStudioServer({env=process.env,forcePreview=false,app=worker}={}){
 const config=readStudioConfig(env,{forcePreview})
 const server=createServer(async(req,res)=>{
  try{
   const target=parseTarget(req.url)
   if(!allowedMethods.has(req.method)){await sendResponse(req,res,error('METHOD_NOT_ALLOWED',405));return}
   if(config.mode==='preview'){
    await sendResponse(req,res,await servePreview(req,target));return
   }
   if(req.headers.host!==new URL(config.origin).host){await sendResponse(req,res,error('INVALID_HOST',421));return}
   if(target.pathname==='/healthz'&&safeMethods.has(req.method)){
    await sendResponse(req,res,Response.json({ok:true,mode:'authorized',financial_backend:'not_checked'},{headers:{'Cache-Control':'no-store'}}));return
   }
   // No changes to the Worker, payment logic, CSRF checks, origin allowlist,
   // authorization, cookies, status or reconciliation.
   await sendResponse(req,res,await app.fetch(authorizedRequest(req,target,config),config.bridgeEnv))
  }catch(e){
   if(res.headersSent){res.destroy();return}
   const known=e?.status||(e?.message==='INVALID_PATH'?400:502)
   await sendResponse(req,res,error(known===400?'INVALID_PATH':known===413?'UPLOAD_TOO_LARGE':known===421?'INVALID_HOST':'SERVICE_UNAVAILABLE',known))
  }
 })
 server.requestTimeout=35000
 server.headersTimeout=15000
 return server
}
function portFromArgs(args,env){
 const idx=args.indexOf('--port'),arg=idx>=0?args[idx+1]:args.find(a=>a.startsWith('--port='))?.slice(7)
 const port=Number(arg??env.PORT??3000)
 if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Porta inválida.')
 return port
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const args=process.argv.slice(2)
 const server=createStudioServer({forcePreview:args.includes('--preview')})
 const port=portFromArgs(args,process.env)
 server.listen(port,'0.0.0.0',()=>console.log('Fuego Pay · servidor Node.js na porta '+port+' (veja /healthz para o modo).'))
}
