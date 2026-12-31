// Read-only crypto preparation. Settlement requires a separately implemented,
// contracted and sandbox-tested payout adapter. No flag enables withdrawals.
const cryptoWithdrawalPath='/api/merchant/crypto-withdrawals'
const cryptoPayoutNetworks=Object.freeze([
 {asset:'USDT',network:'TRC20',label:'TRON (TRC-20)',precision:6},
 {asset:'USDT',network:'ERC20',label:'Ethereum (ERC-20)',precision:6},
 {asset:'USDT',network:'BEP20',label:'BNB Smart Chain (BEP-20)',token_contract:'pending_confirmation'},
 {asset:'USDT',network:'AVAX_C',label:'Avalanche C-Chain',precision:6},
 {asset:'USDT',network:'SOL',label:'Solana (SPL)',precision:6},
 {asset:'BTC',network:'BTC',label:'Bitcoin (BTC)',precision:8}
])
const cryptoPayoutFeeBps=300
const cryptoPayoutBase58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const cryptoPayoutBech32='qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const cryptoPayoutResponse=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}})
async function validCryptoBase58(address,versions){
 try{
  let n=0n
  for(const c of address){const v=cryptoPayoutBase58.indexOf(c);if(v<0)return false;n=n*58n+BigInt(v)}
  const decoded=new Uint8Array(25)
  for(let i=24;i>=0;i--){decoded[i]=Number(n&255n);n>>=8n}
  if(n!==0n||!versions.includes(decoded[0]))return false
  let leading=0;while(leading<decoded.length&&decoded[leading]===0)leading++
  if((address.match(/^1*/)[0].length)!==leading)return false
  const sum=new Uint8Array(await crypto.subtle.digest('SHA-256',await crypto.subtle.digest('SHA-256',decoded.slice(0,21))))
  let mismatch=0
  for(let i=0;i<4;i++)mismatch|=sum[i]^decoded[21+i]
  return mismatch===0
 }catch{return false}
}
export async function validCryptoTronAddress(address){
 return typeof address==='string'&&/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)&&await validCryptoBase58(address,[0x41])
}
// BIP173 / BIP350: Bitcoin mainnet, P2PKH/P2SH, SegWit v0 and Taproot v1.
// Unrecognized future witness formats and testnet addresses intentionally fail.
function validCryptoBitcoinSegwit(address){
 if(address.length<14||address.length>90||(address!==address.toLowerCase()&&address!==address.toUpperCase()))return false
 const s=address.toLowerCase()
 if(!s.startsWith('bc1'))return false
 const data=[...s.slice(3)].map(c=>cryptoPayoutBech32.indexOf(c))
 if(data.some(x=>x<0)||data.length<7)return false
 const version=data[0]
 if(version!==0&&version!==1)return false
 let chk=1
 const g=[0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3]
 for(const v of [3,3,0,2,3,...data]){
  const top=chk>>>25;chk=((chk&0x1ffffff)<<5)^v
  for(let i=0;i<5;i++)if((top>>>i)&1)chk^=g[i]
 }
 if((chk>>>0)!==(version===0?1:0x2bc830a3))return false
 let acc=0,bits=0,count=0
 for(const v of data.slice(1,-6)){acc=((acc<<5)|v)&0xfff;bits+=5;if(bits>=8){bits-=8;count++}}
 if(bits>=5||((acc&((1<<bits)-1))!==0))return false
 return version===0?(count===20||count===32):count===32
}
export async function validCryptoBitcoinAddress(address){
 if(typeof address!=='string')return false
 if(/^bc1/i.test(address))return validCryptoBitcoinSegwit(address)
 return /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)&&await validCryptoBase58(address,[0x00,0x05])
}
// EVM networks use the same address representation. The checksum can verify
// casing, but cannot establish chain, account ownership or token compatibility.
export function cryptoEvmVerification(address){
 if(typeof address!=='string'||!/^0x[0-9a-fA-F]{40}$/.test(address)||/^0x0{40}$/.test(address))return null
 const hex=address.slice(2), lower=hex.toLowerCase(), hash=cryptoPayoutKeccak256(lower)
 const expected=[...lower].map((c,i)=>parseInt(hash[i],16)>=8?c.toUpperCase():c).join('')
 if(hex===expected)return 'format_and_checksum'
 if(hex===lower||hex===hex.toUpperCase())return 'format_only'
 return null
}
// Solana address syntax is a canonical base58 encoding of exactly 32 bytes.
// This does not check for an account, curve membership or token account owner.
export function validCryptoSolanaAddress(address){
 if(typeof address!=='string'||!(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(address))return false
 let value=0n
 for(const c of address)value=value*58n+BigInt(cryptoPayoutBase58.indexOf(c))
 const leading=address.match(/^1*/)[0].length
 const byteLength=value===0n?0:Math.ceil(value.toString(16).length/2)
 return value!==0n&&leading+byteLength===32
}
async function cryptoAddressVerification(rail,address){
 switch(rail.network){
  case 'TRC20':return await validCryptoTronAddress(address)?'format_and_checksum':null
  case 'BTC':return await validCryptoBitcoinAddress(address)?'format_and_checksum':null
  case 'ERC20':case 'BEP20':case 'AVAX_C':return cryptoEvmVerification(address)
  case 'SOL':return validCryptoSolanaAddress(address)?'format_only':null
  default:return null
 }
}
export function cryptoWithdrawalFee(amount){
 if(!Number.isSafeInteger(amount)||amount<1||amount>999999999)return null
 const fee=Number((BigInt(amount)*BigInt(cryptoPayoutFeeBps)+5000n)/10000n)
 return {amount_cents:amount,fee_bps:cryptoPayoutFeeBps,fee_cents:fee,after_fee_cents:amount-fee}
}
export function cryptoPayoutAvailability(){
 return {state:'provider_pending',enabled:false,networks:cryptoPayoutNetworks.map(n=>({...n,submission_available:false})),fee_bps:cryptoPayoutFeeBps,quote_available:false,submission_available:false}
}
export async function cryptoWithdrawalRoutes(request,env){
 const bucket=env.KYC_BUCKET
 if(!bucket)return cryptoPayoutResponse({error:'STORAGE_NOT_CONFIGURED'},503)
 const session=await current(request,bucket)
 if(!session)return cryptoPayoutResponse({error:'NOT_SIGNED_IN'},401)
 if(request.headers.get('X-Fuego-Account')!==session.id)return cryptoPayoutResponse({error:'ACCOUNT_CHANGED'},409)
 if(request.method==='GET')return cryptoPayoutResponse(cryptoPayoutAvailability())
 if(request.method!=='POST')return cryptoPayoutResponse({error:'METHOD_NOT_ALLOWED'},405)
 if(browserWriteRejected(request,cryptoWithdrawalPath))return cryptoPayoutResponse({error:'ORIGIN_NOT_ALLOWED'},403)
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')??''))return cryptoPayoutResponse({error:'INVALID_FORMAT'},415)
 let input
 try{input=hardenedJSON(await (await bounded(request,1024)).text())}
 catch(error){return cryptoPayoutResponse({error:error instanceof RangeError?'REQUEST_TOO_LARGE':'INVALID_REQUEST'},error instanceof RangeError?413:400)}
 if(['quote','submit','request'].includes(input.action))return cryptoPayoutResponse({error:'CRYPTO_PROVIDER_NOT_CONFIGURED'},503)
 const review=input.action==='review'
 const allowed=['action','asset','network','address',...(review?['amount_cents']:[])]
 const rail=cryptoPayoutNetworks.find(n=>n.asset===input.asset&&n.network===input.network)
 if((!review&&input.action!=='validate-address')||!rail||Object.keys(input).some(k=>!allowed.includes(k)))return cryptoPayoutResponse({error:'INVALID_CRYPTO_REQUEST'},422)
 const verification=await cryptoAddressVerification(rail,input.address)
 if(!verification)return cryptoPayoutResponse({error:'INVALID_CRYPTO_ADDRESS'},422)
 // This verifies syntax and, where applicable, checksum, not ownership, funds, liquidity or activation.
 const verified={valid:true,asset:rail.asset,network:rail.network,verification,submission_available:false}
 if(!review)return cryptoPayoutResponse(verified)
 const fee=cryptoWithdrawalFee(input.amount_cents)
 if(!fee)return cryptoPayoutResponse({error:'INVALID_CRYPTO_AMOUNT'},422)
 // Review is not a binding quote: no balance reservation, address persistence,
 // conversion, external call, fee debit or monetary transaction occurs.
 return cryptoPayoutResponse({...verified,...fee,quote_available:false,network_fee:null,estimated_asset_amount:null})
}
