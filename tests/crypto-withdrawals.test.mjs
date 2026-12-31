import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import app,{validCryptoTronAddress,validCryptoBitcoinAddress,cryptoEvmVerification,validCryptoSolanaAddress,cryptoWithdrawalFee,cryptoPayoutAvailability} from '../dist/server/index.js'
const origin='https://fuego-pay.eduhhotmart.chatgpt.site'
const path='/api/merchant/crypto-withdrawals'
const sha=v=>createHash('sha256').update(v).digest('hex')
const bytes=Buffer.from([0x41,...Array.from({length:20},(_,i)=>i+1)])
const hash=b=>createHash('sha256').update(b).digest()
function base58(bytes){
 const abc='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
 let value=BigInt('0x'+bytes.toString('hex')),s=''
 while(value){s=abc[Number(value%58n)]+s;value/=58n}
 return s
}
const address=base58(Buffer.concat([bytes,hash(hash(bytes)).subarray(0,4)]))
const merchant='a'.repeat(64),second='b'.repeat(64),token='c'.repeat(64)
function setup(){
 const data=new Map([
  ['accounts/'+merchant,JSON.stringify({name:'Test seller',passwordVersion:'v1'})],
  ['sessions/'+sha(token),JSON.stringify({id:merchant,expires:Date.now()+100000,passwordVersion:'v1'})],
  ['pix-withdrawals/'+merchant,JSON.stringify([{id:'existing',kind:'manual_deposit',delta_cents:1200,status:'confirmed'}])]
 ])
 let writes=0
 const bucket={async get(key){const v=data.get(key);return v===undefined?null:{json:async()=>JSON.parse(v),text:async()=>v,etag:v}},async head(key){return data.has(key)},async put(key,value){writes++;data.set(key,value);return {etag:'new'}},async delete(key){writes++;data.delete(key)}}
 const env={KYC_BUCKET:bucket,FUEGO_CRYPTO_ENABLED:'true',CRYPTO_PROVIDER_API_KEY:'fake-test'}
 const request=(body,headers={})=>app.fetch(new Request(origin+path,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:'__Host-fuego_session='+token,'Content-Type':'application/json','X-Fuego-Account':merchant,...headers},...(body?{body:typeof body==='string'?body:JSON.stringify(body)}:{})}),env)
 return {data,request,writeCount:()=>writes}
}
test('validates a TRON Base58Check address and rejects altered checksum and other chains',async()=>{
 assert.equal(address.length,34)
 assert.equal(await validCryptoTronAddress(address),true)
 assert.equal(await validCryptoTronAddress(address.slice(0,-1)+(address.endsWith('1')?'2':'1')),false)
 for(const bad of ['0x'+'a'.repeat(40),'1'+'a'.repeat(33),'T'+'0'.repeat(33),address+' ',null,'T'+address])assert.equal(await validCryptoTronAddress(bad),false)
})
test('withdrawal configuration is gated and contains no fabricated quotes or fees',async()=>{
 const {request}=setup()
 const response=await request()
 assert.equal(response.status,200)
 assert.deepEqual(await response.json(),cryptoPayoutAvailability())
 assert.equal(cryptoPayoutAvailability().enabled,false)
 assert.equal(cryptoPayoutAvailability().quote_available,false)
 assert.equal(cryptoPayoutAvailability().fee_bps,300)
 assert.ok(cryptoPayoutAvailability().networks.every(n=>n.submission_available===false))
 assert.deepEqual(cryptoPayoutAvailability().networks.map(n=>[n.asset,n.network]),[['USDT','TRC20'],['USDT','ERC20'],['USDT','BEP20'],['USDT','AVAX_C'],['USDT','SOL'],['BTC','BTC']])
})
test('address checks require scoped merchant auth, strict origin and exact network',async()=>{
 const {request,writeCount}=setup()
 assert.equal((await request(null,{Cookie:''})).status,401)
 assert.equal((await request(null,{'X-Fuego-Account':second})).status,409)
 const body={action:'validate-address',asset:'USDT',network:'TRC20',address}
 assert.equal((await request(body,{Origin:'https://hostile.example'})).status,403)
 assert.equal((await request({...body,network:'BEP20'})).status,422)
 assert.equal((await request({...body,address:'invalid'})).status,422)
 assert.equal((await request('{"action":"validate-address","__proto__":{"role":"admin"}}')).status,400)
 const response=await request(body)
 assert.equal(response.status,200)
 const value=await response.json()
 assert.deepEqual(value,{valid:true,asset:'USDT',network:'TRC20',verification:'format_and_checksum',submission_available:false})
 assert.equal(writeCount(),0)
})
test('quotes and submissions always fail closed without debiting, reserving or writing the ledger',async()=>{
 const {request,data,writeCount}=setup()
 const original=data.get('pix-withdrawals/'+merchant)
 for(const action of ['quote','submit','request']){
  const res=await request({action,asset:'USDT',network:'TRC20',address,amount_cents:1000})
  assert.equal(res.status,503)
  assert.deepEqual(await res.json(),{error:'CRYPTO_PROVIDER_NOT_CONFIGURED'})
 }
 assert.equal(data.get('pix-withdrawals/'+merchant),original)
 assert.equal(writeCount(),0)
})
test('authenticated wallet includes both separate withdrawal methods and the real assets',async()=>{
 const {request}=setup()
 const bucket={async get(key){if(key==='sessions/'+sha(token))return {json:async()=>({id:merchant,expires:Date.now()+100000,passwordVersion:'v1'})};if(key==='accounts/'+merchant)return {json:async()=>({passwordVersion:'v1'})};return null},async head(){return null}}
 const result=await app.fetch(new Request(origin+'/painel',{headers:{Cookie:'__Host-fuego_session='+token}}),{KYC_BUCKET:bucket})
 assert.equal(result.status,200)
 const page=await result.text()
 assert.match(page,/button\('Saque Pix','withdraw'/)
 assert.match(page,/button\('Saque cripto','crypto-withdraw-open'/)
 assert.match(page,/<dialog id="merchant-dialog" aria-labelledby="dialog-title">/)
 assert.match(page,/crypto-withdrawals\.css\?v=5/)
 assert.match(page,/crypto-withdrawals\.js\?v=4/)
 assert.match(page,/crypto-jsqr\.js\?v=1/)
 for(const file of ['crypto-withdrawals.js','crypto-withdrawals.css','crypto-jsqr.js']){
  const asset=await app.fetch(new Request(origin+'/'+file),{})
  assert.equal(asset.status,200)
 }
})
test('crypto modal has an inset popup, fixed header and scrollable content',async()=>{
 const css=await (await app.fetch(new Request(origin+'/crypto-withdrawals.css'),{})).text()
 assert.match(css,/dialog#merchant-dialog\.crypto-payout-dialog\[open\]\s*\{[^}]*inset:0!important;margin:auto!important;[^}]*height:auto!important;max-height:min\(88dvh,850px\)!important/s)
 assert.match(css,/dialog\.crypto-payout-dialog>\.dialog-head\s*\{[^}]*flex:none/s)
 assert.match(css,/\.crypto-payout-dialog #dialog-content\s*\{[^}]*overflow-y:auto/s)
 assert.match(css,/@media\(max-width:760px\)\s*\{[^}]*inset:auto 8px max\(8px,env\(safe-area-inset-bottom,0px\)\) 8px!important;[^}]*max-height:min\(88dvh,/s)
 assert.match(css,/prefers-reduced-motion:reduce/)
})
test('Bitcoin mainnet Base58Check, SegWit and Taproot addresses; rejects wrong chains and checksum errors',async()=>{
 const payload=Buffer.from([0,...Array.from({length:20},(_,i)=>i+1)])
 const p2pkh='1'+base58(Buffer.concat([payload,hash(hash(payload)).subarray(0,4)]))
 const sh=Buffer.from([5,...Array.from({length:20},(_,i)=>i+1)])
 const p2sh=base58(Buffer.concat([sh,hash(hash(sh)).subarray(0,4)]))
 const segwit='BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4'
 const taproot='bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'
 for(const valid of [p2pkh,p2sh,segwit,taproot,segwit.toLowerCase()])assert.equal(await validCryptoBitcoinAddress(valid),true,valid)
 for(const bad of [address,'1'+p2pkh,p2sh.slice(0,-1)+'0',segwit.slice(0,-1)+'X',segwit.slice(0,3).toLowerCase()+segwit.slice(3),taproot.slice(0,-6)+'h2y7hd','tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7','bc1gmk9yu','bc1pw5dgrnzv',null])assert.equal(await validCryptoBitcoinAddress(bad),false,String(bad))
})
test('3% fee calculated using integer cents with half-up rounding',()=>{
 for(const [gross,expected] of [[10000,300],[50000,1500],[100000,3000],[1000000,30000],[150,5],[149,4],[1,0],[999999999,30000000]]){
  assert.deepEqual(cryptoWithdrawalFee(gross),{amount_cents:gross,fee_bps:300,fee_cents:expected,after_fee_cents:gross-expected})
 }
 for(const value of [0,-1,1.1,'100',NaN,Infinity,1000000000])assert.equal(cryptoWithdrawalFee(value),null)
})
test('review uses server-side 3% fee, requires exact selected rail and never changes funds',async()=>{
 const {request,data,writeCount}=setup()
 const original=data.get('pix-withdrawals/'+merchant)
 const rails=[{asset:'USDT',network:'TRC20',address},...['ERC20','BEP20','AVAX_C'].map(network=>({asset:'USDT',network,address:'0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'})),{asset:'USDT',network:'SOL',address:'DxQ6RYwhfmX66AQCf3B8aL4P9EivuXnf8HQBkFZwZZFJ'},{asset:'BTC',network:'BTC',address:'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'}]
 for(const rail of rails){
  const res=await request({action:'review',...rail,amount_cents:100000})
  assert.equal(res.status,200)
  const result=await res.json()
  assert.equal(result.fee_cents,3000);assert.equal(result.after_fee_cents,97000)
  assert.equal(result.quote_available,false);assert.equal(result.submission_available,false)
  assert.equal(result.network_fee,null);assert.equal(result.estimated_asset_amount,null)
  assert.equal(Object.hasOwn(result,'address'),false)
  const wrongFee=await request({action:'review',...rail,amount_cents:100000,fee_bps:0})
  assert.equal(wrongFee.status,422)
  assert.equal((await request({action:'review',...rail,amount_cents:-500})).status,422)
  assert.equal((await request({action:'submit',...rail,amount_cents:100000})).status,503)
 }
 assert.equal((await request({action:'review',asset:'BTC',network:'BTC',address,amount_cents:1000})).status,422)
 assert.equal(data.get('pix-withdrawals/'+merchant),original)
 assert.equal(writeCount(),0)
})

test('EIP-55 mixed-case addresses are verified, unchecksummed syntax is labeled accurately',()=>{
 const checksummed=['0x52908400098527886E0F7030069857D2E4169EE7','0xde709f2102306220921060314715629080e2fb77','0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed','0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359']
 for(const value of checksummed)assert.equal(cryptoEvmVerification(value),'format_and_checksum',value)
 assert.equal(cryptoEvmVerification(checksummed[3].toLowerCase()),'format_only')
 assert.equal(cryptoEvmVerification('0xfB6916095ca1df60bB79Ce92cE3Ea74C37c5d359'),null)
 for(const bad of [address,'0x'+'0'.repeat(40),'0x'+'g'.repeat(40),'0x1234',null])assert.equal(cryptoEvmVerification(bad),null)
})
test('Solana format decodes to exactly 32 bytes and never claims a checksum',async()=>{
 const sol='DxQ6RYwhfmX66AQCf3B8aL4P9EivuXnf8HQBkFZwZZFJ'
 assert.equal(validCryptoSolanaAddress(sol),true)
 for(const bad of [address,'1'.repeat(32),'z'.repeat(44),'1'.repeat(31),'0'.repeat(32),sol+'z',null])assert.equal(validCryptoSolanaAddress(bad),false,String(bad))
 const {request,writeCount}=setup()
 const res=await request({action:'validate-address',asset:'USDT',network:'SOL',address:sol})
 assert.equal(res.status,200)
 assert.equal((await res.json()).verification,'format_only')
 assert.equal((await request({action:'validate-address',asset:'BTC',network:'SOL',address:sol})).status,422)
 assert.equal((await request({action:'validate-address',asset:'USDT',network:'BTC',address:sol})).status,422)
 assert.equal(writeCount(),0)
})
test('EVM routes independently validate syntax and preserve the requested network without claiming liquidity',async()=>{
 const {request,writeCount}=setup()
 const evm='0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359'
 for(const network of ['ERC20','BEP20','AVAX_C']){
  const res=await request({action:'validate-address',asset:'USDT',network,address:evm})
  assert.equal(res.status,200)
  assert.deepEqual(await res.json(),{valid:true,asset:'USDT',network,verification:'format_only',submission_available:false})
  assert.equal((await request({action:'validate-address',asset:'USDT',network,address})).status,422)
 }
 for(const network of ['TRC20','SOL','wrong'])assert.equal((await request({action:'validate-address',asset:'USDT',network,address:evm})).status,422)
 assert.equal(writeCount(),0)
})

test('all seven crypto logos are locally served as high-density PNGs',async()=>{
 for(const icon of ['tron','ethereum','bnb','avax','solana','bitcoin','usdt']){
  const res=await app.fetch(new Request(origin+'/crypto-network-'+icon+'.png'),{})
  assert.equal(res.status,200)
  assert.match(res.headers.get('content-type'),/^image\/png/)
  const data=Buffer.from(await res.arrayBuffer())
  assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.equal(data.readUInt32BE(16),96);assert.equal(data.readUInt32BE(20),96)
 }
})
test('popup logo picker populates rows, resets old address and reviews the selected network',async()=>{
 const {request,writeCount}=setup()
 const script=await (await app.fetch(new Request(origin+'/crypto-withdrawals.js'),{})).text()
 const {runInNewContext}=await import('node:vm')
 const handlers={},actions={},nodes=new Map(),posts=[]
 let html='',title='',form=null
 const input=value=>({value,setAttribute(){},removeAttribute(){},focus(){}})
 const dialog={open:false,querySelector(){return form},contains(){return true},addEventListener(){},classList:{remove(){}}}
 const document={addEventListener(type,cb){handlers[type]=cb}}
 const show=(heading,markup)=>{
  if(form)form.isConnected=false
  title=heading;html=markup;dialog.open=true;nodes.clear()
  if(!markup.includes('data-crypto-payout-form')){form=null;return}
  const selected=/data-crypto-network="([^"]+)" aria-pressed="true"/.exec(markup)?.[1]
  const amount=/name="amount"[^>]*value="([^"]*)"/.exec(markup)?.[1]??''
  const address=/name="address"[^>]*value="([^"]*)"/.exec(markup)?.[1]??''
  const rowNodes=[...markup.matchAll(/data-crypto-network="([^"]+)" aria-pressed="([^"]+)"/g)].map(m=>({dataset:{cryptoNetwork:m[1]},pressed:m[2],hasAttribute:name=>name==='data-crypto-network',setAttribute(name,v){if(name==='aria-pressed')this.pressed=v},disabled:false}))
  const summary={attrs:{},setAttribute(name,v){this.attrs[name]=v},focus(){this.focused=true}}
  const picker={open:true,querySelector:()=>summary,querySelectorAll:()=>rowNodes}
  nodes.set('[data-crypto-network-picker]',picker)
  form={isConnected:true,elements:{network:input(selected),amount:input(amount),address:input(address)},matches:selector=>selector==='[data-crypto-payout-form]',querySelector(selector){if(!nodes.has(selector))nodes.set(selector,{textContent:'',dataset:{},disabled:false});return nodes.get(selector)}}
 }
 runInNewContext(script,{actions,document,dialog,show,escapeHtml:String,money:v=>String(v),financials:{available_cents:250000},accountScope:merchant,AbortController,fetch:async(_url,options)=>{
  const body=options.body?JSON.parse(options.body):null
  if(body)posts.push(body)
  return request(body)
 }})
 await actions['crypto-withdraw-open']()
 assert.equal(title,'Saque em cripto')
 const expected=[['TRC20','tron'],['ERC20','ethereum'],['BEP20','bnb'],['AVAX_C','avax'],['SOL','solana']]
 for(const [network,logo] of expected){
  assert.match(html,new RegExp('data-crypto-network="'+network+'"'))
  assert.match(html,new RegExp('/crypto-network-'+logo+'.png'))
 }
 assert.doesNotMatch(html,/data-crypto-network="BTC"/)
 assert.match(html,/<details class="crypto-network-picker"/)
 form.elements.amount.value='100,00'
 form.elements.address.value=address
 const picker=form.querySelector('[data-crypto-network-picker]')
 const network=picker.querySelectorAll().find(n=>n.dataset.cryptoNetwork==='ERC20')
 network.closest=()=>network
 handlers.click({target:network})
 assert.equal(picker.open,false)
 assert.equal(network.pressed,'true')
 assert.equal(picker.querySelectorAll().find(n=>n.dataset.cryptoNetwork==='TRC20').pressed,'false')
 assert.match(form.querySelector('[data-crypto-network-current]').innerHTML,/crypto-network-ethereum.png/)
 assert.equal(picker.querySelector().focused,true)
 assert.equal(form.elements.address.value,'')
 assert.equal(form.elements.amount.value,'100,00')
 assert.match(form.elements.address.placeholder,/0x/)
 form.elements.address.value='0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'
 await handlers.submit({target:form,preventDefault(){},stopImmediatePropagation(){}})
 assert.equal(posts.at(-1).network,'ERC20')
 assert.equal(posts.at(-1).amount_cents,10000)
 assert.equal(title,'Revisar saque em cripto')
 assert.match(html,/Ethereum \(ERC-20\)/)
 assert.match(html,/Confirmar envio<\/button>/)
 assert.equal(writeCount(),0)
})
