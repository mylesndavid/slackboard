import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Bot, Check, ChevronDown, Search, X } from 'lucide-react'
import type { ActorView, MessageView } from '@vercel/board'

const COLORS = ['#b5446e', '#5b5fc7', '#1f7a8c', '#a65e2e', '#3a7d44', '#7b4ea3', '#c0392b', '#2d6cdf', '#8a6d1d', '#4a6572']
const hash = (text: string) => [...text].reduce((n, char) => (n * 31 + char.charCodeAt(0)) >>> 0, 7)

export function Avatar({ actor, id, size = 36, onClick }: { actor: Pick<ActorView, 'kind' | 'name' | 'avatar'> | null | undefined; id: string; size?: number; onClick?: () => void }) {
  const [broken, setBroken] = useState(false)
  const name = actor?.name ?? id.slice(id.lastIndexOf(':') + 1)
  const agent = actor?.kind === 'agent' || id.includes('+')
  const style: CSSProperties = { width: size, height: size, fontSize: size * 0.44, borderRadius: size > 28 ? 8 : size > 20 ? 6 : 4, background: COLORS[hash(agent ? name : id) % COLORS.length] }
  const inside =
    actor?.avatar && /^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(actor.avatar) && !broken ? (
      <img src={actor.avatar} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    ) : agent ? (
      <Bot size={size * 0.62} strokeWidth={1.8} />
    ) : (
      name.slice(0, 1).toUpperCase()
    )
  return onClick ? (
    <button className="avatar" style={style} onClick={onClick} aria-label={`${name}, profile`}>{inside}</button>
  ) : (
    <span className="avatar" style={style} aria-hidden>{inside}</span>
  )
}

/** Who wrote it, and whose agent it is. */
export const whose = (author: ActorView | null | undefined) => (author?.via ? `${author.via.name}’s agent` : null)
export const nameOfMessage = (message: MessageView) => message.author?.name ?? message.by.actor.slice(message.by.actor.lastIndexOf(':') + 1)

export function Tip({ text, keys, children, side = 'top' }: { text: string; keys?: string; children: ReactNode; side?: 'top' | 'bottom' | 'right' }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [at, setAt] = useState<DOMRect | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const hide = () => (clearTimeout(timer.current), setAt(null))
  return (
    <span ref={ref} className="tip-at" onMouseEnter={() => (timer.current = setTimeout(() => setAt(ref.current?.getBoundingClientRect() ?? null), 300))} onMouseLeave={hide} onMouseDown={hide}>
      {children}
      {at && createPortal(
        <span className={`tip tip-${side}`} style={side === 'right' ? { left: at.right + 8, top: at.top + at.height / 2 } : { left: Math.max(70, Math.min(innerWidth - 70, at.left + at.width / 2)), top: side === 'top' ? at.top - 8 : at.bottom + 8 }}>
          {text}{keys && <kbd>{keys}</kbd>}
        </span>, document.body)}
    </span>
  )
}

const Close = createContext<() => void>(() => {})
export const useClose = () => useContext(Close)
const open: object[] = []
/** Whether anything is open over the page, which Escape belongs to. */
export const covered = () => open.length > 0

function useLayer(onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const layer = {}
    open.push(layer)
    const back = document.activeElement as HTMLElement | null
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || open.at(-1) !== layer) return
      event.preventDefault()
      event.stopPropagation()
      close.current()
    }
    addEventListener('keydown', key, true)
    return () => {
      removeEventListener('keydown', key, true)
      open.splice(open.indexOf(layer), 1)
      if (back?.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus({ preventScroll: true })
    }
  }, [])
}

export type Anchor = DOMRect | { x: number; y: number }
export function Popover({ anchor, onClose, children, align = 'start', className = '', above = false, beside = false, under = false }: { anchor: Anchor; onClose: () => void; children: ReactNode; align?: 'start' | 'end'; className?: string; above?: boolean; beside?: boolean; under?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0, left: 0, top: 0 })
  useLayer(onClose)
  useLayoutEffect(() => {
    const place = () => {
    const box = { width: ref.current!.offsetWidth, height: ref.current!.offsetHeight }
    const rect = 'x' in anchor && !('width' in anchor) ? new DOMRect(anchor.x, anchor.y, 0, 0) : (anchor as DOMRect)
    let left = align === 'end' ? rect.right - box.width : rect.left
    let top = above ? rect.top - box.height - 6 : rect.bottom + 6
    if (!above && !under && top + box.height > innerHeight - 8) top = rect.top - box.height - 6
    if (beside && innerWidth > 760) [left, top] = [rect.right + 14, rect.top + rect.height / 2 - box.height / 2]
    left = Math.max(8, Math.min(left, innerWidth - box.width - 8))
    if (!under) top = Math.max(8, Math.min(top, innerHeight - box.height - 8))
    // One that stays under what opened it scrolls in the room there is.
    setStyle({ left, top, ...(under ? { maxHeight: innerHeight - top - 8 } : {}) })
    }
    place()
    // What's in it can come later, or grow.
    const size = new ResizeObserver(place)
    size.observe(ref.current!)
    ;(ref.current!.querySelector<HTMLElement>('[data-autofocus], input') ?? ref.current!.querySelector<HTMLElement>('[role=menuitem]'))?.focus({ preventScroll: true })
    return () => size.disconnect()
  }, [])
  return createPortal(
    <Close value={onClose}>
      <div className="layer" onMouseDown={(event) => event.target === event.currentTarget && onClose()} onContextMenu={(event) => event.target === event.currentTarget && (event.preventDefault(), onClose())}>
        <div ref={ref} className={`popover ${className}`} style={style}>{children}</div>
      </div>
    </Close>, document.body)
}

export type Item = { label: string; icon?: ReactNode; detail?: string; tone?: string; keys?: string; danger?: boolean; checked?: boolean; disabled?: boolean; run?: () => void; sub?: Item[] } | '-' | { heading: string }
export function Menu({ items, label }: { items: Item[]; label?: string }) {
  const close = useClose()
  const [inside, setInside] = useState<Item[] | null>(null)
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    all[(to + all.length) % all.length]?.focus()
  }
  return (
    <div className="menu" role="menu" aria-label={label} onKeyDown={move}>
      {(inside ?? items).map((item, i) =>
        item === '-' ? <hr key={i} /> : 'heading' in item ? <div key={i} className="menu-heading">{item.heading}</div> : (
          <button key={i} role="menuitem" disabled={item.disabled} className={item.danger ? 'danger' : ''} onClick={() => { if (item.sub) return setInside(item.sub); close(); item.run?.() }}>
            {item.icon !== undefined && <span className={`menu-icon ${item.tone ? `tone tone-${item.tone}` : ''}`}>{item.icon}</span>}
            <span className="grow">{item.label}{item.detail && <span className="menu-detail">{item.detail}</span>}</span>
            {item.checked && <span>✓</span>}
            {item.sub && <span className="dim">›</span>}
            {item.keys && <kbd>{item.keys}</kbd>}
          </button>
        ))}
    </div>
  )
}

/** A choice from a list, found by typing when the list is long. */
export function Choose<T extends string | number>({ value, options, set, label }: { value: T; options: [T, string][]; set: (value: T) => void; label: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const [typed, setTyped] = useState('')
  const found = options.filter(([, name]) => name.toLowerCase().includes(typed.toLowerCase()))
  const close = () => (setAnchor(null), setTyped(''))
  const take = (one: T) => (set(one), close())
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=option]')]
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement && found[0]) return event.preventDefault(), take(found[0][0])
    const to = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!to) return
    event.preventDefault()
    all[(all.indexOf(document.activeElement as HTMLElement) + to + all.length) % all.length]?.focus()
  }
  return (
    <>
      <button type="button" className={`choose ${anchor ? 'open' : ''}`} aria-label={label} aria-haspopup="listbox" aria-expanded={!!anchor} onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}><span>{options.find(([one]) => one === value)?.[1] ?? String(value)}</span><ChevronDown size={14} /></button>
      {anchor && <Popover anchor={anchor} onClose={close} className="choose-pop"><div onKeyDown={move} style={{ minWidth: anchor.width }}>
        {options.length > 6 && <label className="connect-find"><Search size={14} /><input data-autofocus aria-label={`Find: ${label}`} placeholder="Find" value={typed} onChange={(event) => setTyped(event.target.value)} /></label>}
        <div className="choose-list" role="listbox" aria-label={label}>{found.map(([one, name], i) => <button key={one} role="option" aria-selected={one === value} {...(options.length <= 6 && (one === value || (i === 0 && !options.some(([o]) => o === value))) ? { 'data-autofocus': true } : {})} onClick={() => take(one)}><span>{name}</span>{one === value && <Check size={14} />}</button>)}{found.length === 0 && <p className="dim connect-none">Nothing by that name.</p>}</div>
      </div></Popover>}
    </>
  )
}

/** A button that opens a menu or anything else under it. */
export function Drop({ children, content, className = '', label, align, above, beside, pop }: { children: ReactNode; content: ReactNode | ((close: () => void) => ReactNode); className?: string; label?: string; align?: 'start' | 'end'; above?: boolean; beside?: boolean; pop?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  return (
    <>
      <button className={`${className} ${anchor ? 'open' : ''}`} aria-label={label} aria-haspopup="true" aria-expanded={!!anchor} onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}>{children}</button>
      {anchor && <Popover anchor={anchor} onClose={() => setAnchor(null)} {...(align ? { align } : {})} {...(above ? { above } : {})} {...(beside ? { beside } : {})} {...(pop ? { className: pop } : {})}>{typeof content === 'function' ? content(() => setAnchor(null)) : content}</Popover>}
    </>
  )
}

export function Modal({ title, onClose, children, footer, className = '' }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayer(onClose)
  // Where there's something to write, it's there; else on the way forward, and never on Close first.
  useEffect(() => {
    const box = ref.current!
    ;(box.querySelector<HTMLElement>('[data-autofocus]') ?? box.querySelector<HTMLElement>('.modal-body :is(input, textarea)') ?? box.querySelector<HTMLElement>('.modal-body button, footer button') ?? box.querySelector<HTMLElement>('header button'))?.focus()
  }, [])
  const trap = (event: React.KeyboardEvent) => {
    if (event.key !== 'Tab') return
    const all = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, select, a[href], [tabindex="0"]')]
    const edge = event.shiftKey ? all[0] : all.at(-1)
    if (document.activeElement !== edge) return
    event.preventDefault()
    ;(event.shiftKey ? all.at(-1) : all[0])?.focus()
  }
  return createPortal(
    <Close value={onClose}>
      <div className="scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
        <div ref={ref} className={`modal ${className}`} role="dialog" aria-modal="true" onKeyDown={trap}>
          <header><h2>{title}</h2><button className="icon-button" aria-label="Close" onClick={onClose}><X size={20} /></button></header>
          <div className="modal-body">{children}</div>
          {footer && <footer>{footer}</footer>}
        </div>
      </div>
    </Close>, document.body)
}

// --- asking, from anywhere ---------------------------------------------------------------------
type Ask = { title: string; text?: string; input?: { label: string; value?: string; placeholder?: string; optional?: boolean; multiline?: boolean }; yes: string; danger?: boolean; body?: ReactNode }
let show: ((ask: Ask & { answer: (value: string | null) => void }) => void) | null = null
export const ask = (question: Ask) => new Promise<string | null>((answer) => show?.({ ...question, answer }))
export function Asker() {
  const [now, setNow] = useState<(Ask & { answer: (value: string | null) => void }) | null>(null)
  const [value, setValue] = useState('')
  show = (question) => (setValue(question.input?.value ?? ''), setNow(question))
  if (!now) return null
  const done = (answer: string | null) => (setNow(null), now.answer(answer))
  const ready = !now.input || now.input.optional || value.trim() !== ''
  return (
    <Modal title={now.title} onClose={() => done(null)} className="ask" footer={<><button className="button" onClick={() => done(null)}>Cancel</button><button className={`button ${now.danger ? 'red' : 'green'}`} disabled={!ready} onClick={() => done(value.trim())}>{now.yes}</button></>}>
      {now.text && <p>{now.text}</p>}
      {now.body}
      {now.input && (
        <label className="field"><span>{now.input.label}</span>
          {now.input.multiline ? <textarea rows={3} value={value} placeholder={now.input.placeholder} onChange={(event) => setValue(event.target.value)} /> : <input value={value} placeholder={now.input.placeholder} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && ready && done(value.trim())} />}
        </label>)}
    </Modal>
  )
}

let ticking = new Set<() => void>()
setInterval(() => ticking.forEach((tick) => tick()), 1000)
/** The time, again every second, while something counts down by it. */
export function useNow(active = true) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    const tick = () => setNow(Date.now())
    ticking.add(tick)
    return () => void ticking.delete(tick)
  }, [active])
  return now
}
