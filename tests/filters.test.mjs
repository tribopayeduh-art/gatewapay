import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const code=readFileSync('dist/product.js','utf8').split('function txItems(){')[1].split('function filtersMarkup')[0]
const records=['2026-12-18T02:59:59Z','2026-12-18T03:00:00Z','2026-12-19T02:59:59Z','2026-12-19T03:00:00Z',null].map((iso,i)=>['','Pedido '+i,'Pix',100,i===1?'Pendente':'Pago',i,iso])
const ids=f=>Array.from(vm.runInNewContext('(function(){'+code+')()', {charges:records,seed:[],filters:{text:'',...f}}),r=>r[5])
test('intervalo inclusivo pelo horário de Brasília',()=>assert.deepEqual(ids({from:'2026-12-18',until:'2026-12-18'}),[1,2]))
test('combina status e início do período',()=>assert.deepEqual(ids({from:'2026-12-18',status:'Pago'}),[2,3]))
test('sem período mantém vendas sem data',()=>assert.deepEqual(ids({}),[0,1,2,3,4]))
test('sem data não entra em data estimada',()=>assert.deepEqual(ids({until:'2026-12-17'}),[0]))
