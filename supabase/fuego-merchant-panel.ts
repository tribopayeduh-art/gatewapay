// Replace each digest placeholder at deployment with the hash of Fuego's own key.
const digest = "__MIGRATION_DIGEST__";
const project = Deno.env.get("SUPABASE_URL");
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const reply = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async request=>{
 if(request.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const token=request.headers.get("X-Fuego-Migration")??"";
 if(!/^[a-f0-9]{64}$/.test(token)||!/^[a-f0-9]{64}$/.test(digest))return reply({error:"UNAUTHORIZED"},401);
 const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
 let difference=0;
 for(let i=0;i<32;i++)difference|=hash[i]^parseInt(digest.slice(i*2,i*2+2),16);
 if(difference)return reply({error:"UNAUTHORIZED"},401);
 if(!project||!key)return reply({error:"DATABASE_NOT_CONFIGURED"},503);
 try{
  const reader=request.body?.getReader();
  if(!reader)return reply({error:"INVALID_REQUEST"},400);
  const decoder=new TextDecoder();
  let raw="",size=0;
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>4194304){await reader.cancel();return reply({error:"PAYLOAD_TOO_LARGE"},413);}
   raw+=decoder.decode(value,{stream:true});
  }
  const data=JSON.parse(raw+decoder.decode());
  if(!data||typeof data.p_id!=="string"||!/^[a-f0-9]{64}$/.test(data.p_id))return reply({error:"INVALID_REQUEST"},400);
  const body={p_id:data.p_id};
  if("p_data" in data){
   if(!Number.isSafeInteger(data.p_ms)||data.p_ms<0||!data.p_data||data.p_data.account_id!==data.p_id||typeof data.p_data.financials!=="object")return reply({error:"INVALID_PANEL"},400);
   body.p_ms=data.p_ms;body.p_data=data.p_data;
  }
  const response=await fetch(project+"/rest/v1/rpc/fuego_merchant_panel",{
   method:"POST",redirect:"error",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},
   body:JSON.stringify(body),signal:AbortSignal.timeout(6500)
  });
  if(!response.ok)return reply({error:"PANEL_UNAVAILABLE"},502);
  return reply(await response.json());
 }catch{return reply({error:"PANEL_UNAVAILABLE"},503);}
});
