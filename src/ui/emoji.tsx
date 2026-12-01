import { useEffect, useMemo, useRef, useState } from 'react'
import { Car, Clock, Coffee, Flag, Hash, Leaf, Lightbulb, Search, Smile, Trophy, Users } from 'lucide-react'
import { usePrefs } from '../data/prefs.ts'
import { EMOJI, findEmoji, type Emoji } from './words.ts'
import { useClose } from './bits.tsx'

const GROUPS: [string, typeof Smile][] = [
  ['Smileys & Emotion', Smile], ['People & Body', Users], ['Animals & Nature', Leaf], ['Food & Drink', Coffee], ['Activities', Trophy],
  ['Travel & Places', Car], ['Objects', Lightbulb], ['Symbols', Hash], ['Flags', Flag],
]
const BY_NAME = new Map(EMOJI.map((one) => [one.name, one]))

export function EmojiPicker({ pick, keep = false }: { pick: (emoji: Emoji) => void; keep?: boolean }) {
  const close = useClose()
  const prefs = usePrefs()
  const [typed, setTyped] = useState('')
  const [over, setOver] = useState<Emoji | null>(null)
  const [group, setGroup] = useState('recent')
  const [ready, setReady] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  // The grid is two thousand buttons: the picker shows first, and they follow.
  useEffect(() => { const id = setTimeout(() => setReady(true), 0); return () => clearTimeout(id) }, [])
  const found = useMemo(() => (typed ? findEmoji(typed) : null), [typed])
  const recent = prefs.recentEmoji.flatMap((name) => BY_NAME.get(name) ?? []).slice(0, 18)
  const choose = (emoji: Emoji) => {
    pick(emoji)
    if (!keep) close()
  }
  const grid = (all: Emoji[]) => (
    <div className="emoji-grid">
      {all.map((one) => <button key={one.name} aria-label={`:${one.name}:`} onMouseEnter={() => setOver(one)} onFocus={() => setOver(one)} onClick={() => choose(one)}>{one.char}</button>)}
    </div>
  )
  const jump = (name: string) => {
    setTyped('')
    setGroup(name)
    requestAnimationFrame(() => list.current?.querySelector(`[data-group="${name}"]`)?.scrollIntoView({ block: 'start' }))
  }
  return (
    <div className="emoji-picker" role="dialog" aria-label="Emoji">
      <div className="emoji-tabs">
        <button className={group === 'recent' ? 'on' : ''} aria-label="Recent" onClick={() => jump('recent')}><Clock size={18} /></button>
        {GROUPS.map(([name, Icon]) => <button key={name} aria-label={name} className={group === name ? 'on' : ''} onClick={() => jump(name)}><Icon size={18} /></button>)}
      </div>
      <label className="emoji-search"><Search size={16} /><input autoFocus aria-label="Search emoji" placeholder="Search all emoji" value={typed} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Enter' && found?.[0]) choose(found[0])
        if (event.key === 'ArrowDown') list.current?.querySelector('button')?.focus()
      }} /></label>
      <div className="emoji-list" ref={list} onKeyDown={(event) => {
        const all = [...event.currentTarget.querySelectorAll('button')]
        const to = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 9, ArrowUp: -9 }[event.key]
        if (!to) return
        event.preventDefault()
        all[all.indexOf(document.activeElement as HTMLButtonElement) + to]?.focus()
      }}>
        {found ? <><h4>Search results</h4>{found.length ? grid(found) : <p className="emoji-none">No emoji by that name</p>}</> : (
          <>
            <h4 data-group="recent">Frequently used</h4>{grid(recent)}
            {ready && GROUPS.map(([name]) => <div key={name}><h4 data-group={name}>{name}</h4>{grid(EMOJI.filter((one) => one.group === name))}</div>)}
          </>
        )}
      </div>
      <div className="emoji-foot">{over ? <><span className="emoji-big">{over.char}</span><span>:{over.name}:</span></> : <span className="dim">Pick an emoji</span>}</div>
    </div>
  )
}
