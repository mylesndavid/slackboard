// The page's data: one client on the board, and every read and write the page makes through it.
// Adapted from the inspector in vercel/board (src/inspect/app/board.ts), Copyright Vercel, Inc., Apache-2.0.
import { randomId } from './safe.ts'
import { useSyncExternalStore } from 'react'
import type { Attachment, BoardEventView, Me, MessageView } from '@vercel/board'
import { listing } from '../vendor/listing.ts'
import * as store from '../vendor/store.ts'
import { refusal, said } from '../vendor/words.ts'
import { mentionsMe } from '../vendor/mentions.ts'
import { BoardError, createClient, type Profile } from './client.ts'
import type { PassView, Passes } from './connect.ts'
import { readThrough, type Happened } from './derive.ts'
import { getPrefs, openPrefs, setPrefs, usePrefs } from './prefs.ts'

const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? ''
export const boardIndex = Number(meta('page-board') || 0)
export const boardNames: string[] = JSON.parse(meta('page-boards') || '[""]') as string[]

const yourself = createClient({ base: `${location.origin}/board/${boardIndex}`, token: meta('page-token') })
let team = yourself

export type Toast = { id: number; text: string; undo?: () => void }
export type Page = store.State & { happened: Happened[]; failed: string | null; ready: boolean; toasts: Toast[]; person: Me | null; loadedChannels: Record<string, 'loading' | 'here' | 'failed'> }

let state: Page = { ...store.initialState, happened: [], failed: null, ready: false, toasts: [], person: null, loadedChannels: {} }
const listeners = new Set<() => void>()
/** The vendored folds keep every field they don't know. */
function set(next: (state: Page) => store.State) {
  const updated = next(state) as Page
  if (updated === state) return
  state = updated
  for (const listener of listeners) listener()
}
export const getState = () => state
export const useBoard = (): Page => useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), getState)

let toasts = 0
export function toast(text: string, undo?: () => void) {
  const id = ++toasts
  set((s) => ({ ...s, toasts: [...(s as Page).toasts.slice(-2), { id, text, ...(undo ? { undo } : {}) }] }) as Page)
  setTimeout(() => dismiss(id), undo ? 8000 : 5000)
}
export const dismiss = (id: number) => set((s) => ({ ...s, toasts: (s as Page).toasts.filter((one) => one.id !== id) }) as Page)

const once = (() => {
  const loaded = new Map<string, Promise<void>>()
  return (key: string, load: () => Promise<void>): Promise<void> => {
    let promise = loaded.get(key)
    if (!promise) {
      promise = load().catch((error: unknown) => {
        loaded.delete(key)
        toast(said(error))
      })
      loaded.set(key, promise)
    }
    return promise
  }
})()

// --- reading ---------------------------------------------------------------------------------

const listed = listing(
  { threads: (query) => team.threads(query), messages: (channel) => team.messages(channel) },
  () => state,
  (next) => set((s) => next(s)),
)

/** What an event says that its message alone doesn't: who reacted when, and a task's turn. */
function happening(event: BoardEventView): Happened | null {
  if (!event.message) return null
  if (event.type === 'reaction.added') {
    const payload = event.payload as { id: string; emoji: string; by: { actor: string } }
    return { type: 'reaction', id: payload.id, emoji: payload.emoji, by: payload.by.actor, at: event.createdAt }
  }
  const what = event.type === 'task.blocked' ? 'blocked' : event.type === 'task.completed' ? 'completed' : event.type === 'task.failed' ? 'failed' : null
  if (!what) return null
  return { type: 'task', id: event.message.id, what, by: (event.payload as { by?: { actor: string } }).by?.actor ?? '', at: event.createdAt }
}

function fold(events: BoardEventView[]) {
  listed.apply(events)
  const news = events.flatMap((event) => happening(event) ?? [])
  if (news.length) set((s) => ({ ...s, happened: [...(s as Page).happened, ...news].slice(-500) }) as Page)
}

const liveListeners = new Set<(message: MessageView) => void>()
export const onLive = (listener: (message: MessageView) => void) => (liveListeners.add(listener), () => void liveListeners.delete(listener))

const PROFILE = 'slackboard.profile'
let stop = new AbortController()

/** The page shows once it knows who you are and the channels; the feed goes on from the newest events' cursor. */
export async function boot() {
  stop.abort()
  stop = new AbortController()
  const { signal } = stop
  try {
    const saved = localStorage.getItem(`${PROFILE}:${boardIndex}`)
    const profile = saved ? (JSON.parse(saved) as Profile) : null
    team = profile ? yourself.as(profile) : yourself
    const recent = team.poll({ all: true, last: 100 }).then((page) => ({ page }), (error: unknown) => ({ refused: refusal(error) }))
    const [me, person, discovery, channels] = await Promise.all([team.me(), yourself.me(), team.discovery().catch(() => null), team.channels()])
    openPrefs(`${discovery?.url ?? boardIndex}:${me.actor}`)
    set((s) => ({ ...s, me, person, discovery, channels: Object.fromEntries(channels.map((one) => [one.path, one])), failed: null }) as Page)
    const latest = await recent
    if ('page' in latest) {
      fold(latest.page.events)
      set((s) => ({ ...s, cursor: latest.page.cursor }))
    }
    set((s) => ({ ...s, ready: true }) as Page)
    void follow('page' in latest ? latest.page.cursor : undefined, signal)
    // Replies in the feed whose roots it doesn't reach: their threads are read whole.
    const orphans = [...new Set(Object.values(state.messages).flatMap((m) => (m.re !== null && !state.messages[m.re] ? [m.re] : [])))]
    for (const id of orphans.slice(0, 20)) void loadThread(id)
    void team.actors().then((actors) => set((s) => ({ ...s, actors: { ...Object.fromEntries(actors.map((actor) => [actor.id, actor])), ...s.actors } })), () => {})
    void team.schemas().then((schemas) => set((s) => ({ ...s, schemas })), () => {})
    void loadSchedules()
    void loadTasks()
    // Whoever manages the board may list its grants, which say what's private. For anyone else, nothing does.
    void team.grants().then((items) => set((s) => ({ ...s, grants: { is: 'here', items } })), () => set((s) => ({ ...s, grants: { is: 'failed', why: '' } })))
  } catch (error) {
    set((s) => ({ ...s, failed: said(error) }) as Page)
  }
}

async function follow(after: string | undefined, signal: AbortSignal) {
  let queue: BoardEventView[] = []
  const flush = () => {
    const events = queue
    queue = []
    fold(events)
    if (events.some((event) => event.message?.schedule !== undefined)) void loadSchedules()
  }
  try {
    for await (const event of team.events(after, (feed) => set((s) => ({ ...s, live: feed === 'live' ? 'live' : 'reconnecting' })), signal)) {
      if (event.type === 'message.posted' && event.message) for (const listener of liveListeners) listener(event.message)
      // A hidden tab gets no frames, so a timer folds there.
      if (queue.push(event) === 1) document.hidden ? setTimeout(flush, 50) : requestAnimationFrame(flush)
    }
  } catch (error) {
    set((s) => ({ ...s, live: 'reconnecting' }))
    toast(`Live updates stopped: ${said(error)}`)
  }
}

export async function setProfile(profile: Profile | null) {
  if (profile) localStorage.setItem(`${PROFILE}:${boardIndex}`, JSON.stringify(profile))
  else localStorage.removeItem(`${PROFILE}:${boardIndex}`)
  await boot()
}

export const loadChannel = (channel: string) => {
  if (state.loadedChannels[channel] === 'here') return Promise.resolve()
  return once(`channel:${channel}`, async () => {
    const mark = (is: 'loading' | 'here' | 'failed') => set((s) => ({ ...s, loadedChannels: { ...(s as Page).loadedChannels, [channel]: is } }) as Page)
    mark('loading')
    try {
      await listed.load(channel)
      mark('here')
    } catch (error) {
      mark('failed')
      throw error
    }
  })
}
export const hasOlder = (channel: string) => listed.hasOlder(channel)
export async function loadOlder(channel: string) {
  try {
    return await listed.older(channel)
  } catch (error) {
    toast(said(error))
    return false
  }
}
export const loadThread = (id: string) =>
  once(`thread:${id}`, async () => {
    const { message, replies } = await team.thread(id)
    set((s) => store.merge(s, [message, ...replies]))
  })
export async function loadTasks(query: { state?: string; channel?: string } = { state: 'all' }) {
  try {
    const page = await team.tasks.list({ state: 'all', limit: 200, ...query })
    set((s) => ({ ...store.merge(s, page.tasks.map((task) => task.message)), tasksCounted: true }))
  } catch {}
}
export async function loadSchedules() {
  try {
    const items = await team.schedules()
    set((s) => ({ ...s, schedules: { is: 'here', items } }))
  } catch (error) {
    set((s) => ({ ...s, schedules: { is: 'failed', why: said(error) } }))
  }
}
/** Who wrote in a channel lately, and when last: from its newest 500 messages, the most one read answers. */
export async function writersOf(channel: string): Promise<Map<string, string>> {
  const last = new Map<string, string>()
  try {
    for (const message of (await team.messages(channel, 500)).messages) if (!message.deleted && (last.get(message.by.actor) ?? '') < message.createdAt) last.set(message.by.actor, message.createdAt)
  } catch {}
  return last
}
export async function loadWatchers() {
  try {
    const items = await team.watchers()
    set((s) => ({ ...s, watchers: { is: 'here', items } }))
  } catch {}
}

/** Passes to a board this server keeps: told once, when made. Any other board's server makes its own. */
const asked = async <T>(path: string, body?: object): Promise<T> => {
  const response = await fetch(`/connect/${boardIndex}${path}`, { headers: { 'x-page-token': meta('page-token'), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  const answer = (await response.json()) as T & { error?: { message?: string } }
  if (!response.ok) throw new Error(answer.error?.message ?? 'That didn’t work.')
  return answer
}
export const passes = {
  address: `${location.origin}/api/board/${boardIndex}`,
  list: () => asked<Passes>(''),
  make: (input: { name: string; channel: string; days: number; instead?: string }) => asked<{ pass: PassView; token: string }>('', input),
  remove: (id: string) => asked<{ removed: boolean }>(`/${id}/remove`, {}),
}

/** Threads with a matching message, from the board: what's older than the page has. */
export async function searchBoard(query: { text?: string; channel?: string }) {
  if (!query.text && !query.channel) return
  try {
    const page = await team.threads({ ...query, limit: 50 })
    set((s) => store.merge(s, page.threads.flatMap((one) => (one.last ? [one.message, one.last] : [one.message]))))
    await Promise.all(page.threads.filter((one) => one.replies > 1).slice(0, 25).map((one) => loadThread(one.message.id)))
  } catch (error) {
    if (!(error instanceof BoardError && error.status === 501)) toast(said(error))
  }
}

// --- writing ---------------------------------------------------------------------------------

const outgoing = new Map<string, File[]>()
export type Post = { channel: string; re: string | null; text: string; files?: File[]; later?: string; task?: store.Pending['task']; labels?: Record<string, string> }

/** Shows a post at once; the board's answer, or the feed, replaces it. The same key never posts twice, so a retry is safe. */
export async function send(post: Post, key: string = randomId()): Promise<boolean> {
  const files = post.files ?? outgoing.get(key) ?? []
  outgoing.set(key, files)
  const pending: store.Pending = {
    key, channel: post.channel, re: post.re, text: post.text, noSync: false, labels: post.labels ?? {}, createdAt: new Date().toISOString(), error: null,
    ...(files.length ? { files: files.map((file) => ({ name: file.name, size: file.size })) } : {}),
    ...(post.later ? { later: { at: post.later } } : {}),
    ...(post.task ? { task: post.task } : {}),
  }
  set((s) => ({ ...s, pending: [...s.pending.filter((one) => one.key !== key), pending] }))
  try {
    const attachments = (await Promise.all(files.map((file) => team.upload(file)))).map((file) => file.id)
    const content = { text: post.text, ...(attachments.length ? { attachments } : {}), ...(post.labels && Object.keys(post.labels).length ? { labels: post.labels } : {}) }
    const to = post.re === null ? { channel: post.channel } : { re: post.re }
    if (post.later) {
      const schedule = await team.schedule(to, { ...content, at: post.later })
      set((s) => ({ ...s, pending: s.pending.filter((one) => one.key !== key) }))
      toast(`Your message will be sent ${new Date(schedule.next ?? schedule.first).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.`)
      void loadSchedules()
    } else {
      const message =
        post.task && post.re === null
          ? await team.tasks.create({ channel: post.channel, ...content, id: key }, { needs: post.task.needs, for: post.task.for })
          : await team.post(to, { ...content, id: key })
      set((s) => store.sent(s, key, message))
      if (message.re !== null) set((s) => store.merge(s, [message]))
    }
    outgoing.delete(key)
    return true
  } catch (error) {
    set((s) => ({ ...s, pending: s.pending.map((one) => (one.key === key ? { ...one, error: refusal(error) } : one)) }))
    return false
  }
}
export const retry = (pending: store.Pending) =>
  send({ channel: pending.channel, re: pending.re, text: pending.text, labels: pending.labels, ...(pending.later?.at ? { later: String(pending.later.at) } : {}), ...(pending.task ? { task: pending.task } : {}) }, pending.key)
export const discard = (key: string) => {
  outgoing.delete(key)
  set((s) => ({ ...s, pending: s.pending.filter((one) => one.key !== key) }))
}

async function change(id: string, op: store.Op, run: () => Promise<unknown>) {
  const opId = randomId()
  set((s) => store.addOp(s, id, opId, op))
  try {
    await run()
    setTimeout(() => set((s) => store.dropOp(s, id, opId)), 8000)
  } catch (error) {
    set((s) => store.dropOp(s, id, opId))
    toast(refusal(error))
  }
}
export const react = (id: string, emoji: string, remove: boolean) => {
  if (!remove) setPrefs((p) => ({ recentEmoji: [emoji, ...p.recentEmoji.filter((one) => one !== emoji)].slice(0, 24) }))
  return change(id, { kind: 'react', emoji, remove }, () => team.react(id, emoji, remove))
}
export const edit = (id: string, text: string) => change(id, { kind: 'edit', text }, () => team.edit(id, text))
export const remove = (id: string) => change(id, { kind: 'delete' }, () => team.remove(id))
export const label = (id: string, put: Record<string, string>, unset: string[] = []) => change(id, { kind: 'label', set: put, unset }, () => team.label(id, { set: put, unset }))

export async function createChannel(path: string): Promise<string | null> {
  try {
    const { channel } = await team.createChannel(path)
    set((s) => (s.channels[channel.path] ? s : { ...s, channels: { ...s.channels, [channel.path]: channel } }))
    return null
  } catch (error) {
    return said(error)
  }
}
export async function cancelSchedule(id: string) {
  try {
    await team.cancelSchedule(id)
  } catch (error) {
    toast(said(error))
  }
  await loadSchedules()
}

// --- files -----------------------------------------------------------------------------------

const urls = new Map<string, Promise<string>>()
/** An attachment as a `blob:` URL: an `<img>` can't send the page's token. */
export function fileUrl(id: string): Promise<string> {
  let url = urls.get(id)
  if (!url) {
    url = team.download(id).then(async (response) => URL.createObjectURL(await response.blob()))
    url.catch(() => urls.delete(id))
    urls.set(id, url)
  }
  return url
}
export async function saveFile(file: Attachment) {
  try {
    const link = document.createElement('a')
    link.href = await fileUrl(file.id)
    link.download = file.name
    link.click()
  } catch (error) {
    toast(said(error))
  }
}

// --- tasks -----------------------------------------------------------------------------------

/** The claims this tab holds. A token is a secret: it lives in memory and nowhere else, and a reload gives it up. */
const claims = new Map<string, { epoch: number; token: string }>()

async function work(id: string, write: () => Promise<MessageView>): Promise<boolean> {
  try {
    const root = await write()
    set((s) => store.merge(s, [root]))
    return true
  } catch (error) {
    if (error instanceof BoardError && error.code === 'claim_lost') {
      claims.delete(id)
      set((s) => store.unclaimed(s, id))
    }
    toast(refusal(error))
    return false
  }
}
export async function claimTask(id: string): Promise<boolean> {
  try {
    const { task, claim } = await team.tasks.claim(id)
    claims.set(id, { epoch: claim.epoch, token: claim.token })
    set((s) => store.claimed(s, task, { epoch: claim.epoch }))
    return true
  } catch (error) {
    toast(refusal(error))
    return false
  }
}
/** A write a claim makes, when this tab holds one, or else its owner's. */
export const taskDo = (id: string, verb: 'renew' | 'release' | 'complete' | 'fail' | 'block' | 'unblock' | 'reopen' | 'cancel' | 'assign', body: object = {}) =>
  work(id, async () => {
    const held = ['renew', 'release', 'complete', 'fail', 'block'].includes(verb) && state.claims[id] ? claims.get(id) : undefined
    if (['renew', 'release', 'complete', 'fail'].includes(verb) && !held) throw new BoardError('claim_lost', 'this tab holds no claim on it', 409)
    const task = await team.tasks.write(id, verb, { ...body, ...held })
    if (verb !== 'renew' && held) claims.delete(id)
    return task
  })
export const makeTask = (re: string) => work(re, () => team.tasks.create({ re }))

addEventListener('beforeunload', (event) => {
  if (Object.keys(state.claims).length > 0) event.preventDefault()
})

// --- reading marks ---------------------------------------------------------------------------

export function markRead(channel: string, through?: string) {
  const newest = through ?? Object.values(state.messages).reduce((at, m) => (m.channel === channel && m.createdAt > at ? m.createdAt : at), '')
  const prefs = getPrefs()
  if (newest > readThrough(prefs, channel)) setPrefs({ read: { ...prefs.read, [channel]: newest } })
}
/** Everything from this message on is unread again. */
export function markUnread(message: MessageView) {
  const before = new Date(Date.parse(message.createdAt) - 1).toISOString()
  const prefs = getPrefs()
  setPrefs(message.re === null ? { read: { ...prefs.read, [message.channel]: before } } : { threadRead: { ...prefs.threadRead, [message.re]: before } })
}
export function markThreadRead(root: string) {
  const newest = Object.values(state.messages).reduce((at, m) => (m.re === root && m.createdAt > at ? m.createdAt : at), '')
  const prefs = getPrefs()
  if (newest > (prefs.threadRead[root] ?? '')) setPrefs({ threadRead: { ...prefs.threadRead, [root]: newest } })
}
export function markAllRead() {
  const now = new Date().toISOString()
  const before = getPrefs()
  setPrefs({ since: now, activityRead: now, read: {}, threadRead: {} })
  toast('Everything is marked as read.', () => setPrefs({ since: before.since, activityRead: before.activityRead, read: before.read, threadRead: before.threadRead }))
}

/** A browser notification for a new message that mentions you, when you asked for them. */
onLive((message) => {
  const me = state.me
  if (!me || !getPrefs().notify || getPrefs().quietUntil > new Date().toISOString() || !document.hidden || message.by.actor === me.actor || !mentionsMe(message.text, { id: me.actor, handle: me.handle })) return
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const notice = new Notification(`${message.author?.name ?? 'Someone'} in #${message.channel}`, { body: message.text.slice(0, 160), tag: message.id })
  notice.onclick = () => {
    window.focus()
    location.hash = `#/c/${message.channel}?${message.re ? `t=${encodeURIComponent(message.re)}&` : ''}m=${encodeURIComponent(message.id)}`
  }
})
