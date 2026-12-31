import {test,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'
const stamp='2026-12-18T15:00:00Z'
const fake={account_id:'qa',sales:[{id:'A1',description:'Pedido 42',amount_cents:12000,created_at:stamp,status:'paid'}],withdrawals:[],deposits:[],financials:{paid_count:1,pending_count:0,paid_cents:12000,pending_gross_cents:0,available_cents:9000,days:{'2026-12-18':12000}}}
test.use({serviceWorkers:'block',reducedMotion:'reduce'})
test.beforeEach(async({page})=>{
 await page.clock.setFixedTime(new Date(stamp))
 await page.route('**/*',async route=>{
 const url=new URL(route.request().url()),path=url.pathname
 if(url.host!=='fuego.test')return route.abort()
 if(path.startsWith('/api/')){
 if(path.includes('merchant/pix'))return route.fulfill({json:fake})
 if(path.includes('radar'))return route.fulfill({json:{events:[]}})
 if(path.includes('checkout'))return route.fulfill({json:{amount:12000,name:'Loja teste',status:'paid'}})
 if(path.includes('admin'))return route.fulfill({json:{setup_required:false,items:[],accounts:[],settings:{},series:[],totals:{incoming:12000},updated_at:stamp}})
 return route.fulfill({status:401,json:{error:'NOT_SIGNED_IN'}})
 }
 if(!/^\/[\w.-]+$/.test(path))return route.abort()
 const file='dist'+path
 if(path==='/index.html')return route.fulfill({contentType:'text/html',body:(await readFile(file,'utf8')).replace('data-account-scope=""','data-account-scope="qa"')})
 return route.fulfill({path:file})
 })
})
for(const screen of ['index','admin','acesso','checkout'])for(const width of [360,390,430,768,1440,1920])for(const night of [true,false]){
 test(screen+' '+width+(night?' escuro':' claro'),async({page})=>{
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.setViewportSize({width,height:900})
 await page.addInitScript(v=>localStorage.setItem('sf-night',v),night?'1':'0')
 await page.goto('https://fuego.test/'+screen+'.html#qa')
 await expect(page.locator('h1:visible').first()).toBeVisible()
 if(['index','admin'].includes(screen))await expect(page.locator('.sf-ready')).toHaveCount(1)
 if(screen==='checkout')await expect(page.locator('#title')).toHaveText('Pagamento aprovado')
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
 expect(errors).toEqual([])
 if(process.env.SF_SNAPSHOTS)await expect(page).toHaveScreenshot({animations:'disabled',mask:[page.locator('time,canvas,.pl-state,[data-financial-status],.chart-status')],maxDiffPixelRatio:.005})
 })
}
test('Preferências por conta e busca de pedido',async({page})=>{
 await page.goto('https://fuego.test/index.html')
 await page.getByRole('button',{name:'Personalizar painel'}).click()
 await page.getByRole('switch',{name:'Atividade recente'}).click()
 await page.getByRole('button',{name:'Salvar painel'}).click()
 await page.reload()
 await expect(page.getByRole('heading',{name:'Atividade recente'})).toBeVisible()
 await page.keyboard.press('Control+k')
 await page.getByRole('searchbox',{name:'Buscar seção'}).fill('Pedido 42')
 await expect(page.locator('.pl-options')).toContainText('Pedido 42')
})

for(const width of [390,1440])for(const night of [false,true]){
 test('Saldo disponível legível '+width+' '+(night?'escuro':'claro'),async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(v=>localStorage.setItem('sf-night',v),night?'1':'0')
  await page.goto('https://fuego.test/index.html')
  const amount=page.locator('.stat.balance [data-balance-value]:visible').first()
  await expect(amount).toContainText('90,00')
  const contrast=await amount.evaluate(el=>{
   const rgb=color=>color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number)
   const luminance=c=>rgb(c).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)
   const fg=luminance(getComputedStyle(el).color),bg=luminance(getComputedStyle(el.closest('.stat')).backgroundColor)
   return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)
  })
  expect(contrast).toBeGreaterThanOrEqual(4.5)
 })
}
