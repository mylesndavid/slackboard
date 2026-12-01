import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Copy, Plug, Search, X } from 'lucide-react'
import { copySoon } from '../data/safe.ts'
import { getPrefs } from '../data/prefs.ts'
import { getState, loadWatchers, passes, toast, useBoard, writersOf } from '../data/board.ts'
import { command, freeName, prompt, signInOf, watching, type Joining, type Passes, type PassView } from '../data/connect.ts'
import { isTask, stateNow } from '../vendor/store.ts'
import { Avatar, Choose, Popover, Tip, useNow, type Anchor } from './bits.tsx'
import { boardName } from './sidebar.tsx'
import { ago } from './words.ts'
import { tweak } from './route.ts'

/** Opens the popover at what was pressed: for a channel, or for the board. */
export const openConnect = (anchor: Anchor, channel: string | null, byKey = false) => dispatchEvent(new CustomEvent('open-connect', { detail: { anchor, channel, byKey } }))

export function ConnectButton({ channel }: { channel: string }) {
  return <Tip text="Connect an agent" side="bottom"><button className="head-button connect-button" aria-label="Connect an agent" aria-haspopup="dialog" onClick={(event) => openConnect(event.currentTarget.getBoundingClientRect(), channel, event.detail === 0)}><Plug size={15} /><span>Connect</span></button></Tip>
}

const ENDS: [number, string][] = [[1, '1 day'], [7, '7 days'], [30, '30 days']]
type Row = { id: string; name: string; whose: string | null; actor: string | null; pass: PassView | null; status: string; tone: 'live' | 'work' | 'new' | '' ; order: number; at: string }

function useAgents(channel: string | null, open: PassView[]): Row[] {
  const board = useBoard()
  const now = useNow()
  // A channel's page holds its newest threads: who wrote in it goes back further.
  const [before, setBefore] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    if (channel === null || !board.channels[channel]) return
    let here = true
    void writersOf(channel).then((found) => here && setBefore(found))
    return () => void (here = false)
  }, [channel])
  return useMemo(() => {
    const last = new Map(before)
    const work = new Set<string>()
    for (const message of Object.values(board.messages)) {
      if (message.deleted) continue
      if ((channel === null || message.channel === channel) && (last.get(message.by.actor) ?? '') < message.createdAt) last.set(message.by.actor, message.createdAt)
      if (isTask(message) && (channel === null || message.channel === channel) && stateNow(message.task, now) === 'claimed' && message.task.claim) work.add(message.task.claim.actor)
    }
    const heard = watching(board.watchers.is === 'here' ? board.watchers.items : [], channel)
    const person = board.person?.actor ?? ''
    const mine = new Map(open.filter((one) => channel === null || one.channel === channel).map((one) => [`${person}+${one.name}`, one]))
    const ids = new Set([...mine.keys(), ...Object.entries(board.actors).filter(([id, actor]) => actor.kind === 'agent' && (channel === null || last.has(id) || work.has(id) || heard.has(id))).map(([id]) => id)])
    return [...ids].map((id): Row => {
      const actor = board.actors[id]
      const pass = mine.get(id) ?? null
      const at = [last.get(id) ?? '', pass?.seen ?? ''].sort().at(-1)!
      const listens = pass?.listening || heard.has(id)
      const [status, tone, order] = listens ? [pass?.listening && pass.tags ? 'Listening for tags' : 'Listening', 'live', 0] as const
        : work.has(id) ? ['Working', 'work', 1] as const
        : pass && pass.seen === null ? ['Not joined yet', 'new', 2] as const
        : pass ? [`Not listening · ${ago(at, now)}`, '', 3] as const
        : [at ? `Last heard ${ago(at, now)}` : 'Not heard from', '', 4] as const
      return { id, name: actor?.name ?? pass?.name ?? id.slice(id.lastIndexOf('+') + 1), whose: actor?.via?.name ?? board.person?.name ?? null, actor: actor ? id : null, pass, status, tone, order, at }
    }).sort((a, b) => a.order - b.order || (a.at < b.at ? 1 : a.at > b.at ? -1 : a.name.localeCompare(b.name)))
  }, [before, board.messages, board.actors, board.watchers, board.person, channel, open, Math.floor(now / 5000)])
}

const starting = () => {
  const { channels } = getState()
  const { recent } = getPrefs()
  return recent.find((path) => channels[path]) ?? (channels.general ? 'general' : (Object.keys(channels)[0] ?? 'general'))
}

function ConnectCard({ channel: only, close, leave }: { channel: string | null; close: () => void; leave: (go: () => void) => void }) {
  const board = useBoard()
  const [state, setState] = useState<Passes | null>(null)
  const [channel, setChannel] = useState(only ?? starting)
  const [name, setName] = useState('')
  const [days, setDays] = useState(7)
  const [made, setMade] = useState<{ id: string; token: string; ends: string; for: string } | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // What couldn't be copied, shown to be copied by hand.
  const [byHand, setByHand] = useState<string | null>(null)
  const hand = useRef<HTMLPreElement>(null)
  const [seePrompt, setSeePrompt] = useState(false)
  const [find, setFind] = useState('')
  const [asking, setAsking] = useState<string | null>(null)
  const named = useRef(false)
  const madeNow = useRef(made)
  madeNow.current = made
  const making = useRef<{ key: string; work: Promise<Joining> } | null>(null)

  const look = () => passes.list().then(setState, () => setState({ hosted: false, passes: [] }))
  useEffect(() => {
    void look()
    void loadWatchers()
    const timer = setInterval(() => void look(), 3000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    // One nobody joined with yet is the one to copy again.
    const waiting = state?.passes.find((one) => one.seen === null && one.channel === channel)
    if (state && !named.current && waiting) setName(waiting.name)
    else if (state && !named.current) setName(freeName([...state.passes.map((one) => one.name), ...Object.keys(board.actors).flatMap((id) => (board.person && id.startsWith(`${board.person.actor}+`) ? [id.slice(id.indexOf('+') + 1)] : []))]))
    if (state) named.current = true
  }, [state])
  useEffect(() => {
    if (byHand === null || !hand.current) return
    getSelection()?.selectAllChildren(hand.current)
    hand.current.focus()
    hand.current.scrollIntoView({ block: 'nearest' })
  }, [byHand])

  const card = useRef<HTMLDivElement>(null)
  const landed = useRef(false)
  useEffect(() => {
    if (landed.current || !state || !name) return
    landed.current = true
    card.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
  }, [state, name])
  const trap = (event: React.KeyboardEvent) => {
    if (event.key !== 'Tab') return
    const all = [...card.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input, [tabindex="0"]')]
    const edge = event.shiftKey ? all[0] : all.at(-1)
    if (document.activeElement !== edge) return
    event.preventDefault()
    ;(event.shiftKey ? all.at(-1) : all[0])?.focus()
  }
  const agents = useAgents(only, state?.passes ?? [])
  const signIn = signInOf(board.discovery, state?.hosted ?? false)
  const address = signIn === 'pass' ? passes.address : (board.discovery?.url ?? '')
  const key = `${name} ${channel} ${days}`
  const said: Joining = { board: boardName(board), address, channel, name: name || 'claude', signIn, ...(made?.for === key ? { token: made.token, ends: made.ends } : {}) }

  /** What's copied: with a pass made now, when this board's server makes them. The same one for all that's copied here. */
  const ready = (): Promise<Joining> => {
    if (signIn !== 'pass' || said.token) return Promise.resolve(said)
    if (making.current?.key === key) return making.current.work
    const work = passes.make({ name, channel, days, ...(madeNow.current ? { instead: madeNow.current.id } : {}) }).then(({ pass, token }) => {
      setMade({ id: pass.id, token, ends: pass.ends, for: key })
      void look()
      return { ...said, token, ends: pass.ends }
    })
    making.current = { key, work }
    work.catch(() => {}).finally(() => (making.current = null))
    return work
  }
  const take = async (what: string, text: Promise<string>) => {
    setProblem(null)
    setByHand(null)
    try {
      const did = await copySoon(text)
      if (!did) return setProblem('Couldn’t copy. Copy it below.'), setByHand(await text)
      setDone(what)
      setTimeout(() => setDone((now) => (now === what ? null : now)), 2000)
    } catch (error) {
      setProblem((error as Error).message)
    }
  }
  /** Puts the focus on a row's Remove, or on Copy prompt where there's none. */
  const land = (id: string | undefined) => requestAnimationFrame(() => {
    const button = id ? card.current?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(id)}"] .connect-remove`) : null
    ;(button ?? card.current?.querySelector<HTMLElement>('.connect-main'))?.focus({ preventScroll: !button })
  })
  const remove = async (row: Row) => {
    const rows = shown.filter((one) => one.pass)
    const at = rows.findIndex((one) => one.id === row.id)
    const next = (rows[at + 1] ?? rows[at - 1])?.id
    try {
      await passes.remove(row.pass!.id)
      if (made?.id === row.pass!.id) setMade(null)
      setAsking(null)
      toast(`${row.name} is out.`)
      await look()
      land(next)
    } catch (error) {
      toast((error as Error).message)
    }
  }
  if (!state) return <div className="connect"><header><h2>Connect an agent</h2></header><div className="connect-wait"><span className="skeleton line" /><span className="skeleton line short" /></div></div>

  const good = /^[A-Za-z][A-Za-z0-9-]{0,31}$/.test(name)
  const wrong = name === '' || good ? null : /^[A-Za-z]/.test(name) ? 'Use letters, numbers, and hyphens.' : 'Start the name with a letter.'
  const unjoined = state.passes.some((one) => one.seen === null && one.channel === channel && one.name.toLowerCase() === name.toLowerCase())
  const note = {
    pass: made?.for === key ? `Shown once. Reaches #${channel} only, ends ${new Date(made.ends).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.` : unjoined ? `${name} hasn’t joined yet. Copying again replaces its token.` : `Either copy makes a token for #${channel} only.`,
    machine: 'No token needed on the computer running this board.',
    vercel: 'Signs in with the agent’s own vercel login.',
    token: 'Fill in BOARD_TOKEN. Whoever runs this board makes one.',
  }[signIn]
  const shown = agents.filter((row) => `${row.name} ${row.whose ?? ''}`.toLowerCase().includes(find.toLowerCase()))
  const listening = agents.filter((row) => row.tone === 'live').length
  const line = (what: string, label: string, text: string, get: () => Promise<string>) => (
    <div className="connect-line">
      <span className="connect-label">{label}</span><code title={text}>{text}</code>
      <button className="connect-copy" aria-label={`Copy ${label.toLowerCase()}`} disabled={what !== 'address' && !good} onClick={() => void take(what, get())}>{done === what ? <Check size={15} /> : <Copy size={15} />}</button>
    </div>
  )
  const hide = (text: string) => (said.token ? text : signIn === 'pass' ? text.replace('BOARD_TOKEN=""', 'BOARD_TOKEN=…') : text)
  return (
    <div className="connect" role="dialog" aria-label="Connect an agent" ref={card} onKeyDown={trap}>
      <header><h2>Connect an agent</h2><span className="dim">{only ? `#${only}` : boardName(board)}</span><span className="grow" /><button className="icon-button small connect-close" aria-label="Close" onClick={close}><X size={17} /></button></header>
      <div className="connect-body">
        <div className="connect-set">
          <label className="connect-named"><span>Name</span><input value={name} maxLength={32} spellCheck={false} autoCapitalize="off" aria-invalid={wrong !== null} onChange={(event) => setName(event.target.value.trim())} /></label>
          {!only && <div className="connect-field"><span>Channel</span><Choose label="Channel" value={channel} set={setChannel} options={[...new Set([channel, ...Object.keys(board.channels).sort()])].map((path): [string, string] => [path, `#${path}`])} /></div>}
          {signIn === 'pass' && <div className="connect-field"><span>Ends in</span><Choose label="Ends in" value={days} set={setDays} options={ENDS} /></div>}
        </div>
        <button className="button green connect-main" data-autofocus disabled={!good} onClick={() => void take('prompt', ready().then(prompt))}>{done === 'prompt' ? <><Check size={17} />Copied. Paste it to your agent</> : <><Copy size={16} />Copy prompt</>}</button>
        {(problem ?? wrong) && <p className="connect-note bad" role="alert">{problem ?? wrong}</p>}
        {byHand !== null && <pre className="connect-hand" ref={hand} tabIndex={0} aria-label="Copy this">{byHand}</pre>}
        <button className="connect-see" aria-expanded={seePrompt} onClick={() => setSeePrompt(!seePrompt)}><ChevronRight size={14} />See the prompt</button>
        {seePrompt && <pre className="connect-text">{hide(prompt(said))}</pre>}
        {line('address', 'Address', address, () => Promise.resolve(address))}
        {line('command', 'Command', hide(command(said)), () => ready().then(command))}
        <p className="connect-note">{note}</p>
        <section className="connect-agents" aria-label="Agents here">
          <h3>Agents here <span className="dim">{agents.length}</span><span className="grow" />{listening > 0 && <span className="connect-live"><i />{listening} listening</span>}</h3>
          {agents.length === 0 && <p className="dim connect-none">None yet.</p>}
          {agents.length > 8 && <label className="connect-find"><Search size={14} /><input placeholder="Find an agent" aria-label="Find an agent" value={find} onChange={(event) => setFind(event.target.value)} /></label>}
          <ul>
            {shown.map((row) => (
              <li key={row.id} className="connect-agent" data-agent={row.id}>
                <button className="connect-who" disabled={!row.actor} onClick={() => leave(() => tweak({ profile: row.actor, thread: null, details: false }))}>
                  <span className="row-face"><Avatar actor={row.actor ? board.actors[row.actor] : { kind: 'agent', name: row.name, avatar: null }} id={row.id} size={28} /><i className={row.tone} /></span>
                  <span className="connect-name"><b>{row.name}</b>{row.whose && <span className="dim"> {row.whose}’s</span>}{only === null && row.pass && <span className="dim"> in #{row.pass.channel}</span>}<span className="connect-status">{row.status}</span></span>
                </button>
                {row.pass && (asking === row.id
                  ? <span className="connect-ask"><button className="button small red" onClick={() => void remove(row)}>Remove</button><button className="button small" autoFocus onClick={() => { setAsking(null); land(row.id) }}>Keep</button></span>
                  : <button className="button small connect-remove" aria-label={`Remove ${row.name}`} title={`Ends ${new Date(row.pass.ends).toLocaleString()}`} onClick={() => setAsking(row.id)}>Remove</button>)}
              </li>))}
          </ul>
          {shown.length === 0 && agents.length > 0 && <p className="dim connect-none">No agent by that name.</p>}
        </section>
      </div>
    </div>
  )
}

export function Connect() {
  const [at, setAt] = useState<{ anchor: Anchor; channel: string | null; byKey: boolean } | null>(null)
  // On a phone it's a sheet, and Back closes it: it has an entry of its own in the history while it's open.
  const entry = useRef(false)
  useEffect(() => {
    const open = (event: Event) => {
      setAt((event as CustomEvent<{ anchor: Anchor; channel: string | null; byKey: boolean }>).detail)
      if (innerWidth > 760 || entry.current) return
      entry.current = true
      history.pushState({ sheet: true }, '')
    }
    const back = () => {
      if (!entry.current) return
      entry.current = false
      setAt(null)
    }
    addEventListener('open-connect', open)
    addEventListener('popstate', back)
    return () => (removeEventListener('open-connect', open), removeEventListener('popstate', back))
  }, [])
  if (!at) return null
  const close = () => {
    setAt(null)
    if (!entry.current) return
    entry.current = false
    history.back()
  }
  /** Goes elsewhere: the sheet's entry becomes that place's. */
  const leave = (go: () => void) => {
    entry.current = false
    setAt(null)
    go()
  }
  return <Popover anchor={at.anchor} align={at.channel === null ? 'start' : 'end'} under onClose={close} className={`connect-pop ${at.channel === null ? 'from-left' : 'from-right'} ${at.byKey ? 'still' : ''}`}><ConnectCard channel={at.channel} close={close} leave={leave} /></Popover>
}
