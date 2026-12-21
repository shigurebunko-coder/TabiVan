import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { startOffline } from '../src/offline.js'

const root = 'https://example.test/'
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const shell = read('index.html')
const source = read('tools/sw-template.js')

function worker(store = new Map(), version = '1') {
  const listeners = {},
    downloads = []
  const cache = {
    keys: async () => Array.from(store.keys(), (url) => ({ url })),
    put: async (url, response) => store.set(url, response),
    match: async (url) => store.get(url)?.clone(),
    delete: async ({ url }) => store.delete(url),
  }
  const self = {
    registration: { scope: root },
    clients: { claim: async () => {} },
    addEventListener(name, fn) {
      listeners[name] = fn
    },
  }
  const context = {
    SHELL: shell,
    REVISIONS: { 'assets/app.js': version, 'assets/extra.js': 'fixed' },
    self,
    URL,
    Response,
    AbortController,
    setTimeout,
    clearTimeout,
    caches: { open: async () => cache },
    fetch: async (url) => {
      downloads.push(url)
      return new Response('app ' + version, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
      })
    },
  }
  runInNewContext(source, context)
  function dispatch(type, detail = {}) {
    let result
    listeners[type]({
      ...detail,
      waitUntil(value) {
        result = value
      },
      respondWith(value) {
        result = value
      },
    })
    return result
  }
  const request = (path, mode = 'navigate', method = 'GET') =>
    dispatch('fetch', { request: { url: new URL(path, root).href, mode, method } })
  return { context, dispatch, downloads, request }
}

test('offline shell handles app links and never intercepts sync, login or remote data', async () => {
  const { context, dispatch, request } = worker()
  await dispatch('install')
  await dispatch('activate')
  context.fetch = async () => {
    throw new Error('offline')
  }
  for (const path of ['/', '/index.html', '/?site=tokyo', '/index.html?pref=abc&type=michi']) {
    assert.equal(await (await request(path)).text(), shell)
  }
  assert.equal(await (await request('/assets/app.js', 'cors')).text(), 'app 1')
  for (const path of [
    '/api/sync',
    '/auth/callback',
    '/?code=secret',
    'https://other.test/assets/app.js',
  ]) {
    assert.equal(request(path), undefined)
    assert.equal(request(path, 'cors'), undefined)
  }
  assert.equal(request('/assets/app.js?token=secret', 'cors'), undefined)
  assert.equal(request('/assets/app.js', 'cors', 'POST'), undefined)
})

test('authentication responses are never installed or replayed', async () => {
  const store = new Map()
  const { context, dispatch, request } = worker(store)
  context.fetch = async () => new Response('login', { headers: { 'content-type': 'text/html' } })
  await assert.rejects(dispatch('install'), /Invalid offline asset/)
  assert.equal(store.size, 0)
  assert.equal(await (await request('/')).text(), 'login')
  context.fetch = async () => {
    throw new Error('offline')
  }
  assert.equal(await (await request('/')).text(), shell)
})

test('updates retain the active build until activation and reuse unchanged assets', async () => {
  const store = new Map()
  const previous = worker(store),
    next = worker(store, '2')
  await previous.dispatch('install')
  await next.dispatch('install')
  assert.deepEqual(next.downloads, [root + 'assets/app.js'])
  assert.equal(await (await previous.request('/assets/app.js', 'cors')).text(), 'app 1')
  await next.dispatch('activate')
  assert.equal(store.size, 2)
  assert.equal(await (await next.request('/assets/app.js', 'cors')).text(), 'app 2')
  store.delete(root + 'assets/extra.js?revision=fixed')
  let status
  await next.dispatch('message', {
    data: 'tabivan:prepare',
    ports: [
      {
        postMessage: (value) => {
          status = value
        },
      },
    ],
  })
  assert.equal(status, 'ready')
  assert.equal(store.size, 2)
})

test('the standalone file needs no service worker', (t) => {
  globalThis.location = new URL('file:///TabiVan.html')
  t.after(() => {
    delete globalThis.location
  })
  const states = []
  startOffline((state) => states.push(state))
  assert.deepEqual(states, ['unsupported'])
})

test('the app checks the active cache on an offline launch and retries on reconnect', async (t) => {
  const { context, dispatch } = worker()
  const active = {
    scriptURL: root + 'sw.js',
    postMessage(data, ports) {
      dispatch('message', { data, ports })
    },
  }
  const serviceWorker = new EventTarget()
  serviceWorker.getRegistration = async () => ({ active })
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { isSecureContext: true }),
    document: new EventTarget(),
    location: new URL(root),
  })
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    value: { serviceWorker, onLine: false },
    configurable: true,
  })
  let stop, resolve
  t.after(() => {
    stop?.()
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
    else delete globalThis.navigator
    for (const key of ['window', 'document', 'location']) delete globalThis[key]
  })
  const online = context.fetch
  context.fetch = async () => {
    throw new Error('offline')
  }
  const states = []
  const promise = new Promise((done) => {
    resolve = done
  })
  stop = startOffline((state) => {
    states.push(state)
    if (state === 'error') {
      context.fetch = online
      queueMicrotask(() => window.dispatchEvent(new Event('online')))
    }
    if (state === 'ready') resolve()
  })
  await promise
  assert.deepEqual(states, ['loading', 'error', 'loading', 'ready'])
})
