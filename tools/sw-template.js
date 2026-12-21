// SHELL and REVISIONS are generated with the app by tools/build.mjs.
const cacheName = 'tabivan-open-v1:' + self.registration.scope
const root = self.registration.scope
// A new build reuses unchanged files such as the offline atlas. Keep
// older revisions until the last window using the previous worker closes.
const assets = new Map(
  Object.entries(REVISIONS).map(([file, revision]) => {
    const url = new URL(file, root).href
    return [url, url + '?revision=' + revision]
  }),
)
const contentTypes = {
  js: ['text/javascript', 'application/javascript'],
  css: ['text/css'],
  svg: ['image/svg+xml'],
  json: ['application/json'],
  png: ['image/png'],
  jpg: ['image/jpeg'],
  webmanifest: ['application/manifest+json', 'application/json'],
}

async function fillCache() {
  const cache = await caches.open(cacheName)
  const saved = new Set((await cache.keys()).map((request) => request.url))
  const missing = [...assets].filter(([, key]) => !saved.has(key))
  async function download() {
    while (missing.length) {
      const [url, key] = missing.shift()
      const response = await fetch(url, {
        cache: 'no-cache',
        credentials: 'same-origin',
        redirect: 'error',
      })
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      const extension = url.slice(url.lastIndexOf('.') + 1)
      if (response.status !== 200 || response.redirected || !contentTypes[extension]?.includes(type)) {
        throw new Error('Invalid offline asset: ' + url)
      }
      await cache.put(key, response)
    }
  }
  await Promise.all([download(), download(), download()])
}

let filling
function ensureCache() {
  if (!filling)
    filling = fillCache().finally(() => {
      filling = null
    })
  return filling
}

self.addEventListener('install', (event) => event.waitUntil(ensureCache()))
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName)
      const keep = new Set(assets.values())
      for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request)
      await self.clients.claim()
    })(),
  ),
)

// Verify storage on each launch and repair it after partial eviction.
self.addEventListener('message', (event) => {
  if (event.data !== 'tabivan:prepare' || !event.ports[0]) return
  const reply = (state) => event.ports[0].postMessage(state)
  event.waitUntil(
    ensureCache().then(
      () => reply('ready'),
      () => reply('error'),
    ),
  )
})

async function documentResponse(request) {
  // Let the host handle sign-in and set its own headers while online. Never
  // persist the navigation response, query string, cookies or redirect.
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(request, { signal: controller.signal })
    if (response.status < 500) return response
  } catch {
    // Offline or unreachable host.
  } finally {
    clearTimeout(timeout)
  }
  return new Response(SHELL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(root)) return
  const url = new URL(request.url)
  if (request.mode === 'navigate') {
    if (url.pathname !== new URL(root).pathname && url.pathname !== new URL('index.html', root).pathname)
      return
    if ([...url.searchParams.keys()].some((key) => !['site', 'pref', 'type'].includes(key))) return
    event.respondWith(documentResponse(request))
    return
  }
  const key = assets.get(request.url)
  if (!key) return
  event.respondWith(
    caches
      .open(cacheName)
      .then((cache) => cache.match(key, { ignoreVary: true }))
      .catch(() => null)
      .then((response) => response || fetch(request)),
  )
})
