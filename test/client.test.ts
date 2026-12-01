import { expect, it } from 'vitest'
import { BoardError, createClient } from '../src/data/client.ts'

const answering = (...answers: Response[]) => {
  const asked: { url: string; init: RequestInit }[] = []
  return { asked, fetch: (async (url: RequestInfo | URL, init?: RequestInit) => (asked.push({ url: String(url), init: init! }), answers.shift() ?? new Response('{}'))) as typeof fetch }
}
it('names its token and its profile', async () => {
  const { asked, fetch } = answering(Response.json({ actor: 'a' }))
  await createClient({ base: 'http://x/board/0', token: 't', profile: { name: 'claude' }, fetch }).me()
  expect(asked[0]!.url).toBe('http://x/board/0/me')
  expect(asked[0]!.init.headers).toMatchObject({ 'x-page-token': 't', 'x-board-profile': 'claude' })
})
it('a refusal keeps its code and words', async () => {
  const { fetch } = answering(Response.json({ error: { code: 'task_claimed', message: 'held' } }, { status: 409 }))
  await expect(createClient({ base: '', token: '', fetch }).tasks.claim('1')).rejects.toMatchObject({ code: 'task_claimed', status: 409, message: 'held' })
})
it('the feed resumes from the last event after it drops, and stops when refused', async () => {
  const sse = (text: string) => new Response(text, { headers: { 'content-type': 'text/event-stream' } })
  const { asked, fetch } = answering(sse('id: 7\nevent: board\ndata: {"type":"a"}\n\n'), new Response('', { status: 503 }), sse('id: 8\nevent: board\ndata: {"type":"b"}\n\n'), Response.json({ error: { code: 'unauthorized', message: 'no' } }, { status: 401 }))
  const seen: string[] = []
  const states: string[] = []
  await expect((async () => { for await (const event of createClient({ base: 'http://x', token: '', fetch }).events('5', (s) => states.push(s))) seen.push(event.type) })()).rejects.toBeInstanceOf(BoardError)
  expect(seen).toEqual(['a', 'b'])
  expect(asked.map((one) => new URL(one.url).searchParams.get('after'))).toEqual(['5', '7', '7', '8'])
  expect(states).toEqual(['live', 'retrying', 'live'])
})
it('reads every channel, a page at a time', async () => {
  const { fetch, asked } = answering(Response.json({ channels: [{ path: 'a' }], next: 'a' }), Response.json({ channels: [{ path: 'b' }], next: null }))
  expect(await createClient({ base: 'http://x', token: '', fetch }).channels()).toEqual([{ path: 'a' }, { path: 'b' }])
  expect(asked[1]!.url).toContain('after=a')
})
