import {test} from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const source=readFileSync('server/live-pix.mjs','utf8')
const sync=readFileSync('server/supabase-sync.mjs','utf8')
const a='a'.repeat(64),b='b'.repeat(64)
function sandbox(){
 const ctx=vm.createContext({Map,Set,Math,Number,JSON,Date,console,DEFAULT_PIX_RATE_BPS:1700})
 const load=(src,start,end)=>vm.runInContext(src.slice(src.indexOf(start),src.indexOf(end)).replace(/^export /gm,''),ctx)
 load(sync,'const shadowFinanceFields=','async function fuegoFinanceShadow')
 load(source,'const splitTotal=','const sameSplit=')
 load(source,'function publicSale(','function financeProjection(')
 load(source,'const withdrawalPending=','const withdrawalView=')
 load(source,'function financialReviews(','const validReviewSaleId=')
 load(source,'const blankFinance=','export async function treasurySnapshot(')
 return ctx
}
function run(ctx,expr,args){ctx.input=args;return JSON.parse(JSON.stringify(vm.runInContext(expr,ctx)))}
const charge=(merchant,status,amount,fee,split=[])=>({merchant,cashout:false,row:{status,amount_cents:amount,gateway_fee_cents:fee,split}})
const wallet=(merchant,row)=>({merchant,cashout:true,row})
test('Treasury reconciliation excludes pending, reserves gross and releases rejected cashouts; split and fee conserve value',()=>{
 const ctx=sandbox(),records=[
  charge(a,'paid',10000,1700,[{recipient:b,amount_cents:300}]),
  charge(a,'pending',90000,1000,[{recipient:b,amount_cents:2000}]),
  wallet(a,{status:'awaiting_approval',amount_cents:1000}),
  wallet(a,{status:'confirmed',amount_cents:2000,net_cents:1960,fee_cents:40}),
  wallet(a,{status:'rejected',amount_cents:2000}),
  wallet(a,{kind:'adjustment',delta_cents:-50}),
  wallet(b,{kind:'manual_deposit',delta_cents:200})
 ]
 const live=run(ctx,'(()=>{const f=summarizeTreasuryLedger(input);return {...f,wallets:[...f.wallets]}})()', {records,partial:false})
 assert.equal(live.partial,false)
 assert.equal(live.reserve,1000)
 assert.equal(live.available,5450)
 const x=Object.fromEntries(live.wallets)
 assert.equal(x[a].commission,8000);assert.equal(x[b].received,300)
 assert.equal(x[a].withdrawn,2000);assert.equal(x[a].withdrawal_fee,40)
 assert.equal(x[a].balance,4950);assert.equal(x[b].balance,500)
 const shadow={checked_at:new Date().toISOString(),objects:7,invalid_orders:0,invalid_objects:0,invalid_wallet_rows:0,paid:1,split_count:1,rows:live.wallets.map(([merchant,row])=>({merchant,...row}))}
 const matches=run(ctx,'compareTreasuryShadow(summarizeTreasuryLedger({records:input.records,partial:false}),input.shadow)',{records,shadow})
 assert.equal(matches.status,'matched')
 // Offsetting recipient errors must not disappear in a global total.
 shadow.rows[0].balance+=100;shadow.rows[1].balance-=100
 const different=run(ctx,'compareTreasuryShadow(summarizeTreasuryLedger({records:input.records,partial:false}),input.shadow)',{records,shadow})
 assert.equal(different.status,'different');assert.equal(different.mismatched_accounts,2)
 shadow.invalid_wallet_rows=1
 assert.equal(run(ctx,'compareTreasuryShadow(summarizeTreasuryLedger({records:input.records,partial:false}),input.shadow)',{records,shadow}).status,'partial')
})
test('An unknown fee or invalid split cannot produce a clean comparison',()=>{
 const ctx=sandbox(),bad=[charge(a,'paid',1000,null),charge(a,'paid',1000,100,[{amount_cents:100}])]
 assert.equal(run(ctx,'summarizeTreasuryLedger(input).partial',{records:bad,partial:false}),true)
})
test('Admin ledger no longer truncates at 8192 objects and walks all cursor pages',async()=>{
 const rows=Array.from({length:11126},(_,i)=>({key:'pix-orders/'+a+'/'+i,etag:String(i)}))
 const entries=Object.fromEntries(rows.map(x=>[x.key,{etag:x.etag,row:{status:'creating'}}]))
 let pages=0
 const bucket={async list({prefix,cursor,limit}){if(prefix==='pix-withdrawals/')return {objects:[],truncated:false};const pos=Number(cursor??0);pages++;return {objects:rows.slice(pos,pos+limit),truncated:pos+limit<rows.length,cursor:String(pos+limit)}},async put(){},}
 const ctx=vm.createContext({bucket,Date,WeakMap,Object,Promise,readObject:async()=>({entries}),listedLedgerRow:async()=>{throw Error('Unexpected read')}})
 vm.runInContext(source.slice(source.indexOf('const adminLedgerCache='),source.indexOf('const ledgerIdentifier=')),ctx)
 const result=await vm.runInContext('adminLedger(bucket,true)',ctx)
 assert.equal(result.partial,false);assert.equal(result.records.length,11126);assert.equal(pages,12)
})

test('Manual approval preserves gross reservation, excludes provider settlement and closes operational queue',()=>{
 const ctx=sandbox(),records=[charge(a,'paid',10000,1700),wallet(a,{status:'manual_approved',amount_cents:2500,fee_cents:50,net_cents:2450})]
 const data=run(ctx,'(()=>{const f=summarizeTreasuryLedger(input);return {...f,wallets:[...f.wallets]}})()',{records,partial:false})
 assert.equal(data.partial,false);assert.equal(data.available,5800);assert.equal(data.reserve,2500)
 assert.equal(data.manualApproved,2500);assert.equal(data.manualApprovedCount,1)
 assert.equal(data.wallets[0][1].withdrawn,0);assert.equal(data.wallets[0][1].confirmed_withdrawals,0);assert.equal(data.wallets[0][1].open_withdrawals,0)
})
