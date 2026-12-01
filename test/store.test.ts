import { expect, it } from 'vitest'
import type { BoardEventView, MessageView } from '@vercel/board'
import * as store from '../src/vendor/store.ts'
import { listing } from '../src/vendor/listing.ts'

const view = (id: string, version: number, more: Partial<MessageView> = {}) => ({ id, version, channel: 'c', text: 't', re: null, labels: {}, reactions: {}, by: { actor: 'me', principal: 'me', profile: null }, createdAt: `2026-01-01T00:00:${id.padStart(2, '0')}Z`, deleted: false, ...more }) as unknown as MessageView
const event = (message: MessageView, type = 'message.posted') => ({ cursor: '9', type, createdAt: message.createdAt, payload: {}, message }) as unknown as BoardEventView
const base = { ...store.initialState, me: { actor: 'me' } as never }

it('an older view never replaces a newer one', () => {
  const s = store.merge(store.merge(base, [view('1', 5, { text: 'new' })]), [view('1', 3, { text: 'old' })])
  expect(s.messages['1']!.text).toBe('new')
})
it('the feed lands a pending post once, whichever comes first', () => {
  const pending = { key: 'k', channel: 'c', re: null, text: 'hi @ada', noSync: false, labels: {}, createdAt: '', error: null }
  const landed = store.applyEvent({ ...base, pending: [pending] }, event(view('1', 1, { text: 'hi @[x:ada]' })))
  expect(landed.pending).toEqual([])
  expect(Object.keys(store.sent(landed, 'k', view('1', 1)).messages)).toEqual(['1'])
})
it('a reaction shows at once and drops when the board has it', () => {
  let s = store.addOp(store.merge(base, [view('1', 1)]), '1', 'o', { kind: 'react', emoji: 'eyes', remove: false })
  expect(store.shown(s, '1')!.reactions).toEqual({ eyes: ['me'] })
  s = store.merge(s, [view('1', 2, { reactions: { eyes: ['me'] } })])
  expect(s.ops).toEqual({})
})
it('a claim past its lease is ready again', () => {
  const task = { state: 'claimed', claim: { actor: 'a', until: '2026-01-01T00:00:00Z' } } as never
  expect(store.stateNow(task, Date.parse('2026-01-01T00:00:01Z'))).toBe('ready')
})
it('pages a channel back, and keeps fields of the page’s own', async () => {
  let s = { ...base, extra: 1 } as store.State
  const pages: Record<string, object> = { first: { threads: [{ message: view('3', 3), replies: 0, last: null }], older: 'p2' }, p2: { threads: [{ message: view('2', 2), replies: 0, last: null }], older: null } }
  const list = listing({ threads: async ({ before }) => pages[before ?? 'first'] as never, messages: async () => ({ messages: [], cursor: '' }) }, () => s, (next) => void (s = next(s)))
  await list.load('c')
  expect(list.hasOlder('c')).toBe(true)
  expect(await list.older('c')).toBe(false)
  expect(store.channelRows(s, 'c').threads.map((t) => t.root.id)).toEqual(['2', '3'])
  expect((s as unknown as { extra: number }).extra).toBe(1)
})
it('a channel named like a built-in is a channel', () => {
  expect(store.listingOf(base, 'constructor')).toBeUndefined()
})
