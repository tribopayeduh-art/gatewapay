import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const origin='https://fuego.test',id='a'.repeat(64),token='b'.repeat(64)
function setup(t){
 const db=new Map([['accounts/'+id,{}],['sessions/'+sha(token),{id,expires:Date.now()+60000}]])
 const env={FUEGO_PIXUP_CONFIG_KEY:'3'.repeat(64),FUEGO_PIXUP_WEBHOOK_SECRET:'4'.repeat(64),FUEGO_PIXUP_CLIENT_ID:'demo',FUEGO_PIXUP_CLIENT_SECRET:'demo',KYC_BUCKET:{
 async get(k){return db.has(k)?{json:async()=>db.get(k),text:async()=>String(db.get(k)),etag:k}:null},async head(k){return db.has(k)},
 async put(k,v,opts){if(opts?.onlyIf?.etagDoesNotMatch==='*'&&db.has(k))return null;db.set(k,JSON.parse(v));return {etag:k}},
 async list(){return {objects:[]}}
 }}
 const calls=[]
 let pix
 t.mock.method(globalThis,'fetch',async (url,opts)=>{
  const u=new URL(url),data=JSON.parse(opts.body)
  if(u.pathname.endsWith('/token'))return Response.json({access_token:'test',expires_in:900})
  if(u.pathname.endsWith('/cashin')){
   pix={...data,transaction_id:'tx-test',status:'pending',pix_code:'demo'}
   return Response.json({data:pix})
  }
  calls.push({url,data})
  if(u.hostname==='query-api.utmify.com.br')return Response.json({currency:'BRL',revenue:{gross:5500},orders:{approved:2},ads:{spend:2500},result:{roas:2.2}})
  return Response.json({success:true})
 })
 async function read(body,path='/api/merchant/connections',owner=id){
  const res=await app.fetch(new Request(new URL(path,origin),{method:body?'POST':'GET',headers:{Cookie:'__Host-fuego_session='+token,'X-Fuego-Account':owner,Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'185.193.127.186'},body:body?JSON.stringify(body):undefined}),env)
  return {status:res.status,data:await res.json()}
 }
 const paid=()=>read({event:'cashin.confirmed',data:{...pix,status:'confirmed'}},pix.postback_url)
 return {db,read,calls,paid}
}
test('Tokens isolados e cifrados, métricas e envio de eventos sem dupla aprovação',async t=>{
 const {db,read,calls,paid}=setup(t)
 assert.equal((await read(null,undefined,'other')).status,403)
 assert.equal((await read({action:'save',service:'utm',token:'demo-secret',send:true,queryKey:'demo-query',dashboard:'dash'})).status,200)
 assert.equal((await read({action:'save',service:'x'})).status,200)
 assert.doesNotMatch(JSON.stringify((await read()).data),/demo-secret|demo-query/)
 const sale=await read({id:Date.now()+'-'+crypto.randomUUID(),description:'Teste',amount_cents:10000,customer:{name:'Cliente',email:'test@example.com'},trackingParameters:{utm_source:'lead-test'}},'/api/merchant/pix')
 assert.equal(sale.status,201,JSON.stringify(sale))
 assert.doesNotMatch(JSON.stringify([...db.values()]),/demo-secret|demo-query|test@example.com/)
 assert.equal((await paid()).status,200)
 await paid()
 assert.equal(calls.length,4)
 for(const domain of ['utmify','xtracky']){
  const items=calls.filter(i=>i.url.includes(domain))
  assert.deepEqual(items.map(i=>i.data.status),['waiting_payment','paid'])
  assert.equal(items[0].data.orderId,items[1].data.orderId)
 }
 assert.equal((await read({action:'summary'})).data.gross,5500)
})
test('Vega recusa URL revogada e deduplica sem creditar carteira',async t=>{
 const {read,db}=setup(t)
 const url=(await read({action:'save',service:'vega'})).data.link
 assert.ok(url)
 const event={transaction_token:'demo',status:'approved',total_price:'1000'}
 assert.equal((await read(event,url)).status,200)
 await read(event,url)
 assert.equal((await read()).data.events.length,1)
 assert.ok(!Array.from(db.keys()).some(k=>k.startsWith('pix-')))
 await read({action:'off',service:'vega'})
 assert.equal((await read(event,url)).status,403)
})
