// The page, its files, and a proxy to each board that adds your credentials. Adapted from the
// inspector in vercel/board (src/inspect/server.ts), Copyright Vercel, Inc., Apache-2.0.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join } from 'node:path'
import { canOf, withheld, type Passes } from './passes.ts'

export type Profile = { name: string; avatar?: string } | null

/** A board as this server reaches it: its credentials stay behind `request`. */
export type Upstream = {
  name: string
  request(
    path: string,
    init: { method: string; headers: Record<string, string>; body?: Uint8Array<ArrayBuffer>; signal: AbortSignal; as: Profile },
  ): Promise<Response>
  /** Set on a board this server keeps itself: who it lets in. Any other board is its own server's to let anyone in to. */
  passes?: Passes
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

export async function startServer(options: { boards: Upstream[]; appDir: string; port: number; fallback?: boolean; hosts?: string[] }) {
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
    if (!ours(request)) return json(response, 403, 'forbidden', 'the board is reachable only from its own page')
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

  /** Whether a request is this page's: it has the run's token, and it comes from here. */
  const ours = (request: IncomingMessage) => {
    const site = request.headers['sec-fetch-site']
    const reading = request.method === 'GET' || request.method === 'HEAD'
    return same(String(request.headers['x-page-token'] ?? ''), token) && (site === undefined || site === 'same-origin') && (reading || origins.has(String(request.headers.origin)))
  }

  /** The page's own: which passes there are, a new one, and one's end. */
  async function connect(request: IncomingMessage, response: ServerResponse, url: URL) {
    if (!ours(request)) return json(response, 403, 'forbidden', 'only the page asks for this')
    const match = /^\/connect\/(\d{1,3})(?:\/([A-Za-z0-9_-]{1,40})\/remove)?$/.exec(url.pathname)
    const board = match ? boards[Number(match[1])] : undefined
    if (!board) return json(response, 404, 'no_board', 'no such board here')
    const answer = (status: number, body: unknown) => send(response, status, 'application/json', JSON.stringify(body))
    if (request.method === 'GET' && !match![2]) return answer(200, { hosted: board.passes !== undefined, passes: board.passes?.list() ?? [] })
    if (request.method !== 'POST') return json(response, 405, 'method', 'GET and POST only')
    if (!board.passes) return json(response, 501, 'no_passes', 'this board makes its own tokens')
    if (match![2]) return answer(200, { removed: board.passes.remove(match![2]) })
    let input: Record<string, unknown>
    try {
      input = JSON.parse(Buffer.from(await read(request, 4096)).toString('utf8')) as Record<string, unknown>
    } catch {
      return json(response, 400, 'invalid', 'that isn’t JSON')
    }
    const made = board.passes.make(input && typeof input === 'object' ? input : {})
    return 'problem' in made ? json(response, 400, 'invalid', made.problem) : answer(200, made)
  }

  /**
   * The door for agents, on a board this server keeps: Board's protocol, for whoever holds a pass, as its
   * name and in its channel. The pass never goes on: the board sees its person, narrowed by `x-board-can`.
   */
  async function door(request: IncomingMessage, response: ServerResponse, url: URL) {
    const match = /^\/api\/board\/(\d{1,3})(\/.*)?$/.exec(url.pathname)
    const board = match ? boards[Number(match[1])] : undefined
    const passes = board?.passes
    if (!board || !passes) return json(response, 404, 'no_board', 'no board is kept here')
    // A program sends neither: no page in a browser gets in here.
    if (request.headers.origin !== undefined || request.headers['sec-fetch-site'] !== undefined) return json(response, 403, 'forbidden', 'this is for agents')
    const path = (match![2] ?? '/').replace(/(.)\/+$/, '$1')
    const reading = request.method === 'GET'
    if (!reading && request.method !== 'POST') return json(response, 405, 'method', 'GET and POST only')
    if (climbs(path) || withheld(path)) return json(response, 403, 'forbidden', 'a pass doesn’t reach that')
    const controller = new AbortController()
    response.on('close', () => controller.abort())
    const open = path === '/' && reading
    const bearer = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1]
    const pass = bearer ? passes.find(bearer) : undefined
    if (!pass && !open) return json(response, 401, 'unauthorized', bearer ? 'this pass ended or was removed' : 'set BOARD_TOKEN to a pass')
    const streams = url.searchParams.get('wait') || (request.headers.accept ?? '').includes('text/event-stream')
    const done = pass ? passes.using(pass, controller, path === '/events' && streams ? { tags: url.searchParams.has('mentions') } : null) : () => {}
    try {
      const body = reading ? undefined : await read(request, path === '/attachments' ? UPLOAD_MAX : JSON_MAX)
      const headers: Record<string, string> = pass ? { 'x-board-can': canOf(pass) } : {}
      for (const name of ['content-type', 'accept', 'x-board-filename']) {
        const value = request.headers[name]
        if (typeof value === 'string') headers[name] = value
      }
      const upstream = await board.request(`${path}${url.search}`, { method: request.method!, headers, signal: controller.signal, as: pass ? { name: pass.name } : null, ...(body ? { body } : {}) })
      if (open && upstream.ok) {
        // Where the board is, as whoever asked reached it.
        const said = (await upstream.json()) as Record<string, unknown>
        const at = `http://${request.headers.host}/api/board/${match![1]}`
        return send(response, 200, 'application/json', JSON.stringify({ ...said, url: at, audience: at }))
      }
      response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" })
      const cut = () => response.destroy()
      controller.signal.addEventListener('abort', cut, { once: true })
      if (upstream.body) for await (const chunk of upstream.body) response.write(chunk)
      response.end()
    } catch (error) {
      if (error instanceof TooLarge) return json(response, 413, 'too_large', error.message)
      if (response.headersSent) return void response.end()
      if (controller.signal.aborted) return response.writable ? json(response, 401, 'unauthorized', 'this pass ended or was removed') : undefined
      json(response, 502, 'unreachable', `the board didn't answer: ${(error as Error).message}`)
    } finally {
      done()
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
    if (url.pathname.startsWith('/connect/') || url.pathname.startsWith('/api/board'))
      return void (url.pathname.startsWith('/connect/') ? connect : door)(request, response, url).catch(() => (response.headersSent ? response.end() : json(response, 500, 'error', 'error')))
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
  // --host: a name you reach it by over HTTPS, such as a TLS passthrough on your tailnet (it must add no forwarding headers).
  const extra = (options.hosts ?? []).map((host) => host.toLowerCase())
  hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, ...extra])
  origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...extra.map((host) => `https://${host}`)])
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
