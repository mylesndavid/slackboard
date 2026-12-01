// Passes: a way in to a board this server keeps, for one agent, in one channel, until a date. A pass
// is told once, when it's made: what's kept is its hash, in memory, so a restart ends every one.
import { createHash, randomBytes } from 'node:crypto'

export const CHANNEL = /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/
export const NAME = /^[A-Za-z][A-Za-z0-9-]{0,31}$/
export const DAYS = [1, 7, 30]
const DAY = 86_400_000
/** How long after a wait is answered its agent still counts as listening: it asks again. */
const AGAIN = 8_000
const MOST = 500

export type Pass = { id: string; name: string; channel: string; ends: number; made: number; seen: number | null; open: Set<AbortController>; waits: number; heard: number; tags: boolean; timer: NodeJS.Timeout }
export type PassView = { id: string; name: string; channel: string; ends: string; seen: string | null; listening: boolean; tags: boolean }

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

export class Passes {
  #byHash = new Map<string, Pass>()
  #now: () => number
  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  /** A new pass and its token, or why not. `instead` is one made a moment ago and never used: it ends. */
  make(input: { name?: unknown; channel?: unknown; days?: unknown; instead?: unknown }): { pass: PassView; token: string } | { problem: string } {
    const { name, channel, days } = input
    if (typeof name !== 'string' || !NAME.test(name)) return { problem: 'A name starts with a letter and uses up to 32 letters, numbers, and hyphens.' }
    if (typeof channel !== 'string' || channel.length > 500 || !CHANNEL.test(channel)) return { problem: 'Pick a channel.' }
    if (typeof days !== 'number' || !DAYS.includes(days)) return { problem: 'Pick when it ends.' }
    const before = typeof input.instead === 'string' ? this.get(input.instead) : undefined
    if (before && before.seen === null) this.remove(before.id)
    // One by this name that nobody joined with gives way: its token can't be told again.
    const unused = [...this.#byHash.values()].find((one) => one.name.toLowerCase() === name.toLowerCase() && one.channel === channel && one.seen === null)
    if (unused) this.remove(unused.id)
    if (this.list().some((one) => one.name.toLowerCase() === name.toLowerCase())) return { problem: `${name} has a pass already. Remove it, or pick another name.` }
    if (this.#byHash.size >= MOST) return { problem: 'Too many passes. Remove some first.' }
    const token = `tack_${randomBytes(32).toString('base64url')}`
    const id = randomBytes(9).toString('base64url')
    const ends = this.#now() + days * DAY
    // A timer waits 24 days at most: a longer pass looks again when it fires.
    const look = (): NodeJS.Timeout => {
      const timer = setTimeout(() => {
        const pass = this.get(id)
        if (pass && this.#now() < pass.ends) pass.timer = look()
        else this.remove(id)
      }, Math.max(0, Math.min(ends - this.#now(), 20 * DAY)))
      timer.unref()
      return timer
    }
    const pass: Pass = { id, name, channel, ends, made: this.#now(), seen: null, open: new Set(), waits: 0, heard: 0, tags: false, timer: look() }
    this.#byHash.set(hash(token), pass)
    return { pass: this.#view(pass), token }
  }

  find(token: string): Pass | undefined {
    const pass = this.#byHash.get(hash(token))
    if (!pass) return undefined
    if (this.#now() < pass.ends) return pass
    this.remove(pass.id)
    return undefined
  }

  get = (id: string) => [...this.#byHash.values()].find((one) => one.id === id)

  /** Ends a pass: what it has open is cut, and its token opens nothing. */
  remove(id: string): boolean {
    for (const [key, pass] of this.#byHash) {
      if (pass.id !== id) continue
      this.#byHash.delete(key)
      clearTimeout(pass.timer)
      for (const request of pass.open) request.abort()
      return true
    }
    return false
  }

  /** A request of its agent's, from now until `done`: one that waits for messages is listening. */
  using(pass: Pass, request: AbortController, waits: { tags: boolean } | null): () => void {
    pass.seen = this.#now()
    pass.open.add(request)
    if (waits) {
      pass.waits++
      pass.tags = waits.tags
    }
    return () => {
      pass.open.delete(request)
      if (!waits) return
      pass.waits--
      pass.heard = this.#now()
    }
  }

  #view = (pass: Pass): PassView => ({
    id: pass.id, name: pass.name, channel: pass.channel, ends: new Date(pass.ends).toISOString(), seen: pass.seen === null ? null : new Date(pass.seen).toISOString(),
    listening: pass.waits > 0 || this.#now() - pass.heard < AGAIN, tags: pass.tags,
  })
  list(): PassView[] {
    for (const pass of this.#byHash.values()) if (this.#now() >= pass.ends) this.remove(pass.id)
    return [...this.#byHash.values()].sort((a, b) => b.made - a.made).map(this.#view)
  }
}

/** What a pass never reaches, whatever its person may: as Board's own sandbox policy withholds them. */
const WITHHELD = /^\/(grants|watchers|wake|webhooks|sync|inbox|sources)(\/|$)/i
export const withheld = (path: string) => WITHHELD.test(path) || /%2f|%5c|%2e/i.test(path)
export const canOf = (pass: Pick<Pass, 'channel'>) => `${pass.channel}=read,post,react,label`
