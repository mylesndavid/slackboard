import { copy } from '../data/safe.ts'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Bell, BellOff, ChevronDown, FileText, Hash, Info, ListTodo, MessageCircle, Pin, Plus, Star, Users, X } from 'lucide-react'
import type { MessageView } from '@vercel/board'
import { createChannel, hasOlder, loadChannel, loadOlder, loadThread, markRead, markThreadRead, send, toast, useBoard, type Page } from '../data/board.ts'
import { follows as followsThread, readThrough } from '../data/derive.ts'
import { getPrefs, setPrefs, toggled, usePrefs } from '../data/prefs.ts'
import { byWritten, channelRows, channelThreads, continues, isTask, listingOf, matches, stateNow, type ChannelThread, type Pending } from '../vendor/store.ts'
import { ask, Avatar, Drop, Menu, Tip, useNow } from './bits.tsx'
import { ChannelIcon } from './bits-board.tsx'
import { ConnectButton } from './connect.tsx'
import { Composer, type ComposerHandle } from './composer.tsx'
import { DayDivider, FileCard, Files, Found, Message, PendingMessage, seen, startEdit } from './message.tsx'
import { TaskCard } from './task.tsx'
import { dayKey, many, plain, shortWhen } from './words.ts'
import { openChannel, openThread, tweak, useRoute } from './route.ts'

/** Who wrote in a channel, the latest first. */
export function members(board: Page, channel: string): string[] {
  const at = new Map<string, string>()
  for (const message of Object.values(board.messages)) if (message.channel === channel && (at.get(message.by.actor) ?? '') < message.createdAt) at.set(message.by.actor, message.createdAt)
  return [...at].sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([id]) => id)
}

function ChannelHeader({ channel }: { channel: string }) {
  const board = useBoard()
  const prefs = usePrefs()
  const route = useRoute()
  const people = members(board, channel)
  const starred = prefs.starred.includes(channel)
  const muted = prefs.muted.includes(channel)
  const tasks = Object.values(board.messages).filter((m) => m.channel === channel && isTask(m) && !m.deleted && ['ready', 'claimed', 'waiting', 'blocked'].includes(m.task.state)).length
  const tab = (id: string, label: string, icon: ReactNode, count?: number) => (
    <button role="tab" aria-selected={route.tab === id} className={route.tab === id ? 'on' : ''} onClick={() => tweak({ tab: id, message: null })}>{icon}{label}{count ? <span className="tab-count">{count}</span> : null}</button>
  )
  return (
    <header className="pane-head channel-head">
      <div className="head-row">
        <Tip text={starred ? 'Unstar' : 'Star channel'} side="bottom"><button className={`icon-button star ${starred ? 'on' : ''}`} aria-label={starred ? 'Unstar channel' : 'Star channel'} aria-pressed={starred} onClick={() => setPrefs((p) => ({ starred: toggled(p.starred, channel) }))}><Star size={16} fill={starred ? 'currentColor' : 'none'} /></button></Tip>
        <Drop className="head-name" content={<Menu items={[
          { label: 'Open channel details', icon: <Info size={16} />, run: () => tweak({ details: true, thread: null, profile: null }) },
          { label: starred ? 'Unstar channel' : 'Star channel', icon: <Star size={16} />, run: () => setPrefs((p) => ({ starred: toggled(p.starred, channel) })) },
          { label: muted ? 'Unmute channel' : 'Mute channel', icon: muted ? <Bell size={16} /> : <BellOff size={16} />, run: () => setPrefs((p) => ({ muted: toggled(p.muted, channel) })) },
          '-',
          { label: 'Copy name', run: () => void copy(`#${channel}`).then(() => toast('Copied')) },
          { label: 'Mark as read', keys: 'Esc', run: () => markRead(channel) },
          '-',
          { label: 'Hide from sidebar', danger: true, run: () => setPrefs((p) => ({ left: toggled(p.left, channel) })) },
        ]} />}><h1><ChannelIcon channel={channel} size={18} strokeWidth={2.4} />{channel}</h1><ChevronDown size={14} /></Drop>
        {muted && <BellOff size={14} className="dim" />}
        <span className="grow" />
        <Tip text="Who’s written here" side="bottom"><button className="head-button faces" aria-label={many(people.length, 'person', 'people')} onClick={() => tweak({ details: true, thread: null, profile: null })}>{people.slice(0, 3).map((id) => <Avatar key={id} actor={board.actors[id]} id={id} size={20} />)}<span>{people.length}</span></button></Tip>
        <ConnectButton channel={channel} />
        <Tip text="Channel details" side="bottom"><button className="head-button" aria-label="Channel details" onClick={() => tweak({ details: !route.details, thread: null, profile: null })}><Info size={17} /></button></Tip>
      </div>
      <div className="tabs" role="tablist">
        {tab('messages', 'Messages', <MessageCircle size={15} fill="currentColor" />)}
        {tab('tasks', 'Tasks', <ListTodo size={15} />, tasks)}
        {tab('files', 'Files', <FileText size={15} />)}
        {tab('pins', 'Pins', <Pin size={15} />)}
      </div>
    </header>
  )
}

/** Keeps its end in view while you're at it, and its place when older messages come in above. */
export function useScroll(key: string, count: number, first: string | undefined) {
  const ref = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const [end, setEnd] = useState(true)
  const before = useRef<{ key: string; first: string | undefined; height: number }>({ key: '', first: undefined, height: 0 })
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const was = before.current
    if (was.key !== key) (atEnd.current = true, setEnd(true))
    if (atEnd.current) box.scrollTop = box.scrollHeight
    else if (was.first !== first && was.first !== undefined) box.scrollTop += box.scrollHeight - was.height
    before.current = { key, first, height: box.scrollHeight }
  }, [key, count, first])
  useEffect(() => {
    const box = ref.current
    if (!box?.firstElementChild) return
    const watch = new ResizeObserver(() => {
      if (atEnd.current) box.scrollTop = box.scrollHeight
      before.current.height = box.scrollHeight
    })
    watch.observe(box)
    watch.observe(box.firstElementChild)
    return () => watch.disconnect()
  }, [key])
  const onScroll = () => {
    const box = ref.current!
    const now = box.scrollHeight - box.scrollTop - box.clientHeight < 40
    if (now !== atEnd.current) setEnd(now)
    atEnd.current = now
  }
  const toEnd = () => {
    atEnd.current = true
    setEnd(true)
    ref.current?.scrollTo({ top: ref.current.scrollHeight })
  }
  const leaveEnd = () => void (atEnd.current = false)
  return { ref, onScroll, end, toEnd, leaveEnd }
}

/** Brings the message the address names into view, and lights it. */
function useFlash(id: string | null, present: boolean, leaveEnd: () => void) {
  const [flash, setFlash] = useState<string | null>(null)
  useEffect(() => {
    if (!id || !present) return
    const row = document.getElementById(`m-${id}`)
    if (!row) return
    leaveEnd()
    row.scrollIntoView({ block: 'center' })
    setFlash(id)
    const timer = setTimeout(() => (setFlash(null), tweak({ message: null }, true)), 2200)
    return () => clearTimeout(timer)
  }, [id, present])
  return flash
}

type Row = { kind: 'day'; at: string; isNew: boolean; key: string } | { kind: 'message'; message: MessageView; follows: boolean; thread: ChannelThread | null; key: string } | { kind: 'pending'; post: Pending; follows: boolean; key: string }

/** A run of messages as rows: a divider for each day and before what's new, and each message under its author's. */
export function rowsOf(messages: { message: MessageView; thread: ChannelThread | null }[], pending: Pending[], newFrom: string | null, me: string): Row[] {
  const rows: Row[] = []
  let previous: { message: MessageView; thread: ChannelThread | null } | undefined
  let marked = newFrom === null
  for (const one of messages) {
    const { message } = one
    const newDay = !previous || dayKey(previous.message.createdAt) !== dayKey(message.createdAt)
    const isNew = !marked && message.createdAt > newFrom! && message.by.actor !== me
    if (isNew) marked = true
    if (newDay) rows.push({ kind: 'day', at: message.createdAt, isNew, key: `d${message.id}` })
    else if (isNew) rows.push({ kind: 'day', at: '', isNew, key: `n${message.id}` })
    rows.push({ kind: 'message', message, thread: one.thread, key: message.id, follows: !newDay && !isNew && !isTask(previous?.message) && continues(previous?.message, message, (previous?.thread?.summary.count ?? 0) > 0) })
    previous = one
  }
  let last = previous?.message
  for (const post of pending) {
    const stands = { by: { actor: me, principal: me, profile: null }, createdAt: post.createdAt, deleted: false, channel: post.channel, re: post.re }
    if (last && dayKey(last.createdAt) !== dayKey(post.createdAt)) rows.push({ kind: 'day', at: post.createdAt, isNew: false, key: `d${post.key}` })
    rows.push({ kind: 'pending', post, key: post.key, follows: continues(last, stands) })
    last = stands as unknown as MessageView
  }
  return rows
}

/** Rows under their days, so a day's divider stays at the top only while its messages do. */
const Rows = memo(function Rows({ rows, inThread = false, flash, jump }: { rows: Row[]; inThread?: boolean; flash: string | null; jump?: (to: string) => void }) {
  const days: Row[][] = []
  for (const row of rows) {
    if (days.length === 0 || (row.kind === 'day' && row.at)) days.push([])
    days.at(-1)!.push(row)
  }
  return days.map((list) => (
    <div className="day" key={list[0]!.key}>
      {list.map((row) =>
        row.kind === 'day' ? <DayDivider key={row.key} at={row.at || undefined} isNew={row.isNew} jump={jump} />
        : row.kind === 'pending' ? <PendingMessage key={row.key} post={row.post} follows={row.follows} />
        : <Message key={row.key} message={row.message} follows={row.follows} inThread={inThread} summary={row.thread?.summary} flash={flash === row.message.id} />)}
    </div>
  ))
})

export const Skeleton = () => <div className="skeletons" aria-label="Loading">{[72, 48, 88, 60].map((width, i) => <div key={i} className="skeleton-row"><span className="skeleton face" /><span><span className="skeleton line short" /><span className="skeleton line" style={{ width: `${width}%` }} /></span></div>)}</div>

function Timeline({ channel, handle }: { channel: string; handle: { current: ComposerHandle | null } }) {
  const board = useBoard()
  const route = useRoute()
  const me = board.me!
  useEffect(() => void loadChannel(channel), [channel])
  // Where you'd read to when you opened it: the line stays there while you're here.
  const opened = useRef<{ channel: string; through: string | null }>({ channel: '', through: null })
  if (opened.current.channel !== channel) opened.current = { channel, through: readThrough(getPrefs(), channel) }
  // Worked out again when the board says something, and not when a pane opens beside it.
  const { roots, rows, pending } = useMemo(() => {
    const { threads, pending } = listingOf(board, channel) ? channelRows(board, channel) : channelThreads(board, channel)
    const roots = threads.map((thread) => ({ message: seen(board, thread.root.id)!, thread })).sort((a, b) => byWritten(a.message, b.message)).filter(({ message, thread }) => !message.deleted || thread.summary.count > 0)
    return { roots, pending, rows: rowsOf(roots, pending.filter((post) => !post.later || post.error), opened.current.through, me.actor) }
  }, [board.messages, board.actors, board.ops, board.pending, board.listings, channel, me.actor])
  const state = board.loadedChannels[channel]
  const scroll = useScroll(channel, roots.length + pending.length, roots[0]?.message.id)
  const present = !!route.message && roots.some(({ message }) => message.id === route.message)
  const flash = useFlash(route.thread ? null : route.message, present, scroll.leaveEnd)
  // One older than the first page is looked for, a page at a time.
  const [looked, setLooked] = useState(0)
  useEffect(() => {
    if (!route.message || route.thread || present || state !== 'here' || looked > 20 || !hasOlder(channel)) return
    void loadOlder(channel).then(() => setLooked(looked + 1))
  }, [route.message, present, state, looked])
  const newest = roots.at(-1)?.message.createdAt ?? ''
  useEffect(() => {
    const read = () => document.hasFocus() && scroll.end && newest && markRead(channel, newest)
    read()
    addEventListener('focus', read)
    return () => removeEventListener('focus', read)
  }, [channel, newest, scroll.end])
  const loading = useRef(false)
  const older = hasOlder(channel)
  const onScroll = () => {
    scroll.onScroll()
    look()
    if (scroll.ref.current!.scrollTop > 200 || loading.current || !older || state !== 'here') return
    loading.current = true
    void loadOlder(channel).finally(() => (loading.current = false))
  }
  // A short page that doesn't fill the view has nothing to scroll: what's above it comes by itself.
  useEffect(() => {
    const box = scroll.ref.current
    if (box && state === 'here' && older && box.scrollHeight <= box.clientHeight && !loading.current) {
      loading.current = true
      void loadOlder(channel).finally(() => (loading.current = false))
    }
  }, [roots.length, state, older])
  /** Reads back far enough, then shows the first message from that time on. */
  const jumpNow = useRef<(to: string) => void>(() => {})
  const jump = useCallback((to: string) => jumpNow.current(to), [])
  jumpNow.current = async (to: string) => {
    if (to === 'end') return scroll.toEnd()
    scroll.leaveEnd()
    for (let i = 0; i < 60 && hasOlder(channel); i++) {
      const first = scroll.ref.current?.querySelector<HTMLElement>('.message[data-at]')?.dataset.at
      if (to !== 'start' && first && first < to) break
      await loadOlder(channel)
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    const all = [...(scroll.ref.current?.querySelectorAll<HTMLElement>('.message[data-at]') ?? [])]
    const row = to === 'start' ? null : all.find((one) => one.dataset.at! >= to)
    if (row) void row.scrollIntoView({ block: 'start' })
    else scroll.ref.current?.scrollTo({ top: 0 })
  }
  // What's new and above what you see.
  const through = opened.current.through ?? ''
  const fresh = roots.filter(({ message }) => message.createdAt > through && message.by.actor !== me.actor)
  const [above, setAbove] = useState(false)
  const [waved, setWaved] = useState('')
  const look = () => {
    const line = scroll.ref.current?.querySelector('.divider.new')
    setAbove(!!line && line.getBoundingClientRect().bottom < scroll.ref.current!.getBoundingClientRect().top)
  }
  useEffect(look, [rows.length])
  const editLast = () => {
    const mine = roots.findLast(({ message }) => message.by.actor === me.actor && !message.deleted)
    if (mine) startEdit(mine.message.id)
    return !!mine
  }
  return (
    <>
      <div className="scroller" ref={scroll.ref} onScroll={onScroll} role="list" aria-label={`Messages in ${channel}`}>
        <div className="scroll-inside">
          {state === 'here' && !older && <ChannelStart channel={channel} empty={roots.length === 0 && pending.length === 0} />}
          {(state === undefined || state === 'loading') && roots.length === 0 && <Skeleton />}
          {state === 'failed' && <div className="empty"><h2>This channel didn’t load</h2><button className="button" onClick={() => void loadChannel(channel)}>Try again</button></div>}
          {older && state === 'here' && <div className="older dim">Loading older messages…</div>}
          <Rows rows={rows} flash={flash} jump={jump} />
        </div>
      </div>
      {above && waved !== channel && fresh.length > 0 && <div className="new-bar"><button onClick={() => { scroll.leaveEnd(); void scroll.ref.current?.querySelector('.divider.new')?.scrollIntoView({ block: 'start' }) }}><ArrowUp size={14} />{many(fresh.length, 'new message')} since {shortWhen(fresh[0]!.message.createdAt)}</button><button aria-label="Dismiss" onClick={() => setWaved(channel)}><X size={14} /></button></div>}
      {!scroll.end && <button className="to-end" onClick={() => { scroll.toEnd(); markRead(channel) }}><ArrowDown size={14} />Jump to latest</button>}
      <div className="composer-at"><Composer key={channel} channel={channel} placeholder={`Message #${channel}`} autoFocus={innerWidth > 760} handle={handle} onEmptyUp={editLast} onSent={scroll.toEnd} /></div>
    </>
  )
}

function ChannelStart({ channel, empty }: { channel: string; empty: boolean }) {
  return (
    <div className="channel-start">
      <h2><ChannelIcon channel={channel} size={28} strokeWidth={2.6} />{channel}</h2>
      <p>{empty ? <>Nothing here yet. The first message in <b>#{channel}</b> starts it.</> : <>This is the very beginning of the <b>#{channel}</b> channel.</>}</p>
    </div>
  )
}

const ORDER = ['blocked', 'claimed', 'ready', 'waiting', 'failed', 'completed', 'canceled'] as const
/** Tasks under their states: those that need a person come first. */
export function TaskList({ channel }: { channel?: string }) {
  const board = useBoard()
  const now = useNow()
  const [open, setOpen] = useState(true)
  const all = Object.values(board.messages).filter((m) => isTask(m) && !m.deleted && (!channel || m.channel === channel)).map((m) => seen(board, m.id)!)
  const groups = ORDER.map((state) => ({ state, tasks: all.filter((m) => isTask(m) && stateNow(m.task, now) === state).sort(byWritten) })).filter(({ state, tasks }) => tasks.length && (!open || ['blocked', 'claimed', 'ready', 'waiting'].includes(state)))
  return (
    <div className="list">
      <div className="list-tools"><div className="segments"><button className={open ? 'on' : ''} onClick={() => setOpen(true)}>Open</button><button className={open ? '' : 'on'} onClick={() => setOpen(false)}>All</button></div><span className="grow" /><button className="button small green" onClick={() => void newTask(channel)}><Plus size={15} />New task</button></div>
      {groups.length === 0 && <div className="empty"><ListTodo size={40} strokeWidth={1.4} /><h2>No {open ? 'open ' : ''}tasks{channel ? ` in #${channel}` : ''}</h2><p>A task is a thread that an agent or a person can claim, work and finish.</p></div>}
      {groups.map(({ state, tasks }) => (
        <section key={state}><h3 className="list-heading">{{ blocked: 'Needs a person', claimed: 'In progress', ready: 'Ready', waiting: 'Waiting', failed: 'Failed', completed: 'Done', canceled: 'Canceled' }[state]}<span className="dim">{tasks.length}</span></h3>
          {tasks.map((root) => isTask(root) && <div key={root.id} className="task-item"><button className="task-title" onClick={() => openThread(root)}>{plain(root.text) || 'Untitled'}</button><div className="dim task-where">{!channel && <button className="link" onClick={() => openChannel(root.channel)}>#{root.channel}</button>} {shortWhen(root.createdAt)}</div><TaskCard root={root} /></div>)}
        </section>))}
    </div>
  )
}
export async function newTask(channel?: string) {
  const to = channel ?? (await ask({ title: 'New task', input: { label: 'Channel', value: 'work', placeholder: 'work/agents' }, yes: 'Next' }))
  if (!to) return
  const text = await ask({ title: `New task in #${to.replace(/^#/, '')}`, input: { label: 'What’s to be done', multiline: true }, yes: 'Create task' })
  if (text) await send({ channel: to.replace(/^#/, ''), re: null, text, task: { needs: [], for: null } })
}

function FileList({ channel }: { channel: string }) {
  const board = useBoard()
  useEffect(() => void loadChannel(channel), [channel])
  const files = Object.values(board.messages).filter((m) => m.channel === channel && !m.deleted).sort((a, b) => byWritten(b, a)).flatMap((m) => m.attachments.map((file) => ({ file, m })))
  if (!files.length) return <div className="empty"><FileText size={40} strokeWidth={1.4} /><h2>No files here yet</h2><p>Files shared in #{channel} show up here.</p></div>
  return <div className="list">{files.map(({ file, m }) => <div key={`${m.id}${file.id}`} className="file-item"><FileCard file={file} /><span className="dim">{seen(board, m.id)!.author?.name} · {shortWhen(m.createdAt)}</span></div>)}</div>
}
function PinList({ channel }: { channel: string }) {
  const board = useBoard()
  useEffect(() => void loadChannel(channel), [channel])
  const pins = Object.values(board.messages).filter((m) => m.channel === channel && !m.deleted && 'pinned' in m.labels).sort((a, b) => byWritten(b, a))
  if (!pins.length) return <div className="empty"><Pin size={40} strokeWidth={1.4} /><h2>Nothing pinned</h2><p>Pin a message from its menu to keep it here for everyone. It’s a label on the board: <code>pinned=true</code>.</p></div>
  return <div className="list">{pins.map((m) => <Found key={m.id} message={seen(board, m.id)!} />)}</div>
}

export const Channel = memo(function Channel({ channel }: { channel: string }) {
  const board = useBoard()
  const route = useRoute()
  const handle = useRef<ComposerHandle | null>(null)
  const [over, setOver] = useState(false)
  useEffect(() => setPrefs((p) => ({ recent: [channel, ...p.recent.filter((one) => one !== channel)].slice(0, 12) })), [channel])
  if (board.ready && !board.channels[channel] && !Object.values(board.messages).some((m) => m.channel === channel))
    return <main className="pane"><div className="empty tall"><Hash size={40} /><h2>There’s no #{channel} here</h2><button className="button green" onClick={() => void createChannel(channel).then((why) => why && toast(why))}>Create #{channel}</button></div></main>
  return (
    <main className="pane channel" aria-label={`#${channel}`}
      onDragEnter={(event) => event.dataTransfer.types.includes('Files') && setOver(true)} onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as HTMLElement) && setOver(false)}
      onDrop={(event) => { setOver(false); if (!event.dataTransfer.files.length) return; event.preventDefault(); handle.current?.files([...event.dataTransfer.files]) }}>
      <ChannelHeader channel={channel} />
      {route.tab === 'tasks' ? <TaskList channel={channel} /> : route.tab === 'files' ? <FileList channel={channel} /> : route.tab === 'pins' ? <PinList channel={channel} /> : <Timeline key={channel} channel={channel} handle={handle} />}
      {over && <div className="drop-here"><div><FileText size={36} /><b>Drop files to share in #{channel}</b></div></div>}
    </main>
  )
})

export function ThreadPane({ id }: { id: string }) {
  const board = useBoard()
  const prefs = usePrefs()
  const route = useRoute()
  const root = seen(board, id)
  const loaded = useRef<string | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let here = true
    loaded.current = id
    setReady(false)
    void loadThread(id).then(() => here && setReady(true))
    return () => void (here = false)
  }, [id])
  const opened = useRef<{ id: string; through: string }>({ id: '', through: '' })
  if (opened.current.id !== id) opened.current = { id, through: prefs.threadRead[id] ?? prefs.since }
  const replies = useMemo(() => Object.values(board.messages).filter((m) => m.re === id).sort(byWritten).map((m) => seen(board, m.id)!), [board.messages, board.actors, board.ops, id])
  const pending = board.pending.filter((post) => post.re === id && (!post.later || post.error))
  const scroll = useScroll(id, replies.length + pending.length, replies[0]?.id)
  const flash = useFlash(route.message, ready && replies.some((one) => one.id === route.message), scroll.leaveEnd)
  const newest = replies.at(-1)?.createdAt
  useEffect(() => {
    const read = () => document.hasFocus() && newest && markThreadRead(id)
    read()
    addEventListener('focus', read)
    return () => removeEventListener('focus', read)
  }, [id, newest])
  const me = board.me!.actor
  const close = () => tweak({ thread: null, message: null })
  const live = replies.filter((one) => !one.deleted)
  const following = root ? followsThread(prefs, board.me!, root, replies) : false
  return (
    <aside className="side-pane" aria-label="Thread">
      <header className="pane-head"><div className="head-row"><h2>Thread</h2>{root && <button className="head-sub" onClick={() => openChannel(root.channel, { thread: id, message: null })}>#{root.channel}</button>}<span className="grow" />
        <Tip text={following ? 'Following: turn off notifications' : 'Follow thread'} side="bottom"><button className="icon-button" aria-label={following ? 'Unfollow thread' : 'Follow thread'} aria-pressed={following} onClick={() => setPrefs((p) => ({ follow: { ...p.follow, [id]: !following } }))}>{following ? <Bell size={17} /> : <BellOff size={17} />}</button></Tip>
        <Tip text="Close" keys="Esc" side="bottom"><button className="icon-button" aria-label="Close thread" onClick={close}><X size={20} /></button></Tip></div></header>
      <div className="scroller" ref={scroll.ref} onScroll={scroll.onScroll} role="list" aria-label="Thread messages">
        <div className="scroll-inside thread">
          {root ? <Message message={root} inThread flash={false} /> : <Skeleton />}
          {live.length > 0 && <div className="reply-count"><span>{many(live.length, 'reply', 'replies')}</span></div>}
          <Rows inThread flash={flash} rows={rowsOf(replies.filter((one) => !one.deleted).map((message) => ({ message, thread: null })), pending, opened.current.through, me).filter((row, i) => i > 0 || row.kind !== 'day' || row.isNew)} />
          {root && <div className="composer-at"><Composer key={id} channel={root.channel} re={id} placeholder="Reply…" autoFocus={!route.message && innerWidth > 760} onSent={scroll.toEnd} onEmptyUp={() => { const mine = live.findLast((one) => one.by.actor === me); if (mine) startEdit(mine.id); return !!mine }} /></div>}
        </div>
      </div>
    </aside>
  )
}
export { Files, Users, matches }
