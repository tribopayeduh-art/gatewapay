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
  try {
    if (request.method === "GET") {
      const response = await fetch(projectUrl + "/rest/v1/fuego_pix_records?select=status,amount_cents,synced_at&order=synced_at.desc&limit=1", {
        headers: { ...headers, Prefer: "count=exact" },
      });
      if (!response.ok) return json({ error: "DATABASE_UNAVAILABLE" }, 503);
      const [latest] = await response.json();
      const count = Number(response.headers.get("Content-Range")?.split("/").at(-1));
      return json({ database: "online", count: Number.isSafeInteger(count) ? count : null, latest });
    }
    if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
    if (Number(request.headers.get("Content-Length") ?? 0) > 8192) return json({ error: "PAYLOAD_TOO_LARGE" }, 413);
    const body = await request.text();
    if (new TextEncoder().encode(body).length > 8192) return json({ error: "PAYLOAD_TOO_LARGE" }, 413);
    const output = await fetch(projectUrl + "/rest/v1/rpc/fuego_sync_pix_record", {
      method: "POST", headers, body,
    });
    return output.ok ? json({ stored: true }) : json({ error: "DATABASE_WRITE_FAILED" }, 503);
  } catch {
    return json({ error: "DATABASE_UNAVAILABLE" }, 503);
  }
});
