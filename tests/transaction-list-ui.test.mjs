import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const src=readFileSync('dist/admin.js','utf8')
const extract=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)))
const fixture={
 page:1,next:true,from:'',to:'',status:'',loaded:true,
 items:[
  {id:'provider-paid',local_reference:'pedido-pago',reference:'external-paid',e2e_id:'E123',type:'cashin',status:'confirmed',amount:100,fee:3,net_cents:0,merchant_name:'Origem',merchant_email:'origem@example.test',destination:'origem@example.test',split:[{email:'destino@example.test',amount_cents:8300}],created_at:'2026-12-31',confirmed_at:'2026-12-31 14:00'},
  {id:'provider-pending',type:'cashin',status:'pending',amount:77.99,fee:2.73,net_cents:7175,merchant_name:'Seller pendente'},
  {id:'provider-expired',type:'cashin',status:'expired',amount:20,fee:0,net_cents:1660,merchant_name:'Seller expirado'}
 ]
}
const escaped=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function view(section){
 const ctx=vm.createContext({section,ledgerState:()=>fixture,txProject(){},txTools:()=>'<input data-tx="q">',txStatus:()=>'3 registros',
  financeTitles:{transactions:'Transações',charges:'Entradas Pix'},escaped,labelState:{confirmed:'Confirmado',pending:'Pendente'},labelType:{cashin:'Entrada Pix'},linkReason:()=> 'Sem vínculo confirmado',
  badge:s=>'<span>'+s+'</span>',formatDate:v=>v??'—',formatMoney:v=>'R$ '+Number(v).toFixed(2),adminFinanceMoney:v=>'R$ '+(v/100).toFixed(2),adminPixDestination:r=>r.destination})
 return vm.runInContext(extract('function operationView(){','function accountSegment(){')+'\noperationView()',ctx)
}
test('Fuego transaction list has no detail trigger or action column and retains actual financial status and repass',()=>{
 const html=view('transactions')
 assert.match(html,/tx-list-only/)
 assert.doesNotMatch(html,/data-finance="detail"|<th>Ações<\/th>|data-sale-review-form|Consultar rota completa/)
 assert.match(html,/pedido-pago/)
 assert.match(html,/origem@example.test/)
 assert.match(html,/Repasse registrado · destino@example.test · R\$ 83.00/)
 assert.match(html,/Confirmado/)
 assert.match(html,/Pendente/)
 assert.match(html,/Expirado/)
 assert.match(html,/Líquido Fuego/)
 assert.match(html,/R\$ 0.00/)
 assert.match(html,/R\$ 71.75.*Previsto/)
 assert.match(html,/R\$ 16.60.*Não liquidado/)
 assert.match(html,/data-finance="export"/)
 assert.match(html,/data-tx="q"/)
 assert.match(src,/if\(command==='detail'&&section!=='transactions'\)/)
})
test('Other operations preserve their existing detail actions',()=>{
 const html=view('charges')
 assert.doesNotMatch(html,/tx-list-only/)
 assert.match(html,/<th>Ações<\/th>/)
 assert.match(html,/data-finance="detail" data-index="0">Ver/)
})
test('CSV retains payout attribution, true payment state and full identifiers',()=>{
 const ctx=vm.createContext({data:fixture,downloadFinanceCsv:(filename,rows)=>{ctx.result={filename,rows}},adminFinanceMoney:n=>(n/100).toFixed(2),linkReason:()=> 'ID conferido'})
 vm.runInContext(extract('function exportPage(data){','const reportColumns=')+'\nexportPage(data)',ctx)
 const [headers,paid]=ctx.result.rows
 assert.equal(paid[headers.indexOf('Status')],'confirmed')
 assert.match(paid[headers.indexOf('Split')],/destino@example.test/)
 assert.equal(paid[headers.indexOf('ID Pixup')],'provider-paid')
 assert.equal(paid[headers.indexOf('End-to-End Pix')],'E123')
 assert.equal(paid[headers.indexOf('Líquido Fuego BRL')],'0.00')
})
