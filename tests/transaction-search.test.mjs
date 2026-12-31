import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const src=readFileSync('dist/admin.js','utf8')
function fixture(api){
 const ctx=vm.createContext({api,session:true,document:{hidden:false,addEventListener(){}},mount:{addEventListener(){}},section:'transactions',URLSearchParams,markUpdated(){},markUpdateError(){},setTimeout:fn=>fn(),frames:[]})
 vm.runInContext(src.slice(src.indexOf('const financeTitles='),src.indexOf('function operationView()'))+
  ';txPaint=d=>{txProject(d);frames.push(d.rows?.length)};globalThis.d=ledgerState(section)',ctx)
 return ctx
}
const page=n=>({items:[{type:'cashin',id:'id'+n,reference:'ref'+n,e2e_id:'E000'+n,amount:n,created_at:'2026-12-0'+n}],next:n<6})
const linked=b=>({items:b.batches.flatMap(x=>x.items.map(r=>({...r,merchant_name:'João '+r.amount,link:'pair'})))})
test('First page before background batches and search across pages',async()=>{
 const batches=[]
 const c=fixture(async(url,body)=>{
  if(body){batches.push(body.batches.length);return linked(body)}
  return page(Number(new URLSearchParams(url.split('?')[1]).get('page')))
 })
 await c.txLoad(c.d)
 assert.ok(c.frames.indexOf(1)<c.frames.indexOf(6))
 assert.deepEqual(batches,[1,4,1])
 assert.equal(c.d.total,6)
 c.d.filters={q:'joao E0005',kind:'cashin',min:4,max:6,order:'low',size:10}
 c.txProject(c.d)
 assert.equal(c.d.items[0].id,'id5')
 c.d.filters.q=''
 c.txProject(c.d)
 assert.equal(c.d.items[0].id,'id4')
})
test('Failure resumes without losing or duplicating the first page',async()=>{
 let fail=true
 const c=fixture(async(url,b)=>{
  if(b)return linked(b)
  const n=Number(new URLSearchParams(url.split('?')[1]).get('page'))
  if(n===3&&fail){fail=false;throw Error()}
  return page(n)
 })
 await c.txLoad(c.d)
 assert.equal(c.d.paused,true)
 assert.equal(c.d.total,2)
 await c.txLoad(c.d,false,true)
 assert.equal(c.d.total,6)
 assert.equal(c.d.paused,false)
})
test('Older fetch cannot overwrite a new filter',async()=>{
 let release,first=true
 const c=fixture(async(url,b)=>{
  if(b)return linked(b)
  if(first){first=false;return new Promise(r=>{release=r})}
  return page(6)
 })
 const old=c.txLoad(c.d)
 await c.txLoad(c.d)
 release(page(1))
 await old
 assert.equal(c.d.total,1)
 assert.equal(c.d.items[0].id,'id6')
})
