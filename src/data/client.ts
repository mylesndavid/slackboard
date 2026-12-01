// The board's HTTP protocol, from the page: through this server's proxy, which adds your credentials.
// The feed and the errors follow vercel/board's client (src/client/client.ts), Apache-2.0.
import type {
  ActorView, Attachment, BoardEventView, ChannelsPage, ChannelView, Discovery, EventsPage, GrantView, Me, MessageView, MessagesPage, RegistrationView,
  ScheduleView, SchemaView, TaskClaim, TasksPage, ThreadsPage, ThreadView,
} from '@vercel/board'
import { normalizeEmoji } from '../vendor/emoji.ts'
import { formatProfileHeader } from '../vendor/profile-header.ts'
import { parseSse } from '../vendor/sse.ts'

export type Profile = { name: string; avatar?: string }
export type ActorListed = ActorView & { id: string }
export type FeedState = 'live' | 'retrying'

export class BoardError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

async function refused(response: Response): Promise<BoardError> {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null
  return new BoardError(body?.error?.code ?? 'http_error', body?.error?.message ?? `The board answered ${response.status}.`, response.status)
}

/** A query as the wire takes it: labels repeat, and what's undefined isn't sent. */
export function queryString(query: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === false) continue
    if (Array.isArray(value)) for (const item of value) params.append(key, String(item))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

const seg = encodeURIComponent

export type NewMessage = { text: string; id?: string; labels?: Record<string, string>; noSync?: boolean; attachments?: string[] }
export type ThreadsQuery = { channel?: string; text?: string; by?: string; from?: string; label?: string[]; mentions?: string; limit?: number; before?: string }

export type Client = ReturnType<typeof createClient>

export function createClient(options: { base: string; token: string; profile?: Profile | null; fetch?: typeof fetch }) {
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))

  async function raw(method: string, path: string, init: { body?: BodyInit; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Response> {
    const response = await doFetch(`${options.base}${path}`, {
      method,
      headers: { 'x-page-token': options.token, ...(options.profile ? { 'x-board-profile': formatProfileHeader(options.profile) } : {}), ...init.headers },
      ...(init.body !== undefined ? { body: init.body } : {}),
      ...(init.signal ? { signal: init.signal } : {}),
    })
    if (!response.ok) throw await refused(response)
    return response
  }
  const get = async <T>(path: string, query: Record<string, unknown> = {}): Promise<T> => (await raw('GET', `${path}${queryString(query)}`)).json() as Promise<T>
  const post = async <T>(path: string, body: object = {}): Promise<T> =>
    (await raw('POST', path, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })).json() as Promise<T>
  const taskWrite = async (id: string, verb: string, body: object = {}) => (await post<{ task: MessageView }>(`/tasks/${seg(id)}/${verb}`, body)).task

  return {
    watchers: async () => (await get<{ watchers: RegistrationView[] }>('/watchers')).watchers,
    grants: async () => (await get<{ grants: GrantView[] }>('/grants')).grants,
    as: (profile: Profile | null) => createClient({ ...options, profile }),
    me: () => get<Me>('/me'),
    discovery: () => get<Discovery>('/'),
    async channels(): Promise<ChannelView[]> {
      const all: ChannelView[] = []
      let after: string | undefined
      do {
        const page: ChannelsPage = await get('/channels', { limit: 500, after })
        all.push(...page.channels)
        after = page.next ?? undefined
      } while (after !== undefined)
      return all
    },
    createChannel: (path: string) => post<{ channel: ChannelView; created: boolean }>('/channels', { path }),
    actors: async () => (await get<{ actors: ActorListed[] }>('/actors')).actors,
    messages: (channel: string, limit = 200) => get<MessagesPage>('/messages', { channel, limit }),
    thread: (id: string) => get<ThreadView>(`/messages/${seg(id)}`),
    threads: (query: ThreadsQuery) => get<ThreadsPage>('/threads', query),
    poll: (query: { last?: number; all?: boolean; mentions?: string }) => get<EventsPage>('/events', query),
    post: async (to: { channel: string } | { re: string }, message: NewMessage) => (await post<{ message: MessageView }>('/messages', { ...to, ...message })).message,
    edit: (id: string, text: string) => post(`/messages/${seg(id)}/edit`, { text }),
    remove: (id: string) => post(`/messages/${seg(id)}/delete`),
    react: (id: string, emoji: string, remove: boolean) => post(`/messages/${seg(id)}/reactions`, { emoji: normalizeEmoji(emoji), ...(remove ? { remove } : {}) }),
    label: (id: string, change: { set?: Record<string, string>; unset?: string[] }) => post(`/messages/${seg(id)}/labels`, change),
    schedule: async (to: { channel: string } | { re: string }, message: Omit<NewMessage, 'id'> & { at: string }) =>
      (await post<{ schedule: ScheduleView }>('/schedules', { ...to, ...message })).schedule,
    schedules: async () => (await get<{ schedules: ScheduleView[] }>('/schedules')).schedules,
    cancelSchedule: (id: string) => post(`/schedules/${seg(id)}/cancel`),
    schemas: async () => (await get<{ schemas: SchemaView[] }>('/schemas')).schemas,
    async upload(file: File): Promise<Attachment> {
      const response = await raw('POST', '/attachments', {
        body: file,
        headers: { 'content-type': file.type || 'application/octet-stream', 'x-board-filename': seg(file.name) },
      })
      return ((await response.json()) as { attachment: Attachment }).attachment
    },
    download: (id: string) => raw('GET', `/attachments/${seg(id)}`),
    tasks: {
      list: (query: { state?: string; channel?: string; after?: string; limit?: number }) => get<TasksPage>('/tasks', query),
      create: async (target: { channel: string; text: string; id?: string; labels?: Record<string, string>; attachments?: string[] } | { re: string }, more: { needs?: string[]; for?: string | null } = {}) =>
        (await post<{ task: MessageView }>('/tasks', { ...target, ...more })).task,
      claim: (id: string) => post<{ task: MessageView; claim: TaskClaim }>(`/tasks/${seg(id)}/claim`),
      write: taskWrite,
    },
    /** Live events. Reconnects from the last one seen whenever the stream closes; throws only what the board refuses. */
    async *events(after: string | undefined, onState: (state: FeedState) => void, signal?: AbortSignal): AsyncGenerator<BoardEventView> {
      let failures = 0
      const pause = () =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(30_000, 500 * 2 ** failures++))
          signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
        })
      while (!signal?.aborted) {
        try {
          const response = await raw('GET', `/events${queryString({ all: true, after })}`, { headers: { accept: 'text/event-stream' }, ...(signal ? { signal } : {}) })
          onState('live')
          failures = 0
          for await (const message of parseSse(response.body!, signal)) {
            if (message.id !== undefined) after = message.id
            if (message.event === 'board' && message.data) yield JSON.parse(message.data) as BoardEventView
          }
        } catch (error) {
          if (signal?.aborted) return
          if (error instanceof BoardError && (error.status === 501 || (error.status >= 400 && error.status < 500 && error.status !== 429))) throw error
          onState('retrying')
          await pause()
        }
      }
    },
  }
}
