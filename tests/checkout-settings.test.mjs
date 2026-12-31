import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const sale=Date.now()+'-'+crypto.randomUUID()
const token='1'.repeat(64),origin='https://fuego.test'
function setup(){
 const db=new Map([['accounts/a',{}],['sessions/'+sha(token),{id:'a',expires:Date.now()+100000}],['pix-orders/a/'+sale,{status:'pending',amount_cents:1250,pix_code:'SAMPLE'}]])
 const env={KYC_BUCKET:{async head(k){return db.has(k)},async get(k){return db.has(k)?{json:async()=>db.get(k)}:null},async put(k,v,opts){if(opts?.onlyIf?.etagDoesNotMatch==='*'&&db.has(k))return null;db.set(k,JSON.parse(v));return {etag:k}}}}
 const merchant=(method,body,account='a',cookie=token)=>app.fetch(new Request(origin+'/api/merchant/checkout',{method,headers:{Origin:origin,Cookie:'__Host-fuego_session='+cookie,'X-Fuego-Account':account,'Content-Type':'application/json'},body:JSON.stringify(body)}),env)
 const buyer=async key=>(await app.fetch(new Request(origin+'/api/checkout',{method:'POST',headers:{Origin:origin},body:key}),env)).json()
 return {merchant,buyer,db}
}
const style={name:'Loja',color:'#123456',mark:true,timer:false,guide:false,theme:'night',qr:'large',shape:'round',copy:'pix',thanks:'order'}
test('Preferências isoladas por conta, validação e sessão',async()=>{
 const {merchant}=setup()
 assert.equal((await merchant('GET',undefined,'a','')).status,401)
 assert.equal((await merchant('PUT',style,'b')).status,403)
 assert.equal((await merchant('PUT',{...style,theme:'xyz'})).status,400)
 assert.equal((await merchant('PUT',{...style,timer:'true'})).status,400)
 assert.equal((await merchant('PUT',style)).status,200)
 assert.deepEqual((await(await merchant('GET')).json()).appearance,style)
})
test('Links preservam a aparência e o valor do Pix',async()=>{
 const {merchant,buyer}=setup()
 const link=async()=> (await(await merchant('POST',{sale,name:'Antes',color:'#222222'})).json()).token
 const old=await link()
 await merchant('PUT',style)
 const next=await link()
 await merchant('PUT',{...style,name:'Outra',shape:'straight'})
 assert.equal((await buyer(old)).name,'Antes')
 const result=await buyer(next)
 assert.deepEqual(result.appearance,style)
 assert.equal(result.amount,1250)
 assert.equal(result.status,'pending')
 assert.equal((await buyer(await link())).name,'Outra')
})


test('Nome comercial por link de valor fixo é independente do visual, saldo e Pix real',async()=>{
 const {merchant,buyer,db}=setup()
 await merchant('PUT',style)
 const create=async receiver_name=>{
  const response=await merchant('POST',{sale,...style,...(receiver_name===undefined?{}:{receiver_name})})
  assert.equal(response.status,200,await response.clone().text())
  return response.json()
 }
 const first=await create('  Loja Vitória  '),second=await create('Loja Central'),standard=await create()
 const a=await buyer(first.token),b=await buyer(second.token)
 assert.equal(a.receiver_name,'Loja Vitória')
 assert.equal(b.receiver_name,'Loja Central')
 assert.equal((await buyer(first.token)).receiver_name,'Loja Vitória')
 assert.equal((await buyer(standard.token)).receiver_name,style.name)
 assert.deepEqual(a.appearance,style)
 assert.equal(a.name,style.name)
 assert.equal(a.amount,1250);assert.equal(a.code,'SAMPLE');assert.equal(a.status,'pending')
 assert.equal(db.get('pix-orders/a/'+sale).pix_code,'SAMPLE')
 assert.equal((await(await merchant('GET')).json()).appearance.name,style.name)
 for(const receiver_name of [null,123,'   ','a'.repeat(49),'Loja\u202eXYZ','Loja\nNome']){
  const response=await merchant('POST',{sale,...style,receiver_name})
  assert.equal(response.status,400)
  assert.equal((await response.json()).error,'INVALID_CHECKOUT_RECEIVER')
 }
 const key='checkout-links/'+sha(first.token)
 const {receiver_name,...legacy}=db.get(key)
 db.set(key,legacy)
 assert.equal((await buyer(first.token)).receiver_name,style.name)
})
