import test from 'node:test'
import assert from 'node:assert/strict'
import {canonicalIP,manageIP,deniedIP,adminApi,hosted} from '../dist/server/index.js'
test('Normaliza IPv6 e rejeita entradas inválidas',()=>{
 assert.equal(canonicalIP('2001:0DB8::01'),'2001:db8::1')
 assert.equal(canonicalIP('::ffff:192.0.2.1'),'192.0.2.1')
 for(const s of ['1.2','1.2.3.256','1.2.3.4/24','*','1.1.1.1,2.2.2.2','::1%eth',''])assert.equal(canonicalIP(s),'')
})
test('Controle de IP, isolamento administrativo e desbloqueio',async()=>{
 const m=new Map(),bucket={put:(k,v)=>m.set(k,v),delete:k=>m.delete(k),head:k=>m.has(k),list:({prefix})=>({objects:[...m.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))})}
 const path='/api/admin/ip-blocks',env={KYC_BUCKET:bucket}
 const req=(ip,body)=>new Request('https://example.org'+path,{headers:{'CF-Connecting-IP':ip,Origin:'https://example.org'},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 const act=(ip,action='block')=>manageIP(req('192.0.2.1',{ip,action}),bucket)
 assert.equal((await adminApi(req('192.0.2.1',{ip:'192.0.2.2',action:'block'}),env,path)).status,401)
 assert.equal((await act('::ffff:c000:201')).status,409)
 for(const ip of ['203.0.113.9','2001:db8::1']){
  assert.equal((await act(ip)).status,200)
  assert.equal(await deniedIP(req(ip),bucket),true)
  assert.equal((await hosted({}).fetch(req(ip),env)).status,403)
  assert.deepEqual((await (await manageIP(req('192.0.2.1'),bucket)).json()).items,[ip])
  assert.equal((await act(ip,'unblock')).status,200)
  assert.equal(await deniedIP(req(ip),bucket),false)
 }
})
