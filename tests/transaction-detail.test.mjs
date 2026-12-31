import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import app from '../dist/server/index.js'
const sha=x=>createHash('sha256').update(x).digest('hex')
const origin='https://fuego.test',owner='a'.repeat(64),other='b'.repeat(64),admin='c'.repeat(64),session='d'.repeat(64),otherSession='e'.repeat(64)
function fixture(){
 const db=new Map(),writes=[];let seq=0
 const id=String(9999999999999-Date.now())+'-'+randomUUID(),saleKey='pix-orders/'+owner+'/'+id
 const set=(k,v)=>{const o={key:k,row:structuredClone(v),etag:'v'+(++seq)};db.set(k,o);return o}
 const now=Date.now(),row={id,reference:'order-123',description:'Example',amount_cents:3000,gateway_fee_cents:510,fee_cents:150,gateway_rate_bps:1700,status:'paid',provider_id:'provider-abc',external_id:id,channel:'api',created_at:now-60000,approved_at:now-10000,webhook_received_at:now-9999,confirmation_source:'webhook'}
 set('accounts/'+owner,{name:'Store',email:'store@example.test'})
 set('accounts/'+other,{name:'Other',email:'other@example.test'})
 set('admin/sessions/'+sha(admin),{expires:now+100000})
 set('sessions/'+sha(session),{id:owner,expires:now+100000})
 set('sessions/'+sha(otherSession),{id:other,expires:now+100000})
 set(saleKey,row)
 set('pulse/first/'+owner+'/'+id,{point:{label:'Teresina · PI',city:'Teresina',uf:'PI',country:'BR',level:4},t:now-61000,device:'Chrome · Android'})
 set('connector-events/'+owner+'/utm/'+sha(owner+'|'+id)+'/paid',{ok:true,result:'ok',at:now})
 set('connector-events/'+owner+'/x/'+sha(owner+'|'+id)+'/paid',{ok:false,result:'HTTP_503',at:now})
 const bucket={async get(k){const o=db.get(k);return o?{...o,json:async()=>structuredClone(o.row),text:async()=>String(o.row)}:null},async head(k){return db.get(k)??null},async list({prefix=''}){return {objects:[...db.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false}},async put(k,v,{onlyIf}={}){const prior=db.get(k);if(onlyIf?.etagMatches&&prior?.etag!==onlyIf.etagMatches||onlyIf?.etagDoesNotMatch==='*'&&prior)return null;writes.push(k);return set(k,JSON.parse(v))},async delete(k){db.delete(k)}}
 const env={KYC_BUCKET:bucket,FUEGO_PIXUP_CLIENT_ID:'mock',FUEGO_PIXUP_CLIENT_SECRET:'mock'}
 const req=(stage='overview',{as='merchant',account=owner,merchant=owner,body,requestOrigin=origin}={})=>{
  const isAdmin=as==='admin'||as==='fakeAdmin',cookie=as==='admin'?'__Host-fuego_admin='+admin:as==='other'?'__Host-fuego_session='+otherSession:as==='none'?'':'__Host-fuego_session='+session
  return app.fetch(new Request(origin+'/api/'+(isAdmin?'admin':'merchant')+'/transaction-detail?'+new URLSearchParams({sale:id,stage,...isAdmin?{merchant}:{}}),{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:requestOrigin,'X-Fuego-Account':account,...body?{'Content-Type':'application/json'}:{}},...body?{body:JSON.stringify(body)}:{}}),env,{waitUntil(){}})
 }
 return {req,db,set,row,saleKey,writes,id}
}
test('transaction detail isolates merchant ownership and financial margins',async t=>{
 const f=fixture();const net=t.mock.method(globalThis,'fetch',()=>{throw Error('No external calls')})
 const overview=await f.req();assert.equal(overview.status,200)
 const merchant=(await overview.json()).transaction
 assert.equal(merchant.finance.commission_cents,2490);assert.equal(merchant.finance.fee_cents,510)
 assert.equal(merchant.finance.provider_fee_cents,undefined);assert.equal(merchant.merchant,undefined)
 const a=await f.req('overview',{as:'admin'});assert.equal(a.status,200)
 const internal=(await a.json()).transaction
 assert.equal(internal.finance.provider_fee_cents,150);assert.equal(internal.finance.gross_margin_cents,360)
 assert.equal((await f.req('overview',{as:'other',account:other})).status,404)
 assert.equal((await f.req('overview',{as:'none'})).status,401)
 assert.equal((await f.req('overview',{as:'fakeAdmin'})).status,403)
 assert.equal((await f.req('overview',{account:other})).status,403)
 assert.equal(net.mock.callCount(),0)
})
test('route verifies actual stored origin and reports delivery failures; missing origin is not invented',async()=>{
 const f=fixture()
 const loc=await (await f.req('origin')).json();assert.equal(loc.state,'verified');assert.equal(loc.fields.city,'Teresina');assert.equal(loc.fields.state,'PI')
 f.db.delete('pulse/first/'+owner+'/'+f.id)
 assert.equal((await (await f.req('origin')).json()).state,'unavailable')
 const web=await (await f.req('webhooks')).json()
 assert.equal(web.state,'partial');assert.equal(web.fields.deliveries[0].state,'delivered');assert.equal(web.fields.deliveries[1].state,'failed')
 assert.equal((await f.req('webhooks',{body:{action:'retry',service:'utm'}})).status,409)
 assert.equal((await f.req('webhooks',{body:{action:'retry',service:'x'},requestOrigin:'https://other.test'})).status,403)
 assert.equal((await (await f.req('settlement')).json()).state,'verified')
 assert.deepEqual(f.db.get(f.saleKey).row,f.row)
})
test('acquirer checks exact IDs and value; differences never alter finance; MED uses Brasília time',async t=>{
 const f=fixture();let remoteStatus='confirmed',remoteAmount=30
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  const u=new URL(url)
  if(u.pathname==='/v2/oauth/token')return Response.json({access_token:'FAKE',expires_in:900})
  if(u.pathname==='/v2/account/transactions/list'){
   assert.equal(opts.method,'POST');const body=JSON.parse(opts.body);assert.equal(body.transaction_id,'provider-abc');assert.equal(body.external_id,f.id)
   return Response.json({success:true,data:{items:[{transaction_id:'provider-abc',external_id:f.id,currency:'BRL',amount:remoteAmount,status:remoteStatus,end_to_end_id:'E00000000123456789',payer:{bank_name:'Banco de teste',document:'PRIVATE',name:'PRIVATE'}}]}})
  }
  assert.equal(u.pathname,'/v2/account/infractions/detail');assert.equal(opts.method,'GET');assert.equal(u.searchParams.get('id'),'provider-abc')
  return Response.json({success:true,data:{id:'provider-abc',status:'OPENED',amount:'30.00',opened_at:'2026-12-26 12:30:00',response_deadline:'2026-12-28 12:30:00',transaction:{external_id:f.id},timeline:[]}})
 })
 const check=await(await f.req('acquirer')).json()
 assert.equal(check.state,'verified');assert.equal(check.fields.institution,'Banco de teste');assert.equal(check.fields.e2e_id,'E00000000123456789');assert.doesNotMatch(JSON.stringify(check),/PRIVATE/)
 remoteStatus='pending';assert.equal((await(await f.req('acquirer')).json()).state,'divergent')
 remoteAmount=31;assert.equal((await(await f.req('acquirer')).json()).state,'divergent')
 const med=await(await f.req('med')).json();assert.equal(med.state,'verified');assert.equal(med.fields.opened_at,'2026-12-26T15:30:00.000Z')
 assert.deepEqual(f.db.get(f.saleKey).row,f.row)
 assert.ok(!f.writes.some(k=>k.startsWith('pix-orders/')||k.startsWith('pix-withdrawals/')))
})
