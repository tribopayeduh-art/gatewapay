import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const js=readFileSync('dist/admin.js','utf8'),css=readFileSync('dist/fuego-v2.css','utf8')
function view(){
 const mount={addEventListener(){}},context=vm.createContext({mount,opsLabels:{pixup_cashin:'Pixup · Cobranças'},autoRefresh:true,opsNum:x=>x??'—',opsTime:x=>x??'—',adminIcon:()=>'<svg></svg>',escaped:x=>String(x??'').replace(/[<>&"']/g,'?')})
 vm.runInContext(js.slice(js.indexOf('const errorDesk=')),context)
 return context
}
test('Error center starts without fabricated metrics and has a responsive filter and independent service scroll',()=>{
 const c=view(),html=vm.runInContext('errorMonitorView()',c)
 assert.match(html,/Central de erros/);assert.match(html,/Aguardando observações/);assert.match(html,/Aguardando dados reais/);assert.match(html,/data-err-period/);assert.match(html,/data-err-export/)
 assert.match(css,/\.err-metrics\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
 assert.match(css,/\.err-service-list\{max-height:325px;overflow:auto/)
 assert.match(js,/section==='errorMonitor'&&\(manual\|\|Date\.now\(\)-\(lastRefresh\.errorMonitor\?\?0\)>=10000\)/)
})
test('Error center filters and incident details reflect only returned observations',()=>{
 const c=view()
 vm.runInContext(`errorDesk.data={events:[{id:'1',service:'api_pix_create',code:'RATE_LIMIT',status:429,severity:'warning',outcome:'error',count:4,first:10,last:20,peak_ms:500,slow:0},{id:'2',service:'pixup_cashin',code:'TIMEOUT',status:0,severity:'critical',outcome:'error',count:1,first:10,last:30,peak_ms:15000,slow:1}]};errorDesk.search='rate_limit';errorDesk.selected='1'`,c)
 const html=vm.runInContext('errorEvents()',c)
 assert.match(html,/Limite de requisições/);assert.match(html,/429/);assert.match(html,/Primeira observação/);assert.doesNotMatch(html,/TIMEOUT/)
 assert.equal(vm.runInContext('filteredErrors().length',c),1)
})

test('Detailed incident reports disclose actual method, route, stage and provider code with filters',()=>{
 const c=view()
 vm.runInContext(`errorDesk.data={totals:{errors:2},http_statuses:[{status:403,count:2}],stages:[{stage:'oauth',count:2}],events:[{id:'oauth',service:'pixup_cashin',code:'HTTP_403',provider_code:'IP_BLOCKED_TEMPORARILY',method:'POST',route:'/v2/oauth/token',stage:'oauth',status:403,severity:'critical',outcome:'error',count:2,first:10,last:20,average_ms:500,peak_ms:750,min_ms:250,slow:0,observations:[{id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',at:20,ms:750}]}]};errorDesk.stage='oauth';errorDesk.http='403';errorDesk.selected='oauth'`,c)
 const html=vm.runInContext('errorMonitorView()',c)
 for(const item of ['IP_BLOCKED_TEMPORARILY','/v2/oauth/token','Autenticação da adquirente','Amostras individuais recentes','Copiar diagnóstico','data-err-http','data-err-stage','Etapas com falhas'])assert.ok(html.includes(item),item)
 assert.equal(vm.runInContext("errorDesk.http='429';filteredErrors().length",c),0)
})
