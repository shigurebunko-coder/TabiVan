// Check the default public artifact, including a Pages project subdirectory.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../dist/', import.meta.url)))
const text = (file) => readFileSync(file, 'utf8')
const scope = 'https://example.org/projects/TabiVan/'
const page = text('index.html')
const app = text('assets/app.js')
const manifest = JSON.parse(text('manifest.webmanifest'))
const worker = text('sw.js')
const shell = JSON.parse(worker.split('\n')[0].split('const SHELL=')[1])
const revisions = JSON.parse(worker.split('\n')[1].split('const REVISIONS=')[1])
assert.equal(shell, page)
assert.equal(new URL(manifest.start_url, scope).href, scope)
assert.equal(new URL(manifest.scope, scope).href, scope)
assert.doesNotMatch(app, /\/api\/(session|sync)/, 'Unexpected sync endpoint in the static build')
const files = readdirSync('.', { recursive: true })
  .filter((f) => statSync(f).isFile())
  .sort()
assert.deepEqual(
  files,
  ['index.html', 'sw.js', 'LICENSE.txt', 'NOTICE.txt', ...Object.keys(revisions)].sort(),
)
for (const file of files) {
  assert.match(
    file,
    /^(?:index\.html|manifest\.webmanifest|example\.json|sw\.js|LICENSE\.txt|NOTICE\.txt|assets\/(?:app\.js|leaflet\.css|(?:avatar|mark)\.svg|icons\/(?:180|192|512)\.png|covers\/(?:lake|sea|hill|forest)\.svg)|src\/(?:style|clusters)\.css)$/,
  )
  if (revisions[file])
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), revisions[file], file)
  if (!file.endsWith('.png'))
    assert.doesNotMatch(
      text(file),
      /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----|(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{30,}|(?:file:\/\/\/|\/Users\/|\/home\/)\w+\//,
    )
}
for (const path of [
  ...manifest.icons.map((i) => i.src),
  ...Array.from(page.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"#]+)"/g), (m) => m[1]),
]) {
  assert.ok(Object.hasOwn(revisions, path), 'Missing offline asset ' + path)
}
assert.equal(JSON.parse(text('example.json')).demo, true)

// Install the actual generated worker against the built bytes, then disconnect.
const types = {
  svg: 'image/svg+xml',
  png: 'image/png',
  webmanifest: 'application/manifest+json',
  css: 'text/css',
  js: 'text/javascript',
  json: 'application/json',
}
const store = new Map()
const cache = {
  keys: async () => Array.from(store.keys(), (url) => ({ url })),
  put: async (key, response) => store.set(key, response),
  match: async (key) => store.get(key)?.clone(),
  delete: async ({ url }) => store.delete(url),
}
let online = true
const events = {}
const self = {
  registration: { scope },
  clients: { claim: async () => {} },
  addEventListener(name, fn) {
    events[name] = fn
  },
}
runInNewContext(worker, {
  self,
  URL,
  Response,
  AbortController,
  setTimeout,
  clearTimeout,
  caches: { open: async () => cache },
  fetch: async (href) => {
    if (!online) throw Error('Offline')
    assert.ok(href.startsWith(scope))
    const file = href.slice(scope.length)
    assert.ok(Object.hasOwn(revisions, file))
    return new Response(readFileSync(file), {
      headers: { 'content-type': types[file.split('.').at(-1)] },
    })
  },
})
function fire(name, event = {}) {
  let response
  events[name]({
    ...event,
    respondWith(value) {
      response = value
    },
    waitUntil(value) {
      response = value
    },
  })
  return response
}
await fire('install')
await fire('activate')
online = false
const offline = (path, mode = 'cors') =>
  fire('fetch', { request: { url: new URL(path, scope).href, method: 'GET', mode } })
assert.equal(await (await offline('?type=rv', 'navigate')).text(), page)
for (const file of Object.keys(revisions)) {
  const response = await offline(file)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(file))
}
for (const path of [
  '../other-app/',
  '/api/sync',
  '?code=private',
  'https://tiles.openfreemap.org/planet',
]) {
  assert.equal(offline(path, 'navigate'), undefined)
}
const total = files.reduce((n, file) => n + statSync(file).size, 0)
console.log(
  'Public build OK • ' +
    files.length +
    ' files • ' +
    Math.ceil(total / 1024) +
    ' KiB • offline subpath verified',
)
