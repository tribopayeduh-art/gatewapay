import test from 'node:test'
import assert from 'node:assert/strict'
import {hosted,radarSale} from '../dist/server/index.js'
test('Radar externo registra visitas, isola lojas e exige confirmação do servidor',async()=>{
 const m=new Map()
 const bucket={
  get:key=>m.get(key),head:key=>m.has(key),
  put(key,value,opt={}){
   if(opt.onlyIf?.etagDoesNotMatch&&m.has(key))return null
   const obj={key,json:()=>JSON.parse(value),text:()=>value,customMetadata:opt.customMetadata,etag:key}
   m.set(key,obj);return obj
  },
  list:({prefix})=>({objects:[...m.values()].filter(o=>o.key.startsWith(prefix))})
 }
 const env={KYC_BUCKET:bucket},worker=hosted({})
 const token='a'.repeat(64),owner='store1',origin='https://store.example'
 bucket.put('sessions/'+Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex'),JSON.stringify({id:owner,expires:Date.now()+60000}))
 bucket.put('accounts/'+owner,'{}')
 const call=(path,body,source='https://example.org')=>{
  const req=new Request('https://example.org/api/radar'+path,{headers:{Origin:source,Cookie:'__Host-fuego_session='+token,'CF-Connecting-IP':'192.0.2.1'},method:body?'POST':'GET',body:body&&JSON.stringify(body)})
  req.cf={latitude:'-5.08',longitude:'-42.8',city:'Teresina',regionCode:'PI',country:'BR'}
  return worker.fetch(req,env)
 }
 const {code}=await (await call('/site',{site:origin})).json()
 assert.match(code,/^[a-f0-9]{32}$/)
 const visit='d'.repeat(32),payload={code,visit,cents:400,status:'paid'}
 assert.equal((await call('/visit',payload,'https://unknown.example')).status,403)
 for(let i=0;i<2;i++)assert.equal((await call('/visit',payload,origin)).status,204)
 const events=async()=>(await (await call('')).json()).events
 const row={radar_id:visit,id:'pix1',approved_at:new Date().toISOString(),amount_cents:999,status:'pending'}
 await radarSale(env,owner,row)
 assert.deepEqual((await events()).map(e=>e.cents),[0])
 row.status='paid'
 for(let i=0;i<2;i++)await radarSale(env,owner,row)
 await radarSale(env,'other',row)
 const result=await events()
 assert.equal(result.length,2)
 assert.equal(result.find(e=>e.cents===999).lat,-5.08)
 assert.equal(JSON.parse([...m].find(([k])=>k.endsWith('/other/pix1-p'))[1].text()).lat,null)
 await radarSale(env,owner,{...row,id:'pix2',radar_id:null})
 assert.equal((await events()).length,3)
})

test('Checkout curto e legado, localização tardia e pontos regionais',async()=>{
 const m=new Map(),bucket={get:k=>m.get(k),head:k=>m.has(k),put(key,value,opt={}){
  if(opt.onlyIf?.etagDoesNotMatch&&m.has(key))return null
  const obj={key,json:()=>JSON.parse(value),text:()=>value,customMetadata:opt.customMetadata,etag:key}
  m.set(key,obj);return obj
 }}
 const env={KYC_BUCKET:bucket},worker=hosted({'checkout.html':['text/html',btoa('checkout')]})
 const sha=async x=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))).toString('hex')
 const auth='b'.repeat(64),owner='loja',origin='https://fuego-pay.eduhhotmart.chatgpt.site',sale=Date.now()+'-'+crypto.randomUUID()
 bucket.put('sessions/'+await sha(auth),JSON.stringify({id:owner,expires:Date.now()+60000}))
 bucket.put('accounts/'+owner,'{}')
 const order={id:sale,status:'pending',pix_code:'exemplo',amount_cents:1200}
 bucket.put('pix-orders/'+owner+'/'+sale,JSON.stringify(order))
 const created=await worker.fetch(new Request(origin+'/api/merchant/checkout',{method:'POST',headers:{Origin:origin,Cookie:'__Host-fuego_session='+auth,'X-Fuego-Account':owner},body:JSON.stringify({sale,name:'Loja',color:'#2454e6'})}),env)
 const {token}=await created.json()
 assert.match(token,/^[A-Za-z0-9_-]{22}$/)
 assert.equal((await (await worker.fetch(new Request(origin+'/p#'+token),env)).text()),'checkout')
 const old='f'.repeat(64)
 bucket.put('checkout-links/'+await sha(old),JSON.stringify({owner,sale,until:Date.now()+60000}))
 const visit=(body,headers={})=>worker.fetch(new Request(origin+'/api/checkout',{method:'POST',headers:{Origin:origin,'X-Checkout-Visit':'1',...headers},body}),env)
 assert.equal((await visit('bad')).status,404)
 assert.equal((await visit(old)).status,200)
 const paid={...order,status:'paid',approved_at:new Date().toISOString()}
 bucket.put('pix-orders/'+owner+'/'+sale,JSON.stringify(paid))
 await radarSale(env,owner,paid)
 assert.equal((await visit(token,{'CF-IPCountry':'BR','CF-Region-Code':'PI'})).status,200)
 const rows=[...m.values()].filter(x=>x.key.startsWith('pulse/v1/')).map(x=>x.json())
 assert.equal(rows.length,2)
 assert.ok(rows.every(x=>x.level===2&&x.label.startsWith('PI')))
 assert.equal(rows.reduce((sum,x)=>sum+x.cents,0),1200)
})

import {radarRegion} from '../dist/server/index.js'
import {readFileSync} from 'node:fs'
test('UF de registros anteriores e acesso à galeria restrito',async()=>{
 assert.equal(radarRegion({label:'Teresina · PI · BR'}).state,'Piauí')
 assert.equal(radarRegion({label:'SP · Brasil (estado)'}).state,'São Paulo')
 assert.equal(radarRegion({label:'Lisboa · PT'}).uf,undefined)
 const worker=hosted({'radar.html':['text/html',readFileSync('dist/radar.html').toString('base64')]})
 for(const query of ['','?demo=1','?role=admin&demo=1']){
  for(const old of ['/radar.html','/radar/','/radar.html/']){
   const redirect=await worker.fetch(new Request('https://example.org'+old+query),{})
   assert.equal(redirect.status,308)
   assert.equal(redirect.headers.get('location'),'/radar'+query)
  }
  const res=await worker.fetch(new Request('https://example.org/radar'+query),{})
  assert.equal(res.status,200)
  const html=await res.text()
  assert.equal(res.headers.get('Cache-Control'),'no-store')
  assert.doesNotMatch(html,/Galeria|data-scene|id="demo"/)
  assert.match(html,/Ranking por estado/)
 }
})

import {radarPoint} from '../dist/server/index.js'
test('Cidade preservada sem coordenadas e sem deduzir município pelo centro da UF',()=>{
 const point=(cf,headers={})=>radarRegion(radarPoint({cf,headers:new Headers(headers)}))
 const city=point({country:'BR',region:'Piauí',city:'Teresina'})
 assert.equal(city.city,'Teresina')
 assert.equal(city.uf,'PI')
 assert.equal(city.level,4)
 assert.match(city.label,/município/)
 assert.equal(point({country:'BR'}).city,'')
 assert.equal(point({country:'BR',regionCode:'SP'}).city,'')
 assert.equal(point({country:'BR'},{'CF-IPCity':'S%C3%A3o Paulo','CF-Region-Code':'SP'}).city,'São Paulo')
 assert.equal(point({country:'BR',city:'Natal'}).uf,'RN')
 assert.equal(point({country:'BR',city:'São Paulo'}).uf,'SP')
 assert.equal(point({country:'US',regionCode:'MA',city:'Boston'}).uf,'')
})

test('UF pelo município, pela posição e pelos registros antigos, sem usar o centro do país',()=>{
 const point=cf=>radarRegion(radarPoint({cf,headers:new Headers()}))
 assert.equal(point({country:'BR',city:'Teresina'}).uf,'PI')
 assert.equal(point({regionCode:'BR-PI'}).uf,'PI')
 assert.equal(point({country:'BR',city:'Santa Cruz'}).uf,'')
 assert.equal(point({country:'BR',latitude:-15.78,longitude:-47.93}).uf,'DF')
 assert.equal(point({latitude:-5.09,longitude:-42.8}).uf,'PI')
 assert.equal(point({country:'BR'}).uf,'')
 assert.equal(radarRegion({label:'Teresina · BR',lat:-5.09,lon:-42.8}).uf,'PI')
 assert.equal(radarRegion({label:'Brasil (país)',level:1,lat:-12,lon:-53}).uf,undefined)
 assert.equal(point({country:'PT',city:'Porto'}).uf,'')
})
