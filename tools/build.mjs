// The browser sees only the dist/ allow-list. Never copy the working tree,
// credentials, a browser profile, or the user's local backups.
import { build } from 'esbuild'
import { readFileSync as read, writeFileSync as write, mkdirSync, copyFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { parseCatalog, covers } from '../src/catalog.js'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const sync = process.argv.includes('--sync')
const catalog = process.argv.indexOf('--catalog')
if (catalog >= 0 && !process.argv[catalog + 1]) throw Error('Expected --catalog PATH')
const text = (path) => read(path, 'utf8')
const source = catalog >= 0 ? process.argv[catalog + 1] : 'data/demo.json'
const data = parseCatalog(JSON.parse(text(source)))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const revisions = {}
function asset(name, bytes) {
  const dest = resolve('dist', name)
  mkdirSync(dirname(dest), { recursive: true })
  write(dest, bytes)
  revisions[name] = hash(bytes)
}
const bundle = await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  write: false,
  minify: true,
  legalComments: 'inline',
  target: 'es2022',
  define: { __TABIVAN_SYNC__: String(sync) },
  plugins: [
    {
      name: 'catalog',
      setup(builder) {
        builder.onResolve({ filter: /^tabivan:catalog$/ }, () => ({
          path: 'catalog',
          namespace: 'tabivan',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'tabivan' }, () => ({
          contents: JSON.stringify(data),
          loader: 'json',
        }))
      },
    },
  ],
})
rmSync('dist', { recursive: true, force: true })
asset('assets/app.js', bundle.outputFiles[0].contents)
const leaflet = text('node_modules/leaflet/dist/leaflet.css').replaceAll(
  /url\(images\/([^)]*)\)/g,
  (_, file) =>
    'url(data:image/png;base64,' +
    read('node_modules/leaflet/dist/images/' + file).toString('base64') +
    ')',
)
asset('assets/leaflet.css', leaflet)
for (const name of [
  'src/style.css',
  'src/clusters.css',
  'manifest.webmanifest',
  'assets/mark.svg',
  'assets/avatar.svg',
  ...[180, 192, 512].map((size) => 'assets/icons/' + size + '.png'),
  ...covers.map((c) => 'assets/covers/' + c + '.svg'),
])
  asset(name, read(name))
asset('example.json', read('data/example.json'))
const shell = text('index.html')
write('dist/index.html', shell)
write(
  'dist/sw.js',
  'const SHELL=' +
    JSON.stringify(shell) +
    '\nconst REVISIONS=' +
    JSON.stringify(revisions) +
    '\n' +
    text('tools/sw-template.js'),
)
copyFileSync('LICENSE', 'dist/LICENSE.txt')
copyFileSync('NOTICE.txt', 'dist/NOTICE.txt')
console.log(
  'TabiVan • ' +
    (sync ? 'self-hosted sync' : 'local storage') +
    ' • ' +
    data.sites.length +
    ' sites • dist/',
)
