import { describe, expect, it } from 'vitest'
import type { MessageView } from '@vercel/board'
import { activity, followedThreads, isPrivate, parseSearch, quickScore, searchMatches, unreads } from '../src/data/derive.ts'
import { initialState, type State } from '../src/vendor/store.ts'

const me = { actor: 'x:user:riley', handle: 'riley' }
const prefs = { since: '2026-01-01T00:00:00Z', read: {}, threadRead: {}, follow: {} } as never
let n = 0
const message = (more: Partial<MessageView>): MessageView =>
  ({ id: String(++n), channel: 'general', text: 'hi', re: null, replyTo: null, labels: {}, reactions: {}, by: { actor: 'x:user:noor', principal: 'x:user:noor', profile: null }, createdAt: `2026-01-02T00:00:${String(n % 60).padStart(2, '0')}Z`, deleted: false, attachments: [], blocks: [], author: { kind: 'person', handle: 'noor', name: 'noor', avatar: null }, version: n, ...more }) as unknown as MessageView
const state = (...all: MessageView[]): State => ({ ...initialState, messages: Object.fromEntries(all.map((m) => [m.id, m])) })
const mine = { by: { actor: me.actor, principal: me.actor, profile: null } }

describe('unreads', () => {
  it('counts roots by others since you read, and mentions anywhere', () => {
    const root = message({})
    const found = unreads(state(root, message({ re: root.id }), message({ re: root.id, text: 'ping @riley' }), message(mine), message({ deleted: true })), prefs, me)
    expect(found.general).toMatchObject({ count: 2, mentions: 1 })
  })
  it('stops at what you read', () => {
    const root = message({})
    expect(unreads(state(root), { ...(prefs as object), read: { general: root.createdAt } } as never, me)).toEqual({})
  })
  it('a mention in code is none', () => {
    expect(unreads(state(message({ text: '`@riley`' })), prefs, me).general).toMatchObject({ mentions: 0 })
  })
})
describe('threads', () => {
  it('follows what you wrote in, unless you said not to', () => {
    const root = message({})
    const all = state(root, message({ re: root.id, ...mine }), message({ re: root.id }))
    expect(followedThreads(all, prefs, me).map((t) => [t.root.id, t.unread])).toEqual([[root.id, 1]])
    expect(followedThreads(all, { ...(prefs as object), follow: { [root.id]: false } } as never, me)).toEqual([])
  })
})
describe('activity', () => {
  it('lists a reaction to yours while it stands, and not your own', () => {
    const own = message({ ...mine, reactions: { eyes: ['x:user:noor', me.actor] } })
    const items = activity(state(own), prefs, me, [
      { type: 'reaction', id: own.id, emoji: 'eyes', by: 'x:user:noor', at: '2026-01-03' }, { type: 'reaction', id: own.id, emoji: 'eyes', by: me.actor, at: '2026-01-03' }, { type: 'reaction', id: own.id, emoji: 'heart', by: 'x:user:noor', at: '2026-01-03' }])
    expect(items.map((one) => one.id)).toEqual([`r:${own.id}:eyes:x:user:noor`])
  })
})
describe('search', () => {
  it('reads filters and words apart', () => {
    expect(parseSearch('from:@Noor in:#dev/api "slow query" has:link before:2026-02-01')).toEqual({ text: 'slow query', from: ['noor'], in: ['dev/api'], has: ['link'], is: [], before: '2026-02-01' })
  })
  it('matches each filter', () => {
    const one = message({ text: 'see https://example.com', channel: 'dev' })
    const on = (q: string) => searchMatches(one, parseSearch(q), me)
    expect([on('see'), on('from:noor has:link'), on('in:other'), on('from:me'), on('has:file'), on('before:2026-01-01')]).toEqual([true, true, false, false, false, false])
  })
  it('ranks a start over a middle over letters in order', () => {
    const [a, b, c, d] = ['dev/api', 'my-dev', 'd-e-v', 'zzz'].map((name) => quickScore(name, 'dev'))
    expect(a!).toBeGreaterThan(b!)
    expect(b!).toBeGreaterThan(c!)
    expect(d).toBeNull()
  })
})

describe('private channels', () => {
  const grant = (kind: string, can: Record<string, 'all' | string[]>) => ({ principals: [{ kind }], can }) as never
  it('are those everyone’s nearest grant closes', () => {
    const grants = [grant('all-users', { '*': 'all' }), grant('everyone', { 'people/': [] }), grant('everyone', { 'people/open': ['read'] })]
    expect(['people/hiring', 'people', 'people/open', 'peoples', 'general'].map((one) => isPrivate(one, grants))).toEqual([true, true, false, false, false])
  })
  it('aren’t said where no grant names everyone', () => expect(isPrivate('a', [grant('all-users', { a: [] })])).toBe(false))
})
