import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const origin='https://fuego.test'
function setup(t,state='RESPONDED',withWindow=false){
 const db=new Map()
 for(const owner of ['a','b']){
  db.set('accounts/'+owner,{})
  db.set('sessions/'+sha(owner.repeat(64)),{id:owner,expires:Date.now()+60000})
  db.set('pix-orders/'+owner+'/sale-'+owner,{id:'sale-'+owner,provider_id:'bank-'+owner,status:'paid',created_at:new Date().toISOString(),gateway_fee_cents:850,amount_cents:5000,reference:'order-'+owner})
 }
 const env={FUEGO_PIXUP_CLIENT_ID:'demo',FUEGO_PIXUP_CLIENT_SECRET:'demo',KYC_BUCKET:{
 async get(k){return db.has(k)?{json:async()=>db.get(k),etag:k}:null},async head(k){return db.has(k)},
 async put(k,v){db.set(k,JSON.parse(v));return {etag:k}},
 async list({prefix}){return {objects:[...db.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key,etag:key}))}}
 }}
 const now=Date.now(),stamp=ms=>new Date(now+ms).toISOString()
 if(withWindow){
  for(const name of ['recent','older','missing','future']){
   db.set('pix-orders/a/sale-'+name,{id:'sale-'+name,provider_id:'bank-'+name,status:'paid',created_at:stamp(-86400000*5),amount_cents:5000,reference:'order-'+name})
  }
  for(const [owner,name,date] of [['a','recent-refund',stamp(-3600000)],['a','old-refund',stamp(-90000000)],['a','unknown-refund',null],['b','private-refund',stamp(-3600000)]]){
   db.set('pix-orders/'+owner+'/'+name,{id:name,provider_id:'bank-'+name,reference:name,status:'refunded',amount_cents:5000,created_at:stamp(-86400000*10),refunded_at:date,...name==='recent-refund'?{refunded_cents:1200}:{}})
  }
 }
 const calls=[]
 t.mock.method(globalThis,'fetch',async (url,opts)=>{
  const u=new URL(url)
  if(u.pathname.endsWith('/token'))return Response.json({access_token:'test',expires_in:900})
  assert.equal(opts.method,'GET')
  calls.push(url)
  const id=u.searchParams.get('id')
  if(id)return Response.json({data:{id,status:state,amount:'25.00',payer:{document:'hidden'},balances:{old:100},responses:[{evidence:[{url:'hidden'}]}],timeline:[{to_status:'RESPONDED'}]}})
  if(withWindow&&u.searchParams.get('period')==='7d'){
   const brt=new Date(now-3600000-3*3600000).toISOString().slice(0,19).replace('T',' ')
   return Response.json({data:{items:[
    {id:'bank-recent',currency:'BRL',status:'awaiting_defense',amount:25,created_at:brt,description:'Motivo da contestação',can_contest:true},
    {id:'bank-older',currency:'BRL',status:'closed',amount:25,created_at:stamp(-90000000)},
    {id:'bank-b',currency:'BRL',status:'closed',amount:25,created_at:stamp(-1000)},
    {id:'bank-missing',currency:'BRL',status:'closed',amount:25},
    {id:'bank-future',currency:'BRL',status:'closed',amount:25,created_at:stamp(3600000)}
   ],pagination:{page:1,has_more:false}}})
  }
  if(u.searchParams.get('period')==='7d')return Response.json({error:{code:'CREDENTIAL_PERMISSION_DENIED'}},{status:403})
  const page=Number(u.searchParams.get('page'))
  return Response.json({data:{widgets:{total_meds:500},items:[{id:page===1?'bank-b':'bank-a',currency:'BRL',status:page===1?'closed':'awaiting_defense',amount:25}],pagination:{page,has_more:page===1}}})
 })
 async function read(owner,query='',header=owner){
  const r=await app.fetch(new Request(origin+'/api/merchant/med'+query,{headers:{Cookie:'__Host-fuego_session='+owner.repeat(64),'X-Fuego-Account':header}}),env)
  return {status:r.status,data:await r.json()}
 }
 async function balance(){
  const r=await app.fetch(new Request(origin+'/api/merchant/pix?fresh=1',{headers:{Cookie:'__Host-fuego_session='+'a'.repeat(64),'X-Fuego-Account':'a'}}),env)
  return (await r.json()).financials.available_cents
 }
 return {calls,read,balance}
}
test('MED filtra todas as páginas antes de responder e não compartilha os totais',async t=>{
 const {read}=setup(t)
 for(const seller of ['a','b']){
  const {data,status}=await read(seller)
  assert.equal(status,200,JSON.stringify(data))
  assert.deepEqual(data.items.map(v=>v.sale),['sale-'+seller])
  assert.equal(data.widgets,undefined)
  assert.equal(data.items[0].amount_cents,2500)
 }
})
test('MED bloqueia venda de outra loja antes de chamar a API e protege dados internos',async t=>{
 const {calls,read}=setup(t)
 assert.equal((await read('a','?sale=sale-b')).status,404)
 assert.equal((await read('a','','b')).status,403)
 assert.equal((await read('a','?sale=../b')).status,404)
 assert.equal(calls.length,0)
 const {data}=await read('a','?sale=sale-a')
 assert.equal(data.responses[0].files,1)
 assert.doesNotMatch(JSON.stringify(data),/hidden|balances|payer/)
 assert.equal((await read('a','?period=7d')).data.error,'MED_PERMISSION')
})
for(const state of ['OPENED','RESPONDED','LOST','WON','CANCELED']){
 test('MED '+state+' mantém saldo da loja',async t=>{
  const {balance,read}=setup(t,state)
  assert.equal(await balance(),4150)
  assert.equal((await read('a')).status,200)
  assert.equal((await read('a','?sale=sale-a')).data.status,state)
  assert.equal(await balance(),4150)
 })
}

test('MED últimas 24 horas usa período suportado, interpreta Brasília, exclui antigas, futuras, sem data e outras lojas',async t=>{
 const {read,calls}=setup(t,'RESPONDED',true)
 const {status,data}=await read('a','?period=24h')
 assert.equal(status,200,JSON.stringify(data))
 assert.deepEqual(data.items.map(r=>r.sale),['sale-recent'])
 assert.equal(data.items[0].reason,'Motivo da contestação')
 assert.equal(data.items[0].original_cents,5000)
 assert.equal(data.undated_count,1)
 assert.equal(Date.parse(data.window_to)-Date.parse(data.window_from),86400000)
 assert.equal(new URL(calls[0]).searchParams.get('period'),'7d')
 assert.equal((await read('a','?period=1h')).status,422)
})
test('Histórico de devoluções é somente leitura e separado por loja, com 24h e data/valor não inventados',async t=>{
 const {read,calls}=setup(t,'RESPONDED',true)
 const {data,status}=await read('a','?view=refunds&period=24h')
 assert.equal(status,200,JSON.stringify(data))
 assert.deepEqual(data.items.map(r=>r.sale),['recent-refund'])
 assert.equal(data.items[0].refund_cents,1200)
 assert.equal(data.items[0].original_cents,5000)
 assert.equal(data.undated_count,1)
 const all=await read('a','?view=refunds&period=all')
 assert.equal(all.data.items.length,3)
 const unknown=all.data.items.find(r=>r.sale==='unknown-refund')
 assert.equal(unknown.refunded_at,null)
 assert.equal(unknown.refund_cents,null)
 assert.equal(calls.length,0)
 assert.equal((await read('a','?view=refunds&period=all','b')).status,403)
})
