import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const source=readFileSync('dist/admin.js','utf8')
const start=source.indexOf('function frAdminDecision(')
const end=source.indexOf("document.addEventListener('submit'",start)
const fn=vm.runInNewContext(source.slice(start,end)+'\nfrAdminDecision')
const authorized={enabled:true,active:true,target_email:'destino@example.test',target_count:30,consent:{source:true,target:true},count:73}
test('new or disabled routing rules are saved as a proposal',()=>{
 assert.equal(fn(null,'destino@example.test',30),'save')
 assert.equal(fn({...authorized,enabled:false},'destino@example.test',30),'save')
 assert.match(source,/await frAdminLoad\(panel,\{action:'propose',target,target_count:count\}\)/)
 assert.match(source,/Regra salva\. Aguardando as autorizações das contas/)
})
test('identical enabled rule only refreshes, preserving its authorized version and counter',()=>{
 assert.equal(fn(authorized,'destino@example.test',30),'unchanged')
 assert.equal(fn({...authorized,active:false},'destino@example.test',30),'unchanged')
 assert.match(source,/if\(decision==='unchanged'\)\{[\s\S]*?await frAdminLoad\(panel\)[\s\S]*?return\s*\}/)
})
test('changing destination or count requires explicit confirmation and fresh server authorization',()=>{
 assert.equal(fn(authorized,'outro@example.test',30),'confirm-change')
 assert.equal(fn(authorized,'destino@example.test',40),'confirm-change')
 assert.match(source,/decision==='confirm-change'&&!window.confirm/)
 assert.match(source,/após as autorizações das duas contas/)
})
