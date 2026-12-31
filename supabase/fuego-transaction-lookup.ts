const digest = "__MIGRATION_DIGEST__";
const project = Deno.env.get("SUPABASE_URL");
const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const respond = (value: unknown, status = 200) => Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async req => {
  if(req.method!=="POST") return respond({error:"METHOD_NOT_ALLOWED"},405);
  const token=req.headers.get("X-Fuego-Migration")??"";
  if(!/^[a-f0-9]{64}$/.test(token)||!/^[a-f0-9]{64}$/.test(digest))return respond({error:"UNAUTHORIZED"},401);
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
  let difference=0;
  for(let i=0;i<32;i++)difference|=bytes[i]^Number.parseInt(digest.slice(i*2,i*2+2),16);
  if(difference)return respond({error:"UNAUTHORIZED"},401);
  if(!project||!secret)return respond({error:"UNAVAILABLE"},503);
  try{
    const raw=await req.text();
    if(raw.length>40000)return respond({error:"INVALID_REQUEST"},400);
    const {ids}=JSON.parse(raw);
    if(!Array.isArray(ids)||!ids.length||ids.length>200||ids.some(id=>typeof id!=="string"||!id.length||id.length>128))return respond({error:"INVALID_REQUEST"},400);
    const reply=await fetch(project+"/rest/v1/rpc/fuego_transaction_candidates",{
      method:"POST",headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
      body:JSON.stringify({p_ids:[...new Set(ids)]}),signal:AbortSignal.timeout(5000)
    });
    if(!reply.ok)return respond({error:"LOOKUP_UNAVAILABLE"},502);
    const rows=await reply.json();
    if(!Array.isArray(rows)||rows.length>400)return respond({error:"LOOKUP_PARTIAL"},503);
    return respond({keys:rows.map(row=>row.object_key)});
  }catch{return respond({error:"LOOKUP_UNAVAILABLE"},503);}
});
