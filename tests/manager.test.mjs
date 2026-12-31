import {test} from 'node:test'
import assert from 'node:assert/strict'
import {managerChat} from '../dist/server/index.js'
const id='a'.repeat(64)
const bucket={get:async k=>({json:async()=>k.startsWith('sessions/')?{id,expires:Date.now()+50000}:k.startsWith('accounts/')?{name:'Demo'}:null}),head:async()=>null}
async function send(data,origin='https://example.org',token='b'.repeat(64)){
 const path='/api/merchant/chat'
 return (await managerChat(new Request('https://example.org'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:'__Host-fuego_session='+token},body:JSON.stringify({owner:id,...data})}),{KYC_BUCKET:bucket},path)).status
}
test('chat requires login and same origin',async()=>{
 assert.equal(await send({op:'view'},undefined,''),401)
 assert.equal(await send({op:'view'},'https://other.test'),403)
})
test('chat isolates merchants and restricts management',async()=>{
 for(const op of ['view','send','file','older'])assert.equal(await send({op,owner:'c'.repeat(64)}),409)
 for(const op of ['list','config'])assert.equal(await send({op}),400)
 assert.equal(await send({op:'send',nonce:crypto.randomUUID(),body:'',file:'data:text/html;base64,AAAA'}),400)
})
