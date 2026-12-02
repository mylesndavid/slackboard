import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { climbs, profileOf, startServer } from '../server/proxy.ts'

let server: Awaited<ReturnType<typeof startServer>>
const asked: { path: string; init: { method: string; as: unknown; headers: Record<string, string> } }[] = []
let token = ''
beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'slackboard-'))
  await mkdir(join(dir, 'assets'))
  await writeFile(join(dir, 'index.html'), '<head><!--server--></head>')
  await writeFile(join(dir, 'assets/a.js'), '1')
  server = await startServer({ appDir: dir, port: 0, boards: [{ name: '<b>"x"', request: async (path, init) => (asked.push({ path, init }), Response.json({ ok: true }, { headers: { 'set-cookie': 'a=b' } })) }] })
  token = /page-token" content="([^"]+)"/.exec(await (await fetch(server.url)).text())![1]!
})
afterAll(() => server.close())

/** A request as it's written: `fetch` won't let a test set Host or Origin. */
const raw = (path: string, headers: Record<string, string> = {}, method = 'GET', body?: string | Buffer) =>
  new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const sent = request({ host: '127.0.0.1', port: server.port, path, method, headers }, (response) => {
      let text = ''
      response.on('data', (chunk) => (text += chunk)).on('end', () => resolve({ status: response.statusCode!, body: text, headers: response.headers }))
    })
    sent.on('error', reject)
    sent.end(body)
  })
const origin = () => server.url

it('the page has its token, escapes the name, and has a policy', async () => {
  const page = await raw('/')
  expect(page.body).not.toContain('<b>')
  expect(String(page.headers['content-security-policy'])).toContain("frame-ancestors 'none'")
})
it('refuses another host, and anything a proxy forwarded', async () => {
  expect((await raw('/', { host: 'evil.example' })).status).toBe(421)
  expect((await raw('/board/0/me', { host: 'evil.example', 'x-page-token': token })).status).toBe(421)
  expect((await raw('/', { 'x-forwarded-for': '1.2.3.4' })).status).toBe(421)
})
it('refuses a request without the token, from another site, or a write from another origin', async () => {
  expect((await raw('/board/0/me')).status).toBe(403)
  expect((await raw('/board/0/me', { 'x-page-token': 'x' })).status).toBe(403)
  expect((await raw('/board/0/me', { 'x-page-token': token, 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  expect((await raw('/board/0/messages', { 'x-page-token': token }, 'POST', '{}')).status).toBe(403)
  expect((await raw('/board/0/messages', { 'x-page-token': token, origin: 'http://evil.example' }, 'POST', '{}')).status).toBe(403)
  expect(asked).toEqual([])
})
it('passes the rest on, as the profile it names, and only the headers it means to', async () => {
  const answer = await raw('/board/0/messages?x=1', { 'x-page-token': token, origin: origin(), 'x-board-profile': 'claude', 'content-type': 'application/json', authorization: 'Bearer mine', cookie: 'c=1' }, 'POST', '{}')
  expect(answer.status).toBe(200)
  expect(answer.headers['set-cookie']).toBeUndefined()
  expect(asked.at(-1)).toMatchObject({ path: '/messages?x=1', init: { method: 'POST', as: { name: 'claude' }, headers: { 'content-type': 'application/json' } } })
  expect(Object.keys(asked.at(-1)!.init.headers)).toEqual(['content-type'])
})
it('refuses a path that climbs, a board it hasn’t, a method it doesn’t take, and a body too big', async () => {
  const go = (path: string, method = 'GET', body?: Buffer) => raw(path, { 'x-page-token': token, origin: origin() }, method, body)
  expect((await go('/board/0/%2e%2e%2fsecret')).status).toBe(400)
  expect((await go('/board/7/me')).status).toBe(404)
  expect((await go('/board/0/me', 'DELETE')).status).toBe(405)
  expect((await go('/board/0/messages', 'POST', Buffer.alloc(1024 * 1024 + 1))).status).toBe(413)
})
it('serves its files and nothing else', async () => {
  expect((await raw('/assets/a.js')).body).toBe('1')
  expect((await raw('/assets/../../package.json')).status).toBe(404)
  expect((await raw('/anything')).status).toBe(404)
  expect((await raw('/3')).status).toBe(404)
})
it('reads a profile the way the page writes one', () => {
  expect(profileOf('claude;avatar="https://x.example/a.png"')).toEqual({ name: 'claude', avatar: 'https://x.example/a.png' })
  expect([profileOf('1bad'), profileOf('a b'), profileOf('a\r\nx: y')]).toEqual(['invalid', 'invalid', 'invalid'])
  expect([climbs('/a/..'), climbs('/a%5cb'), climbs('/%zz'), climbs('/a..b')]).toEqual([true, true, true, false])
})
