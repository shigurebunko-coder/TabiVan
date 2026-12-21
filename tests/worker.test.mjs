import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import worker from '../cloudflare/worker.mjs'
import { createVault } from '../src/sync.js'

const origin = 'https://tabivan.example'
const secret = () => randomBytes(32).toString('hex')
const empty = { plans: [], favorites: [] }
const itinerary = { key: 1, id: 'demo', days: [[2, 1], [3]], stops: [{ name: '湖畔カフェ' }] }
const sample = { plans: [itinerary], favorites: ['demo'] }

function setup(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0001_sync.sql', import.meta.url), 'utf8'))
  // Exercise the real SQL, including ArrayBuffer -> BLOB -> array conversions.
  const DB = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql)
      return {
        bind(...params) {
          const args = params.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))
          return {
            async first() {
              const row = stmt.get(...args)
              if (row?.payload) row.payload = Array.from(row.payload)
              return row ?? null
            },
            async run() {
              return { meta: { changes: stmt.run(...args).changes } }
            },
          }
        },
      }
    },
  }
  const env = { DB, SYNC_SECRET: secret(), ASSETS: { fetch: async () => new Response('static') } }
  function send(path, options = {}) {
    return worker.fetch(new Request(origin + path, options), env)
  }
  async function request(path, { cookie, payload, method = 'GET', headers = {} } = {}) {
    const res = await send(path, {
      method,
      headers: { origin, 'Content-Type': 'application/json', ...(cookie && { cookie }), ...headers },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    })
    assert.match(res.headers.get('cache-control'), /no-store/)
    assert.equal(res.headers.get('access-control-allow-origin'), null)
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') }
  }
  const login = (key = env.SYNC_SECRET, headers = {}) =>
    request('/api/session', { method: 'POST', payload: { secret: key }, headers })
  async function signIn() {
    const response = await login()
    assert.equal(response.status, 200)
    assert.deepEqual(response.body, { ok: true })
    return response.cookie.split(';')[0]
  }
  const get = (cookie, query = '') => request('/api/sync' + query, { cookie })
  const put = (cookie, revision, data, headers = {}, owner = 'personal') =>
    request('/api/sync', { cookie, method: 'PUT', payload: { owner, revision, data }, headers })
  return { env, send, login, signIn, request, get, put, sqlite }
}

test('static assets stay available with missing or weak secrets, sync fails closed', async (t) => {
  const { send, login, env, get } = setup(t)
  for (const value of [undefined, '', 'too-short', '0'.repeat(64), '0123456789abcdef'.repeat(4)]) {
    env.SYNC_SECRET = value
    assert.equal((await login()).status, 503)
    assert.equal((await get()).status, 503)
    assert.equal(await (await send('/')).text(), 'static')
  }
  env.SYNC_SECRET = secret()
  assert.equal((await worker.fetch(new Request('http://tabivan.example/api/sync'), env)).status, 403)
  assert.equal((await send('/api/unknown')).status, 404)
})

test('a valid session is required even if a caller supplies an identity header', async (t) => {
  const { send, login, get, put, signIn, env, request, sqlite } = setup(t)
  assert.equal((await get(null, '?owner=personal')).status, 401)
  assert.equal(
    (await send('/api/sync', { headers: { 'X-Authenticated-User': 'personal' } })).status,
    401,
  )
  assert.equal((await put(undefined, 0, sample)).status, 401)
  assert.equal((await login(secret())).status, 401)
  assert.equal((await login('')).cookie, null)
  const response = await login()
  assert.match(response.cookie, /^__Host-tabivan=/)
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=2592000']) {
    assert.ok(response.cookie.includes(flag))
  }
  assert.ok(!response.cookie.includes(env.SYNC_SECRET))
  const first = response.cookie.split(';')[0]
  const second = await signIn()
  assert.notEqual(first, second)
  assert.equal((await get(first)).status, 200)
  assert.equal((await get(first + '1')).status, 401)
  const logout = await request('/api/session', { method: 'DELETE', cookie: first })
  assert.match(logout.cookie, /Max-Age=0/)
  assert.equal((await get(first)).status, 401)
  assert.equal((await get(second)).status, 200)
  sqlite.exec('UPDATE sessions SET expires = 0')
  assert.equal((await get(second)).status, 401)
  const third = await signIn()
  env.SYNC_SECRET = secret()
  assert.equal((await get(third)).status, 401)
})

test('rejects cross-origin requests, arbitrary owners and oversized or malformed uploads', async (t) => {
  const { login, send, get, put, signIn, env } = setup(t)
  const cookie = await signIn()
  for (const headers of [{ origin: 'https://other.example' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    assert.equal((await login(env.SYNC_SECRET, headers)).status, 403)
    assert.equal((await put(cookie, 0, sample, headers)).status, 403)
    assert.equal((await send('/api/sync', { headers: { cookie, ...headers } })).status, 403)
  }
  assert.equal((await send('/api/session', { method: 'DELETE', headers: { cookie } })).status, 403)
  assert.equal((await login('x'.repeat(4096))).status, 413)
  assert.equal((await put(cookie, 0, sample, {}, 'other')).status, 403)
  assert.equal((await put(cookie, 0, sample, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await put(cookie, 0, { ...sample, favorites: ['demo', 'demo'] })).status, 400)
  assert.equal((await put(cookie, 0, { ...sample, plans: [itinerary, itinerary] })).status, 400)
  assert.equal((await put(cookie, -1, empty)).status, 400)
  assert.equal((await get(cookie)).body.revision, 0)
})

test('conditional writes, partial reads and deletes cannot overwrite a newer revision', async (t) => {
  const { signIn, get, put } = setup(t)
  const a = await signIn(),
    b = await signIn()
  const owner = 'personal'
  assert.deepEqual((await get(a)).body, { owner, revision: 0, data: empty })
  const writes = await Promise.all(
    [a, b].map((cookie) => put(cookie, 0, { ...sample, notes: 'local only' })),
  )
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409])
  assert.deepEqual((await get(b, '?since=0')).body, { owner, revision: 1, data: sample })
  assert.deepEqual((await get(b, '?since=1')).body, { owner, revision: 1 })
  assert.equal((await put(b, 1, empty)).status, 200)
  assert.equal((await put(a, 1, sample)).status, 409)
  assert.deepEqual((await get(a)).body, { owner, revision: 2, data: empty })
})

test('two clients exchange data and verify against the Worker with independent sessions', async (t) => {
  const { signIn, send } = setup(t)
  async function device() {
    const cookie = await signIn()
    const storage = {
      getItem() {
        return this.value
      },
      setItem(k, v) {
        this.value = v
      },
    }
    return createVault({
      storage,
      validate: (data) => Array.isArray(data?.plans) && Array.isArray(data?.favorites),
      send(path, opts) {
        return send(path, { ...opts, headers: { ...opts.headers, cookie, origin } })
      },
    })
  }
  const a = await device(),
    b = await device()
  await a.sync()
  a.edit(empty, sample)
  await a.sync()
  await b.sync()
  assert.deepEqual(b.read().current, sample)
  b.edit(sample, { ...sample, favorites: [] })
  await b.sync()
  await a.sync()
  assert.deepEqual(a.read().current, b.read().current)
  assert.deepEqual(await a.verify(), { trips: 1, favorites: 0 })
})
