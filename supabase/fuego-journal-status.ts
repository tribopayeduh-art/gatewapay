const digest = ["__SYNC_KEY_SHA256__", Deno.env.get("FUEGO_SYNC_KEY_SHA256")]
  .find(value => /^[a-f0-9]{64}$/.test(value ?? "")) ?? "";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async request=>{
  const token=request.headers.get("X-Fuego-Sync")??"";
  if(!/^[a-f0-9]{64}$/.test(token)||!digest)return json({error:"UNAUTHORIZED"},401);
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
  let diff=0;
  for(let i=0;i<hash.length;i++)diff|=hash[i]^Number.parseInt(digest.slice(i*2,i*2+2),16);
  if(diff!==0)return json({error:"UNAUTHORIZED"},401);
  if(request.method!=="GET")return json({error:"METHOD_NOT_ALLOWED"},405);
  const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key)return json({error:"DATABASE_UNAVAILABLE"},503);
  try{
    const response=await fetch(url+"/rest/v1/fuego_cashin_reconciliation?select=*&limit=1",
      {headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(1500)});
    if(!response.ok)return json({error:"DATABASE_UNAVAILABLE"},503);
    const [r]=await response.json();
    if(!r)return json({error:"DATABASE_UNAVAILABLE"},503);
    const {mirrored_paid,journal_count,missing,mismatched}=r;
    return json({mirrored_paid,journal_count,missing,mismatched,balanced:r.debit_cents===r.credit_cents});
  }catch{return json({error:"DATABASE_UNAVAILABLE"},503)}
});
