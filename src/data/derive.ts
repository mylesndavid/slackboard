// What the page works out from the board's messages and your prefs. Pure, so it's tested plainly.
import type { GrantView, MessageView } from '@vercel/board'
import { byWritten, shown, type State } from '../vendor/store.ts'
import { mentionsMe } from '../vendor/mentions.ts'
import type { Prefs } from './prefs.ts'

export type Who = { actor: string; handle: string }
const later = (a: string, b: string) => (a > b ? a : b)
export const readThrough = (prefs: Prefs, channel: string) => prefs.read[channel] ?? prefs.since

/** Whether a channel is closed: of the grants that name everyone and reach it, the one nearest to it gives no reading. */
export function isPrivate(channel: string, grants: Pick<GrantView, 'principals' | 'can'>[]): boolean {
  let nearest = -1
  let open = true
  for (const { principals, can } of grants) {
    if (!principals.some((one) => one.kind === 'everyone')) continue
    for (const [pattern, gives] of Object.entries(can)) {
      const reaches = pattern === '*' || pattern === channel || (pattern.endsWith('/') && (channel === pattern.slice(0, -1) || channel.startsWith(pattern)))
      const near = pattern === '*' ? 0 : pattern.length
      if (!reaches || near < nearest) continue
      open = gives === 'all' || gives.includes('read') || (near === nearest && open)
      nearest = near
    }
  }
  return !open
}

/** Whether a message shows in its channel's timeline: a root does, and replies stay in their thread. */
export const inTimeline = (message: MessageView) => message.re === null

/** Each channel with something new in it: how many, and how many mention you. Your own posts aren't new. */
export function unreads(state: State, prefs: Prefs, me: Who): Record<string, { count: number; mentions: number; first: string }> {
  const out: Record<string, { count: number; mentions: number; first: string }> = {}
  for (const message of Object.values(state.messages)) {
    if (message.deleted || message.by.actor === me.actor) continue
    const mine = mentionsMe(message.text, { id: me.actor, handle: me.handle })
    if (message.re !== null && !mine) continue
    const through = message.re === null ? readThrough(prefs, message.channel) : later(readThrough(prefs, message.channel), prefs.threadRead[message.re] ?? '')
    if (message.createdAt <= through) continue
    const entry = (out[message.channel] ??= { count: 0, mentions: 0, first: message.createdAt })
    entry.count++
    if (mine) entry.mentions++
    if (message.createdAt < entry.first) entry.first = message.createdAt
  }
  return out
}

/** Whether you follow a thread: as you said, or because you wrote in it or are mentioned there. */
export function follows(prefs: Prefs, me: Who, root: MessageView, replies: MessageView[]): boolean {
  return (
    prefs.follow[root.id] ??
    (root.by.actor === me.actor || replies.some((reply) => reply.by.actor === me.actor) || [root, ...replies].some((m) => mentionsMe(m.text, { id: me.actor, handle: me.handle })))
  )
}

export type FollowedThread = { root: MessageView; replies: MessageView[]; unread: number; last: MessageView }

/** The threads you follow that have replies, the latest active first. */
export function followedThreads(state: State, prefs: Prefs, me: Who): FollowedThread[] {
  const replies = new Map<string, MessageView[]>()
  for (const message of Object.values(state.messages))
    if (message.re !== null && !message.deleted) {
      const list = replies.get(message.re)
      if (list) list.push(message)
      else replies.set(message.re, [message])
    }
  const out: FollowedThread[] = []
  for (const [id, list] of replies) {
    const root = shown(state, id)
    if (!root || !follows(prefs, me, root, list)) continue
    list.sort(byWritten)
    const through = later(prefs.threadRead[id] ?? '', prefs.since)
    out.push({ root, replies: list, unread: list.filter((m) => m.by.actor !== me.actor && m.createdAt > through).length, last: list.at(-1)! })
  }
  return out.sort((a, b) => byWritten(b.last, a.last))
}

export type ActivityItem =
  | { kind: 'mention'; id: string; at: string; message: MessageView }
  | { kind: 'thread'; id: string; at: string; message: MessageView; root: MessageView }
  | { kind: 'reaction'; id: string; at: string; message: MessageView; emoji: string; by: string }
  | { kind: 'task'; id: string; at: string; message: MessageView; what: 'blocked' | 'completed' | 'failed' }

/** A reaction or a task's turn, as the feed said when it happened: a message alone doesn't. */
export type Happened = { type: 'reaction'; id: string; emoji: string; by: string; at: string } | { type: 'task'; id: string; what: 'blocked' | 'completed' | 'failed'; by: string; at: string }

/** What happened that's about you, the latest first. */
export function activity(state: State, prefs: Prefs, me: Who, happened: Happened[]): ActivityItem[] {
  const items: ActivityItem[] = []
  const mentions = new Set<string>()
  for (const message of Object.values(state.messages))
    if (!message.deleted && message.by.actor !== me.actor && mentionsMe(message.text, { id: me.actor, handle: me.handle })) {
      mentions.add(message.id)
      items.push({ kind: 'mention', id: `m:${message.id}`, at: message.createdAt, message: shown(state, message.id)! })
    }
  for (const thread of followedThreads(state, prefs, me)) {
    const last = thread.replies.findLast((reply) => reply.by.actor !== me.actor && !mentions.has(reply.id))
    if (last) items.push({ kind: 'thread', id: `t:${thread.root.id}`, at: last.createdAt, message: shown(state, last.id)!, root: thread.root })
  }
  const seen = new Set<string>()
  for (const event of happened.toReversed()) {
    const message = shown(state, event.id)
    if (!message || message.deleted || event.by === me.actor) continue
    if (event.type === 'reaction') {
      const id = `r:${event.id}:${event.emoji}:${event.by}`
      if (message.by.actor !== me.actor || seen.has(id) || !message.reactions[event.emoji]?.includes(event.by)) continue
      seen.add(id)
      items.push({ kind: 'reaction', id, at: event.at, message, emoji: event.emoji, by: event.by })
    } else if (message.task?.owner === me.actor || message.by.actor === me.actor) {
      const id = `k:${event.id}:${event.what}:${event.at}`
      if (!seen.has(id)) items.push({ kind: 'task', id, at: event.at, message, what: event.what })
      seen.add(id)
    }
  }
  return items.sort((a, b) => (a.at < b.at ? 1 : -1))
}

export type SearchQuery = { text: string; from: string[]; in: string[]; has: string[]; before?: string; after?: string; on?: string; is: string[] }

/** `from:ada in:dev/api has:link before:2026-01-02 slow search`: words, and what narrows them. */
export function parseSearch(input: string): SearchQuery {
  const query: SearchQuery = { text: '', from: [], in: [], has: [], is: [] }
  const words: string[] = []
  for (const word of input.match(/"[^"]*"|\S+/g) ?? []) {
    const match = /^(from|in|has|is|before|after|on):(.+)$/i.exec(word)
    if (!match) {
      words.push(word.replace(/^"|"$/g, ''))
      continue
    }
    const value = match[2]!.replace(/^[@#]/, '')
    const name = match[1]!.toLowerCase() as 'from' | 'in' | 'has' | 'is' | 'before' | 'after' | 'on'
    if (name === 'before' || name === 'after' || name === 'on') query[name] = value
    else query[name].push(value.toLowerCase())
  }
  query.text = words.join(' ')
  return query
}

const LINK = /https?:\/\//
export function searchMatches(message: MessageView, query: SearchQuery, me: Who): boolean {
  if (message.deleted) return false
  const day = new Date(message.createdAt).toLocaleDateString('sv')
  if (query.before && !(day < query.before)) return false
  if (query.after && !(day > query.after)) return false
  if (query.on && day !== query.on) return false
  const handle = (message.author?.handle ?? message.by.actor).toLowerCase()
  if (query.from.length && !query.from.some((from) => (from === 'me' ? message.by.actor === me.actor : handle === from || handle.endsWith(`/${from}`)))) return false
  if (query.in.length && !query.in.includes(message.channel)) return false
  for (const has of query.has) {
    if (has === 'link' && !LINK.test(message.text)) return false
    if (has === 'file' && message.attachments.length === 0) return false
    if (has === 'reaction' && Object.keys(message.reactions).length === 0) return false
    if (has === 'label' && Object.keys(message.labels).filter((key) => !key.startsWith('board.')).length === 0) return false
  }
  for (const is of query.is) {
    if (is === 'task' && !message.task) return false
    if (is === 'thread' && message.re === null) return false
  }
  return query.text.toLowerCase().split(/\s+/).filter(Boolean).every((word) => message.text.toLowerCase().includes(word))
}

/** How well `candidate` answers a quick switch for `typed`: higher is better, and null isn't a match. */
export function quickScore(candidate: string, typed: string): number | null {
  const name = candidate.toLowerCase()
  const wanted = typed.toLowerCase().trim()
  if (!wanted) return 0
  if (name === wanted) return 100
  if (name.startsWith(wanted)) return 80 - name.length / 100
  const at = name.indexOf(wanted)
  if (at > 0) return (/[^a-z0-9]/.test(name[at - 1]!) ? 60 : 40) - name.length / 100
  let i = 0
  for (const char of name) if (char === wanted[i]) i++
  return i === wanted.length ? 10 - name.length / 100 : null
}
