import type { MessageView } from '@vercel/board'
import { gemoji, nameToEmoji, type Gemoji } from 'gemoji'
import { canonicalEmoji, displayEmoji, normalizeEmoji } from '../vendor/emoji.ts'
import { getPrefs } from '../data/prefs.ts'

const two = (n: number) => String(n).padStart(2, '0')
export function clock(iso: string | Date, meridiem = true): string {
  const date = new Date(iso)
  if (getPrefs().clock24) return `${two(date.getHours())}:${two(date.getMinutes())}`
  return `${date.getHours() % 12 || 12}:${two(date.getMinutes())}${meridiem ? (date.getHours() < 12 ? ' AM' : ' PM') : ''}`
}
export const dayKey = (iso: string) => new Date(iso).toDateString()
const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
export function day(iso: string, now = new Date()): string {
  const date = new Date(iso)
  if (date.toDateString() === now.toDateString()) return 'Today'
  const before = new Date(now)
  before.setDate(now.getDate() - 1)
  if (date.toDateString() === before.toDateString()) return 'Yesterday'
  const month = date.toLocaleDateString('en-US', { month: 'long' })
  return `${date.toLocaleDateString('en-US', { weekday: 'long' })}, ${month} ${ordinal(date.getDate())}${date.getFullYear() === now.getFullYear() ? '' : `, ${date.getFullYear()}`}`
}
export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000)
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (s < 60) return 'just now'
  if (s < 3600) return say(Math.floor(s / 60), 'minute')
  if (s < 86400) return say(Math.floor(s / 3600), 'hour')
  if (s < 86400 * 30) return say(Math.floor(s / 86400), 'day')
  return new Date(iso).toLocaleDateString()
}
export const shortWhen = (iso: string) => (dayKey(iso) === new Date().toDateString() ? clock(iso) : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))
export const left = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${two(Math.floor((s % 3600) / 60))}m` : `${Math.floor(s / 60)}:${two(s % 60)}`
}
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

// --- emoji: the board's own names where it has them, and everyone's for the rest --------------

export type Emoji = { name: string; char: string; group: string; words: string }
const nameFor = (entry: Gemoji) => {
  try {
    return normalizeEmoji(entry.emoji)
  } catch {
    return entry.names[0]!
  }
}
const seen = new Set<string>()
export const EMOJI: Emoji[] = gemoji.flatMap((entry) => {
  const name = nameFor(entry)
  if (seen.has(name)) return []
  seen.add(name)
  return [{ name, char: entry.emoji, group: entry.category, words: [name, ...entry.names, ...entry.tags, entry.description].join(' ').toLowerCase().replaceAll('_', ' ') }]
})
export function emojiChar(name: string): string | null {
  const shown = displayEmoji(canonicalEmoji(name))
  return shown.startsWith(':') ? (nameToEmoji[name] ?? null) : shown
}
export function findEmoji(typed: string, limit = 200): Emoji[] {
  const wanted = typed.toLowerCase().replaceAll('_', ' ').trim()
  if (!wanted) return EMOJI.slice(0, limit)
  const score = (one: Emoji) => (one.name.replaceAll('_', ' ').startsWith(wanted) ? 0 : one.words.includes(` ${wanted}`) || one.words.startsWith(wanted) ? 1 : 2)
  return EMOJI.filter((one) => one.words.includes(wanted)).sort((a, b) => score(a) - score(b)).slice(0, limit)
}

export const handleOf = (message: MessageView) => message.author?.handle ?? message.by.actor
export const plain = (text: string, names: Record<string, string> = {}) =>
  text.replace(/```[a-z]*#[^\n]*\n[\s\S]*?```/g, '').replace(/```[^\n]*\n?|`|\*\*|__|~~/g, '').replace(/@\[([^\]\s]+)\]/g, (_, id: string) => `@${names[id] ?? id}`).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim()
