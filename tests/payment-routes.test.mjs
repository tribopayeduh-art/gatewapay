import {test} from 'node:test'
import assert from 'node:assert/strict'
import {asaasPrepareCharge,asaasReadQr,asaasReadCharge,calculateRouteStats} from '../server/payment-routes.mjs'
test('Dormant Asaas adapter uses authenticated Pix requests and never calls live providers during tests',async()=>{
 const calls=[],transport=async(url,opts)=>{calls.push({url,opts});return Response.json({id:'pay_abc'})}
 const config={environment:'sandbox',accessToken:'fake-token'}
 await asaasPrepareCharge(config,{customer:'cus_123',amount_cents:2590,dueDate:'2026-12-30',reference:'saf-ref'},transport)
 await asaasReadQr(config,'pay_abc',transport)
 await asaasReadCharge(config,'pay_abc',transport)
 assert.equal(calls[0].url,'https://api-sandbox.asaas.com/v3/payments')
 assert.equal(calls[0].opts.headers.access_token,'fake-token')
 assert.deepEqual(JSON.parse(calls[0].opts.body),{customer:'cus_123',billingType:'PIX',value:25.9,dueDate:'2026-12-30',externalReference:'saf-ref'})
 assert.equal(calls[1].url,'https://api-sandbox.asaas.com/v3/payments/pay_abc/pixQrCode')
 assert.equal(calls[2].url,'https://api-sandbox.asaas.com/v3/payments/pay_abc')
 await assert.rejects(asaasPrepareCharge(config,{amount_cents:100},transport),/ASAAS_INVALID_CHARGE/)
 assert.equal(calls.length,3)
})
test('Historical route and conversion are not rewritten by seller assignment; duplicates are marked partial',()=>{
 const now=Date.now(),d=new Date(now).toISOString()
 const row={provider_id:'pix1',status:'paid',amount_cents:100,created_at:d}
 const result=calculateRouteStats([{row},{row},{row:{...row,provider_id:'asaas1',payment_route:'asaas'}},{row:{...row,provider_id:'alien',payment_route:'unknown'}}],[{active_route:'pixup',planned_route:'asaas'}],7,now)
 assert.equal(result.routes[0].amount_cents,100)
 assert.equal(result.routes[1].amount_cents,100)
 assert.equal(result.routes[1].assigned,0)
 assert.equal(result.duplicates,1)
 assert.equal(result.unknown,1)
 assert.equal(result.partial,true)
})

import {pingouRouteRequest,normalizeRoutePayment,selectChargeRoute,routeProbe} from '../server/payment-routes.mjs'
test('Pingou uses separated environment, bearer authentication and unique reference',async()=>{
 const calls=[],transport=async(url,opts)=>{calls.push({url,opts});return Response.json({success:true,data:{id:'p1'}})}
 await pingouRouteRequest({environment:'production',accessToken:'fake'},'/api/v1/pix/charge',{method:'POST',body:{amount:25,external_id:'abc'}},transport)
 await pingouRouteRequest({environment:'sandbox',accessToken:'fake'},'/api/v1/pix/status?external_id=abc',{},transport)
 assert.equal(calls[0].url,'https://api.pingocash.com.br/api/v1/pix/charge')
 assert.equal(calls[0].opts.headers.Authorization,'Bearer fake')
 assert.equal(calls[1].url,'https://api.pingocash.com.br/sandbox/api/v1/pix/status?external_id=abc')
 assert.equal(calls[0].opts.redirect,'error')
 await assert.rejects(pingouRouteRequest({environment:'production',accessToken:'fake'},'/api/v1/pix/../balance',{},transport),/PINGOU_INVALID_PATH/)
 assert.equal(calls.length,2)
})
test('No alternate credit on pending or invalid amount, identity, currency, external reference or direction',()=>{
 const raw={id:'p1',external_id:'ref',type:'pix_in',currency:'BRL',amount:25,status:'pending'}
 assert.equal(normalizeRoutePayment('pingou',raw,'ref',2500).status,'pending')
 assert.equal(normalizeRoutePayment('pingou',{...raw,status:'paid'},'ref',2500).status,'paid')
 for(const incorrect of [{amount:2.5},{id:'p2'},{external_id:'wrong'},{currency:'USD'},{type:'pix_out'},{status:'completed'}]){
  assert.equal(normalizeRoutePayment('pingou',{...raw,...incorrect},'ref',2500,'p1'),null)
 }
 const asaas={id:'pay_abc',externalReference:'ref',value:25,status:'CONFIRMED',billingType:'PIX'}
 assert.equal(normalizeRoutePayment('asaas',asaas,'ref',2500).status,'pending')
 assert.equal(normalizeRoutePayment('asaas',{...asaas,status:'RECEIVED'},'ref',2500).status,'paid')
 assert.equal(normalizeRoutePayment('asaas',{...asaas,billingType:'CREDIT_CARD'},'ref',2500),null)
})
test('Route selection pins a production credential version, only uses configured fallback before reservation',async()=>{
 const maps=new Map(),env={KYC_BUCKET:{get:async key=>maps.has(key)?{json:async()=>maps.get(key)}:null}}
 assert.deepEqual(await selectChargeRoute(env,'merchant'),{route:'pixup'})
 maps.set('admin/payment-routes/merchant',{active_route:'pingou'})
 maps.set('admin/routes/v1/pingou',{mode:'active',versions:{production:'p-v1'}})
 assert.deepEqual(await selectChargeRoute(env,'merchant'),{route:'pingou',version:'p-v1'})
 maps.set('admin/routes/v1/pingou',{mode:'maintenance',versions:{production:'p-v1'}})
 await assert.rejects(selectChargeRoute(env,'merchant'),/PAYMENT_ROUTE_UNAVAILABLE/)
 maps.set('admin/routes/v1/pingou',{mode:'maintenance',fallback_to_pixup:true,versions:{production:'p-v1'}})
 assert.deepEqual(await selectChargeRoute(env,'merchant'),{route:'pixup'})
})
test('A provider connection test reports actual balance response or a sanitized failure',async()=>{
 const config={environment:'sandbox',accessToken:'fake'}
 const valid=await routeProbe('pingou',config,async()=>Response.json({success:true,data:{balance:10.23,currency:'BRL'}}))
 assert.equal(valid.ok,true);assert.equal(valid.balance_cents,1023)
 const failed=await routeProbe('pingou',config,async()=>new Response('secret provider message',{status:403}))
 assert.equal(failed.ok,false);assert.equal(failed.code,'PINGOU_HTTP_403')
 assert.equal(Object.values(failed).includes('secret provider message'),false)
})
