import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../dist/', import.meta.url))
const port = Number(process.env.PORT || 4173)
const host = process.env.HOST || '127.0.0.1'
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}
try {
  await stat(root + 'index.html')
} catch {
  throw Error('Run pnpm build before pnpm start')
}
const prefix = process.env.BASE_PATH || '/'
if (!/^\/(?:[a-zA-Z0-9_.-]+\/)*$/.test(prefix)) throw Error('Use e.g. /TabiVan/ for BASE_PATH')
createServer(async (req, res) => {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405)
      res.end()
      return
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (!pathname.startsWith(prefix)) throw Error()
    const name = pathname.slice(prefix.length) || 'index.html'
    const path = resolve(root, name)
    const mime = types[extname(path)]
    if (!mime || !path.startsWith(root) || name.split(sep).some((segment) => segment.startsWith('.')))
      throw Error()
    const bytes = await readFile(path)
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  } catch {
    res.writeHead(404)
    res.end('Not found')
  }
}).listen(port, host, () => console.log('TabiVan • http://' + host + ':' + port + prefix))
