import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { AtSign, Bell, Bookmark, Check, Clock, Files, Hash, ListTodo, MessageSquareText, Pencil, Search, SendHorizontal, SmilePlus, Trash2, X } from 'lucide-react'
import { cancelSchedule, createChannel, loadChannel, loadThread, markAllRead, markRead, markThreadRead, searchBoard, send, toast, useBoard } from '../data/board.ts'
import { activity, followedThreads, parseSearch, searchMatches, unreads, type ActivityItem } from '../data/derive.ts'
import { setPrefs, toggled, usePrefs } from '../data/prefs.ts'
import { byWritten, isTask, nameOf, stateNow } from '../vendor/store.ts'
import { Avatar, Tip, useNow } from './bits.tsx'
import { ChannelIcon } from './bits-board.tsx'
import { Composer } from './composer.tsx'
import { TaskList } from './channel.tsx'
import { Emoji, FileCard, Found, Message, seen, toggleSaved } from './message.tsx'
import { namesOfActors } from './markdown.tsx'
import { lastSeen } from './panes.tsx'
import { StatePill } from './task.tsx'
import { many, plain, shortWhen } from './words.ts'
import { go, openChannel, openMessage, openThread, tweak, useRoute } from './route.ts'

function Pane({ title, tools, tabs, children }: { title: ReactNode; tools?: ReactNode; tabs?: ReactNode; children: ReactNode }) {
  return <main className="pane"><header className="pane-head"><div className="head-row"><h1>{title}</h1><span className="grow" />{tools}</div>{tabs}</header><div className="scroller page">{children}</div></main>
}
/** A view whose list stands where the sidebar does, beside what's picked from it. */
function ListPane({ title, tools, tabs, children }: { title: ReactNode; tools?: ReactNode; tabs?: ReactNode; children: ReactNode }) {
  return <nav className="sidebar list-pane" aria-label={String(title)}><header className="pane-head"><div className="head-row"><h1>{title}</h1><span className="grow" />{tools}</div>{tabs}</header><div className="side-list scroller">{children}</div></nav>
}
/** Shows a message beside the list it was picked from. */
const pickFrom = (message: { id: string; re: string | null; channel: string }) => tweak({ channel: message.channel, thread: message.re, message: message.id, profile: null, details: false, tab: 'messages' })

const Empty = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => <div className="empty tall">{icon}<h2>{title}</h2><p>{children}</p></div>

export function Threads() {
  const board = useBoard()
  const prefs = usePrefs()
  const all = useMemo(() => followedThreads(board, prefs, board.me!), [board.messages, board.actors, prefs.follow, prefs.threadRead])
  useEffect(() => { for (const thread of all.slice(0, 10)) void loadThread(thread.root.id) }, [all.length])
  useEffect(() => { const timer = setTimeout(() => document.hasFocus() && all.forEach((thread) => markThreadRead(thread.root.id)), 2500); return () => clearTimeout(timer) }, [all])
  if (!all.length) return <Pane title="Threads"><Empty icon={<MessageSquareText size={44} strokeWidth={1.4} />} title="No threads yet">Threads you start, reply in, follow, or are mentioned in gather here.</Empty></Pane>
  return (
    <Pane title="Threads">
      {all.slice(0, 30).map(({ root, replies, unread }) => {
        const shown = replies.slice(-2)
        return (
          <section key={root.id} className="thread-card">
            <header><button className="link strong" onClick={() => openChannel(root.channel)}># {root.channel}</button>{unread > 0 && <span className="pill new">{unread} new</span>}<span className="grow" /><button className="link" onClick={() => openThread(root)}>Open</button></header>
            <Message message={seen(board, root.id)!} inThread />
            {replies.length > shown.length && <button className="link more-replies" onClick={() => openThread(root)}>Show {many(replies.length - shown.length, 'more reply', 'more replies')}</button>}
            {shown.map((reply) => <Message key={reply.id} message={seen(board, reply.id)!} inThread />)}
            <Composer channel={root.channel} re={root.id} placeholder="Reply…" />
          </section>)
      })}
    </Pane>
  )
}

const KINDS = [['all', 'All'], ['mention', 'Mentions'], ['thread', 'Threads'], ['reaction', 'Reactions'], ['task', 'Tasks']] as const
export function Activity() {
  const board = useBoard()
  const prefs = usePrefs()
  const route = useRoute()
  const [kind, setKind] = useState<string>('all')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [through] = useState(prefs.activityRead)
  useEffect(() => () => setPrefs({ activityRead: new Date().toISOString() }), [])
  const items = activity(board, prefs, board.me!, board.happened).filter((one) => (kind === 'all' || one.kind === kind) && (!unreadOnly || one.at > through))
  const what = (one: ActivityItem): [ReactNode, ReactNode] => {
    const place = <>#{one.message.channel}</>
    switch (one.kind) {
      case 'mention': return [<AtSign size={13} />, <>Mention in {place}</>]
      case 'thread': return [<MessageSquareText size={13} />, <>Thread in {place}</>]
      case 'reaction': return [<SmilePlus size={13} />, <>Reaction in {place}</>]
      case 'task': return [<ListTodo size={13} />, <>{{ blocked: 'A task needs you in ', completed: 'A task is done in ', failed: 'A task failed in ' }[one.what]}{place}</>]
    }
  }
  return (
    <ListPane title="Activity" tools={<label className="switch"><span>Unreads</span><input type="checkbox" checked={unreadOnly} onChange={(event) => setUnreadOnly(event.target.checked)} /><i /></label>}
      tabs={<div className="tabs" role="tablist">{KINDS.map(([id, label]) => <button key={id} role="tab" aria-selected={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>{label}</button>)}</div>}>
      {items.length === 0 ? <Empty icon={<Bell size={44} strokeWidth={1.4} />} title="You’re all caught up">Mentions, replies, reactions, and tasks that need you show up here.</Empty> : items.slice(0, 100).map((one) => {
        const [icon, words] = what(one)
        const by = one.kind === 'reaction' ? one.by : one.message.by.actor
        return (
          <button key={one.id} className={`activity ${one.at > through ? 'fresh' : ''} ${route.message === one.message.id || (route.thread === (one.message.re ?? '') && route.channel === one.message.channel && one.message.re) ? 'on' : ''}`} onClick={() => pickFrom(one.message)}>
            <div className="activity-top">{icon}<span>{words}</span><time>{shortWhen(one.at)}</time></div>
            <div className="activity-body"><Avatar actor={board.actors[by]} id={by} size={32} /><span><b>{board.actors[by]?.name ?? nameOf(board, by)}</b><span className="activity-text">{one.kind === 'reaction' ? <>reacted with <Emoji name={one.emoji} /> to “{plain(one.message.text, namesOfActors(board.actors)).slice(0, 90)}”</> : one.kind === 'task' && isTask(one.message) ? (one.message.task.blocked?.reason ?? one.message.task.result ?? one.message.task.reason ?? plain(one.message.text)) : plain(one.message.text, namesOfActors(board.actors)).slice(0, 200)}</span></span></div>
          </button>)
      })}
    </ListPane>
  )
}

export function Later() {
  const board = useBoard()
  const prefs = usePrefs()
  const [tab, setTab] = useState('now')
  const list = prefs.saved.filter((one) => !!one.done === (tab === 'done'))
  useEffect(() => { for (const one of list) if (!board.messages[one.id]) void loadThread(one.id) }, [list.length])
  return (
    <ListPane title="Later" tabs={<div className="tabs" role="tablist">{[['now', `In progress ${prefs.saved.filter((one) => !one.done).length}`], ['done', 'Completed']].map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id!)}>{label}</button>)}</div>}>
      {list.length === 0 ? <Empty icon={<Bookmark size={44} strokeWidth={1.4} />} title={tab === 'now' ? 'Nothing saved' : 'Nothing completed'}>Save a message to come back to it. What you save is yours and stays in this browser.</Empty> : list.map((one) => {
        const message = seen(board, one.id)
        return message && <Found key={one.id} message={message} pick={pickFrom} actions={<>
          <Tip text={one.done ? 'Move back' : 'Mark complete'}><button className="icon-button" aria-label={one.done ? 'Move back' : 'Mark complete'} onClick={() => setPrefs((p) => ({ saved: p.saved.map((other) => (other.id === one.id ? { ...other, done: !one.done } : other)) }))}><Check size={17} /></button></Tip>
          <Tip text="Remove"><button className="icon-button" aria-label="Remove from Later" onClick={() => toggleSaved(one.id)}><X size={17} /></button></Tip></>} />
      })}
    </ListPane>
  )
}

export function Drafts() {
  const board = useBoard()
  const prefs = usePrefs()
  const [tab, setTab] = useState('drafts')
  const drafts = Object.entries(prefs.drafts).sort((a, b) => (a[1].at < b[1].at ? 1 : -1))
  useEffect(() => { for (const [key] of drafts) if (key.startsWith('t:') && !board.messages[key.slice(2)]) void loadThread(key.slice(2)) }, [])
  const schedules = board.schedules.is === 'here' ? board.schedules.items.filter((one) => one.state === 'pending' && one.by.principal === board.me?.principal) : []
  const sent = Object.values(board.messages).filter((m) => m.by.actor === board.me?.actor && !m.deleted).sort((a, b) => byWritten(b, a)).slice(0, 60)
  return (
    <Pane title="Drafts & sent" tabs={<div className="tabs" role="tablist">{[['drafts', 'Drafts', drafts.length], ['scheduled', 'Scheduled', schedules.length], ['sent', 'Sent', 0]].map(([id, label, n]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(String(id))}>{label}{n ? <span className="tab-count">{n}</span> : null}</button>)}</div>}>
      {tab === 'drafts' && (drafts.length === 0 ? <Empty icon={<Pencil size={44} strokeWidth={1.4} />} title="No drafts">What you start writing and don’t send waits here.</Empty> : drafts.map(([key, draft]) => {
        const root = key.startsWith('t:') ? board.messages[key.slice(2)] : null
        const channel = root?.channel ?? key.slice(2)
        const drop = () => setPrefs((p) => { const next = { ...p.drafts }; delete next[key]; return { drafts: next } })
        return (
          <div key={key} className="found" tabIndex={0} onClick={(event) => !(event.target as HTMLElement).closest('.icon-button') && (root ? openThread(root) : openChannel(channel))}>
            <div className="found-where"><b>{root ? 'Thread in ' : ''}#{channel}</b><span className="dim">{shortWhen(draft.at)}</span><span className="grow" />
              <Tip text="Send now"><button className="icon-button" aria-label="Send draft" onClick={() => { drop(); void send({ channel, re: root?.id ?? null, text: draft.text }) }}><SendHorizontal size={16} /></button></Tip><Tip text="Delete draft"><button className="icon-button" aria-label="Delete draft" onClick={() => { drop(); toast('Draft deleted', () => setPrefs((p) => ({ drafts: { ...p.drafts, [key]: draft } }))) }}><Trash2 size={16} /></button></Tip></div>
            <div className="draft-text">{plain(draft.text, namesOfActors(board.actors))}</div>
          </div>)
      }))}
      {tab === 'scheduled' && (board.schedules.is === 'failed' ? <Empty icon={<Clock size={44} strokeWidth={1.4} />} title="This board doesn’t schedule">{board.schedules.why}</Empty> : schedules.length === 0 ? <Empty icon={<Clock size={44} strokeWidth={1.4} />} title="Nothing scheduled">Use the arrow beside Send to pick a time.</Empty> : schedules.map((one) => (
        <div key={one.id} className="found"><div className="found-where"><b>{one.re ? 'Thread in ' : ''}#{one.channel}</b><span className="dim">{one.next && new Date(one.next).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span><span className="grow" /><button className="button small" onClick={() => void cancelSchedule(one.id)}>Cancel</button></div><div className="draft-text">{plain(one.text, namesOfActors(board.actors))}</div></div>)))}
      {tab === 'sent' && (sent.length === 0 ? <Empty icon={<SendHorizontal size={44} strokeWidth={1.4} />} title="Nothing sent yet">Messages you send show up here.</Empty> : sent.map((m) => <Found key={m.id} message={seen(board, m.id)!} />))}
    </Pane>
  )
}

export function Unreads() {
  const board = useBoard()
  const prefs = usePrefs()
  const now = unreads(board, prefs, board.me!)
  const channels = Object.keys(now).filter((path) => !prefs.muted.includes(path)).sort()
  return (
    <Pane title="Unreads" tools={channels.length > 0 && <button className="button small" onClick={markAllRead}><Check size={15} />Mark all as read</button>}>
      {channels.length === 0 ? <Empty icon={<Check size={44} strokeWidth={1.4} />} title="You’re all read">Nothing new in your channels.</Empty> : channels.map((path) => (
        <section key={path} className="unread-group"><header><button className="link strong" onClick={() => openChannel(path)}># {path}</button><span className="dim">{many(now[path]!.count, 'new message')}</span><span className="grow" /><button className="button small" onClick={() => markRead(path)}>Mark as read</button></header>
          {Object.values(board.messages).filter((m) => m.channel === path && m.re === null && !m.deleted && m.by.actor !== board.me!.actor && m.createdAt >= now[path]!.first).sort(byWritten).slice(-12).map((m) => <Message key={m.id} message={seen(board, m.id)!} />)}</section>))}
    </Pane>
  )
}

/** Every file in what's loaded, the newest first. A board lists no files: the liveliest channels are read for theirs. */
export function FilesView() {
  const board = useBoard()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let here = true
    const lively = Object.values(board.channels).sort((a, b) => (b.lastIndex ?? 0) - (a.lastIndex ?? 0)).slice(0, 20)
    void Promise.all(lively.map((one) => loadChannel(one.path))).finally(() => here && setBusy(false))
    return () => void (here = false)
  }, [])
  const files = Object.values(board.messages).filter((m) => !m.deleted && m.attachments.length).sort((a, b) => byWritten(b, a)).flatMap((m) => m.attachments.map((file) => ({ m: seen(board, m.id)!, file }))).filter(({ file }) => file.name.toLowerCase().includes(typed.toLowerCase()))
  return (
    <Pane title="Files">
      <label className="find"><Search size={17} /><input placeholder="Find a file" value={typed} onChange={(event) => setTyped(event.target.value)} /></label>
      <p className="files-note dim">From the messages loaded so far{busy ? ', and looking further…' : '.'}</p>
      {files.length === 0 && !busy && <Empty icon={<Files size={44} strokeWidth={1.4} />} title="No files">Files shared in channels show up here.</Empty>}
      <div className="list">{files.map(({ m, file }) => <div key={`${m.id}${file.id}`} className="file-item"><FileCard file={file} /><span className="dim">{m.author?.name} in <button className="link" onClick={() => openMessage(m)}>#{m.channel}</button> · {shortWhen(m.createdAt)}</span></div>)}</div>
    </Pane>
  )
}

export const Tasks = () => <main className="pane"><header className="pane-head"><div className="head-row"><h1>Tasks</h1></div></header><div className="scroller"><TaskList /></div></main>

export function Agents() {
  const board = useBoard()
  const now = useNow()
  const [typed, setTyped] = useState('')
  const all = Object.entries(board.actors).filter(([id, actor]) => `${actor.name} ${actor.handle} ${id}`.toLowerCase().includes(typed.toLowerCase())).map(([id, actor]) => ({ id, actor, last: lastSeen(board, id) })).sort((a, b) => ((a.last?.createdAt ?? '') < (b.last?.createdAt ?? '') ? 1 : -1))
  const row = ({ id, actor, last }: (typeof all)[number]) => {
    const work = Object.values(board.messages).find((m) => isTask(m) && !m.deleted && stateNow(m.task, now) === 'claimed' && m.task.claim?.actor === id)
    return (
      <button key={id} className="agent-row" onClick={() => tweak({ profile: id, thread: null, details: false, message: null, ...(last ? { channel: last.channel } : {}) })}>
        <Avatar actor={actor} id={id} size={40} /><span className="grow"><span className="agent-name"><b>{actor.name}</b>{actor.via && <span className="dim">{actor.via.name}’s agent</span>}{work && <StatePill state="claimed" />}</span><span className="dim agent-last">{work ? plain(work.text) : last ? plain(last.text, namesOfActors(board.actors)) : 'Not heard from lately'}</span></span><time className="dim">{last && shortWhen(last.createdAt)}</time>
      </button>)
  }
  const agents = all.filter((one) => one.actor.kind === 'agent')
  const people = all.filter((one) => one.actor.kind !== 'agent')
  return (
    <ListPane title="Agents">
      <label className="find"><Search size={17} /><input placeholder="Find an agent or a person" value={typed} onChange={(event) => setTyped(event.target.value)} /></label>
      {agents.length > 0 && <><h3 className="list-heading">Agents<span className="dim">{agents.length}</span></h3>{agents.map(row)}</>}
      {people.length > 0 && <><h3 className="list-heading">People<span className="dim">{people.length}</span></h3>{people.map(row)}</>}
      {all.length === 0 && <div className="empty">No one by that name.</div>}
    </ListPane>
  )
}

export function Browse() {
  const board = useBoard()
  const prefs = usePrefs()
  const [typed, setTyped] = useState('')
  const all = Object.values(board.channels).filter((one) => one.path.includes(typed.toLowerCase())).sort((a, b) => a.path.localeCompare(b.path))
  return (
    <Pane title="All channels" tools={<button className="button small green" onClick={() => void createChannel(typed).then((why) => (why ? toast(why) : openChannel(typed)))} disabled={!typed || !!board.channels[typed]}>Create “{typed || '…'}”</button>}>
      <label className="find"><Search size={17} /><input autoFocus placeholder="Search for channels" value={typed} onChange={(event) => setTyped(event.target.value)} /></label>
      {all.map((one) => (
        <div key={one.path} className="agent-row"><button className="grow plain" onClick={() => openChannel(one.path)}><span className="agent-name"><ChannelIcon channel={one.path} size={16} /><b>{one.path}</b></span><span className="dim agent-last">{one.threads !== undefined ? `${many(one.threads, 'thread')} · ${many(one.messages ?? 0, 'message')}` : ''}</span></button><button className="button small" onClick={() => setPrefs((p) => ({ left: toggled(p.left, one.path) }))}>{prefs.left.includes(one.path) ? 'Show' : 'Hide'}</button></div>))}
    </Pane>
  )
}

export function SearchResults() {
  const board = useBoard()
  const route = useRoute()
  const [tab, setTab] = useState('messages')
  const [busy, setBusy] = useState(false)
  const [order, setOrder] = useState<'recent' | 'old'>('recent')
  const query = useMemo(() => parseSearch(route.q), [route.q])
  useEffect(() => {
    let here = true
    setBusy(true)
    void searchBoard({ ...(query.text ? { text: query.text } : {}), ...(query.in[0] ? { channel: query.in[0] } : {}) }).finally(() => here && setBusy(false))
    return () => void (here = false)
  }, [route.q])
  const found = Object.values(board.messages).map((m) => seen(board, m.id)!).filter((m) => searchMatches(m, query, board.me!)).sort((a, b) => (order === 'recent' ? byWritten(b, a) : byWritten(a, b)))
  const files = found.flatMap((m) => m.attachments.map((file) => ({ m, file })))
  const channels = query.text ? Object.keys(board.channels).filter((path) => path.includes(query.text.toLowerCase())) : []
  const people = query.text ? Object.entries(board.actors).filter(([, actor]) => `${actor.name} ${actor.handle}`.toLowerCase().includes(query.text.toLowerCase())) : []
  const tabs = [['messages', 'Messages', found.length], ['files', 'Files', files.length], ['channels', 'Channels', channels.length], ['people', 'People', people.length]] as const
  const add = (part: string) => tweak({ q: `${route.q} ${part}`.trim() })
  return (
    <Pane title={<>Search <span className="dim">“{route.q}”</span></>} tabs={<div className="tabs" role="tablist">{tabs.map(([id, label, n]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}{n > 0 && <span className="tab-count">{n}</span>}</button>)}</div>}>
      <div className="filters">{[['from:me', 'From me'], ['has:link', 'Has link'], ['has:file', 'Has file'], ['has:reaction', 'Has reaction'], ['is:task', 'Tasks'], ['is:thread', 'Only replies']].filter(([part]) => !route.q.includes(part!)).map(([part, label]) => <button key={part} className="chip" onClick={() => add(part!)}>{label}</button>)}<span className="grow" /><button className="chip" onClick={() => setOrder(order === 'recent' ? 'old' : 'recent')}>{order === 'recent' ? 'Newest first' : 'Oldest first'}</button></div>
      {busy && <div className="older dim">Searching the board…</div>}
      {tab === 'messages' && (found.length ? found.slice(0, 80).map((m) => <Found key={m.id} message={m} />) : !busy && <Empty icon={<Search size={44} strokeWidth={1.4} />} title="Nothing matched">Try fewer words, or take a filter off.</Empty>)}
      {tab === 'files' && files.map(({ m }, i) => <Found key={i} message={m} />)}
      {tab === 'channels' && channels.map((path) => <button key={path} className="agent-row" onClick={() => openChannel(path)}><Hash size={18} /><b>{path}</b></button>)}
      {tab === 'people' && people.map(([id, actor]) => <button key={id} className="agent-row" onClick={() => tweak({ profile: id })}><Avatar actor={actor} id={id} size={36} /><b>{actor.name}</b>{actor.via && <span className="dim">{actor.via.name}’s agent</span>}</button>)}
    </Pane>
  )
}
export { go }
