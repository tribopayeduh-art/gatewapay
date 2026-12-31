import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app from '../dist/server/index.js'
import {readFileSync} from 'node:fs'
const sha=x=>createHash('sha256').update(x).digest('hex')
const token='2'.repeat(64),origin='https://fuego.test'
const sample=i=>({id:String(i),provider_id:'pix'+i,status:'pending',amount_cents:10000,gateway_fee_cents:1700,created_at:new Date().toISOString()})
test('100 Pix pendentes não creditam saldo, uma aprovação credita uma vez',async()=>{
 const db=new Map([['accounts/a',{}],['sessions/'+sha(token),{id:'a',expires:Date.now()+100000}]])
 for(let i=0;i<100;i++)db.set('pix-orders/a/'+i,sample(i))
 const env={KYC_BUCKET:{
 async list({prefix}){return {objects:[...db.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key,etag:key+db.get(key).status})),truncated:false}},
 async head(k){return db.has(k)},async get(k){return db.has(k)?{etag:k+db.get(k).status,json:async()=>db.get(k)}:null},async put(k,v){db.set(k,JSON.parse(v))}}}
 async function read(){
 const res=await app.fetch(new Request(origin+'/api/merchant/pix?fresh=1',{headers:{Origin:origin,Cookie:'__Host-fuego_session='+token,'X-Fuego-Account':'a'}}),env)
 const body=await res.json()
 assert.equal(res.status,200,body.error)
 return body.financials
 }
 const initial=await read()
 assert.equal(initial.pending_count,100)
 assert.equal(initial.available_cents,0)
 db.set('pix-orders/a/1',{...sample(1),status:'paid',approved_at:new Date().toISOString()})
 for(let n=0;n<2;n++){
 const after=await read()
 assert.equal(after.pending_count,99)
 assert.equal(after.available_cents,8300)
 }
})
test('Tesouraria separa expirados e identifica IDs repetidos e dados incompletos',()=>{
 const source=readFileSync('server/live-pix.mjs','utf8')
 const check=Function(source.match(/function isOpenCharge[^]*?\n}/)[0]+'\n'+source.match(/function checkOrders[^]*?\n}/)[0]+'\nreturn checkOrders')()
 const approved={...sample(3),status:'paid',approved_at:new Date().toISOString()}
 assert.deepEqual(check([sample(0),{...sample(1),expires_at:'2020-01-01'},approved,{...approved,approved_at:null}].map(row=>({row}))),{approved:2,open:1,open_cents:10000,duplicates:1,incomplete:1})
})
