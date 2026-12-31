// Internal wallet transfer. Only the sender's conditional wallet write commits
// money. The recipient index is a pointer, never an independent credit.
import { readObject, reserveAttempt, bounded, authorizeWalletTransfer } from './onboarding.mjs'
const transferMerchantId=/^[a-f0-9]{64}$/
const transferOperationId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const transferCodePattern=/^[0-9]{6}$/
const transferJson=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const transferError=(code,status)=>transferJson({error:code},status)
const transferCodeKey=id=>'internal-transfer-code/'+id
const transferOwnerKey=code=>'internal-transfer-owner/'+code
const transferIndexPrefix=id=>'internal-transfer-incoming/'+id+'/'
const transferWalletKey=id=>'pix-withdrawals/'+id
const transferValidCents=cents=>Number.isSafeInteger(cents)&&cents>0&&cents<=100000000
export const validInternalTransfer=(row,sender)=>row?.kind==='internal_transfer'&&row.status==='confirmed'&&transferOperationId.test(row.id)&&transferMerchantId.test(row.recipient)&&row.recipient!==sender&&transferValidCents(row.amount_cents)
export async function ensureTransferCode(bucket,id){
 const old=await readObject(bucket,transferCodeKey(id))
 if(old){
  if(!transferCodePattern.test(old.code)||(await readObject(bucket,transferOwnerKey(old.code)))?.id!==id)throw Error('INVALID_TRANSFER_CODE')
  return old.code
 }
 for(let i=0;i<64;i++){
  const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0')
  if(!await bucket.put(transferOwnerKey(code),JSON.stringify({id}),{onlyIf:{etagDoesNotMatch:'*'}}))continue
  if(await bucket.put(transferCodeKey(id),JSON.stringify({code}),{onlyIf:{etagDoesNotMatch:'*'}}))return code
  const winner=await readObject(bucket,transferCodeKey(id))
  if(winner?.code&&transferCodePattern.test(winner.code)&&(await readObject(bucket,transferOwnerKey(winner.code)))?.id===id)return winner.code
  throw Error('INVALID_TRANSFER_CODE')
 }
 throw Error('TRANSFER_CODE_UNAVAILABLE')
}
async function transferRecipientFor(bucket,code){
 if(!transferCodePattern.test(code??''))return null
 const mapping=await readObject(bucket,transferOwnerKey(code))
 if(!mapping||!transferMerchantId.test(mapping.id))return null
 const [canonical,account,suspended]=await Promise.all([readObject(bucket,transferCodeKey(mapping.id)),readObject(bucket,'accounts/'+mapping.id),bucket.head('suspended/'+mapping.id)])
 return canonical?.code===code&&account&&!suspended?{id:mapping.id,name:account.name}:null
}
export async function incomingInternalTransfers(bucket,recipient){
 const prefix=transferIndexPrefix(recipient), rows=[]
 let cursor,total=0
 // A pointer is written BEFORE the sender debit. A failed or uncommitted
 // sender write can never credit the receiver. Repeated pointers are harmless.
 const wallets=new Map()
 do{
  const page=await bucket.list({prefix,cursor,limit:100})
  for(const {key} of page.objects){
   const [sender,id,...excess]=key.slice(prefix.length).split('/')
   if(excess.length||!transferMerchantId.test(sender)||!transferOperationId.test(id)||sender===recipient)throw Error('INVALID_TRANSFER_INDEX')
   if(!wallets.has(sender))wallets.set(sender,readObject(bucket,transferWalletKey(sender)))
   const wallet=await wallets.get(sender)
   if(wallet!==null&&!Array.isArray(wallet))throw Error('INVALID_TRANSFER_LEDGER')
   const row=wallet?.find(row=>row.id===id)
   if(!row)continue
   if(row.kind!=='internal_transfer'||row.recipient!==recipient)continue
   if(!validInternalTransfer(row,sender))throw Error('INVALID_TRANSFER_LEDGER')
   total+=row.amount_cents
   rows.push({id:sender+'/'+id,kind:'internal_transfer_received',amount_cents:row.amount_cents,created_at:row.created_at,peer_name:row.sender_name})
  }
  cursor=page.truncated?page.cursor:undefined
 }while(cursor)
 if(!Number.isSafeInteger(total))throw Error('INVALID_TRANSFER_LEDGER')
 return {total,recent:rows.sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,50)}
}
export async function transferRoutes(request,env,session,{stateFor,availableFunds}){
 const bucket=env.KYC_BUCKET,id=session.id
 if(request.headers.get('X-Fuego-Account')!==id)return transferError('ACCOUNT_CHANGED',403)
 const url=new URL(request.url)
 if(request.method==='GET'){
  if(url.searchParams.has('recipient')){
   if(!await reserveAttempt(bucket,'transfer-lookup|'+id))return transferError('RATE_LIMIT',429)
   const recipient=await transferRecipientFor(bucket,url.searchParams.get('recipient'))
   return recipient&&recipient.id!==id?transferJson({name:recipient.name}):transferError('RECIPIENT_UNAVAILABLE',404)
  }
  const [code,state,incoming]=await Promise.all([ensureTransferCode(bucket,id),stateFor(bucket,id),incomingInternalTransfers(bucket,id)])
  const outgoing=state.rows.filter(row=>validInternalTransfer(row,id)).map(row=>({id:row.id,kind:'internal_transfer_sent',amount_cents:row.amount_cents,created_at:row.created_at,peer_name:row.recipient_name}))
  return transferJson({code,history:[...incoming.recent,...outgoing].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,50)})
 }
 if(request.method!=='POST')return transferError('METHOD_NOT_ALLOWED',405)
 if(request.headers.get('Origin')!==url.origin||!request.headers.get('Content-Type')?.startsWith('application/json'))return transferError('INVALID_REQUEST',403)
 const input=hardenedJSON(await (await bounded(request,4096)).text())
 const {operation_id,code,name,amount_cents}=input??{}
 if(!transferOperationId.test(operation_id??'')||!transferCodePattern.test(code??'')||typeof name!=='string'||name.length>100||!transferValidCents(amount_cents))return transferError('INVALID_TRANSFER',400)
 const state=await stateFor(bucket,id)
 const exists=state.rows.find(row=>row.id===operation_id)
 const receipt=row=>({id:row.id,amount_cents:row.amount_cents,recipient_name:row.recipient_name,created_at:row.created_at,status:'confirmed'})
 if(exists)return validInternalTransfer(exists,id)&&exists.amount_cents===amount_cents&&exists.recipient_code===code?transferJson(receipt(exists)):transferError('REFERENCE_CONFLICT',409)
 if(!await reserveAttempt(bucket,'transfer-send|'+id))return transferError('RATE_LIMIT',429)
 const target=await transferRecipientFor(bucket,code)
 if(!target||target.id===id||target.name!==name)return transferError('RECIPIENT_UNAVAILABLE',404)
 const recipient=target.id
 const auth=await authorizeWalletTransfer(env,id,input.password,input.factor)
 if(auth.error)return auth.error
 const available=await availableFunds(bucket,id,state.rows)
 if(!Number.isSafeInteger(available))throw Error('INVALID_TRANSFER_LEDGER')
 if(available<amount_cents)return transferError('INSUFFICIENT_BALANCE',422)
 const sender=await readObject(bucket,'accounts/'+id)
 if(!sender||await bucket.head('suspended/'+id))return transferError('ACCOUNT_CHANGED',403)
 // The pointer cannot be deleted: it is needed to recover a committed credit
 // even if the server stops immediately after acknowledgement.
 const pointer=transferIndexPrefix(recipient)+id+'/'+operation_id
 const reserved=await bucket.put(pointer,'1',{onlyIf:{etagDoesNotMatch:'*'}})
 if(!reserved&&!await bucket.head(pointer))throw Error('TRANSFER_INDEX_UNAVAILABLE')
 const row={kind:'internal_transfer',status:'confirmed',id:operation_id,amount_cents,recipient,recipient_code:code,recipient_name:target.name,sender_name:sender.name,created_at:new Date().toISOString()}
 if(!await bucket.put(state.key,JSON.stringify([row,...state.rows]),{onlyIf:state.condition}))return transferError('RETRY_SAME_REFERENCE',409)
 // Invalidate receiver's read model; the ledger itself is already committed.
 await bucket.put('merchant-revisions/'+recipient,crypto.randomUUID()).catch(()=>{})
 return transferJson({...receipt(row),available_cents:available-amount_cents,wallet_changed_at:Date.now()},201)
}
