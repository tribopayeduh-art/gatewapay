import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'

const script=await readFile(new URL('../dist/transaction-detail.js',import.meta.url),'utf8')
function mount(status,admin=false,routing=null){
 const window={},requests=[],content={innerHTML:''},handlers={}
 const root={isConnected:true,innerHTML:'',contains:()=>true,closest:()=>null,querySelector:s=>s==='[data-tx-content]'?content:null,querySelectorAll:()=>[],addEventListener:(event,fn)=>{handlers[event]=fn}}
 const row={status,description:'Cobrança teste',amount_cents:10000,fee_cents:1700,commission_cents:8300,pix_code:status==='pending'?'test-qr':null,routing}
 runInNewContext(script,{window,document:{body:{}},AbortController,URLSearchParams,MutationObserver:class{observe(){} disconnect(){}},setTimeout:fn=>fn(),fetch:async url=>{
  requests.push(url)
  const stage=new URL(url,'https://fuegopay.space').searchParams.get('stage')
  return {ok:true,json:async()=>stage==='overview'?{transaction:{id:'test',status,description:row.description,routing,finance:row}}:{state:'verified',fields:{institution:'Banco teste'}}}
 }})
 window.sfTransactionDetail.mount(root,{id:'test',row,admin})
 const click=(dataset={},attr='')=>handlers.click({target:{closest:()=>({dataset,hasAttribute:k=>k===attr})}})
 return {content,root,click,requests}
}
for(const [status,label] of [['paid','Pago'],['pending','Pendente'],['expired','Pix expirado'],['failed','Falhou'],['cancelled','Cancelado']]){
 test('seller '+status+': no bulk diagnostic; financial and individual traceability preserved',async()=>{
  const ui=mount(status)
  assert.doesNotMatch(ui.content.innerHTML,/data-tx-route|Consultar rota completa/)
  assert.match(ui.content.innerHTML,new RegExp(label))
  assert.match(ui.content.innerHTML,/Composição financeira/)
  assert.match(ui.content.innerHTML,/data-tx-print/)
  assert.match(ui.content.innerHTML,/Identificação da transação/)
  await ui.click({txTab:'route'})
  assert.doesNotMatch(ui.content.innerHTML,/data-tx-route|Consultar rota completa/)
  assert.match(ui.content.innerHTML,/data-tx-load="acquirer"/)
  const n=ui.requests.length
  await ui.click({},'data-tx-route')
  assert.equal(ui.requests.length,n)
  await ui.click({txLoad:'acquirer'})
  assert.ok(ui.requests.some(u=>u.includes('stage=acquirer')))
 })
}
test('administrator retains complete diagnostic',async()=>{
 const ui=mount('paid',true)
 assert.match(ui.content.innerHTML,/data-tx-route/)
 await ui.click({txTab:'route'})
 assert.match(ui.content.innerHTML,/data-tx-route/)
})

test('routed payment still says paid and shows the credit destination',()=>{
 const ui=mount('paid',false,{routed:true,destination_email:'destino@example.test',amount_cents:8300})
 assert.match(ui.content.innerHTML,/Pago/)
 assert.match(ui.content.innerHTML,/Não creditado nesta conta/)
 assert.match(ui.content.innerHTML,/destino@example.test/)
 assert.doesNotMatch(ui.content.innerHTML,/Pix expirado/)
})
