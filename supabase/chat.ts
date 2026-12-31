const digest = ["__SYNC_KEY_SHA256__", Deno.env.get("FUEGO_SYNC_KEY_SHA256")].find(value => /^[a-f0-9]{64}$/.test(value ?? "")) ?? "";
const projectUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});

// The function authenticates the gateway with a dedicated shared secret.
Deno.serve(async (request) => {
  const token = request.headers.get("X-Fuego-Sync") ?? "";
  if (token.length !== 64 || !/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(digest)) {
    return json({ error: "UNAUTHORIZED" }, 401);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  let different = 0;
  for (let i = 0; i < hash.length; i++) {
    different |= hash[i] ^ Number.parseInt(digest.slice(i * 2, i * 2 + 2), 16);
  }
  if (different !== 0) return json({ error: "UNAUTHORIZED" }, 401);
  if (!projectUrl || !serviceKey) return json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" };
  if(request.method!=="POST") return json({},405);
  const p=await request.json();
  const r=await fetch(projectUrl+"/rest/v1/rpc/fuego_chat",{method:"POST",headers,body:JSON.stringify({p})});
  return r.ok ? json(await r.json()) : json({error:"CHAT_UNAVAILABLE"},503);
});
