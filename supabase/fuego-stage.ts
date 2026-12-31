const digest = "__MIGRATION_DIGEST__";
const project = Deno.env.get("SUPABASE_URL");
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const reply = (status: number) => new Response(null, {status, headers: {"Cache-Control": "no-store"}});

Deno.serve(async request => {
  if (request.method !== "POST") return reply(405);
  const token = request.headers.get("X-Fuego-Migration") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(digest)) return reply(401);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash[i] ^ Number.parseInt(digest.slice(i*2,i*2+2),16);
  if (diff) return reply(401);

  const kind = request.headers.get("X-Fuego-Stage");
  const rpc = {"part":"fuego_stage_part","seal":"fuego_seal_object","batch":"fuego_stage_batch","check":"fuego_stage_check"}[kind ?? ""];
  if (!rpc) return reply(400);
  if (!project || !key) return reply(503);
  try {
    const response = await fetch(project + "/rest/v1/rpc/" + rpc, {
      method: "POST",
      headers: {apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json"},
      body: await request.text(),
      signal: AbortSignal.timeout(10000)
    });
    if (kind === "check" && response.ok) return new Response(response.body, {headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
    await response.body?.cancel();
    return reply(response.ok ? 204 : 502);
  } catch { return reply(503); }
});
