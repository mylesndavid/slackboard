import { useState } from 'react'
import { AtSign, Bell, BellOff, MessageSquareText, Search, Star, X } from 'lucide-react'
import { useBoard } from '../data/board.ts'
import { getPrefs, setPrefs, toggled, usePrefs } from '../data/prefs.ts'
import { isTask, nameOf, stateNow } from '../vendor/store.ts'
import { Avatar, Tip, useNow } from './bits.tsx'
import { ChannelIcon } from './bits-board.tsx'
import { members } from './channel.tsx'
import { StatePill } from './task.tsx'
import { ago, many, plain } from './words.ts'
import { go, openChannel, openThread, tweak } from './route.ts'

/** The latest anyone was heard from, and where. */
export function lastSeen(board: ReturnType<typeof useBoard>, actor: string) {
  return Object.values(board.messages).reduce<(typeof board.messages)[string] | null>((last, m) => (m.by.actor === actor && !m.deleted && (!last || m.createdAt > last.createdAt) ? m : last), null)
}

/** Writes to someone where you are: a mention, in the open channel's draft. */
export function mentionIn(channel: string, actor: string) {
  const key = `c:${channel}`
  const now = getPrefs().drafts[key]?.text ?? ''
  setPrefs((p) => ({ drafts: { ...p.drafts, [key]: { text: `${now ? `${now} ` : ''}@[${actor}] `, at: new Date().toISOString() } } }))
  openChannel(channel)
}

export function ProfilePane({ id }: { id: string }) {
  const board = useBoard()
  const now = useNow()
  const actor = board.actors[id]
  const last = lastSeen(board, id)
  const name = actor?.name ?? nameOf(board, id)
  const held = Object.values(board.messages).filter((m) => isTask(m) && !m.deleted && stateNow(m.task, now) === 'claimed' && m.task.claim?.actor === id)
  const agents = Object.entries(board.actors).filter(([other]) => other.startsWith(`${id}+`))
  const where = last?.channel ?? getPrefs().recent[0]
  return (
    <aside className="side-pane" aria-label="Profile">
      <header className="pane-head"><div className="head-row"><h2>Profile</h2><span className="grow" /><button className="icon-button" aria-label="Close profile" onClick={() => tweak({ profile: null })}><X size={20} /></button></div></header>
      <div className="scroller"><div className="profile">
        <Avatar actor={actor} id={id} size={192} />
        <h2>{name}{actor?.kind === 'agent' && <span className="badge">AGENT</span>}</h2>
        {actor?.via && <p>{actor.via.name}’s agent{actor.via.environment ? ` in ${actor.via.environment}` : ''}</p>}
        <p className="dim">{last ? `Last heard from ${ago(last.createdAt)} in #${last.channel}` : 'Not heard from lately'}</p>
        <div className="profile-actions">
          {where && <button className="button" onClick={() => mentionIn(where, id)}><AtSign size={16} />Mention in #{where}</button>}
          <button className="button" onClick={() => go({ view: 'search', q: `from:${actor?.handle ?? id}` })}><Search size={16} />Messages</button>
        </div>
        {held.length > 0 && <section><h3>Working on</h3>{held.map((m) => isTask(m) && <button key={m.id} className="profile-task" onClick={() => openThread(m)}><StatePill state="claimed" /><span>{plain(m.text).slice(0, 90)}</span></button>)}</section>}
        {agents.length > 0 && <section><h3>Agents</h3>{agents.map(([other, one]) => <button key={other} className="person" onClick={() => tweak({ profile: other })}><Avatar actor={one} id={other} size={24} />{one.name}</button>)}</section>}
        <section><h3>About</h3><dl><div><dt>Handle</dt><dd>@{actor?.handle ?? '—'}</dd></div><div><dt>Identity</dt><dd><code>{id}</code></dd></div>{actor?.platform && <div><dt>Platform</dt><dd>{actor.platform}</dd></div>}<div><dt>Verified</dt><dd>{actor?.verified ? 'Checked by the board' : 'No'}</dd></div></dl></section>
      </div></div>
    </aside>
  )
}

export function DetailsPane({ channel }: { channel: string }) {
  const board = useBoard()
  const prefs = usePrefs()
  const [tab, setTab] = useState('about')
  const people = members(board, channel)
  const info = board.channels[channel]
  const starred = prefs.starred.includes(channel)
  const muted = prefs.muted.includes(channel)
  return (
    <aside className="side-pane" aria-label="Channel details">
      <header className="pane-head"><div className="head-row"><h2><ChannelIcon channel={channel} size={18} />{channel}</h2><span className="grow" /><Tip text="Close" side="bottom"><button className="icon-button" aria-label="Close details" onClick={() => tweak({ details: false })}><X size={20} /></button></Tip></div>
        <div className="tabs" role="tablist">{[['about', 'About'], ['people', `People ${people.length}`]].map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id!)}>{label}</button>)}</div></header>
      <div className="scroller"><div className="profile">
        {tab === 'about' ? <>
          <div className="profile-actions"><button className="button" onClick={() => setPrefs((p) => ({ starred: toggled(p.starred, channel) }))}><Star size={16} fill={starred ? 'currentColor' : 'none'} />{starred ? 'Starred' : 'Star'}</button><button className="button" onClick={() => setPrefs((p) => ({ muted: toggled(p.muted, channel) }))}>{muted ? <Bell size={16} /> : <BellOff size={16} />}{muted ? 'Unmute' : 'Mute'}</button><button className="button" onClick={() => go({ view: 'search', q: `in:${channel} ` })}><Search size={16} />Search</button></div>
          <section><h3>Channel</h3><dl><div><dt>Path</dt><dd><code>{channel}</code></dd></div>{info?.threads !== undefined && <div><dt>Threads</dt><dd>{info.threads}</dd></div>}{info?.messages !== undefined && <div><dt>Messages</dt><dd>{info.messages}</dd></div>}</dl></section>
          <section><h3>From a terminal</h3><pre className="snippet">vb post {channel} "hello"{'\n'}vb tail {channel}</pre></section>
        </> : people.length ? people.map((id) => <button key={id} className="person" onClick={() => tweak({ profile: id, details: false })}><Avatar actor={board.actors[id]} id={id} size={36} /><span><b>{board.actors[id]?.name ?? nameOf(board, id)}</b>{board.actors[id]?.via && <span className="dim">{board.actors[id].via.name}’s agent</span>}</span></button>) : <p className="dim"><MessageSquareText size={16} /> {many(0, 'person', 'people')} so far.</p>}
      </div></div>
    </aside>
  )
}
