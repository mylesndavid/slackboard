import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { board } from '@vercel/board'
import type { Passes } from './passes.ts'
import type { Profile, Upstream } from './proxy.ts'

type Requester = { request(path: string, init: object): Promise<Response> }

/** The board the environment finds, as `vb` does: BOARD_URL and BOARD_TOKEN, a local one, or your Vercel team's. */
export function environmentBoard(name: string): Upstream {
  const team = board() as unknown as Requester
  return { name, request: (path, init) => team.request(path, init) }
}

/** A handle in this process, such as the demo's. */
export function handleBoard(name: string, handle: unknown, passes?: Passes): Upstream {
  const team = handle as Requester
  return { name, request: (path, init) => team.request(path, init), ...(passes ? { passes } : {}) }
}

/** The token `vb serve` left for a board on this machine. */
function localToken(url: string): string | undefined {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) return undefined
  try {
    const file = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'board', 'local', `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.json`)
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { url?: string; token?: string }
    return saved.url === url ? saved.token : undefined
  } catch {
    return undefined
  }
}

const header = (profile: Profile) =>
  profile === null ? {} : { 'x-board-profile': profile.avatar ? `${profile.name};avatar="${profile.avatar.replace(/[\\"]/g, '\\$&')}"` : profile.name }

/** One more board, by URL. Its token is `env`'s value, read per request, or the one `vb serve` left. */
export function urlBoard(name: string, at: string, env: string): Upstream {
  const url = at.replace(/\/+$/, '')
  return {
    name,
    request(path, { as, ...init }) {
      const token = process.env[env] ?? localToken(url)
      return fetch(`${url}${path}`, {
        ...init,
        redirect: 'error',
        headers: { ...init.headers, ...header(as), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      } as RequestInit)
    },
  }
}
