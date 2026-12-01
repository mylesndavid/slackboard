import { useSyncExternalStore } from 'react'

export type View = 'c' | 'threads' | 'activity' | 'later' | 'drafts' | 'agents' | 'search' | 'tasks' | 'files' | 'unreads' | 'browse' | 'home'
export type Route = { view: View; channel: string | null; thread: string | null; message: string | null; tab: string; profile: string | null; q: string; details: boolean }

export function parseRoute(hash: string): Route {
  const [path = '', search = ''] = hash.replace(/^#\/?/, '').split('?')
  const params = new URLSearchParams(search)
  const [view = '', ...rest] = path.split('/')
  const channel = rest.length ? rest.map(decodeURIComponent).join('/') : null
  const known = ['c', 'threads', 'activity', 'later', 'drafts', 'agents', 'search', 'tasks', 'files', 'unreads', 'browse']
  return {
    view: known.includes(view) ? (view as View) : 'home',
    channel: channel || null,
    thread: params.get('t'), message: params.get('m'), tab: params.get('tab') ?? 'messages', profile: params.get('p'), q: params.get('q') ?? '', details: params.get('d') === '1',
  }
}

export function formatRoute(route: Partial<Route> & { view: View }): string {
  const params = new URLSearchParams()
  if (route.thread) params.set('t', route.thread)
  if (route.message) params.set('m', route.message)
  if (route.tab && route.tab !== 'messages') params.set('tab', route.tab)
  if (route.profile) params.set('p', route.profile)
  if (route.q) params.set('q', route.q)
  if (route.details) params.set('d', '1')
  const query = params.toString()
  return `#/${route.view}${route.channel ? `/${route.channel.split('/').map(encodeURIComponent).join('/')}` : ''}${query ? `?${query}` : ''}`
}

let current = location.hash
let route = parseRoute(current)
export const getRoute = () => {
  if (location.hash !== current) route = parseRoute((current = location.hash))
  return route
}
export const useRoute = () => useSyncExternalStore((listener) => (addEventListener('hashchange', listener), () => removeEventListener('hashchange', listener)), getRoute)
/** Goes somewhere; what isn't named starts fresh. */
export const go = (to: Partial<Route> & { view: View }) => void (location.hash = formatRoute(to))
/** Changes a part of where you are. */
export const tweak = (part: Partial<Route>, replace = false) => {
  const next = formatRoute({ ...getRoute(), ...part })
  if (replace) {
    history.replaceState(null, '', next)
    dispatchEvent(new HashChangeEvent('hashchange'))
  } else location.hash = next
}
export const openChannel = (channel: string, more: Partial<Route> = {}) => go({ view: 'c', channel, ...more })
export const openThread = (message: { id: string; re: string | null; channel: string }) => {
  const now = getRoute()
  const thread = message.re ?? message.id
  if ((now.view === 'c' || ['activity', 'later', 'agents'].includes(now.view)) && now.channel !== message.channel) openChannel(message.channel, { thread })
  else tweak({ thread, profile: null, details: false, message: null })
}
/** Shows a message where it is. */
export const openMessage = (message: { id: string; re: string | null; channel: string }) =>
  openChannel(message.channel, message.re ? { thread: message.re, message: message.id } : { message: message.id })
