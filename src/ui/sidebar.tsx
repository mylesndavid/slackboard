import { copy, randomId } from '../data/safe.ts'
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import {ArrowDown, ArrowUp, Bell, BookUser, Bookmark, Bot, Check, ChevronDown, ChevronRight, CircleCheck, FileClock, Files as FilesIcon, Folder, Hash, House, Inbox, ListTodo, MessageCircleMore, Moon, MoreHorizontal, Pencil, Plug, Plus, Search, SendHorizontal, Settings, SquarePen, Star, TextSearch, UserRound, X} from 'lucide-react'
import { boardIndex, boardNames, createChannel, markAllRead, markRead, setProfile, toast, useBoard } from '../data/board.ts'
import { activity, followedThreads, unreads } from '../data/derive.ts'
import { setPrefs, toggled, usePrefs, type Prefs, type Section } from '../data/prefs.ts'
import { isTask, stateNow } from '../vendor/store.ts'
import { ask, Avatar, Drop, Menu, Popover, Tip, useNow, type Anchor, type Item } from './bits.tsx'
import { openConnect } from './connect.tsx'
import { ChannelIcon } from './bits-board.tsx'
import { lastSeen } from './panes.tsx'
import { go, openChannel, tweak, useRoute, type View } from './route.ts'

/** A channel's sign in a box, as a section's icon. */
const SquareHash = ({ size }: { size: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M10 7.5 9 16.5M15 7.5l-1 9M7.5 10h9.5M7 14h9.5" /></svg>

export const boardName = (board: { discovery: { name?: string; url: string } | null }) => {
  if (boardNames[boardIndex]) return boardNames[boardIndex]!
  if (board.discovery?.name) return board.discovery.name
  try {
    return new URL(board.discovery!.url).host
  } catch {
    return 'Board'
  }
}

export async function newChannel(section?: string) {
  const path = await ask({ title: 'Create a channel', text: 'Channels are where the work happens. A slash groups them: dev/api and dev/search sit together.', input: { label: 'Name', placeholder: 'e.g. dev/api' }, yes: 'Create' })
  if (!path) return
  const name = path.replace(/^#/, '').trim().toLowerCase().replace(/\s+/g, '-')
  const why = await createChannel(name)
  if (why) return toast(why)
  if (section) setPrefs((p) => ({ sections: p.sections.map((one) => (one.id === section ? { ...one, channels: [...one.channels, name] } : one)) }))
  openChannel(name)
}

/** What's waiting for you, for the rail and the sidebar. */
export function useCounts() {
  const board = useBoard()
  const prefs = usePrefs()
  const me = board.me
  return useMemo(() => {
    if (!me) return { unread: {}, threads: 0, activity: 0, mentions: 0 }
    const unread = unreads(board, prefs, me)
    const acts = activity(board, prefs, me, board.happened)
    return {
      unread,
      threads: followedThreads(board, prefs, me).filter((thread) => thread.unread > 0).length,
      activity: acts.filter((one) => one.at > prefs.activityRead).length,
      mentions: Object.entries(unread).reduce((n, [channel, one]) => n + (prefs.muted.includes(channel) ? 0 : one.mentions), 0),
    }
  }, [board.messages, board.happened, board.me, prefs.read, prefs.threadRead, prefs.since, prefs.activityRead, prefs.follow, prefs.muted])
}

/** The groups the sidebar shows, in order: starred, yours, then the rest. */
export function arrange(channels: string[], prefs: Pick<Prefs, 'starred' | 'sections' | 'left' | 'order'>): { id: string; name: string; channels: string[]; custom: boolean }[] {
  const rank = new Map(prefs.order.map((path, i) => [path, i]))
  const sort = (list: string[]) => list.sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9) || a.localeCompare(b))
  const here = channels.filter((path) => !prefs.left.includes(path))
  const taken = new Set([...prefs.starred, ...prefs.sections.flatMap((section) => section.channels)])
  return [
    { id: 'starred', name: 'Starred', channels: sort(here.filter((path) => prefs.starred.includes(path))), custom: false },
    ...prefs.sections.map((section) => ({ id: section.id, name: section.name, channels: sort(here.filter((path) => section.channels.includes(path) && !prefs.starred.includes(path))), custom: true })),
    { id: 'channels', name: 'Channels', channels: sort(here.filter((path) => !taken.has(path))), custom: false },
  ]
}

/** Puts a channel in a group, before another or at its end. */
export function moved(prefs: Prefs, groups: ReturnType<typeof arrange>, channel: string, to: string, before: string | null): Partial<Prefs> {
  const sections: Section[] = prefs.sections.map((one) => ({ ...one, channels: one.channels.filter((path) => path !== channel) }))
  const target = sections.find((one) => one.id === to)
  target?.channels.push(channel)
  const starred = prefs.starred.filter((path) => path !== channel)
  if (to === 'starred') starred.push(channel)
  const order = groups.flatMap((group) => {
    const list = group.channels.filter((path) => path !== channel)
    if (group.id !== to) return list
    const at = before === null ? list.length : list.indexOf(before)
    return [...list.slice(0, at === -1 ? list.length : at), channel, ...list.slice(at === -1 ? list.length : at)]
  })
  return { sections, starred, order }
}

function ChannelRow({ channel, group, groups, drop, setDrop, shown }: { channel: string; group: string; groups: ReturnType<typeof arrange>; drop: string | null; setDrop: (at: string | null) => void; shown: boolean }) {
  const prefs = usePrefs()
  const route = useRoute()
  const { unread } = useCounts()
  const [menu, setMenu] = useState<Anchor | null>(null)
  const now = unread[channel]
  const muted = prefs.muted.includes(channel)
  const open = route.view === 'c' && route.channel === channel
  const draft = prefs.drafts[`c:${channel}`] && !open
  const items: Item[] = [
    { label: 'Mark as read', run: () => markRead(channel) },
    { label: prefs.starred.includes(channel) ? 'Unstar channel' : 'Star channel', run: () => setPrefs((p) => ({ starred: toggled(p.starred, channel) })) },
    { label: muted ? 'Unmute channel' : 'Mute channel', run: () => setPrefs((p) => ({ muted: toggled(p.muted, channel) })) },
    { label: 'Move to…', sub: [...prefs.sections.map((one) => ({ label: one.name, checked: one.channels.includes(channel), run: () => setPrefs((p) => moved(p, groups, channel, one.id, null)) })), { label: 'Channels', run: () => setPrefs((p) => moved(p, groups, channel, 'channels', null)) }, '-', { label: 'New section…', run: () => void newSection(channel) }] },
    { label: 'Copy name', run: () => void copy(`#${channel}`) },
    '-',
    { label: 'Hide from sidebar', danger: true, run: () => setPrefs((p) => ({ left: toggled(p.left, channel) })) },
  ]
  return (
    <div className={`drop-at slot ${shown ? '' : 'gone'} ${drop === `${group}:${channel}` ? 'over' : ''}`} inert={!shown} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); setDrop(`${group}:${channel}`) }}>
      <a className={`row ${open ? 'on' : ''} ${now && !muted ? 'unread' : ''} ${muted ? 'muted' : ''}`} href={`#/c/${channel}`} draggable data-channel={channel} aria-current={open ? 'page' : undefined}
        onDragStart={(event) => { event.dataTransfer.setData('text/channel', channel); event.dataTransfer.effectAllowed = 'move' }}
        onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }) }}>
        <ChannelIcon channel={channel} size={16} strokeWidth={now && !muted ? 2.6 : 2} /><span className="row-name">{channel}</span>
        {draft && <Pencil size={13} aria-label="Draft" />}
        {now && now.mentions > 0 && <span className="count" aria-label={`${now.mentions} mentions`}>{now.mentions}</span>}
      </a>
      {menu && <Popover anchor={menu} onClose={() => setMenu(null)}><Menu items={items} /></Popover>}
    </div>
  )
}
async function newSection(channel?: string) {
  const name = await ask({ title: 'Create a section', input: { label: 'Section name', placeholder: 'e.g. Releases' }, yes: 'Create' })
  if (name) setPrefs((p) => ({ sections: [...p.sections.map((one) => ({ ...one, channels: one.channels.filter((path) => path !== channel) })), { id: randomId(), name, channels: channel ? [channel] : [] }] }))
}

function Group({ id, name, icon, children, menu, add, count = 0 }: { icon: ReactNode; id: string; name: string; children: ReactNode; menu: Item[]; add?: () => void; count?: number }) {
  const prefs = usePrefs()
  const closed = prefs.collapsed.includes(id)
  return (
    <section className={`group ${closed ? 'closed' : ''}`} aria-label={name}>
      <div className="group-head">
        <button className="group-name" aria-expanded={!closed} onClick={(event) => setPrefs((p) => (event.altKey ? { collapsed: closed ? [] : ['starred', 'channels', 'agents', ...p.sections.map((one) => one.id)] } : { collapsed: toggled(p.collapsed, id) }))}><span className="caret">{icon}<i /></span><span>{name}</span>{closed && count > 0 && <span className="count">{count}</span>}</button>
        <Drop className="group-tool" label={`${name} options`} content={<Menu items={menu} />}><MoreHorizontal size={15} /></Drop>
        {add && <button className="group-tool" aria-label={`Add to ${name}`} onClick={add}><Plus size={16} /></button>}
      </div>
      {children}
    </section>
  )
}

/** Where mentions wait out of view in the list, above it or below, and the way to them. */
function Mentions({ list }: { list: { current: HTMLDivElement | null } }) {
  const { unread } = useCounts()
  const prefs = usePrefs()
  const [out, setOut] = useState({ above: false, below: false })
  const rows = () => {
    const box = list.current
    if (!box) return { above: [], below: [] }
    const { top, bottom } = box.getBoundingClientRect()
    const all = [...box.querySelectorAll<HTMLElement>('.slot:not(.gone) [data-channel] .count')].map((one) => one.closest<HTMLElement>('.row')!)
    return { above: all.filter((one) => one.getBoundingClientRect().bottom <= top + 6), below: all.filter((one) => one.getBoundingClientRect().top >= bottom - 6) }
  }
  useEffect(() => {
    const box = list.current
    if (!box) return
    const look = () => {
      const { above, below } = rows()
      setOut((now) => (now.above === above.length > 0 && now.below === below.length > 0 ? now : { above: above.length > 0, below: below.length > 0 }))
    }
    look()
    box.addEventListener('scroll', look, { passive: true })
    const size = new ResizeObserver(look)
    size.observe(box)
    for (const one of box.children) size.observe(one)
    return () => (box.removeEventListener('scroll', look), size.disconnect())
  }, [unread, prefs.collapsed, prefs.sections, prefs.unreadOnly, prefs.starred, prefs.left])
  const to = (side: 'above' | 'below') => {
    const found = rows()[side]
    const row = side === 'above' ? found.at(-1) : found[0]
    row?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  return (
    <>
      {out.above && <button className="mentions-pill up" onClick={() => to('above')}><ArrowUp size={14} />Unread mentions</button>}
      {out.below && <button className="mentions-pill down" onClick={() => to('below')}><ArrowDown size={14} />Unread mentions</button>}
    </>
  )
}

export function Sidebar() {
  const board = useBoard()
  const prefs = usePrefs()
  const route = useRoute()
  const counts = useCounts()
  const now = useNow()
  const [drop, setDrop] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const groups = arrange(Object.keys(board.channels), prefs)
  const open = route.view === 'c' ? route.channel : null
  const scheduled = board.schedules.is === 'here' ? board.schedules.items.length : 0
  const drafts = Object.keys(prefs.drafts).length
  const tasks = Object.values(board.messages).filter((m) => isTask(m) && !m.deleted && stateNow(m.task, now) === 'blocked').length
  const agents = useMemo(() => Object.entries(board.actors).filter(([, actor]) => actor.kind === 'agent').map(([id, actor]) => ({ id, actor, last: lastSeen(board, id)?.createdAt ?? '' })).sort((a, b) => (a.last < b.last ? 1 : -1)).slice(0, 12), [board.actors, board.messages])
  const onDrop = (event: DragEvent, group: string, before: string | null) => {
    const channel = event.dataTransfer.getData('text/channel')
    setDrop(null)
    if (!channel) return
    event.preventDefault()
    event.stopPropagation()
    if (channel !== before) setPrefs((p) => moved(p, groups, channel, group, before))
  }
  const top = (view: View, label: string, icon: ReactNode, more?: ReactNode, unread = false) => <a className={`row ${route.view === view ? 'on' : ''} ${unread ? 'unread' : ''}`} href={`#/${view}`}>{icon}<span className="row-name">{label}</span>{more}</a>
  return (
    <nav className="sidebar" aria-label="Channels" onDragEnd={() => setDrop(null)}>
      <header className="side-head">
        <Drop className="side-name" content={<Menu items={[
          { heading: boardName(board) },
          { label: 'Connect an agent', icon: <Plug size={16} />, run: () => openConnect(document.querySelector('.side-name')!.getBoundingClientRect(), null) }, '-',
          { label: 'Create a channel', icon: <Plus size={16} />, run: () => void newChannel() }, { label: 'Create a section', icon: <ChevronRight size={16} />, run: () => void newSection() },
          { label: 'Mark everything as read', icon: <Check size={16} />, keys: '⇧Esc', run: markAllRead }, '-',
          { label: 'Preferences', icon: <Settings size={16} />, keys: '⌘,', run: () => dispatchEvent(new Event('open-settings')) },
        ]} />}><span>{boardName(board)}</span><ChevronDown size={15} /></Drop>
        <span className="grow" />
        <Drop className={`side-tool ${prefs.unreadOnly ? 'on' : ''}`} label="Sidebar options" align="end" content={<Menu items={[
          { heading: 'Show in the sidebar' }, { label: 'Every channel', checked: !prefs.unreadOnly, run: () => setPrefs({ unreadOnly: false }) }, { label: 'Only unreads', checked: prefs.unreadOnly, run: () => setPrefs({ unreadOnly: true }) }, '-',
          { label: 'All unreads', icon: <Inbox size={16} />, keys: '⌘⇧A', run: () => go({ view: 'unreads' }) }, { label: 'Preferences', icon: <Settings size={16} />, keys: '⌘,', run: () => dispatchEvent(new Event('open-settings')) },
        ]} />}><Settings size={18} /></Drop>
        <Tip text="New message" keys="⌘N" side="bottom"><button className="side-tool" aria-label="New message" onClick={() => dispatchEvent(new Event('open-quick'))}><SquarePen size={18} /></button></Tip>
      </header>
      <button className="side-find" onClick={() => dispatchEvent(new Event('open-quick'))}><TextSearch size={15} /><span>Find a conversation</span></button>
      <div className="side-scroll">
      <Mentions list={list} />
      <div className="side-list scroller" ref={list}>
        <section className="group top">
          {top('threads', 'Threads', <MessageCircleMore size={16} />, counts.threads > 0 && <span className="count">{counts.threads}</span>, counts.threads > 0)}
          {top('tasks', 'Tasks', <ListTodo size={16} />, tasks > 0 && <span className="count">{tasks}</span>)}
          {top('drafts', 'Drafts & sent', <SendHorizontal size={16} />, (drafts > 0 || scheduled > 0) && <span className="row-more">{drafts > 0 && <><Pencil size={12} />{drafts}</>}{scheduled > 0 && <><FileClock size={12} />{scheduled}</>}</span>)}
          {top('later', 'Saved', <Bookmark size={16} />)}
          {top('browse', 'Directories', <BookUser size={16} />)}
        </section>
        <hr className="side-rule" />
        {groups.map((group) => {
          const closed = prefs.collapsed.includes(group.id)
          const shows = (path: string) => !(closed || prefs.unreadOnly) || path === open || (!!counts.unread[path] && !prefs.muted.includes(path))
          const bare = group.channels.length === 0
          return (
            <div key={group.id} onDragOver={(event) => { event.preventDefault(); setDrop(`${group.id}:`) }} onDrop={(event) => onDrop(event, group.id, drop?.startsWith(`${group.id}:`) ? drop.slice(group.id.length + 1) || null : null)} className={drop === `${group.id}:` ? 'drop-end' : ''}>
              <Group id={group.id} name={group.name} icon={group.id === 'starred' ? <Star size={16} /> : group.custom ? <Folder size={16} /> : <SquareHash size={16} />} {...(group.id === 'starred' ? {} : { add: () => void newChannel(group.custom ? group.id : undefined) })} count={group.channels.reduce((n, path) => n + (counts.unread[path]?.mentions ?? 0), 0)} menu={[
                ...(group.id === 'starred' ? [] : [{ label: 'Create a channel', run: () => void newChannel(group.custom ? group.id : undefined) }]), { label: 'Browse channels', run: () => go({ view: 'browse' }) }, { label: 'Create a section', run: () => void newSection() },
                { label: 'Mark all as read', run: () => group.channels.forEach((path) => markRead(path)) },
                ...(group.custom ? ['-' as const, { label: 'Rename section…', run: () => void ask({ title: 'Rename section', input: { label: 'Section name', value: group.name }, yes: 'Rename' }).then((name) => name && setPrefs((p) => ({ sections: p.sections.map((one) => (one.id === group.id ? { ...one, name } : one)) }))) }, { label: 'Delete section', danger: true, run: () => setPrefs((p) => ({ sections: p.sections.filter((one) => one.id !== group.id) })) }] : []),
              ]}>
                {group.id === 'starred' && bare && <div className={`side-drop ${closed ? 'hide' : ''}`}>{closed ? null : 'Drag and drop important stuff here'}</div>}
                {group.channels.map((path) => <ChannelRow key={path} channel={path} group={group.id} groups={groups} drop={drop} setDrop={setDrop} shown={shows(path)} />)}
                {group.id === 'channels' && <div className={`slot ${closed ? 'gone' : ''}`} inert={closed}><button className="row add" onClick={() => void newChannel()}><span className="add-box"><Plus size={13} /></span><span className="row-name">Add channels</span></button></div>}
              </Group>
            </div>)
        })}
        {agents.length > 0 && (
          <Group id="agents" name="Agents" icon={<Bot size={16} />} menu={[{ label: 'All agents and people', run: () => go({ view: 'agents' }) }]}>
            {agents.map(({ id, actor }) => {
              const busy = Object.values(board.messages).some((m) => isTask(m) && stateNow(m.task, now) === 'claimed' && m.task.claim?.actor === id)
              const closed = prefs.collapsed.includes('agents')
              return <div key={id} className={`slot ${closed ? 'gone' : ''}`} inert={closed}><button className={`row ${route.profile === id ? 'on' : ''}`} onClick={() => tweak({ profile: id, thread: null, details: false })}><span className="row-face"><Avatar actor={actor} id={id} size={20} /><i className={busy ? 'busy' : ''} title={busy ? 'Working' : 'Idle'} /></span><span className="row-name">{actor.name} <span className="row-via">{actor.via?.name}</span></span></button></div>
            })}
          </Group>)}
      </div>
      </div>
    </nav>
  )
}

export function Rail() {
  const board = useBoard()
  const prefs = usePrefs()
  const route = useRoute()
  const counts = useCounts()
  const name = boardName(board)
  const tab = (on: boolean, label: string, icon: ReactNode, to: () => void, badge = 0, dot = false, where = '') => (
    <button className={`rail-tab ${on ? 'on' : ''} ${where}`} aria-current={on ? 'page' : undefined} aria-label={badge ? `${label}, ${badge} new` : label} onClick={to}><span className="rail-icon">{icon}{badge > 0 && <span className="rail-badge">{badge > 99 ? '99+' : badge}</span>}{badge === 0 && dot && <i className="rail-dot" title="Something new" />}</span><span>{label}</span></button>
  )
  const me = board.me
  const person = board.person
  const homeView = ['c', 'home', 'threads', 'drafts', 'unreads', 'browse', 'search'].includes(route.view)
  const news = Object.keys(counts.unread).some((path) => !prefs.muted.includes(path))
  const held = Object.values(board.messages).some((m) => isTask(m) && !m.deleted && m.task.state === 'blocked')
  const quiet = prefs.quietUntil > new Date().toISOString()
  const pause = (until: Date) => { setPrefs({ quietUntil: until.toISOString() }); toast(`Notifications are paused until ${until.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`) }
  const inAWhile = (minutes: number) => new Date(Date.now() + minutes * 60_000)
  const morning = () => { const date = new Date(); date.setDate(date.getDate() + 1); date.setHours(9, 0, 0, 0); return date }
  const switchTo = (profile: string | null) => void setProfile(profile ? { name: profile } : null)
  const profiles = [...new Set(Object.keys(board.actors).flatMap((id) => (person && id.startsWith(`${person.actor}+`) ? [id.slice(person.actor.length + 1)] : [])))]
  return (
    <nav className="rail" aria-label="Boards and views">
      <div className="rail-boards">
        {boardNames.map((one, i) => (
          <Tip key={i} text={i === boardIndex ? name : one || 'Board'} side="right"><a className={`rail-board ${i === boardIndex ? 'on' : ''}`} href={i === 0 ? '/' : `/${i}`} aria-label={one || name} onClick={(event) => i === boardIndex && (event.preventDefault(), go({ view: 'home' }))}>{(i === boardIndex ? name : one || 'B').split(/[\s.-]+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('')}</a></Tip>))}
      </div>
      {tab(homeView, 'Home', <House size={20} fill={homeView ? 'currentColor' : 'none'} />, () => (prefs.recent[0] ? openChannel(prefs.recent[0]) : go({ view: 'home' })), 0, news)}
      {tab(route.view === 'activity', 'Activity', <Bell size={20} fill={route.view === 'activity' ? 'currentColor' : 'none'} />, () => go({ view: 'activity' }), counts.activity)}
      {tab(route.view === 'files', 'Files', <FilesIcon size={20} />, () => go({ view: 'files' }), 0, false, 'wide-only')}
      {tab(route.view === 'tasks', 'Tasks', <CircleCheck size={20} />, () => go({ view: 'tasks' }), 0, held, 'wide-only')}
      {tab(route.view === 'agents', 'Agents', <Bot size={20} />, () => go({ view: 'agents' }))}
      {tab(route.view === 'later', 'Later', <Bookmark size={20} fill={route.view === 'later' ? 'currentColor' : 'none'} />, () => go({ view: 'later' }), 0, false, 'phone-only')}
      <span className="rail-more-at">{tab(false, 'Search', <Search size={20} />, () => dispatchEvent(new Event('open-quick')))}</span>
      <span className="grow" />
      <Drop beside className="rail-add" label="Create new" content={<Menu items={[{ heading: 'Create' }, { label: 'Message', detail: 'Write in a channel', tone: 'violet', icon: <SquarePen size={20} />, keys: '⌘N', run: () => dispatchEvent(new Event('open-quick')) }, { label: 'Task', detail: 'Hand work to an agent or a person', tone: 'green', icon: <ListTodo size={20} />, run: () => dispatchEvent(new Event('new-task')) }, { label: 'Channel', detail: 'Start a conversation by topic', tone: 'gray', icon: <Hash size={20} />, run: () => void newChannel() }, { label: 'Section', detail: 'Group channels your way', tone: 'blue', icon: <ChevronRight size={20} />, run: () => void newSection() }]} />} pop="rich"><Plus size={20} className="when-shut" /><X size={20} className="when-open" /></Drop>
      <Drop beside className={`rail-add rail-moon ${quiet ? 'quiet' : ''}`} label={quiet ? 'Notifications are paused' : 'Pause notifications'} content={<Menu items={prefs.notify
        ? [{ heading: quiet ? `Paused until ${new Date(prefs.quietUntil).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : 'Pause notifications' }, ...(quiet ? [{ label: 'Resume notifications', run: () => setPrefs({ quietUntil: '' }) }, '-' as const] : []), { label: 'For 30 minutes', run: () => pause(inAWhile(30)) }, { label: 'For 1 hour', run: () => pause(inAWhile(60)) }, { label: 'For 2 hours', run: () => pause(inAWhile(120)) }, { label: 'Until tomorrow', run: () => pause(morning()) }]
        : [{ heading: 'Notifications are off' }, { label: 'Preferences', icon: <Settings size={16} />, run: () => dispatchEvent(new Event('open-settings')) }]} />}><Moon size={18} fill={quiet ? 'currentColor' : 'none'} /></Drop>
      {me && (
        <Drop beside className="rail-me" label="You" pop="me-menu" content={<>
          <div className="me-head"><Avatar actor={me} id={me.actor} size={40} /><span><b>{me.name}</b><span className="dim">{me.via ? `${me.via.name}’s agent` : `@${me.handle}`}</span></span></div>
          <Menu items={[
            { label: 'Posting as…', icon: <UserRound size={16} />, sub: [{ heading: 'Post as' }, { label: person?.name ?? 'Yourself', checked: me.profile === null, run: () => switchTo(null) }, ...profiles.map((one) => ({ label: one, checked: me.profile === one, run: () => switchTo(one) })), '-', { label: 'Another profile…', run: () => void ask({ title: 'Post as a profile', text: 'A profile is one of yours, such as an agent you run. What you post shows its name and yours.', input: { label: 'Profile name', placeholder: 'claude' }, yes: 'Switch' }).then((one) => one && (/^[A-Za-z][A-Za-z0-9-]{0,31}$/.test(one) ? switchTo(one) : toast('A profile starts with a letter and uses letters, numbers and hyphens.'))) }] },
            { label: 'View profile', run: () => tweak({ profile: me.actor, thread: null, details: false }) },
            { label: prefs.notify ? 'Turn off notifications' : 'Turn on notifications', run: () => { if (prefs.notify) return setPrefs({ notify: false }); void Notification.requestPermission().then((said) => (said === 'granted' ? setPrefs({ notify: true }) : toast('The browser didn’t allow notifications.'))) } },
            '-', { label: 'Preferences', icon: <Settings size={16} />, keys: '⌘,', run: () => dispatchEvent(new Event('open-settings')) },
          ]} /></>}><Avatar actor={me} id={me.actor} size={36} /><i className={board.live === 'live' ? 'live' : ''} /></Drop>)}
    </nav>
  )
}
