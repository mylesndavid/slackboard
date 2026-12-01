// The page, its files, and a proxy to each board that adds your credentials. Adapted from the
// inspector in vercel/board (src/inspect/server.ts), Copyright Vercel, Inc., Apache-2.0.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join } from 'node:path'

export type Profile = { name: string; avatar?: string } | null

/** A board as this server reaches it: its credentials stay behind `request`. */
export type Upstream = {
  name: string
  request(
    path: string,
    init: { method: string; headers: Record<string, string>; body?: Uint8Array<ArrayBuffer>; signal: AbortSignal; as: Profile },
  ): Promise<Response>
}

const JSON_MAX = 1024 * 1024
const UPLOAD_MAX = 4 * 1024 * 1024

/** What a proxy adds to a request it forwards. This server is for this machine alone, so none may. */
const FORWARDED = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip']

export const CSP = [
  "default-src 'none'",
  'img-src https: http://localhost:* http://127.0.0.1:* data: blob:',
  'media-src blob:',
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ')

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
}

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** Whether a proxied path, as sent, climbs out of the board's API. */
export function climbs(path: string): boolean {
  try {
    return /(^|\/)\.\.?(\/|$)|\\/.test(decodeURIComponent(path))
  } catch {
    return true
  }
}

/** `fixer` or `fixer;avatar="https://…"`: the two shapes the page sends. */
export function profileOf(header: string): Profile | 'invalid' {
  const match = /^([A-Za-z][A-Za-z0-9-]{0,31})(?:\s*;\s*avatar="((?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\["\\])*)")?$/.exec(header.trim())
  if (!match) return 'invalid'
  const avatar = match[2]?.replace(/\\(["\\])/g, '$1')
  return avatar ? { name: match[1]!, avatar } : { name: match[1]! }
}

export async function startServer(options: { boards: Upstream[]; appDir: string; port: number; fallback?: boolean }) {
  const { boards } = options
  const token = randomBytes(24).toString('base64url')
  const html = await readFile(join(options.appDir, 'index.html'), 'utf8')
  const files = new Map<string, Buffer>()
  for (const name of await readdir(options.appDir, { recursive: true, withFileTypes: true }))
    if (name.isFile() && name.name !== 'index.html') {
      const full = join(name.parentPath, name.name)
      files.set(full.slice(options.appDir.length).replaceAll('\\', '/'), await readFile(full))
    }
  let hosts = new Set<string>()
  let origins = new Set<string>()
  const streams = new Set<AbortController>()

  async function proxy(request: IncomingMessage, response: ServerResponse, url: URL) {
    const reading = request.method === 'GET' || request.method === 'HEAD'
    const site = request.headers['sec-fetch-site']
    if (
      !same(String(request.headers['x-page-token'] ?? ''), token) ||
      (site !== undefined && site !== 'same-origin') ||
      (!reading && !origins.has(String(request.headers.origin)))
    )
      return json(response, 403, 'forbidden', 'the board is reachable only from its own page')
    const match = /^\/board\/(\d{1,3})(\/.*)?$/.exec(url.pathname)
    const board = match ? boards[Number(match[1])] : undefined
    if (!board) return json(response, 404, 'no_board', 'no such board here')
    const path = match![2] ?? '/'
    if (climbs(path)) return json(response, 400, 'bad_path', 'no relative paths')
    if (!['GET', 'HEAD', 'POST'].includes(request.method ?? '')) return json(response, 405, 'method', 'GET and POST only')
    let as: Profile = null
    const named = request.headers['x-board-profile']
    if (typeof named === 'string' && named.trim() !== '') {
      const read = profileOf(named)
      if (read === 'invalid') return json(response, 400, 'invalid_profile', 'a profile starts with a letter and uses up to 32 letters, numbers, and hyphens')
      as = read
    }
    const controller = new AbortController()
    streams.add(controller)
    response.on('close', () => controller.abort())
    try {
      const body = reading ? undefined : await read(request, path === '/attachments' ? UPLOAD_MAX : JSON_MAX)
      const headers: Record<string, string> = {}
      for (const name of ['content-type', 'accept', 'x-board-filename']) {
        const value = request.headers[name]
        if (typeof value === 'string') headers[name] = value
      }
      const upstream = await board.request(`${path}${url.search}`, { method: request.method!, headers, signal: controller.signal, as, ...(body ? { body } : {}) })
      const out: Record<string, string> = {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      }
      const retry = upstream.headers.get('retry-after')
      if (retry) out['retry-after'] = retry
      response.writeHead(upstream.status, out)
      if (upstream.body) for await (const chunk of upstream.body) response.write(chunk)
      response.end()
    } catch (error) {
      if (error instanceof TooLarge) return json(response, 413, 'too_large', error.message)
      if (controller.signal.aborted || response.headersSent) return void response.end()
      json(response, 502, 'unreachable', `the board didn't answer: ${(error as Error).message}`)
    } finally {
      streams.delete(controller)
    }
  }

  function handle(request: IncomingMessage, response: ServerResponse) {
    let url: URL
    try {
      url = new URL(request.url ?? '/', 'http://page')
    } catch {
      return send(response, 400, 'text/plain; charset=utf-8', 'bad request')
    }
    if (FORWARDED.some((name) => request.headers[name] !== undefined) || !hosts.has(String(request.headers.host).toLowerCase()))
      return send(response, 421, 'text/plain; charset=utf-8', 'wrong host')
    if (url.pathname.startsWith('/board/'))
      return void proxy(request, response, url).catch(() => (response.headersSent ? response.end() : json(response, 500, 'error', 'error')))
    if (request.method !== 'GET' && request.method !== 'HEAD') return send(response, 405, 'text/plain; charset=utf-8', 'method not allowed')
    const file = files.get(url.pathname)
    if (file)
      return send(response, 200, TYPES[extname(url.pathname)] ?? 'application/octet-stream', file, {
        'cache-control': url.pathname.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-store',
      })
    const at = /^\/(?:(\d{1,3})\/?)?$/.exec(url.pathname)
    if (!at || (at[1] !== undefined && !boards[Number(at[1])])) return send(response, 404, 'text/plain; charset=utf-8', 'not found')
    const meta = `<meta name="page-token" content="${escape(token)}"><meta name="page-board" content="${Number(at[1] ?? 0)}"><meta name="page-boards" content="${escape(JSON.stringify(boards.map((board) => board.name)))}">`
    send(response, 200, 'text/html; charset=utf-8', html.replace('<!--server-->', () => meta), { 'content-security-policy': CSP })
  }

  const server = createServer(handle)
  const port = await listen(server, options.port, options.fallback ?? false)
  hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    /** Ends every open stream: each page reconnects. */
    drop() {
      for (const stream of streams) stream.abort()
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const stream of streams) stream.abort()
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

class TooLarge extends Error {}

function same(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function read(request: IncomingMessage, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new TooLarge(`a request is at most ${limit / 1024 / 1024} MB`))
        request.resume()
      } else chunks.push(chunk)
    })
    request.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))))
    request.on('error', reject)
  })
}

function send(response: ServerResponse, status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers })
  response.end(body)
}

const json = (response: ServerResponse, status: number, code: string, message: string) =>
  send(response, status, 'application/json', JSON.stringify({ error: { code, message } }))

function listen(server: Server, port: number, fallback: boolean): Promise<number> {
  const on = (wanted: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(wanted, '127.0.0.1', () => {
        server.off('error', reject)
        resolve((server.address() as { port: number }).port)
      })
    })
  return on(port).catch((error: NodeJS.ErrnoException) => {
    if (fallback && error.code === 'EADDRINUSE') return on(0)
    throw error
  })
}
