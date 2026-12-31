import { createCashin, lookup, pixup } from './pixup.mjs'

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store' }
})
const error = (code, status) => json({ error: { code } }, status)
const VIEW = 'id, merchant, reference, amount_cents, provider_id, status, pix_code, expires_at, fingerprint'
const states = { confirmed: 'paid', cancelled: 'cancelled', failed: 'failed' }

async function sha(value) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('')
}

function output(row) {
  return {
    id: row.id, reference: row.reference, amount_cents: row.amount_cents,
    currency: 'BRL', status: row.status, pix_code: row.pix_code, expires_at: row.expires_at
  }
}

async function body(request) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw new TypeError()
  const reader = request.body?.getReader()
  if (!reader) throw new TypeError()
  const decoder = new TextDecoder()
  let raw = '', length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 16384) { await reader.cancel(); throw new TypeError() }
    raw += decoder.decode(value, { stream: true })
  }
  return JSON.parse(raw + decoder.decode())
}

async function get(db, merchant, reference) {
  return db.prepare('SELECT ' + VIEW + ' FROM pix_charges WHERE merchant = ? AND reference = ?')
    .bind(merchant, reference).first()
}

async function create(request, env, merchant) {
  const input = await body(request)
  const reference = input?.reference
  const amount = input?.amount_cents
  if (typeof reference !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(reference) ||
      !Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return error('INVALID_CHARGE', 400)
  let payer
  if (input.payer !== undefined) {
    const { name, document, email } = input.payer ?? {}
    if (typeof name !== 'string' || !name.trim() || name.length > 120 ||
        typeof document !== 'string' || !/^\d{11}(?:\d{3})?$/.test(document) ||
        (email !== undefined && (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) return error('INVALID_PAYER', 400)
    payer = { name: name.trim(), document, email }
  }
  const fingerprint = await sha(JSON.stringify([amount, payer]))
  await env.DB.prepare('INSERT INTO pix_charges (id, merchant, reference, amount_cents, fingerprint) VALUES (?, ?, ?, ?, ?) ON CONFLICT (merchant, reference) DO NOTHING')
    .bind(crypto.randomUUID(), merchant, reference, amount, fingerprint).run()
  const row = await get(env.DB, merchant, reference)
  if (row.fingerprint !== fingerprint) return error('REFERENCE_ALREADY_USED', 409)
  if (row.pix_code) return json(output(row))
  const payment = await createCashin(env, row, payer)
  const code = payment.payment_info?.qrcode
  if (payment.external_id !== row.id || payment.currency !== 'BRL' ||
      Math.round(Number(payment.amount)*100) !== amount ||
      typeof payment.transaction_id !== 'string' || typeof code !== 'string' || !code) return error('PROVIDER_RESPONSE_INVALID', 502)
  await env.DB.prepare("UPDATE pix_charges SET provider_id=?, pix_code=?, expires_at=?, status=CASE WHEN status='creating' THEN 'pending' ELSE status END WHERE id=? AND (provider_id IS NULL OR provider_id=?)")
    .bind(payment.transaction_id, code, payment.payment_info.expires_at ?? null, row.id, payment.transaction_id).run()
  const saved = await get(env.DB, merchant, reference)
  if (saved.provider_id !== payment.transaction_id || !saved.pix_code) return error('RECONCILIATION_REQUIRED', 503)
  return json(output(saved), 201)
}

async function reconcile(env, row, transactionId) {
  const upstream = await lookup(env, row, transactionId)
  const status = states[upstream?.status]
  if (!status) return
  await env.DB.prepare("UPDATE pix_charges SET provider_id=COALESCE(provider_id, ?),status=? WHERE id=? AND (provider_id IS NULL OR provider_id=?) AND status != 'paid'")
    .bind(transactionId, status, row.id, transactionId).run()
}

async function webhook(request, env) {
  // Cloudflare supplies this edge header. Never use arbitrary forwarded IP headers.
  const ip = request.headers.get('CF-Connecting-IP')
  if (!['185.193.127.186','2a0a:3840:1337:127::b9c1:7fba:1337'].includes(ip)) return error('FORBIDDEN', 403)
  const event = await body(request)
  if (!/^cashin\./.test(event?.event ?? '')) return json({ received: true })
  const data = event.data ?? event
  const id = data.external_id
  const tx = data.transaction_id ?? event.transaction_id
  if (typeof id !== 'string' || typeof tx !== 'string') return error('INVALID_EVENT', 400)
  const row = await env.DB.prepare('SELECT ' + VIEW + ' FROM pix_charges WHERE id=?').bind(id).first()
  if (!row || (row.provider_id && row.provider_id !== tx)) return json({ received: true })
  await reconcile(env, row, tx)
  return json({ received: true })
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    if (!env.DB || !env.FUEGO_PIXUP_CLIENT_ID || !env.FUEGO_PIXUP_CLIENT_SECRET || !env.FUEGO_ORIGIN ||
        !env.FUEGO_API_KEY || !env.FUEGO_MERCHANT_ID) return error('PROVIDER_NOT_CONFIGURED', 503)
    try {
      if (path === '/api/webhooks/pixup' && request.method === 'POST') return await webhook(request, env)
      const header = request.headers.get('Authorization') ?? ''
      if (await sha(header) !== await sha('Bearer ' + env.FUEGO_API_KEY)) return error('UNAUTHORIZED', 401)
      const merchant = env.FUEGO_MERCHANT_ID
      if (path === '/api/v1/pix/charges' && request.method === 'POST') return await create(request, env, merchant)
      const match = /^\/api\/v1\/pix\/charges\/([a-zA-Z0-9_-]{1,100})$/.exec(path)
      if (match && request.method === 'GET') {
        const row = await get(env.DB, merchant, match[1])
        if (!row) return error('NOT_FOUND', 404)
        if (row.provider_id && row.status !== 'paid') await reconcile(env, row, row.provider_id)
        return json(output(await get(env.DB, merchant, match[1])))
      }
      if (path === '/api/v1/provider/auth-check' && request.method === 'GET') {
        await pixup(env, '/v2/account/transactions/list', { limit: 1, currency: 'BRL' })
        return json({ authenticated: true })
      }
      return error('NOT_FOUND', 404)
    } catch (failure) {
      if (failure instanceof SyntaxError || failure instanceof TypeError && failure.message !== 'fetch failed') return error('INVALID_REQUEST', 400)
      return error('PROVIDER_OR_STORAGE_UNAVAILABLE', 503)
    }
  }
}
