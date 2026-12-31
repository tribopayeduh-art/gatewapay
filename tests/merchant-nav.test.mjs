import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const html=readFileSync('dist/index.html','utf8')
const product=readFileSync('dist/product.js','utf8')
const css=readFileSync('dist/merchant-nav.css','utf8')
const extract=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)))
test('Merchant navigation keeps every destination, accessible name and only one active item',()=>{
 const ctx=vm.createContext({page:'Transações'})
 vm.runInContext(extract(html,'const glyphs={','document.querySelectorAll(\'.logo\')')+extract(html,'const pages=','\n')+ '\n'+extract(product,'Object.assign(pages,','\n')+'\n'+extract(product,'const groups=','const statuses=')+extract(product,'function menu(){','function list(items)')+'\n',ctx)
 const markup=vm.runInContext('menu()',ctx)
 const items=[...markup.matchAll(/data-page="([^"]+)"/g)].map(m=>m[1])
 assert.equal(items.length,11)
 assert.equal(new Set(items).size,11)
 assert.equal((markup.match(/aria-current="page"/g)||[]).length,1)
 for(const name of items){const label=name==='Cobranças'?'Cobranças e comprovantes':name;assert.ok(markup.includes('aria-label="'+label+'"'));assert.ok(markup.includes('>'+label+'</span>'))}
 assert.match(markup,/data-page="Transações" aria-current="page"/)
 assert.doesNotMatch(markup,/undefined/)
})
test('Scoped navigation styles are loaded after the current merchant theme and included in hosted output',()=>{
 assert.ok(html.indexOf('/merchant-nav.css')>html.indexOf('/horizon.css'))
 assert.match(readFileSync('scripts/build-hosted.mjs','utf8'),/'merchant-nav\.css'/)
 assert.match(css,/nav\.nav\s*\{[^}]*background:transparent!important/s)
 assert.match(css,/@container merchant-side \(max-width:96px\)/)
 assert.match(css,/prefers-reduced-motion:reduce/)
})
