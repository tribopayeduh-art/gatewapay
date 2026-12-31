import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const source=readFileSync('dist/admin.js','utf8')
const extract=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)))
test('Administrative presentation is included in the hosted entry, after shared CSS',()=>{
 const html=readFileSync('dist/admin.html','utf8')
 assert.ok(html.indexOf('/admin-layout.css')>html.indexOf('/workspace.css'))
 assert.match(readFileSync('scripts/build-hosted.mjs','utf8'),/'admin-layout\.css'/)
 assert.doesNotThrow(()=>new vm.Script(source))
})
test('Mobile table labels are assigned to newly rendered cells, skipping empty colspan rows',()=>{
 const row={cells:[{dataset:{}},{dataset:{}}]},empty={cells:[{dataset:{}}]}
 const table={matches:()=>true,classList:{add(c){assert.equal(c,'admin-mobile-table')}},querySelectorAll:()=>[{textContent:' Lojista '},{textContent:' Valor '}],tBodies:[{rows:[row,empty]}]}
 const context=vm.createContext({table})
 vm.runInContext(extract('function prepareAdminTables(root){','new MutationObserver(records=>')+'\nprepareAdminTables(table)',context)
 assert.deepEqual(row.cells.map(c=>c.dataset.column),['Lojista','Valor'])
 assert.equal(empty.cells[0].dataset.column,undefined)
 row.cells[1]={dataset:{}}
 vm.runInContext('prepareAdminTables(table)',context)
 assert.equal(row.cells[1].dataset.column,'Valor')
})
test('Operational queue, ticket list and audit render without transaction-only state',()=>{
 const context=vm.createContext({escaped:String,gateway:{type:'charges',status:'pending',pages:[''],data:null},supportQueue:{status:'all',priority:'all',pages:[''],data:null},supportLabels:{open:'Aberto'},supportLevels:{normal:'Normal'},auditItems:[],auditMessage:'',auditLoaded:true,auditCursor:null,auditNext:null,supportOptions:()=>''})
 vm.runInContext(extract('function auditView(){','function settingsView(){')+extract('function gatewayView(){','async function loadGatewayOperations')+extract('function supportDesk(){','async function loadSupportQueue'),context)
 for(const [name,title] of [['gatewayView','Fila operacional'],['supportDesk','Tickets de suporte'],['auditView','Auditoria']]){
  const result=vm.runInContext(name+'()',context)
  assert.match(result,new RegExp('<h1>'+title+'</h1>'))
 }
})
test('Enterprise admin stylesheet is last, scoped and packaged without altering merchant entry',()=>{
 const html=readFileSync('dist/admin.html','utf8')
 const css=readFileSync('dist/admin-enterprise.css','utf8')
 assert.ok(html.indexOf('/admin-enterprise.css')>html.indexOf('/transaction-detail.css'))
 assert.match(html,/body class="admin-ui horizon admin-enterprise/)
 assert.match(readFileSync('scripts/build-hosted.mjs','utf8'),/'admin-enterprise\.css'/)
 assert.doesNotMatch(readFileSync('dist/index.html','utf8'),/admin-enterprise\.css/)
 assert.doesNotMatch(readFileSync('dist/checkout.html','utf8'),/admin-enterprise\.css/)
 assert.match(css,/html\.night body\.admin-enterprise/)
 assert.match(css,/@media\(max-width:960px\)/)
 assert.match(css,/minmax\(0,1fr\)/)
 assert.match(source,/title="\x27\+label\+\x27" aria-label="\x27\+label/)
})

test('Admin workspace groups keep every existing route once and default to a compact menu',()=>{
 const context=vm.createContext({localStorage:{getItem:()=>null},adminIcon:()=>'<svg></svg>',section:'overview',Set})
 vm.runInContext(extract('const nav=[','const badge=')+extract("const favoritesKey=",'// Mobile table labels'),context)
 const keys=vm.runInContext('nav.flatMap(([,items])=>items.map(([key])=>key))',context)
 const expected=['overview','pending','accounts','tickets','kyc','treasury','transactions','charges','payouts','reports','orders','splits','adjustments','reconcile','refunds','med','health','errorMonitor','securityDesk','networks','checkouts','plugins','deliveries','notifications','credentials','pixup','billing','audit','financeAudit','settings','routes']
 assert.deepEqual([...keys].sort(),expected.sort())
 const initial=vm.runInContext('renderAdminNav()',context)
 assert.match(initial,/data-toggle-nav-group="treasury" aria-expanded="true"/)
 assert.match(initial,/data-toggle-nav-group="orders" aria-expanded="false"/)
 assert.match(initial,/id="nav-group-items-orders"[^>]* hidden>/)
 const opened=vm.runInContext("section='med';expandAdminGroupFor(section);renderAdminNav()",context)
 assert.match(opened,/data-toggle-nav-group="orders" aria-expanded="true"/)
 assert.match(opened,/data-section="med"[^>]*aria-current="page"/)
 assert.doesNotMatch(opened,/id="nav-group-items-orders"[^>]* hidden>/)
})
test('Toggling navigation persists only a local preference and does not invoke the gateway',()=>{
 const writes=[],panel={hidden:true},control={dataset:{toggleNavGroup:'orders'},setAttribute(k,v){assert.equal(k,'aria-expanded');this.expanded=v}}
 const context=vm.createContext({localStorage:{getItem:()=>null,setItem:(...args)=>writes.push(args)},document:{getElementById:id=>id==='nav-group-items-orders'?panel:null},control,Set})
 vm.runInContext(extract('const nav=[','const badge=')+extract("const favoritesKey=",'// Mobile table labels'),context)
 vm.runInContext('toggleAdminGroup(control)',context)
 assert.equal(panel.hidden,false)
 assert.equal(control.expanded,'true')
 assert.ok(JSON.parse(writes[0][1]).includes('orders'))
 vm.runInContext('toggleAdminGroup(control)',context)
 assert.equal(panel.hidden,true)
 assert.equal(control.expanded,'false')
 assert.ok(!JSON.parse(writes[1][1]).includes('orders'))
})
test('Priority queue is before analytics and recent activity, while radar remains available',()=>{
 const view=extract('function overview(){','function adminRankCard')
 assert.ok(view.indexOf('priority-queue')<view.indexOf('data-analytics'))
 assert.ok(view.indexOf('data-analytics')<view.indexOf('overview-latest'))
 assert.ok(view.indexOf('overview-latest')<view.indexOf('data-pulse-host'))
 assert.match(view,/data-open-withdrawal-queue/)
})

test('Seller directory extra actions are isolated in a floating popover and preserve operations',()=>{
 const context=vm.createContext({escaped:String,adminIcon:()=>'<svg></svg>'})
 vm.runInContext(extract('function sellerActions(a){','// Floating controls'),context)
 const markup=vm.runInContext('sellerActions({id:"seller",name:"Seller",suspended:false,token_active:true})',context)
 assert.match(markup,/data-seller-menu="seller-actions-seller"/)
 assert.match(markup,/aria-expanded="false"/)
 assert.match(markup,/popover="auto"/)
 for(const action of ['merchant-settings','merchant-view','merchant-rate','suspend','revoke_token'])assert.match(markup,new RegExp('data-command="'+action+'"'))
 assert.match(markup,/data-wallet="seller"/)
 assert.match(markup,/data-bulletin="seller"/)
 assert.doesNotMatch(markup,/<details/)
 const css=readFileSync('dist/admin-enterprise.css','utf8')
 assert.match(css,/seller-action-popover \{\s*display:none!important;position:fixed!important/)
 assert.match(css,/seller-action-popover:popover-open \{display:grid!important/)
 assert.match(css,/@container \(max-width:1059px\)/)
})

test('Floating seller menu stays in the viewport even at the lower-right edge',()=>{
 const context=vm.createContext({Math})
 vm.runInContext(extract('function sellerMenuPosition(','function closeSellerMenu('),context)
 const pos=vm.runInContext('sellerMenuPosition({right:390,top:780,bottom:824},{width:252,height:235},{width:390,height:844})',context)
 assert.ok(pos.left>=12&&pos.left+252<=378)
 assert.ok(pos.top>=12&&pos.top+235<=832)
 assert.ok(pos.top<780)
})
