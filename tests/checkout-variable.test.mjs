import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const origin='https://fuego.test',merchant='a'.repeat(64),other='b'.repeat(64),session='e'.repeat(64)
const style={name:'Loja de teste',color:'#2454e6'}
function fixture(){
 const db=new Map()
 let version=0
 const put=(k,value)=>{const r={value,etag:String(++version)};db.set(k,r);return r}
 put('accounts/'+merchant,JSON.stringify({name:'Loja de teste'}))
 put('accounts/'+other,JSON.stringify({name:'Outra loja'}))
 put('sessions/'+sha(session),JSON.stringify({id:merchant,expires:Date.now()+600000}))
 const bucket={
  async get(k){const r=db.get(k);return r?{...r,text:async()=>r.value,json:async()=>JSON.parse(r.value)}:null},
  async head(k){return db.get(k)||null},
  async put(k,v,opts){const r=db.get(k);if(opts?.onlyIf?.etagDoesNotMatch==='*'&&r||opts?.onlyIf?.etagMatches&&r?.etag!==opts.onlyIf.etagMatches)return null;return put(k,v)}
 }
 const env={KYC_BUCKET:bucket,FUEGO_PIXUP_CLIENT_ID:'test-id',FUEGO_PIXUP_CLIENT_SECRET:'test-secret'}
 const apiToken='sf_pix_'+merchant+'.'+'c'.repeat(64)
 put('pix-api-keys/'+merchant,JSON.stringify({tokens:[{digest:sha(apiToken)}]}))
 const charge=(body,bearer=apiToken)=>app.fetch(new Request(origin+'/api/v1/pix/charges',{method:'POST',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},body:JSON.stringify(body)}),env)
 const merchantReq=(body,account=merchant,cookie=session)=>app.fetch(new Request(origin+'/api/merchant/checkout',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Fuego-Account':account,Cookie:'__Host-fuego_session='+cookie},body:JSON.stringify(body)}),env)
 const buy=(body,site=origin)=>app.fetch(new Request(origin+'/api/checkout',{method:'POST',headers:{Origin:site,'Content-Type':typeof body==='string'?'text/plain':'application/json'},body:typeof body==='string'?body:JSON.stringify(body)}),env)
 const link=async config=>{const r=await merchantReq({...style,mode:'variable',description:'Depósito',min_cents:100,max_cents:10000,days:7,...config});assert.equal(r.status,201,await r.clone().text());return (await r.json()).token}
 const orders=()=>[...db.entries()].filter(([k])=>k.startsWith('pix-orders/')).map(([key,v])=>({key,...JSON.parse(v.value)}))
 return {db,put,merchantReq,buy,link,orders,charge}
}
test('Link de valor livre: autenticação, limites, nenhum Pix antecipado, isolamento e validade',async t=>{
 const f=fixture(),network=t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected network')})
 const cfg={...style,mode:'variable',description:'Depósito',min_cents:100,max_cents:10000}
 assert.equal((await f.merchantReq(cfg,other)).status,403)
 assert.equal((await f.merchantReq(cfg,merchant,'')).status,401)
 for(const data of [{receiver_name:'x'.repeat(49)},{receiver_name:{}},{min_cents:0},{min_cents:10001},{max_cents:100000001},{days:31},{description:''}]){
  assert.equal((await f.merchantReq({...cfg,...data})).status,400)
 }
 const token=await f.link(),view=await(await f.buy(token)).json()
 assert.equal(view.status,'choose_amount')
 assert.equal(view.description,'Depósito')
 assert.equal(view.min_cents,100)
 assert.equal(view.max_cents,10000)
 assert.equal(view.amount,undefined)
 assert.equal(view.owner,undefined)
 assert.equal(view.code,undefined)
 assert.equal(f.orders().length,0)
 for(const amount_cents of [0,99,10001,100.1,'500']){
  assert.ok([400,422].includes((await f.buy({token,attempt:randomUUID(),amount_cents})).status))
 }
 assert.equal((await f.buy({token,attempt:randomUUID(),amount_cents:500},'https://wrong.test')).status,403)
 f.put('admin/merchant-settings/'+merchant,JSON.stringify({max_cents:400}))
 assert.equal((await(await f.buy(token)).json()).max_cents,400)
 assert.equal((await f.buy({token,attempt:randomUUID(),amount_cents:500})).status,422)
 f.put('suspended/'+merchant,'blocked')
 assert.equal((await f.buy(token)).status,403)
 f.db.delete('suspended/'+merchant)
 const key='checkout-links/'+sha(token),record=JSON.parse(f.db.get(key).value)
 f.put(key,JSON.stringify({...record,until:Date.now()-1}))
 assert.equal((await f.buy(token)).status,404)
 assert.equal(f.orders().length,0)
 assert.equal(network.mock.callCount(),0)
})
test('Cada comprador tem cobrança distinta, idempotência inclusive concorrente e saldo não é creditado no Pix pendente',async t=>{
 const f=fixture(),token=await f.link({receiver_name:'Nome comercial do link'})
 f.put('admin/payment-routes/'+merchant,JSON.stringify({active_route:'pixup',planned_route:'asaas'}))
 assert.equal((await(await f.buy(token)).json()).receiver_name,'Nome comercial do link')
 let calls=0
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  const path=new URL(url).pathname
  if(path==='/v2/oauth/token')return Response.json({access_token:'MOCK',expires_in:900})
  assert.equal(path,'/v2/transactions/cashin')
  const body=JSON.parse(opts.body)
  assert.equal(body.receiver_name,undefined)
  calls++
  return Response.json({success:true,data:{external_id:body.external_id,currency:'BRL',transaction_id:'mock-'+calls,status:'pending',amount:body.amount,fee:0,payment_info:{qrcode:'fake-pix-'+calls,expires_at:new Date(Date.now()+1800000).toISOString()}}})
 })
 const first={token,attempt:randomUUID(),amount_cents:1250,receiver_name:'Nome enviado pelo comprador'}
 const [r1,r2]=await Promise.all([f.buy(first),f.buy(first)])
 assert.ok(r1.ok,await r1.clone().text());assert.ok(r2.ok,await r2.clone().text())
 const firstResult=await r1.json(),secondResult=await r2.json()
 const retry=await f.buy(first);assert.equal(retry.status,200,await retry.clone().text())
 const a=await retry.json()
 assert.equal(a.status,'pending');assert.match(a.token,/^[a-f0-9]{64}$/)
 if(firstResult.token)assert.equal(firstResult.token,a.token)
 if(secondResult.token)assert.equal(secondResult.token,a.token)
 assert.equal(calls,1)
 assert.equal((await f.buy({...first,amount_cents:1300})).status,409)
 const b=await (await f.buy({token,attempt:randomUUID(),amount_cents:2000})).json()
 assert.notEqual(a.token,b.token)
 const av=await(await f.buy(a.token)).json(),bv=await(await f.buy(b.token)).json()
 assert.equal(av.amount,1250);assert.equal(bv.amount,2000)
 assert.equal(av.receiver_name,'Nome comercial do link');assert.equal(bv.receiver_name,'Nome comercial do link')
 assert.equal(av.status,'pending');assert.equal(bv.status,'pending')
 assert.notEqual(av.code,bv.code)
 assert.equal((await(await f.buy(token)).json()).status,'choose_amount')
 assert.equal((await f.buy({token:a.token,attempt:randomUUID(),amount_cents:500})).status,404)
 assert.equal(calls,2)
 const rows=f.orders()
 assert.equal(rows.length,2);assert.ok(rows.every(r=>r.key.startsWith('pix-orders/'+merchant+'/')&&r.status==='pending'&&r.payment_route==='pixup'))
 assert.equal(rows.find(r=>r.amount_cents===1250).gateway_fee_cents,213)
})


test('API Pix autenticada: supera a antiga cota de 12 e mantém identidade, valor e referência',async t=>{
 const f=fixture()
 const limiter='attempts/'+sha('pix-create|'+merchant+'|'+Math.floor(Date.now()/600000))
 f.put(limiter,'12')
 let calls=0
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  const path=new URL(url).pathname
  if(path==='/v2/oauth/token')return Response.json({access_token:'MOCK',expires_in:900})
  assert.equal(path,'/v2/transactions/cashin')
  const body=JSON.parse(opts.body);calls++
  return Response.json({data:{external_id:body.external_id,currency:'BRL',transaction_id:'api-mock-'+calls,status:'pending',amount:body.amount,fee:0,payment_info:{qrcode:'fake-pix-'+calls,expires_at:new Date(Date.now()+1800000).toISOString()}}})
 })
 const data=i=>({reference:'volume-'+i,amount_cents:2500})
 const results=await Promise.all(Array.from({length:32},(_,i)=>f.charge(data(i))))
 for(const r of results){assert.equal(r.status,201,await r.clone().text());assert.equal((await r.json()).status,'pending')}
 assert.equal(calls,32)
 assert.equal(f.db.get(limiter).value,'12')
 const both=await Promise.all([f.charge(data(33)),f.charge(data(33))])
 for(const r of both)assert.ok(r.ok,await r.clone().text())
 assert.equal(calls,33)
 assert.equal((await f.charge(data(33))).status,200)
 assert.equal((await f.charge({...data(33),amount_cents:2600})).status,409)
 assert.equal((await f.charge(data(34),'wrong')).status,401)
 f.put('admin/merchant-settings/'+merchant,JSON.stringify({max_cents:2400}))
 assert.equal((await f.charge(data(35))).status,422)
 f.put('suspended/'+merchant,'blocked')
 assert.equal((await f.charge(data(36))).status,401)
 assert.equal(calls,33)
 assert.ok(f.orders().every(row=>row.status==='pending'))
})
test('Checkout anônimo conserva limite local de criação Pix',async t=>{
 const f=fixture(),token=await f.link()
 const limiter='attempts/'+sha('pix-create|'+merchant+'|'+Math.floor(Date.now()/600000))
 f.put(limiter,'12')
 const network=t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected network')})
 const r=await f.buy({token,attempt:randomUUID(),amount_cents:2500})
 assert.equal(r.status,429,await r.clone().text())
 assert.equal((await r.json()).error,'RATE_LIMIT')
 assert.equal(network.mock.callCount(),0)
})
