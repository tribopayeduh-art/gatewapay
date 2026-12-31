import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const assets = Object.create(null)
const types = {
  'wallet-layout.css':'text/css; charset=utf-8',
  'crypto-jsqr.js':'text/javascript; charset=utf-8','crypto-withdrawals.js':'text/javascript; charset=utf-8','crypto-withdrawals.css':'text/css; charset=utf-8',
  'merchant-nav.css':'text/css; charset=utf-8',
  'merchant-cases.css':'text/css; charset=utf-8','merchant-cases.js':'text/javascript; charset=utf-8',
  'transaction-detail.js':'text/javascript; charset=utf-8','transaction-detail.css':'text/css; charset=utf-8',
  'internal-transfer.js':'text/javascript; charset=utf-8','internal-transfer.css':'text/css; charset=utf-8',
  'desk.html':'text/html; charset=utf-8','desk.js':'text/javascript; charset=utf-8',
  'passkeys.js':'text/javascript; charset=utf-8',
  'manager.js':'text/javascript; charset=utf-8',
  'utmify.webp':'image/webp','vega.webp':'image/webp','xtracky.svg':'image/svg+xml','connections.js':'text/javascript; charset=utf-8',
  'workspace.css':'text/css; charset=utf-8',
  'admin-layout.css':'text/css; charset=utf-8',
  'admin-enterprise.css':'text/css; charset=utf-8',
  'pulse.js':'text/javascript; charset=utf-8','pulse.css':'text/css','sfzip.js':'text/javascript',
  'mode.css':'text/css','mode.js':'text/javascript','radar.html':'text/html; charset=utf-8','radar.css':'text/css','radar.js':'text/javascript','globe.js':'text/javascript',
  'security.js': 'text/javascript; charset=utf-8',
  'studio.css': 'text/css',
  'studio.js': 'text/javascript',
  'checkout.html': 'text/html; charset=utf-8',
  'checkout.js': 'text/javascript',
  'fontes.txt': 'text/plain',
  'Manrope_700Bold.woff': 'font/woff',
  'Inter_700Bold.woff': 'font/woff',
  'Inter_400Regular.woff': 'font/woff',

  'landing.js': 'text/javascript; charset=utf-8',
  'landing.css': 'text/css; charset=utf-8',
  'fuego-fox.webp':'image/webp','geist.woff2':'font/woff2','geistmono.woff2':'font/woff2','home.css':'text/css','home.js':'text/javascript',
  'landing.html': 'text/html; charset=utf-8',
  'robots.txt': 'text/plain; charset=utf-8',
  'sitemap.xml': 'application/xml; charset=utf-8',
  'fuego-social.jpg': 'image/jpeg',
  'responsive.css': 'text/css; charset=utf-8',
  'loading.css': 'text/css; charset=utf-8',
  'index.html': 'text/html; charset=utf-8',
  'admin.html': 'text/html; charset=utf-8',
  'insights.js':'text/javascript; charset=utf-8',
  'admin.js': 'text/javascript; charset=utf-8',
  'admin.css': 'text/css; charset=utf-8',
  'access-ember.webp':'image/webp',
  'reading.css':'text/css; charset=utf-8',
  'termos.html':'text/html; charset=utf-8','ajuda.html':'text/html; charset=utf-8',
  'mark-day.webp':'image/webp','mark-night.webp':'image/webp',
  'acesso.html': 'text/html; charset=utf-8',
  'acesso.css': 'text/css; charset=utf-8',
  'acesso.js': 'text/javascript; charset=utf-8',
  'fuego-radar.js':'text/javascript; charset=utf-8',
  'api-documentacao.js': 'text/javascript; charset=utf-8',
  'api-documentacao.html': 'text/html; charset=utf-8',
  'product.css': 'text/css; charset=utf-8',
  'product.js': 'text/javascript; charset=utf-8',
  'refinement.js': 'text/javascript; charset=utf-8',
  'fuego-acesso.webp': 'image/webp',
  'fuego-logo.png': 'image/png',
  'fuego-qr.js': 'text/javascript; charset=utf-8',
  'merchant-support.js': 'text/javascript; charset=utf-8',
  'live-pix.js': 'text/javascript; charset=utf-8',
  'fuego-sw.js': 'text/javascript; charset=utf-8',
  'fuego.webmanifest': 'application/manifest+json',
  'fuego-icon-192.png': 'image/png',
  'fuego-icon-512.png': 'image/png',
  'pix-demo.svg': 'image/svg+xml'
}
for(const name of ['tron','ethereum','bnb','avax','solana','bitcoin','usdt'])types['crypto-network-'+name+'.png']='image/png'
for(const file of JSON.parse(await readFile("scripts/ui-assets.json","utf8")))types[file]="text/javascript; charset=utf-8"
types["design.css"]="text/css"
types["fuego-v2.css"]="text/css; charset=utf-8"
types["horizon.css"]="text/css; charset=utf-8"
for (const [name, type] of Object.entries(types)) {
  const bytes=await readFile('dist/'+name)
  const hashes=type.startsWith('text/html')?[...bytes.toString('utf8').replace(/\r\n?/g,'\n').matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m=>"'sha256-"+createHash('sha256').update(m[1]).digest('base64')+"'"):[]
  assets[name] = [type, bytes.toString('base64'), hashes]
}
const proxy=await readFile('server/white-label-proxy.mjs','utf8')
await mkdir('dist/server',{recursive:true})
await writeFile('dist/server/index.js',proxy.replace(/^export \{.*\}\n/gm,'')+'\nexport default wlHosted('+JSON.stringify(assets)+')\n')
