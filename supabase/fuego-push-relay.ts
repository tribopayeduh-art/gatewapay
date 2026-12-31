const expectedDigest = "__FUEGO_RELAY_SHA256__";
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function authenticated(request: Request) {
  const token = request.headers.get("X-Fuego-Push-Relay") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(expectedDigest)) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  let difference = 0;
  for (let i = 0; i < digest.length; i++) difference |= digest[i] ^ parseInt(expectedDigest.slice(i * 2, i * 2 + 2), 16);
  return difference === 0;
}

function provider(endpoint: unknown) {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return null;
  const url = new URL(endpoint);
  const host = url.hostname;
  const allowed = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(host)
    || host.endsWith(".notify.windows.com") || host.endsWith(".push.apple.com");
  return allowed && url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash ? url : null;
}

async function relay(request: Request): Promise<Response> {
  if (request.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  if (!await authenticated(request)) return reply({ error: "FORBIDDEN" }, 403);
  try {
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "INVALID_PAYLOAD" }, 400);
    const decoder = new TextDecoder();
    let raw = "", size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) { await reader.cancel(); return reply({ error: "PAYLOAD_TOO_LARGE" }, 413); }
      raw += decoder.decode(value, { stream: true });
    }
    const input = JSON.parse(raw + decoder.decode());
    const url = provider(input.endpoint);
    if (!url || typeof input.authorization !== "string" || !/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/.test(input.authorization)
        || typeof input.body !== "string" || !/^[\w-]{100,5462}$/.test(input.body)
        || typeof input.topic !== "string" || !/^[\w-]{32}$/.test(input.topic)) return reply({ error: "INVALID_PAYLOAD" }, 400);
    const body = Uint8Array.from(atob(input.body.replace(/-/g, "+").replace(/_/g, "/")), ch => ch.charCodeAt(0));
    if (body.length > 4096) return reply({ error: "PAYLOAD_TOO_LARGE" }, 413);
    try {
      const response = await fetch(url.href, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(6500), body,
        headers: { Authorization: input.authorization, TTL: "3600", Urgency: "high", Topic: input.topic,
          "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream" },
      });
      const data = !response.ok && response.headers.get("Content-Type")?.includes("application/json")
        ? await response.json().catch(() => null) : null;
      const reason = typeof data?.reason === "string" && /^[A-Za-z_]{1,48}$/.test(data.reason) ? data.reason : undefined;
      return reply({ provider_status: response.status, reason });
    } catch { return reply({ error: "PROVIDER_TRANSPORT" }, 502); }
  } catch { return reply({ error: "INVALID_PAYLOAD" }, 400); }
}

Deno.serve(async request => {
  if (request.method !== "POST" || new URL(request.url).searchParams.get("mode") !== "drain") return relay(request);
  if (!await authenticated(request)) return reply({ error: "FORBIDDEN" }, 403);
  const headers = { "X-Fuego-Push-Relay": request.headers.get("X-Fuego-Push-Relay") ?? "" };
  const outbox = "https://fuego-pay.eduhhotmart.chatgpt.site/api/merchant/push/outbox";
  try {
    const source = await fetch(outbox, { headers, redirect: "error", signal: AbortSignal.timeout(9000) });
    if (!source.ok) return reply({ error: "OUTBOX_UNAVAILABLE", status: source.status }, 502);
    const { items } = await source.json();
    if (!Array.isArray(items) || items.length > 20) return reply({ error: "OUTBOX_INVALID" }, 502);
    const ids: string[] = [];
    let accepted = 0;
    for (let offset = 0; offset < items.length; offset += 5) {
      await Promise.all(items.slice(offset, offset + 5).map(async item => {
        if (typeof item.id !== "string" || !/^[a-f0-9]{64}$/.test(item.id)) return;
        const response = await relay(new Request(request.url, {
          method: "POST", headers, body: JSON.stringify(item)
        }));
        const { provider_status: status } = await response.json();
        if (status >= 200 && status < 300) accepted++;
        if ((status >= 200 && status < 300) || [400,401,403,404,410,413].includes(status)) ids.push(item.id);
      }));
    }
    if (ids.length) {
      const ack = await fetch(outbox, { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ids }), redirect: "error", signal: AbortSignal.timeout(9000) });
      if (!ack.ok) return reply({ error: "OUTBOX_ACK_FAILED", accepted }, 502);
    }
    return reply({ accepted, checked: items.length, acknowledged: ids.length });
  } catch {
    return reply({ error: "OUTBOX_TRANSPORT" }, 502);
  }
});
