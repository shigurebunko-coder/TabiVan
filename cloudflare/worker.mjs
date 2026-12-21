// One deployment, one private vault. No user ID or identity header from a
// browser selects a record. Only the static application is publicly served.
import { timingSafeEqual } from 'node:crypto'

const OWNER = 'personal'
const COOKIE = '__Host-tabivan'
const LIFETIME = 30 * 24 * 60 * 60
const SECRET_FORMAT = /^[0-9a-f]{64}$/i
const encoder = new TextEncoder()
const now = () => Math.floor(Date.now() / 1000)
const hex = (bytes) => Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')

function json(data, status = 200, cookie) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
  if (cookie !== undefined) {
    headers['Set-Cookie'] =
      COOKIE +
      '=' +
      cookie +
      '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' +
      (cookie ? LIFETIME : 0)
  }
  return Response.json(data, { status, headers })
}

const error = (status) => json({ error: status }, status)

async function readJSON(request, limit) {
  const type = request.headers.get('content-type')
  if (!/^application\/json(?:;|$)/i.test(type || '')) throw error(415)
  if (!request.body) throw error(400)
  if (Number(request.headers.get('content-length')) > limit) throw error(413)
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0,
    text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw error(413)
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } catch (e) {
    if (e instanceof Response) throw e
    throw error(400)
  }
}

function configured(secret) {
  // Shape checks catch common placeholders. Generate with openssl rand -hex 32.
  if (typeof secret !== 'string' || !SECRET_FORMAT.test(secret)) return false
  const normalized = secret.toLowerCase()
  return new Set(normalized).size >= 8 && !/^(.+)\1+$/.test(normalized)
}

async function digest(secret, origin, token) {
  // D1 stores no bearer credential. Rotating the login secret invalidates
  // existing sessions, and a cookie from one origin cannot open another.
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(origin + '/' + token))
  return hex(new Uint8Array(mac))
}

async function login(request, env, url) {
  const body = await readJSON(request, 1024)
  if (
    typeof body?.secret !== 'string' ||
    !SECRET_FORMAT.test(body.secret) ||
    !timingSafeEqual(encoder.encode(body.secret), encoder.encode(env.SYNC_SECRET))
  ) {
    return error(401)
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  const hash = await digest(env.SYNC_SECRET, url.origin, token)
  await env.DB.prepare('DELETE FROM sessions WHERE expires <= ?').bind(now()).run()
  await env.DB.prepare('INSERT INTO sessions (digest, expires) VALUES (?, ?)')
    .bind(hash, now() + LIFETIME)
    .run()
  return json({ ok: true }, 200, token)
}

async function sessionDigest(request, env, url) {
  const cookies = (request.headers.get('cookie') || '').split(';')
  const prefix = COOKIE + '='
  const token = cookies
    .map((s) => s.trim())
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length)
  if (!token || !SECRET_FORMAT.test(token)) return null
  return digest(env.SYNC_SECRET, url.origin, token)
}

const validID = (id) => typeof id === 'string' && id.length > 0 && id.length < 200

function validSnapshot(data) {
  const { plans, favorites } = data ?? {}
  return (
    Array.isArray(plans) &&
    plans.every(
      (p) =>
        Number.isSafeInteger(p?.key) &&
        p.key > 0 &&
        validID(p.id) &&
        Array.isArray(p.days) &&
        p.days.length === 2 &&
        p.days.every((day) => Array.isArray(day) && day.every(Number.isSafeInteger)),
    ) &&
    new Set(plans.map((p) => p.key)).size === plans.length &&
    Array.isArray(favorites) &&
    favorites.every(validID) &&
    new Set(favorites).size === favorites.length
  )
}

async function download(db, url) {
  const row = await db.prepare('SELECT revision FROM trip_vault WHERE owner = ?').bind(OWNER).first()
  const revision = row?.revision ?? 0
  if (url.searchParams.get('since') === String(revision)) return json({ owner: OWNER, revision })
  if (!row) return json({ owner: OWNER, revision, data: { plans: [], favorites: [] } })
  // Pair the data with the newest revision even if a write just arrived.
  const fresh = await db
    .prepare('SELECT revision, payload FROM trip_vault WHERE owner = ?')
    .bind(OWNER)
    .first()
  const stream = new Response(new Uint8Array(fresh.payload)).body.pipeThrough(
    new DecompressionStream('gzip'),
  )
  const data = await new Response(stream).json()
  return json({ owner: OWNER, revision: fresh.revision, data })
}

async function upload(request, db) {
  const { owner, revision, data } = (await readJSON(request, 6 * 1024 * 1024)) ?? {}
  if (owner !== OWNER) return error(403)
  if (!Number.isSafeInteger(revision) || revision < 0 || !validSnapshot(data)) return error(400)

  // Exclude unrelated top-level preferences and notes from the stored snapshot.
  const stream = new Response(
    JSON.stringify({ plans: data.plans, favorites: data.favorites }),
  ).body.pipeThrough(new CompressionStream('gzip'))
  const bytes = await new Response(stream).arrayBuffer()
  if (bytes.byteLength > 1_800_000) return error(413)
  // One conditional write for both lists. A stale client reads and reconciles.
  const result =
    revision === 0
      ? await db
          .prepare('INSERT OR IGNORE INTO trip_vault (owner, revision, payload) VALUES (?, 1, ?)')
          .bind(OWNER, bytes)
          .run()
      : await db
          .prepare(
            'UPDATE trip_vault SET revision = revision + 1, payload = ? WHERE owner = ? AND revision = ?',
          )
          .bind(bytes, OWNER, revision)
          .run()
  if (result.meta.changes !== 1) return error(409)
  return json({ owner: OWNER, revision: revision + 1 })
}

async function api(request, env, url) {
  if (url.protocol !== 'https:') return error(403)
  const origin = request.headers.get('origin')
  const source = request.headers.get('sec-fetch-site')
  if ((request.method !== 'GET' || origin !== null) && origin !== url.origin) return error(403)
  if (source && source !== 'same-origin' && source !== 'none') return error(403)
  if (!env.DB || !configured(env.SYNC_SECRET)) return error(503)

  if (url.pathname === '/api/session') {
    if (request.method === 'POST') return login(request, env, url)
    if (request.method !== 'DELETE') return error(405)
    const hash = await sessionDigest(request, env, url)
    if (hash) await env.DB.prepare('DELETE FROM sessions WHERE digest = ?').bind(hash).run()
    return json({ ok: true }, 200, '')
  }

  if (url.pathname !== '/api/sync') return error(404)
  const hash = await sessionDigest(request, env, url)
  if (
    !hash ||
    !(await env.DB.prepare('SELECT 1 FROM sessions WHERE digest = ? AND expires > ?')
      .bind(hash, now())
      .first())
  )
    return error(401)
  if (request.method === 'GET') return download(env.DB, url)
  if (request.method === 'PUT') return upload(request, env.DB)
  return error(405)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
    try {
      return await api(request, env, url)
    } catch (e) {
      return e instanceof Response ? e : error(503)
    }
  },
}
