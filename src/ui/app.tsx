import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Bell as BellIcon, Bookmark, Bot, Clock, Hash, Keyboard, Laptop, Menu as MenuIcon, MessageSquareText, Moon, Palette, PanelLeft, Search, Sun, X } from 'lucide-react'
import { boot, boardNames, dismiss, loadTasks, markAllRead, markRead, toast, useBoard } from '../data/board.ts'
import { quickScore, unreads } from '../data/derive.ts'
import { getPrefs, setPrefs, usePrefs } from '../data/prefs.ts'
import { Asker, Avatar, covered, Drop, Menu, Modal, Tip } from './bits.tsx'
import { Channel, newTask, Skeleton, ThreadPane } from './channel.tsx'
import { CMD } from './composer.tsx'
import { DetailsPane, ProfilePane } from './panes.tsx'
import { arrange, boardName, Rail, Sidebar, useCounts } from './sidebar.tsx'
import { Activity, Agents, Browse, Drafts, Later, SearchResults, Tasks, Threads, Unreads } from './views.tsx'
import { getRoute, go, openChannel, tweak, useRoute } from './route.ts'

/** A palette: the rail and the sidebar from top to bottom, the sidebar lighter, and what stands out on them. */
export type Palette_ = { name: string; rail: [string, string, string]; side: [string, string, string]; on: string; ink: string; field: string; badge: string; accent: string }
export const PALETTES: Record<string, Palette_> = {
  plum: { name: 'Plum', rail: ['#471248', '#430f43', '#3d0a3e'], side: ['#5c2c5d', '#572a58', '#542454'], on: '#f9edff', ink: '#3d0a3e', field: '#6e426f', badge: '#eabdfb', accent: '#782680' },
  ink: { name: 'Ink', rail: ['#18243f', '#16213a', '#131d34'], side: ['#2e3b58', '#2b3753', '#27334d'], on: '#e9f1ff', ink: '#131d34', field: '#42506d', badge: '#b9d4ff', accent: '#2f5bb7' },
  pine: { name: 'Pine', rail: ['#0f3d33', '#0d382f', '#0b322a'], side: ['#29574d', '#265248', '#224c43'], on: '#e6fbf3', ink: '#0b322a', field: '#3d685e', badge: '#a9eed3', accent: '#1d7a66' },
  slate: { name: 'Slate', rail: ['#2b303b', '#282d37', '#242932'], side: ['#444a56', '#404651', '#3b414c'], on: '#eef2f9', ink: '#242932', field: '#575d69', badge: '#cdd9ee', accent: '#4c6a9c' },
  brick: { name: 'Brick', rail: ['#4a1a1a', '#451717', '#3f1414'], side: ['#633434', '#5e3030', '#582b2b'], on: '#ffeeec', ink: '#3f1414', field: '#744747', badge: '#ffc4bb', accent: '#a0433b' },
  graphite: { name: 'Graphite', rail: ['#232323', '#202020', '#1c1c1c'], side: ['#3d3d3d', '#393939', '#343434'], on: '#f3f3f3', ink: '#1c1c1c', field: '#505050', badge: '#dcdcdc', accent: '#5a5a5a' },
}

const MemoTop = memo(TopBar)
const MemoRail = memo(Rail)
const MemoSidebar = memo(Sidebar)
function TopBar({ openQuick, toggleSide }: { openQuick: () => void; toggleSide: () => void }) {
  const board = useBoard()
  const prefs = usePrefs()
  return (
    <header className="topbar">
      <button className="top-button only-small" aria-label="Channels" onClick={toggleSide}><MenuIcon size={18} /></button>
      <div className="top-nav">
        <Tip text="Toggle sidebar" keys={`${CMD}⇧D`} side="bottom"><button className="top-button" aria-label="Toggle sidebar" onClick={toggleSide}><PanelLeft size={17} /></button></Tip>
        <Tip text="Back" keys={`${CMD}[`} side="bottom"><button className="top-button" aria-label="Back" onClick={() => history.back()}><ArrowLeft size={18} /></button></Tip>
        <Tip text="Forward" keys={`${CMD}]`} side="bottom"><button className="top-button" aria-label="Forward" onClick={() => history.forward()}><ArrowRight size={18} /></button></Tip>
        <Drop className="top-button" label="History" content={<Menu items={[{ heading: 'Recent' }, ...prefs.recent.map((path) => ({ label: path, icon: <Hash size={15} />, run: () => openChannel(path) }))]} />}><Clock size={18} /></Drop>
      </div>
      <button className="top-search" onClick={openQuick}><span>Search {boardName(board)}</span><Search size={15} /></button>
      <div className="top-end">
        {board.live === 'reconnecting' && <span className="offline" role="status">Reconnecting…</span>}
        <Tip text="Keyboard shortcuts" keys={`${CMD}/`} side="bottom"><button className="top-button" aria-label="Keyboard shortcuts" onClick={() => dispatchEvent(new Event('open-keys'))}><Keyboard size={18} /></button></Tip>
      </div>
    </header>
  )
}

/** Goes to a channel or a person, or searches: what ⌘K and the search bar open. */
function Quick({ onClose, search, searching: first }: { onClose: () => void; search: string; searching: boolean }) {
  const board = useBoard()
  const prefs = usePrefs()
  const { unread } = useCounts()
  const [typed, setTyped] = useState(search)
  const [at, setAt] = useState(0)
  const [all, setAll] = useState(first)
  const list = useRef<HTMLDivElement>(null)
  type Choice = { id: string; face: ReactNode; label: string; detail?: string; run: () => void }
  const channel = (path: string): Choice => ({ id: `c${path}`, face: <Hash size={17} />, label: path, ...(unread[path]?.mentions ? { detail: `${unread[path].mentions} new` } : {}), run: () => openChannel(path) })
  const searching: Choice[] = typed.trim() ? [{ id: 'search', face: <Search size={17} />, label: typed, detail: 'Search messages, files, and more', run: () => { setPrefs((p) => ({ searches: [typed.trim(), ...p.searches.filter((one) => one !== typed.trim())].slice(0, 8) })); go({ view: 'search', q: typed.trim() }) } }] : []
  const here = getRoute().channel
  const choices: Choice[] = typed.trim()
    ? (() => {
        const found = [
          ...Object.keys(board.channels).flatMap((path) => { const score = quickScore(path, typed.replace(/^#/, '')); return score === null ? [] : [{ score: score + (prefs.recent.includes(path) ? 5 : 0), choice: channel(path) }] }),
          ...Object.entries(board.actors).flatMap(([id, actor]) => { const score = quickScore(actor.handle, typed.replace(/^@/, '')) ?? quickScore(actor.name, typed); return score === null ? [] : [{ score, choice: { id: `a${id}`, face: <Avatar actor={actor} id={id} size={20} />, label: actor.name, ...(actor.via ? { detail: `${actor.via.name}’s agent` } : {}), run: () => tweak({ profile: id, thread: null, details: false }) } as Choice }] }),
        ].sort((a, b) => b.score - a.score).slice(0, 9).map(({ choice }) => choice)
        return all ? [...searching, ...found] : [...found, ...searching]
      })()
    : [...(all && here ? [{ id: 'in', face: <Search size={17} />, label: `in:${here}`, detail: 'Search here', run: () => {} }] : []), ...prefs.searches.slice(0, all ? 5 : 0).map((one) => ({ id: `s${one}`, face: <Clock size={17} />, label: one, run: () => go({ view: 'search', q: one }) })), ...prefs.recent.filter((path) => path !== here && board.channels[path]).slice(0, 8).map(channel)]
  const choose = (choice: Choice | undefined) => {
    if (!choice) return
    if (choice.id === 'in') return setTyped(`${choice.label} `)
    onClose()
    choice.run()
  }
  useEffect(() => setAt(0), [typed])
  useEffect(() => void list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }), [at])
  return (
    <Modal title="Search or jump to" onClose={onClose} className="quick">
      <label className="quick-input"><Search size={18} /><input data-autofocus aria-label="Search or jump to" role="combobox" aria-expanded aria-controls="quick-list" placeholder="Search channels, people, and messages" value={typed} onChange={(event) => { setTyped(event.target.value); setAll(/\b(from|in|has|is|before|after|on):/.test(event.target.value) || all) }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') (event.preventDefault(), setAt((i) => (i + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % Math.max(1, choices.length)))
          else if (event.key === 'Enter') (event.preventDefault(), choose(choices[at]))
        }} />{typed && <button className="icon-button small" aria-label="Clear" onClick={() => setTyped('')}><X size={15} /></button>}</label>
      <div className="quick-list" id="quick-list" role="listbox" ref={list}>{choices.map((choice, i) => <button key={choice.id} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onMouseMove={() => setAt(i)} onClick={() => choose(choice)}><span className="quick-face">{choice.face}</span><b>{choice.label}</b>{choice.detail && <span className="dim">{choice.detail}</span>}</button>)}</div>
      <div className="quick-foot dim">Narrow with <code>from:</code> <code>in:</code> <code>has:</code> <code>is:</code> <code>before:</code> <code>after:</code></div>
    </Modal>
  )
}

const KEYS: [string, [string, string][]][] = [
  ['Getting around', [['Search or jump to', `${CMD}K`], ['Search', `${CMD}G`], ['Search in this channel', `${CMD}F`], ['Previous or next channel', '⌥↑ ⌥↓'], ['Previous or next unread channel', '⌥⇧↑ ⌥⇧↓'], ['Back or forward', `${CMD}[ ${CMD}]`], ['Threads', `${CMD}⇧T`], ['Activity', `${CMD}⇧M`], ['All unreads', `${CMD}⇧A`], ['Browse channels', `${CMD}⇧L`], ['Home, Agents, Activity, Later', '⌃1 – ⌃4'], ['Move between sections', 'F6'], ['Hide the sidebar', `${CMD}⇧D`], ['Close the right pane', `${CMD}.`]]],
  ['Messages', [['Mark channel as read', 'Esc'], ['Mark everything as read', '⇧Esc'], ['Edit your last message', '↑ in an empty box'], ['Mark unread', '⌥ click'], ['On a message: edit, thread, save, pin, unread, link', 'E T A P U L']]],
  ['Writing', [['Bold, italic, strikethrough', `${CMD}B ${CMD}I ${CMD}⇧X`], ['Link', `${CMD}⇧U`], ['Code, code block', `${CMD}⇧C ${CMD}⌥⇧C`], ['Quote', `${CMD}⇧9`], ['Lists', `${CMD}⇧7 ${CMD}⇧8`], ['New line', '⇧↩'], ['Upload a file', `${CMD}O`]]],
]
const Keys = ({ onClose }: { onClose: () => void }) => <Modal title="Keyboard shortcuts" onClose={onClose} className="keys">{KEYS.map(([title, rows]) => <section key={title}><h3>{title}</h3>{rows.map(([what, keys]) => <div key={what}><span>{what}</span><kbd>{keys}</kbd></div>)}</section>)}</Modal>

const SETTINGS = [['look', 'Themes', Palette], ['messages', 'Messages', MessageSquareText], ['notify', 'Notifications', BellIcon], ['channels', 'Channels', Hash]] as const
function Settings({ onClose }: { onClose: () => void }) {
  const prefs = usePrefs()
  const [page, setPage] = useState<string>('look')
  const modes = [['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Laptop]] as const
  return (
    <Modal title="Preferences" onClose={onClose} className="settings">
      <nav className="settings-nav" aria-label="Preferences">{SETTINGS.map(([id, label, Icon]) => <button key={id} className={page === id ? 'on' : ''} aria-current={page === id} onClick={() => setPage(id)}><Icon size={16} />{label}</button>)}</nav>
      <div className="settings-page">
        {page === 'look' && <>
          <section><h3>Colour mode</h3><p>Light, dark, or as your computer is set.</p><div className="cards">{modes.map(([id, label, Icon]) => <button key={id} className={`card ${prefs.theme === id ? 'on' : ''}`} aria-pressed={prefs.theme === id} onClick={() => setPrefs({ theme: id })}><Icon size={17} />{label}</button>)}</div></section>
          <section><h3>Sidebar colour</h3><div className="cards">{Object.entries(PALETTES).map(([id, one]) => <button key={id} className={`card swatch ${prefs.palette === id ? 'on' : ''}`} aria-pressed={prefs.palette === id} onClick={() => setPrefs({ palette: id })}><i style={{ background: `linear-gradient(135deg, ${one.side[0]}, ${one.rail[2]})` }} />{one.name}</button>)}</div></section></>}
        {page === 'messages' && <>
          <section><h3>Density</h3><div className="cards">{([['clean', 'Clean'], ['compact', 'Compact']] as const).map(([id, label]) => <button key={id} className={`card ${prefs.density === id ? 'on' : ''}`} aria-pressed={prefs.density === id} onClick={() => setPrefs({ density: id })}>{label}</button>)}</div></section>
          <section><h3>Writing</h3><label className="check"><input type="checkbox" checked={prefs.toolbar} onChange={(event) => setPrefs({ toolbar: event.target.checked })} />Show formatting above the message box</label><label className="check"><input type="checkbox" checked={prefs.clock24} onChange={(event) => setPrefs({ clock24: event.target.checked })} />24-hour clock</label></section></>}
        {page === 'notify' && <section><h3>Mentions</h3><label className="check"><input type="checkbox" checked={prefs.notify} onChange={(event) => { if (!event.target.checked) return setPrefs({ notify: false }); if (typeof Notification === 'undefined') return toast('This browser has no notifications here.'); void Notification.requestPermission().then((said) => (said === 'granted' ? setPrefs({ notify: true }) : toast('The browser didn’t allow notifications.'))) }} />Notify me when a message mentions me and this tab is hidden</label></section>}
        {page === 'channels' && <section><h3>Hidden channels</h3>{prefs.left.length === 0 && <p className="dim">None. Hide one from its menu in the sidebar.</p>}{prefs.left.map((path) => <div key={path} className="setting-row"><span>#{path}</span><button className="button small" onClick={() => setPrefs((p) => ({ left: p.left.filter((one) => one !== path) }))}>Show</button></div>)}</section>}
        <p className="dim fine">What you’ve read, saved and drafted stays in this browser. Nothing is sent anywhere but your board.</p>
      </div>
    </Modal>
  )
}

/** A handle between two panes, dragged or moved with the arrows. */
function Resizer({ value, set, min, max, side, label }: { value: number; set: (value: number) => void; min: number; max: number; side: 1 | -1; label: string }) {
  const start = useRef<{ x: number; value: number } | null>(null)
  const clamp = (n: number) => Math.round(Math.max(min, Math.min(max, n)))
  return <div className="resizer" role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
    onMouseDown={(event) => event.preventDefault()} onPointerCancel={() => { start.current = null; document.documentElement.classList.remove('resizing') }}
    onPointerDown={(event) => { document.documentElement.classList.add('resizing'); start.current = { x: event.clientX, value }; event.currentTarget.setPointerCapture(event.pointerId) }}
    onPointerMove={(event) => start.current && set(clamp(start.current.value + (event.clientX - start.current.x) * side))}
    onPointerUp={() => { start.current = null; document.documentElement.classList.remove('resizing') }} onDoubleClick={() => set(side === 1 ? (max > 500 ? 400 : 288) : 420)}
    onKeyDown={(event) => { const by = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0; if (by) (event.preventDefault(), set(clamp(value + by * side))) }} />
}

/** How long a pane takes to slide. */
const SLIDE = 240

/** Whether something that slides just changed: the slide is on in the same paint as the change, and only for it. */
function useMoving(key: string, ready: boolean) {
  const before = useRef<string | null>(null)
  const [, again] = useState(0)
  const until = useRef(0)
  if (ready && before.current !== key) {
    if (before.current !== null) until.current = performance.now() + SLIDE + 40
    before.current = key
  }
  const moving = performance.now() < until.current
  useEffect(() => {
    if (!moving) return
    const timer = setTimeout(() => again((n) => n + 1), until.current - performance.now() + 1)
    return () => clearTimeout(timer)
  }, [key, moving])
  return moving
}

/** What stands in the side pane: kept while it slides away, and drawn before it slides in. */
function useSide(node: ReactNode): { node: ReactNode; open: boolean } {
  const kept = useRef<ReactNode>(null)
  const [open, setOpen] = useState(!!node)
  const [, again] = useState(0)
  if (node) kept.current = node
  useEffect(() => {
    if (node) {
      const frame = requestAnimationFrame(() => setOpen(true))
      return () => cancelAnimationFrame(frame)
    }
    setOpen(false)
    const timer = setTimeout(() => {
      kept.current = null
      again((n) => n + 1)
    }, SLIDE + 60)
    return () => clearTimeout(timer)
  }, [!!node])
  return { node: node || kept.current, open: open && !!node }
}

export function App() {
  const board = useBoard()
  const prefs = usePrefs()
  const route = useRoute()
  const [modal, setModal] = useState<'quick' | 'search' | 'settings' | 'keys' | null>(null)
  const [quickText, setQuickText] = useState('')
  const [drawer, setDrawer] = useState(false)
  const dark = useDark()
  const counts = useCounts()

  useEffect(() => void boot(), [])
  useEffect(() => {
    const palette = PALETTES[prefs.palette] ?? PALETTES.plum!
    const root = document.documentElement
    root.dataset.theme = dark ? 'dark' : 'light'
    root.dataset.density = prefs.density
    for (const [name, value] of Object.entries(palette)) if (name !== 'name') for (const [i, one] of [value].flat().entries()) root.style.setProperty(`--p-${name}${Array.isArray(value) ? i + 1 : ''}`, one)
  }, [prefs.palette, prefs.density, dark])
  useEffect(() => {
    const where = route.view === 'c' ? `${route.channel}` : route.view
    document.title = `${counts.mentions ? `(${counts.mentions}) ` : Object.keys(counts.unread).length ? '* ' : ''}${where} - ${boardName(board)}`
  }, [route.view, route.channel, counts, board.discovery])
  useEffect(() => setDrawer(false), [route.view, route.channel, route.profile])
  // Home goes to where you were last, or the liveliest channel there is.
  useEffect(() => {
    if (!board.ready || route.view !== 'home') return
    const last = getPrefs().recent.find((path) => board.channels[path])
    const first = board.channels.general ? 'general' : Object.values(board.channels).sort((a, b) => (b.lastIndex ?? 0) - (a.lastIndex ?? 0))[0]?.path
    const to = last ?? first
    if (to && innerWidth > 760) location.replace(`#/c/${to}`)
  }, [board.ready, route.view])
  useEffect(() => {
    const on: [string, () => void][] = [['open-quick', () => (setQuickText(''), setModal('quick'))], ['open-settings', () => setModal('settings')], ['open-keys', () => setModal('keys')], ['new-task', () => void newTask(getRoute().channel ?? undefined)]]
    for (const [name, run] of on) addEventListener(name, run)
    return () => { for (const [name, run] of on) removeEventListener(name, run) }
  }, [])
  useEffect(() => {
    const timer = setInterval(() => void loadTasks(), 60_000)
    return () => clearInterval(timer)
  }, [])

  const now = useRef({ board, counts, prefs })
  now.current = { board, counts, prefs }
  useEffect(() => {
    const step = (by: 1 | -1, unreadOnly: boolean) => {
      const { board, counts, prefs } = now.current
      const all = arrange(Object.keys(board.channels), prefs).flatMap((group) => group.channels)
      const list = unreadOnly ? all.filter((path) => (counts.unread[path] && !prefs.muted.includes(path)) || path === getRoute().channel) : all
      const to = list[(list.indexOf(getRoute().channel ?? '') + by + list.length) % list.length]
      if (to) openChannel(to)
    }
    const key = (event: KeyboardEvent) => {
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey
      const { key, shiftKey, altKey } = event
      const letter = key.toLowerCase()
      const done = () => (event.preventDefault(), event.stopPropagation())
      if (mod && !altKey && !shiftKey && (letter === 'k' || letter === 't')) return done(), setQuickText(''), setModal('quick')
      if (covered()) return
      if (mod && !altKey && !shiftKey) {
        if (letter === 'g') return done(), setQuickText(''), setModal('search')
        if (letter === 'f') return done(), setQuickText(getRoute().channel ? `in:${getRoute().channel} ` : ''), setModal('search')
        if (letter === 'n') return done(), setQuickText(''), setModal('quick')
        if (key === ',') return done(), setModal('settings')
        if (key === '/') return done(), setModal('keys')
        if (key === '[') return done(), history.back()
        if (key === ']') return done(), history.forward()
        if (key === '.') return done(), tweak({ thread: null, profile: null, details: false })
      }
      if (mod && shiftKey && !altKey) {
        const view = ({ t: 'threads', m: 'activity', a: 'unreads', l: 'browse', e: 'agents' } as const)[letter]
        if (view) return done(), go({ view })
        if (letter === 'd') return done(), setPrefs((p) => ({ sidebarHidden: !p.sidebarHidden }))
        if (letter === 'i') return done(), tweak({ details: !getRoute().details, thread: null, profile: null })
        if (letter === 'k') return done(), go({ view: 'agents' })
      }
      if (event.ctrlKey && !event.metaKey && !altKey && !shiftKey && /^[1-4]$/.test(key)) {
        done()
        return key === '1' ? go({ view: 'home' }) : go({ view: (['agents', 'activity', 'later'] as const)[Number(key) - 2]! })
      }
      if (altKey && !mod && (key === 'ArrowUp' || key === 'ArrowDown')) return done(), step(key === 'ArrowUp' ? -1 : 1, shiftKey)
      if (key === 'F6') {
        done()
        const areas = [...document.querySelectorAll<HTMLElement>('.rail, .sidebar, .pane, .side-pane')]
        const at = areas.findIndex((area) => area.contains(document.activeElement))
        const next = areas[(at + (shiftKey ? -1 : 1) + areas.length) % areas.length]
        return next?.querySelector<HTMLElement>('.editor, a, button, [tabindex="0"]')?.focus()
      }
      if (key === 'Escape' && !event.defaultPrevented) {
        if (shiftKey) return markAllRead()
        const { channel, view, thread, profile, details } = getRoute()
        const inSide = document.activeElement?.closest('.side-pane')
        if ((thread || profile || details) && inSide) return tweak({ thread: null, profile: null, details: false })
        if (view === 'c' && channel) markRead(channel)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const ready = board.ready && !!board.me && !board.failed
  const wanted = !ready ? null : route.thread ? <ThreadPane key={route.thread} id={route.thread} /> : route.profile ? <ProfilePane key={route.profile} id={route.profile} /> : route.details && route.channel ? <DetailsPane channel={route.channel} /> : null
  const side = useSide(wanted)
  const listView = ['activity', 'later', 'agents'].includes(route.view)
  const sideOpen = listView || !prefs.sidebarHidden
  // A view with a list of its own is another page: its width doesn't slide from the sidebar's.
  const moving = useMoving(`${prefs.sidebarHidden} ${side.open} ${drawer}`, ready)
  const openQuick = useCallback(() => (setQuickText(''), setModal('search')), [])
  const drawerNow = useRef(setDrawer)
  drawerNow.current = setDrawer
  const toggleSide = useCallback(() => (innerWidth <= 760 ? drawerNow.current((on) => !on) : setPrefs((p) => ({ sidebarHidden: !p.sidebarHidden }))), [])
  if (board.failed)
    return <div className="boot"><h1>The board didn’t answer</h1><p>{board.failed}</p><button className="button green" onClick={() => void boot()}>Try again</button></div>
  if (!board.ready || !board.me) return <div className="boot"><div className="boot-shell"><Skeleton /></div></div>

  // Activity, Later and Agents are lists, with what's picked from them beside.
  const list = { activity: <Activity />, later: <Later />, agents: <Agents /> }[route.view as string]
  const words = { activity: [BellIcon, 'Pick something that happened'], later: [Bookmark, 'Pick something you saved'], agents: [Bot, 'Pick an agent or a person'] }[route.view as string] as [typeof Bot, string] | undefined
  const beside = route.channel ? <Channel key={route.channel} channel={route.channel} /> : <main className="pane"><div className="empty tall">{words && (() => { const [Icon, said] = words; return <><Icon size={44} strokeWidth={1.4} /><h2>{said}</h2></> })()}</div></main>
  const view = {
    c: route.channel ? <Channel key={route.channel} channel={route.channel} /> : null, threads: <Threads />, activity: beside, later: beside, agents: beside, drafts: <Drafts />, search: <SearchResults />, tasks: <Tasks />, unreads: <Unreads />, browse: <Browse />,
    home: <main className="pane"><div className="empty tall"><Hash size={44} strokeWidth={1.4} /><h2>{Object.keys(board.channels).length ? 'Pick a channel' : 'This board is empty'}</h2><p>{Object.keys(board.channels).length ? '' : 'Create the first channel, or post to one from a terminal with vb post.'}</p></div></main>,
  }[route.view]
  return (
    <div className={`app ${sideOpen ? '' : 'no-side'} ${moving ? 'moving' : ''} ${list && !route.channel ? 'list-first' : ''} ${side.open ? 'has-pane' : ''} ${drawer || (route.view === 'home') ? 'drawer' : ''} view-${route.view}`} style={{ '--side': `${list ? prefs.list : prefs.sidebar}px`, '--pane': `${prefs.pane}px` } as React.CSSProperties}>
      <MemoTop openQuick={openQuick} toggleSide={toggleSide} />
      <MemoRail />
      <div className="frame">
        <div className="side-at" inert={!sideOpen && !drawer}><div className="side-clip"><div className="side-in">{list ?? <MemoSidebar />}</div></div>{!sideOpen ? null : list ? <Resizer label="Resize list" value={prefs.list} set={(list) => setPrefs({ list })} min={280} max={560} side={1} /> : <Resizer label="Resize sidebar" value={prefs.sidebar} set={(sidebar) => setPrefs({ sidebar })} min={180} max={460} side={1} />}</div>
        <button className="drawer-scrim" aria-label="Close channels" tabIndex={drawer ? 0 : -1} aria-hidden={!drawer} onClick={() => setDrawer(false)} />
        {view}
        <div className={`pane-at ${side.open ? '' : 'shut'}`} inert={!side.open}>{side.node && <><Resizer label="Resize pane" value={prefs.pane} set={(pane) => setPrefs({ pane })} min={320} max={720} side={-1} /><div className="pane-clip"><div className="pane-in">{side.node}</div></div></>}</div>
      </div>
      {(modal === 'quick' || modal === 'search') && <Quick key={modal + quickText} searching={modal === 'search'} search={quickText} onClose={() => setModal(null)} />}
      {modal === 'settings' && <Settings onClose={() => setModal(null)} />}
      {modal === 'keys' && <Keys onClose={() => setModal(null)} />}
      <Asker />
      <div className="toasts" role="status" aria-live="polite">{board.toasts.map((one) => <div key={one.id} className="toast"><span>{one.text}</span>{one.undo && <button onClick={() => { one.undo!(); dismiss(one.id) }}>Undo</button>}<button aria-label="Dismiss" onClick={() => dismiss(one.id)}><X size={15} /></button></div>)}</div>
    </div>
  )
}

function useDark() {
  const { theme } = usePrefs()
  const [system, setSystem] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const listener = () => setSystem(media.matches)
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }, [])
  return theme === 'dark' || (theme === 'system' && system)
}
export { boardNames, unreads }
