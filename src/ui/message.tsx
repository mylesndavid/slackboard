import { copy } from '../data/safe.ts'
import { memo, useEffect, useState } from 'react'
import { Bookmark, BookmarkCheck, ChevronDown, CircleAlert, Copy, Download, FileText, Link2, ListTodo, MessageCircleMore, MoreVertical, Pencil, Pin, PinOff, Share2, SmilePlus, Tag, Trash2, EyeOff, Bell, BellOff } from 'lucide-react'
import type { Attachment, MessageView } from '@vercel/board'
import { discard, edit, fileUrl, getState, label, makeTask, markUnread, react, remove, retry, saveFile, toast, useBoard, type Page } from '../data/board.ts'
import { setPrefs, usePref, type Saved } from '../data/prefs.ts'
import { shown, isTask, type Pending, type ReplySummary } from '../vendor/store.ts'
import { ask, Avatar, covered, Drop, Menu, Modal, nameOfMessage, Popover, Tip, whose, type Anchor, type Item } from './bits.tsx'
import { EditBox } from './composer.tsx'
import { EmojiPicker } from './emoji.tsx'
import { Body, namesOfActors } from './markdown.tsx'
import { TaskCard, useViewer } from './task.tsx'
import { ago, clock, day, emojiChar, many, plain, shortWhen } from './words.ts'
import { formatRoute, openMessage, openThread, tweak } from './route.ts'

const views = new WeakMap<MessageView, { actor: unknown; ops: unknown; out: MessageView }>()
/** A message with your changes and its author as they are now: the same object until one of them changes. */
export function seen(state: Page, id: string): MessageView | undefined {
  const message = state.messages[id]
  if (!message) return undefined
  const actor = state.actors[message.by.actor]
  const ops = state.ops[id]
  const kept = views.get(message)
  if (kept && kept.actor === actor && kept.ops === ops) return kept.out
  const out = shown(state, id)!
  views.set(message, { actor, ops, out })
  return out
}

export function Emoji({ name }: { name: string }) {
  return <span className="emoji">{emojiChar(name) ?? `:${name}:`}</span>
}

export function Reactions({ message }: { message: MessageView }) {
  const board = useBoard()
  const me = board.me?.actor ?? ''
  const entries = Object.entries(message.reactions)
  if (entries.length === 0) return null
  const who = (actors: string[], emoji: string) => {
    const names = actors.map((id) => (id === me ? 'You' : (board.actors[id]?.name ?? id.slice(id.lastIndexOf(':') + 1))))
    return `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]} reacted with :${emoji}:`
  }
  return (
    <div className="reactions">
      {entries.map(([emoji, actors]) => {
        const mine = actors.includes(me)
        return <Tip key={emoji} text={who(actors, emoji)}><button className={`reaction ${mine ? 'mine' : ''}`} aria-pressed={mine} aria-label={`${emoji}, ${many(actors.length, 'reaction')}`} onClick={() => void react(message.id, emoji, mine)}><Emoji name={emoji} /><span>{actors.length}</span></button></Tip>
      })}
      <Drop className="reaction add" label="Add reaction" content={<EmojiPicker pick={(one) => void react(message.id, one.name, false)} />}><SmilePlus size={16} /></Drop>
    </div>
  )
}

function Image({ file }: { file: Attachment }) {
  const [url, setUrl] = useState<string | null>(null)
  const [big, setBig] = useState(false)
  const [gone, setGone] = useState(false)
  useEffect(() => void fileUrl(file.id).then(setUrl, () => setGone(true)), [file.id])
  if (gone) return <FileCard file={file} />
  return (
    <div className="file-image">
      <div className="file-name">{file.name}</div>
      <button className="image-button" aria-label={`Open ${file.name}`} onClick={() => setBig(true)}>{url ? <img src={url} alt={file.name} /> : <span className="skeleton image-wait" />}</button>
      {big && <Modal title={file.name} className="lightbox" onClose={() => setBig(false)} footer={<button className="button" onClick={() => void saveFile(file)}><Download size={16} />Download</button>}>{url && <img src={url} alt={file.name} />}</Modal>}
    </div>
  )
}
export function FileCard({ file }: { file: Attachment }) {
  return (
    <button className="file-card" onClick={() => void saveFile(file)}>
      <span className="file-icon"><FileText size={20} /></span>
      <span className="grow"><b>{file.name}</b><span className="dim">{file.type} · {file.size < 1048576 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1048576).toFixed(1)} MB`}</span></span>
      <Download size={16} />
    </button>
  )
}
export function Files({ files }: { files: Attachment[] }) {
  if (files.length === 0) return null
  return <div className="files">{files.map((file) => (/^image\/(png|jpeg|gif|webp|avif)$/.test(file.type) ? <Image key={file.id} file={file} /> : <FileCard key={file.id} file={file} />))}</div>
}

export function Labels({ message, editable = true }: { message: MessageView; editable?: boolean }) {
  const all = Object.entries(message.labels).filter(([key]) => !key.startsWith('board.') && key !== 'pinned')
  if (all.length === 0) return null
  return <div className="labels">{all.map(([key, value]) => <button key={key} className="label" disabled={!editable} title={editable ? 'Change label' : undefined} onClick={() => void editLabel(message, key)}><span>{key}</span>{value}</button>)}</div>
}
async function editLabel(message: MessageView, key?: string) {
  const said = await ask({ title: key ? `Label ${key}` : 'Add a label', input: { label: key ? 'Value (leave it empty to take the label off)' : 'Label, as key=value', value: key ? message.labels[key]! : '', optional: !!key }, yes: 'Save' })
  if (said === null) return
  if (key) return void label(message.id, said ? { [key]: said } : {}, said ? [] : [key])
  const at = said.indexOf('=')
  const name = (at === -1 ? said : said.slice(0, at)).trim().toLowerCase().replace(/\s+/g, '-')
  if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(name) || name.startsWith('board.')) return toast('A label’s key is lowercase letters, numbers, _ . and -, and not the board’s own.')
  void label(message.id, { [name]: at === -1 ? 'true' : said.slice(at + 1).trim() })
}

export const linkTo = (message: MessageView) => `${location.origin}${location.pathname}${formatRoute({ view: 'c', channel: message.channel, thread: message.re, message: message.id })}`
export const toggleSaved = (id: string) => setPrefs((p) => ({ saved: p.saved.some((one) => one.id === id) ? p.saved.filter((one) => one.id !== id) : [{ id, at: new Date().toISOString() } satisfies Saved, ...p.saved] }))
async function deleteMessage(message: MessageView) {
  if ((await ask({ title: 'Delete message', text: 'Are you sure you want to delete this message? This cannot be undone.', yes: 'Delete', danger: true, body: <div className="ask-quote"><b>{nameOfMessage(message)}</b> {plain(message.text).slice(0, 200)}</div> })) !== null) void remove(message.id)
}

/** The message being edited, one at a time, wherever it shows. */
let editing: string | null = null
const editListeners = new Set<() => void>()
export function startEdit(id: string | null) {
  editing = id
  for (const listener of editListeners) listener()
}
function useEditing(id: string) {
  const [on, setOn] = useState(editing === id)
  useEffect(() => {
    const listener = () => setOn(editing === id)
    editListeners.add(listener)
    return () => void editListeners.delete(listener)
  }, [id])
  return on
}

function useItems(message: MessageView, inThread: boolean): Item[] {
  const follow = usePref((prefs) => prefs.follow)
  const viewer = useViewer()
  const mine = message.by.actor === viewer.actor || (viewer.profile === null && message.by.principal === viewer.principal)
  const pinned = 'pinned' in message.labels
  const root = message.re ?? message.id
  const following = follow[root]
  return [
    { label: following ? 'Turn off notifications for replies' : 'Get notified about new replies', icon: following ? <BellOff size={16} /> : <Bell size={16} />, run: () => setPrefs((p) => ({ follow: { ...p.follow, [root]: !following } })) },
    { label: 'Mark unread', icon: <EyeOff size={16} />, keys: 'U', run: () => markUnread(message) },
    '-',
    { label: 'Copy link', icon: <Link2 size={16} />, keys: 'L', run: () => void copy(linkTo(message)).then((did) => toast(did ? 'Link copied' : 'The browser didn’t allow copying.')) },
    { label: 'Copy text', icon: <Copy size={16} />, run: () => void copy(message.text).then((did) => toast(did ? 'Copied' : 'The browser didn’t allow copying.')) },
    '-',
    ...(viewer.may('label', message.channel) ? [
      { label: pinned ? 'Un-pin from channel' : 'Pin to channel', icon: pinned ? <PinOff size={16} /> : <Pin size={16} />, keys: 'P', run: () => void label(message.id, pinned ? {} : { pinned: 'true' }, pinned ? ['pinned'] : []) },
      { label: 'Add a label…', icon: <Tag size={16} />, run: () => void editLabel(message) },
      ...(!message.re && !isTask(message) ? [{ label: 'Make it a task', icon: <ListTodo size={16} />, run: () => void makeTask(message.id) }] : []),
    ] : []),
    ...(inThread ? [{ label: 'View in channel', icon: <Share2 size={16} />, run: () => openMessage({ ...message, re: null, id: root }) }] : []),
    ...(mine ? ['-' as const, { label: 'Edit message', icon: <Pencil size={16} />, keys: 'E', run: () => startEdit(message.id) }, { label: 'Delete message…', icon: <Trash2 size={16} />, keys: 'delete', danger: true, run: () => void deleteMessage(message) }] : []),
  ] satisfies Item[]
}

const MessageMenu = ({ message, inThread }: { message: MessageView; inThread: boolean }) => <Menu items={useItems(message, inThread)} label="Message actions" />

function HoverBar({ message, inThread, openMenu }: { message: MessageView; inThread: boolean; openMenu: (anchor: Anchor) => void }) {
  const board = useBoard()
  const recent = usePref((prefs) => prefs.recentEmoji)
  const saved = usePref((prefs) => prefs.saved.some((one) => one.id === message.id))
  const me = board.me?.actor ?? ''
  return (
    <div className="hover-bar" role="toolbar" aria-label="Message actions">
      {recent.slice(0, 3).map((name) => <Tip key={name} text={`React with :${name}:`}><button aria-label={`React with ${name}`} onClick={() => void react(message.id, name, !!message.reactions[name]?.includes(me))}><Emoji name={name} /></button></Tip>)}
      <Drop label="Find another reaction" align="end" content={<EmojiPicker pick={(one) => void react(message.id, one.name, false)} />}><SmilePlus size={18} /></Drop>
      {!inThread && <Tip text="Reply in thread"><button aria-label="Reply in thread" onClick={() => openThread(message)}><MessageCircleMore size={18} /></button></Tip>}
      <Tip text={saved ? 'Remove from Later' : 'Save for later'} keys="A"><button aria-label={saved ? 'Remove from Later' : 'Save for later'} onClick={() => toggleSaved(message.id)}>{saved ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}</button></Tip>
      <Tip text="More actions"><button aria-label="More actions" onClick={(event) => openMenu(event.currentTarget.getBoundingClientRect())}><MoreVertical size={18} /></button></Tip>
    </div>
  )
}

function ThreadBar({ message, summary }: { message: MessageView; summary: ReplySummary }) {
  if (summary.count === 0) return null
  return (
    <button className="thread-bar" onClick={() => openThread(message)}>
      <span className="thread-faces">{summary.faces.map((one) => <Avatar key={one.by.actor} actor={one.author} id={one.by.actor} size={24} />)}</span>
      <b>{many(summary.count, 'reply', 'replies')}</b>
      <span className="thread-last">Last reply {summary.last ? ago(summary.last.createdAt) : ''}</span>
      <span className="thread-view">View thread</span>
    </button>
  )
}

/** A message, as a row of its channel or its thread. */
export const Message = memo(function Message({ message, follows = false, inThread = false, summary, flash = false }: { message: MessageView; follows?: boolean; inThread?: boolean; summary?: ReplySummary | undefined; flash?: boolean }) {
  const [menu, setMenu] = useState<Anchor | null>(null)
  // The bar is drawn for the one you're at: three hundred of them would slow everything else.
  const [near, setNear] = useState(false)
  const isEditing = useEditing(message.id)
  const saved = usePref((prefs) => prefs.saved.some((one) => one.id === message.id && !one.done))
  const pinned = 'pinned' in message.labels
  const isMine = () => message.by.actor === getState().me?.actor
  if (message.deleted)
    return (
      <div className="message gone" id={`m-${message.id}`}><div className="gutter"><span className="gone-icon"><Trash2 size={16} /></span></div><div className="message-main"><span className="dim">This message was deleted.</span>{summary && <ThreadBar message={message} summary={summary} />}</div></div>
    )
  const profile = () => tweak({ profile: message.by.actor, thread: null, details: false })
  const keys = (event: React.KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return
    const run: Record<string, () => void> = {
      e: () => isMine() && startEdit(message.id), t: () => openThread(message), ArrowRight: () => openThread(message), a: () => toggleSaved(message.id), p: () => void label(message.id, pinned ? {} : { pinned: 'true' }, pinned ? ['pinned'] : []),
      u: () => markUnread(message), l: () => void copy(linkTo(message)), m: () => setMenu(event.currentTarget.getBoundingClientRect()), Delete: () => isMine() && void deleteMessage(message), Backspace: () => isMine() && void deleteMessage(message),
      ArrowUp: () => sibling(event.currentTarget as HTMLElement, -1), ArrowDown: () => sibling(event.currentTarget as HTMLElement, 1),
    }
    const act = run[event.key]
    if (!act) return
    event.preventDefault()
    act()
  }
  const continuing = follows && !pinned && !saved
  return (
    <div className={`message ${continuing ? 'follows' : ''} ${menu ? 'active' : ''} ${isEditing ? 'is-editing' : ''} ${saved ? 'saved' : ''} ${pinned ? 'pinned' : ''} ${flash ? 'flash' : ''}`} id={`m-${message.id}`} tabIndex={0} onPointerEnter={() => setNear(true)} onFocus={() => setNear(true)} onPointerLeave={(event) => !event.currentTarget.contains(document.activeElement) && !covered() && setNear(false)} data-message={message.id} data-at={message.createdAt} onKeyDown={keys}
      onClick={(event) => event.altKey && markUnread(message)}
      onContextMenu={(event) => { if ((event.target as HTMLElement).closest('a, input, .editor') || getSelection()?.toString()) return; event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }) }}>
      {(saved || pinned) && <div className="message-banner">{saved ? <><Bookmark size={12} />Saved for later</> : <><Pin size={12} />Pinned</>}</div>}
      <div className="gutter">{continuing ? <time className="gutter-time" title={new Date(message.createdAt).toLocaleString()}>{clock(message.createdAt, false)}</time> : <Avatar actor={message.author} id={message.by.actor} onClick={profile} />}</div>
      <div className="message-main">
        {!continuing && (
          <div className="message-head">
            <button className="author" onClick={profile}>{nameOfMessage(message)}</button>
            {message.author?.kind === 'agent' && <Tip text={whose(message.author) ?? 'Agent'}><span className="badge">AGENT</span></Tip>}
            {message.author?.kind !== 'person' && message.author?.kind !== 'agent' && message.author && <span className="badge">{message.author.platform ?? 'APP'}</span>}
            {whose(message.author) && <span className="via">{whose(message.author)}</span>}
            <time title={new Date(message.createdAt).toLocaleString()}><a href={formatRoute({ view: 'c', channel: message.channel, thread: message.re, message: message.id })}>{clock(message.createdAt)}</a></time>
            {message.schedule && <span className="dim via">scheduled</span>}
          </div>)}
        {isEditing ? <EditBox text={message.text} onCancel={() => startEdit(null)} onSave={(text) => { startEdit(null); void edit(message.id, text) }} /> : (
          <>
            <Body text={message.text} blocks={message.blocks} />{message.editedAt && <span className="edited">(edited)</span>}
            <Files files={message.attachments} />
            {isTask(message) && <TaskCard root={message} />}
            <Labels message={message} />
            <Reactions message={message} />
            {Object.keys(message.undelivered).length > 0 && <div className="undelivered"><CircleAlert size={14} />Didn’t reach {Object.keys(message.undelivered).join(', ')}</div>}
            {summary && <ThreadBar message={message} summary={summary} />}
          </>)}
      </div>
      {!isEditing && (near || menu) && <HoverBar message={message} inThread={inThread} openMenu={setMenu} />}
      {menu && <Popover anchor={menu} align={'width' in menu ? 'end' : 'start'} onClose={() => setMenu(null)}><MessageMenu message={message} inThread={inThread} /></Popover>}
    </div>
  )
})

function sibling(from: HTMLElement, by: 1 | -1) {
  const all = [...(from.closest('.scroller')?.querySelectorAll<HTMLElement>('.message[tabindex]') ?? [])]
  all[all.indexOf(from) + by]?.focus()
}

export function PendingMessage({ post, follows }: { post: Pending; follows: boolean }) {
  const { me } = useBoard()
  return (
    <div className={`message pending ${follows ? 'follows' : ''}`}>
      <div className="gutter">{!follows && me && <Avatar actor={me} id={me.actor} />}</div>
      <div className="message-main">
        {!follows && me && <div className="message-head"><span className="author">{me.name}</span><time>{clock(post.createdAt)}</time></div>}
        <Body text={post.text} />
        {post.files?.map((file, i) => <div key={i} className="file-card"><span className="file-icon"><FileText size={20} /></span><b>{file.name}</b></div>)}
        {post.error && <div className="send-failed" role="alert"><CircleAlert size={14} />{post.error}<button className="link" onClick={() => void retry(post)}>Try again</button><button className="link" onClick={() => discard(post.key)}>Discard</button></div>}
      </div>
    </div>
  )
}

export function DayDivider({ at, isNew = false, jump }: { at?: string | undefined; isNew?: boolean; jump?: ((to: string | 'end' | 'start') => void) | undefined }) {
  const back = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  return <div className={`divider ${isNew ? 'new' : ''}`} role="separator">{at && (jump ? <Drop className="day-pill" label={`${day(at)}, jump to a date`} content={<Menu items={[{ heading: 'Jump to…' }, { label: 'Most recent', run: () => jump('end') }, { label: 'Last week', run: () => jump(back(7)) }, { label: 'Last month', run: () => jump(back(30)) }, { label: 'The very beginning', run: () => jump('start') }]} />}>{day(at)}<ChevronDown size={13} /></Drop> : <span className="day-pill">{day(at)}</span>)}{isNew && <span className="new-word">New</span>}</div>
}

/** A message where it isn't in its channel: a result, an activity, something saved. */
export function Found({ message, actions, note, pick = openMessage }: { message: MessageView; actions?: React.ReactNode; note?: React.ReactNode; pick?: (message: MessageView) => void }) {
  const root = message.re ? getState().messages[message.re] : null
  return (
    <div className="found" tabIndex={0} onClick={(event) => !(event.target as HTMLElement).closest('button, a') && pick(message)} onKeyDown={(event) => event.key === 'Enter' && event.target === event.currentTarget && pick(message)}>
      <div className="found-where">{note}<button className="link" onClick={() => pick(message)}>{message.re ? 'Thread in ' : ''}#{message.channel}</button><span className="dim">{shortWhen(message.createdAt)}</span><span className="grow" />{actions}</div>
      {root && <div className="found-root dim">{plain(root.text, namesOfActors(getState().actors)).slice(0, 120)}</div>}
      <div className="found-body"><Avatar actor={message.author} id={message.by.actor} /><div><div className="message-head"><b>{nameOfMessage(message)}</b>{message.author?.kind === 'agent' && <span className="badge">AGENT</span>}<time>{clock(message.createdAt)}</time></div><Body text={message.text} blocks={message.blocks} /><Files files={message.attachments} /></div></div>
    </div>
  )
}
