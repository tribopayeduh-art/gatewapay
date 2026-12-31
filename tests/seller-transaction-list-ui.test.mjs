import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const html=readFileSync('dist/index.html','utf8')
const product=readFileSync('dist/product.js','utf8')
const pix=readFileSync('dist/live-pix.js','utf8')
const code=html.slice(html.indexOf('function transactionRows(items){'),html.indexOf('function render(){',html.indexOf('function transactionRows(items){')))
const items=[
 ['31/12/2026, 14:12','Venda · Não creditado — destino@example.test','Pix',77.99,'Pago','test-paid'],
 ['31/12/2026, 14:00','Venda em aberto','Pix',50,'Pendente','test-pending'],
 ['31/12/2026, 13:00','Venda que expirou','Pix',20,'Pix expirado','test-expired']
]
function view(page){
 return vm.runInNewContext(code+'\ntable("Todas as transações",items)',{page,items,escapeHtml:String,icon:s=>'<svg data-icon="'+s+'"></svg>',money:n=>'R$ '+n.toFixed(2),button:()=>''})
}
test('seller transaction list has static rows, five fields and no detail affordance',()=>{
 const markup=view('Transações')
 assert.equal((markup.match(/class="row transaction-list-row"/g)||[]).length,3)
 assert.doesNotMatch(markup,/data-row=|data-live-sale=|data-icon="chevron"/)
 for(const label of ['Data e hora','Descrição','Método','Valor','Status','Pago','Pendente','Pix expirado','R$ 77.99','Não creditado — destino@example.test'])assert.ok(markup.includes(label),label)
 assert.doesNotMatch(markup,/Comprovantes em Cobranças|transaction-receipts-link/)
 assert.match(html,/if\(row!==undefined&&page!=='Transações'\)/)
 assert.match(product,/if\(control\.dataset\.row!==undefined\)\{\s*event\.stopImmediatePropagation\(\)\s*if\(page==='Transações'\)return/)
})
test('complete payment detail remains reachable through Cobranças; wallet and recent sales unchanged',()=>{
 for(const page of ['Cobranças','Carteira','Visão geral']){
  const markup=view(page)
  assert.match(markup,/<button class="row" data-row="0">/)
  assert.match(markup,/data-icon="chevron"/)
 }
 assert.match(product,/if\(sale\)openLiveSale\(sale\)/)
 assert.match(html,/Histórico de cobranças e comprovantes/)
 assert.match(product,/name==='Cobranças'\?'Cobranças e comprovantes':name/)
 assert.match(pix,/window\.sfTransactionDetail\?\.mount/)
 assert.match(pix,/row\.routing\?\.routed\?' · '\+\(row.status==='paid'\?'Não creditado — '/)
})
