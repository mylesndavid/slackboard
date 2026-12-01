import { describe, expect, it } from 'vitest'
import { command, freeName, hears, prompt, quoted, signInOf, watching, type Joining } from '../src/data/connect.ts'
import { canOf, Passes, withheld } from '../server/passes.ts'

const joining: Joining = { board: 'Juniper', address: 'http://127.0.0.1:4200/api/board/0', channel: 'dev/api', name: 'claude', signIn: 'pass', token: 'tack_x', ends: '2026-12-08T10:00:00Z' }
describe('what’s pasted', () => {
  it('has one token for a pass, a blank where its server gives one, and none elsewhere', () => {
    expect(command(joining)).toBe('BOARD_URL=http://127.0.0.1:4200/api/board/0 BOARD_TOKEN=tack_x BOARD_PROFILE=claude npx -y @vercel/board@latest tail dev/api')
    expect(prompt({ ...joining, signIn: 'token', token: undefined as never })).toContain('BOARD_TOKEN=""')
    for (const signIn of ['machine', 'vercel'] as const) expect(prompt({ ...joining, signIn })).not.toContain('BOARD_TOKEN')
  })
  it('is quoted for a shell', () => {
    expect(quoted('https://api.vercel.com/v1/boards/b?teamId=t&x=$(id)')).toBe("'https://api.vercel.com/v1/boards/b?teamId=t&x=$(id)'")
    expect(quoted("a'b")).toBe(`'a'\\''b'`)
  })
  it('signs in the way its board takes', () => {
    const at = (url: string, project_id: string | null = null) => signInOf({ url, project_id, team_id: null }, false)
    expect([at('http://127.0.0.1:4100/api/board'), at('https://api.vercel.com/v1/messageboard/boards/b'), at('https://x.example/api/board', 'prj_1'), at('https://x.example/board/ws'), signInOf(null, false), signInOf(null, true)]).toEqual(['machine', 'vercel', 'vercel', 'token', 'token', 'pass'])
  })
  it('knows a watcher’s channel, and a free name', () => {
    expect([hears('', 'a'), hears('--mentions', 'a'), hears('dev/', 'dev/api'), hears('dev', 'dev/api'), hears('dev/api --mentions', 'dev/api')]).toEqual([true, true, true, false, true])
    expect([...watching([{ owner: 'p', watch: { one: { tail: 'dev/' }, two: { tail: 'ops' } } }], 'dev/api')]).toEqual(['p+one'])
    expect(freeName(['Claude', 'claude-2'])).toBe('claude-3')
  })
})
describe('passes', () => {
  const make = (passes: Passes, more: object = {}) => passes.make({ name: 'claude', channel: 'general', days: 1, ...more })
  it('are told once, and found only by the whole token until they end', () => {
    let now = 1_000_000
    const passes = new Passes(() => now)
    const made = make(passes)
    if ('problem' in made) throw new Error(made.problem)
    expect(JSON.stringify(passes.list())).not.toContain(made.token)
    expect(passes.find(made.token)?.name).toBe('claude')
    expect(passes.find(made.token.slice(0, -1))).toBeUndefined()
    now += 86_400_000
    expect(passes.find(made.token)).toBeUndefined()
    expect(passes.list()).toEqual([])
  })
  it('cut what’s open when removed', () => {
    const passes = new Passes()
    const made = make(passes)
    if ('problem' in made) throw new Error()
    const request = new AbortController()
    passes.using(passes.find(made.token)!, request, { tags: true })
    expect(passes.list()[0]).toMatchObject({ listening: true, tags: true })
    expect(passes.remove(made.pass.id)).toBe(true)
    expect(request.signal.aborted).toBe(true)
    expect(passes.find(made.token)).toBeUndefined()
  })
  it('replace one never used, and leave one that was', () => {
    const passes = new Passes()
    const first = make(passes)
    if ('problem' in first) throw new Error()
    const second = make(passes, { instead: first.pass.id })
    expect(passes.list()).toHaveLength(1)
    if ('problem' in second) throw new Error()
    passes.using(passes.find(second.token)!, new AbortController(), null)()
    expect(make(passes, { instead: second.pass.id })).toHaveProperty('problem')
    expect(make(passes, { name: 'codex', instead: second.pass.id })).toHaveProperty('token')
    expect(passes.list()).toHaveLength(2)
  })
  it('refuse a bad name, channel or end, and what would widen them', () => {
    const passes = new Passes()
    for (const bad of [{ name: 'a b' }, { name: '1a' }, { channel: '*' }, { channel: 'a=all;b' }, { channel: 'dev/' }, { days: 365 }, { days: '7' }]) expect(make(passes, bad)).toHaveProperty('problem')
    expect(canOf({ channel: 'dev/api' })).toBe('dev/api=read,post,react,label')
    expect(['/grants', '/Grants/x', '/watchers', '/sync/find', '/%67rants%2fx', '/messages%2f..'].map(withheld)).toEqual([true, true, true, true, true, true])
    expect(['/messages/12', '/events', '/grantsx'].map(withheld)).toEqual([false, false, false])
  })
})
