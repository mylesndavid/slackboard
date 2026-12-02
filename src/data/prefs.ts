// What's yours and not the board's: what you've read, drafts, saved messages, sections, and how it
// looks. It stays in this browser, under the board's address and who you are on it.
import { useSyncExternalStore } from 'react'

export type Section = { id: string; name: string; channels: string[]; collapsed?: boolean }
export type Saved = { id: string; at: string; done?: boolean; remind?: string }
export type Draft = { text: string; at: string }

export type Prefs = {
  theme: 'light' | 'dark' | 'system'
  palette: string
  density: 'clean' | 'compact'
  sidebar: number
  pane: number
  sidebarHidden: boolean
  /** The width of the list beside Activity, Agents and Later. */
  list: number
  /** The sidebar shows only channels with something new. */
  unreadOnly: boolean
  toolbar: boolean
  clock24: boolean
  notify: boolean
  /** Notifications are paused until then. */
  quietUntil: string
  /** The time through which each channel is read. */
  read: Record<string, string>
  /** Threads you follow or don't, when you said so, and through when each is read. */
  follow: Record<string, boolean>
  threadRead: Record<string, string>
  activityRead: string
  /** When you first opened this board: nothing before it is unread. */
  since: string
  starred: string[]
  muted: string[]
  /** Channels you hid from the sidebar. */
  left: string[]
  order: string[]
  sections: Section[]
  collapsed: string[]
  saved: Saved[]
  drafts: Record<string, Draft>
  recentEmoji: string[]
  recent: string[]
  searches: string[]
}

export const defaults = (now = new Date().toISOString()): Prefs => ({
  theme: 'system', palette: 'plum', density: 'clean', sidebar: 288, list: 400, unreadOnly: false, pane: 420, sidebarHidden: false, toolbar: true, clock24: false, notify: false, quietUntil: '',
  read: {}, follow: {}, threadRead: {}, activityRead: now, since: now, starred: [], muted: [], left: [], order: [], sections: [], collapsed: [], saved: [], drafts: {},
  recentEmoji: ['check', 'eyes', 'raised_hands'], recent: [], searches: [],
})

let key = 'slackboard'
let prefs = defaults()
const listeners = new Set<() => void>()

const read = (text: string | null): Prefs => {
  try {
    const stored = JSON.parse(text ?? 'null') as Partial<Prefs> | null
    return stored && typeof stored === 'object' ? { ...defaults(), ...stored } : defaults()
  } catch {
    return defaults()
  }
}

/** Opens the prefs of one board and one actor, and keeps every tab on them the same. */
export function openPrefs(name: string) {
  key = `slackboard:${name}`
  const stored = localStorage.getItem(key)
  prefs = read(stored)
  if (stored === null) save()
  for (const listener of listeners) listener()
}

addEventListener('storage', (event) => {
  if (event.key !== key) return
  prefs = read(event.newValue)
  for (const listener of listeners) listener()
})

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(prefs))
  } catch {}
}

export const getPrefs = () => prefs
export function setPrefs(change: Partial<Prefs> | ((now: Prefs) => Partial<Prefs>)) {
  prefs = { ...prefs, ...(typeof change === 'function' ? change(prefs) : change) }
  save()
  for (const listener of listeners) listener()
}
export function usePrefs(): Prefs {
  return useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), () => prefs)
}
/** One thing of your prefs: what uses it draws again only when that changes. */
export function usePref<T>(pick: (prefs: Prefs) => T): T {
  return useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), () => pick(prefs))
}
export const toggled = (list: string[], item: string) => (list.includes(item) ? list.filter((one) => one !== item) : [...list, item])
