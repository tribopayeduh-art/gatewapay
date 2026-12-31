import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const src=readFileSync('dist/admin.js','utf8')
function browserFixture({failed=false}={}){
 const all=Array.from({length:24},(_,i)=>({id:String(i),name:'Seller '+i}))
 const calls=[]
 let count=0,peak=0,paints=0,updated=0,errors=0
 const c=vm.createContext({Date,URLSearchParams,AbortSignal,Promise,Map,Set,Array,Number,CSS:{escape:String},
  session:{},section:'accounts',merchantListLoading:false,merchantListLoaded:false,merchantSelected:null,
  merchants:[],lastMerchantPoll:0,lastBalancePoll:0,merchantDirectoryDirty:true,revisions:{merchant:'M'},
  autoRefresh:false,merchantListError:'',balanceFollowup:0,document:{querySelector:()=>null},
  mount:{querySelector:()=>null},dashboard:()=>paints++,paintWalletTotal:()=>{},currentWallet:(id,finance)=>finance,
  markUpdated:()=>updated++,markUpdateError:()=>errors++,setTimeout,clearTimeout,
  api:async()=>({accounts:all,cursor:null}),
  fetch:async(url)=>{
   const ids=new URL(url,'https://test.invalid').searchParams.get('ids').split(',')
   calls.push(ids);peak=Math.max(peak,++count)
   await new Promise(r=>setTimeout(r,1));count--
   return {ok:true,status:200,json:async()=>({accounts:ids.filter(id=>!failed||id!=='0').map(id=>({id,finance:{balance:100,count:1,approved:1,pending:0,generated_at:Date.now()}}))})}
  },URL})
 vm.runInContext(src.slice(src.indexOf('async function loadAllMerchants('),src.indexOf('async function refresh(')),c)
 return {c,calls,get peak(){return peak},get paints(){return paints},get updated(){return updated},get errors(){return errors}}
}
test('Admin loads 24 wallets in six requests and never runs more than two requests at once',async()=>{
 const f=browserFixture()
 await vm.runInContext('loadAllMerchants(false)',f.c)
 assert.equal(f.calls.length,6)
 assert.equal(f.peak,2)
 assert.equal(f.c.merchants.length,24)
 assert.equal(f.c.merchants.reduce((acc,a)=>acc+a.finance.balance,0),2400)
 assert.equal(f.updated,1)
 const initialPaints=f.paints
 await vm.runInContext('loadAllMerchants(true,true)',f.c)
 assert.equal(f.calls.length,12)
 assert.equal(f.paints,initialPaints)
})
test('Failed wallet is retried individually and explicitly marked unavailable',async()=>{
 const f=browserFixture({failed:true})
 await vm.runInContext('loadAllMerchants(false)',f.c)
 assert.equal(f.calls.length,7)
 assert.ok(f.calls.some(ids=>ids.length===1&&ids[0]==='0'))
 assert.equal(f.c.merchants[0].financeError,true)
 assert.equal(f.c.merchants[0].finance,undefined)
 assert.equal(f.errors,1)
})
