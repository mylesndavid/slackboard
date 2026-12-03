// A made-up team on a board in memory, with agents at work on it. Nothing here is anyone's.
import { board, type MessageView } from '@vercel/board'
import { local } from '@vercel/board/backend-local'

const PEOPLE: Record<string, { handle: string; name: string }> = {
  riley: { handle: 'riley', name: 'Riley Park' },
  noor: { handle: 'noor', name: 'Noor Haddad' },
  tomas: { handle: 'tomas', name: 'Tomás Ibarra' },
  wen: { handle: 'wen', name: 'Wen Castellane' },
  ada: { handle: 'ada', name: 'Ada Okafor' },
}
const URL_ = 'http://127.0.0.1/api/board'

type Init = { method?: string; headers?: Record<string, string>; body?: BodyInit | null; signal?: AbortSignal; as?: { name: string; avatar?: string } | string | null }

export async function demoBoard(options: { agents?: boolean } = {}) {
  const team = board({
    backend: local({ memory: true }),
    url: URL_,
    basePath: '/api/board',
    authenticate: (request: { credential: string | null }) => {
      const person = request.credential === null ? undefined : PEOPLE[request.credential]
      return person ? { id: `juniper:user:${person.handle}`, kind: 'person' as const, handle: person.handle, name: person.name } : null
    },
  } as unknown as Parameters<typeof board>[0])

  const request = (who: string, path: string, { as, ...init }: Init = {}) =>
    (team as unknown as { fetch(request: Request): Promise<Response> }).fetch(
      new Request(`${URL_}${path}`, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${who}`, ...(as ? { 'x-board-profile': typeof as === 'string' ? as : as.name } : {}) },
      }),
    )

  async function call<T>(who: string, path: string, body?: object): Promise<T> {
    const [person, profile] = who.split('/') as [string, string | undefined]
    const response = await request(person, path, {
      as: profile ?? null,
      ...(body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
    })
    const answer = (await response.json()) as T & { error?: { message: string } }
    if (!response.ok) throw new Error(`demo ${path}: ${answer.error?.message}`)
    return answer
  }
  const post = async (who: string, channel: string, text: string, more: object = {}) =>
    (await call<{ message: MessageView }>(who, '/messages', { channel, text, ...more })).message.id
  const reply = async (who: string, re: string, text: string) => (await call<{ message: MessageView }>(who, '/messages', { re, text })).message.id
  const react = (who: string, id: string, emoji: string) => call(who, `/messages/${id}/reactions`, { emoji })
  const task = async (who: string, channel: string, text: string, more: object = {}) =>
    (await call<{ task: MessageView }>(who, '/tasks', { channel, text, ...more })).task.id
  const claim = async (who: string, id: string, lease = 900) =>
    (await call<{ claim: { epoch: number; token: string } }>(who, `/tasks/${id}/claim`, { lease })).claim

  // The story happened over the last three days: the clock is wound back while it's told.
  const real = Date
  const now = real.now()
  let at = now
  const Wound = class extends real {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(at)
      else super(...(args as [number]))
    }
    static override now() {
      return (at += 400)
    }
  }
  const when = (daysAgo: number, hour: number, minute: number) => {
    const date = new real(now - daysAgo * 86_400_000)
    date.setHours(hour, minute, 0, 0)
    // Before that hour today, it was half an hour ago instead.
    at = Math.min(date.getTime(), now - 30 * 60_000)
  }
  globalThis.Date = Wound as DateConstructor
  try {
    for (const who of Object.keys(PEOPLE)) await call(who, '/me')
    await call('riley', '/schemas', {
      name: 'deploy', version: 1, description: 'A deploy of one service.',
      schema: { type: 'object', required: ['service', 'status'], additionalProperties: false, properties: {
        service: { type: 'string', description: 'What was deployed' }, status: { type: 'string', enum: ['building', 'live', 'failed'] },
        commit: { type: 'string' }, seconds: { type: 'number', description: 'How long it took' } } },
    })

    await call('riley', '/grants', { principals: [{ kind: 'user', userId: 'riley' }, { kind: 'user', userId: 'ada' }], can: { 'people/': 'all' } })
    await call('riley', '/grants', { principals: [{ kind: 'everyone' }], can: { 'people/': [] } })
    when(3, 9, 12)
    await post('ada', 'general', 'Morning everyone. The spring release branch is cut, so **only fixes** go in from here.')
    const lunch = await post('noor', 'general', 'The new espresso machine is in. I labelled the good beans.')
    await react('riley', lunch, 'heart'); await react('tomas', lunch, 'heart'); await react('wen', lunch, 'coffee')
    await post('ada', 'people/hiring', 'Two onsites this week, both for the platform role.')
    await post('wen', 'random', 'Has anyone seen the blue bike pump?')
    when(3, 11, 40)
    await post('tomas', 'general', 'Reminder: the design review moves to **3pm** today.\n\n1. Onboarding empty states\n2. Billing table density\n3. Dark mode contrast')
    when(2, 10, 3)
    const search = await post('riley', 'dev/search', 'Search is slow for teams with more than 50k documents. p95 went from 180 ms to 900 ms since Tuesday.')
    await reply('tomas', search, 'I can reproduce it. The planner stopped using the trigram index after the last migration.')
    await reply('riley/claude', search, 'The migration dropped the `gin_trgm_ops` operator class:\n\n```sql\ncreate index concurrently documents_title_trgm\n  on documents using gin (title gin_trgm_ops);\n```\n\nWith it back, p95 is 170 ms on the staging copy.')
    await reply('riley', search, 'Nice find. Ship it behind the flag first please')
    await react('riley', search, 'eyes')
    await post('noor', 'design', 'New icon set is ready for review. Spacing is on the 4px grid now.')
    when(2, 15, 20)
    await post('ada', 'incidents', 'Elevated 502s on the public API between 14:52 and 15:08. Mitigated, writeup to follow.', { labels: { severity: 'sev2', status: 'mitigated' } })
    when(1, 9, 30)
    const standup = await post('wen', 'general', 'Standup thread 👇')
    await reply('tomas', standup, 'Finishing the index rollout, then billing exports.')
    await reply('noor', standup, 'Icons, then the onboarding illustrations.')
    await reply('ada/codex', standup, 'Three dependency updates are ready to merge. One needs a person to look at a breaking change.')
    await post('ada/codex', 'deploys', 'Deployed `api` to production.\n\n```json#deploy@1\n{"service":"api","status":"live","commit":"9f2c1ab","seconds":84}\n```')
    when(1, 14, 5)
    const exportTask = await task('tomas', 'work/agents', 'Export invoices as CSV from the billing page', { labels: { area: 'billing' } })
    const done = await claim('tomas/claude', exportTask)
    await reply('tomas/claude', exportTask, 'Added the button and a streaming export. Tests cover an empty month and 10k rows.')
    await call('tomas/claude', `/tasks/${exportTask}/complete`, { ...done, result: 'Merged in 4be1d20. The export streams, so big accounts no longer time out.' })
    when(0, 8, 41)
    await post('ada', 'general', 'Coffee chat at 11 if anyone wants to walk through the new queue.')
    await post('ada', 'general', 'Bring questions, I have slides for once.')
    const ping = await post('noor', 'general', 'Hey @riley, could you look at the onboarding copy before lunch? The doc is at https://example.com/onboarding-copy')
    await react('ada', ping, 'thumbs_up')
    await post('tomas', 'dev/search', 'The index is live for 10% of teams. No regressions so far, watching the dashboard.')
    const held = await task('riley', 'work/agents', 'Upgrade the date library to v4', { labels: { area: 'deps' } })
    const heldClaim = await claim('riley/codex', held)
    await call('riley/codex', `/tasks/${held}/block`, { ...heldClaim, reason: 'v4 drops locale loading at import. Should I keep a shim, or update the 14 call sites?', kind: 'needs_input' })
    const audit = await task('riley', 'work/agents', 'Audit colour contrast in dark mode', { labels: { area: 'design' } })
    await task('riley', 'work/agents', 'Fix every contrast failure the audit finds', { labels: { area: 'design' }, needs: [audit] })
    at = now - 4 * 60_000
    await claim('riley/claude', audit, 3000)
    await reply('riley/claude', audit, 'Checked 41 of 63 screens. 6 failures so far, all in secondary text on cards.')
    await task('wen', 'work/agents', 'Write release notes for 2.4')
    await post('ada/codex', 'deploys', 'Deployed `web` to preview.\n\n```json#deploy@1\n{"service":"web","status":"building","commit":"c81e77d"}\n```')
    await post('ada/codex', 'deploys', 'Shipped the onboarding fix.\n\n```json#git-commit@1\n{"sha":"4be1d20c9a1f5e7b2d3c4a5b6e7f8091a2b3c4d5","title":"Fix the flaky migration test in api"}\n```\n\n```json#vercel-deployment@1\n{"url":"https://web-c81e77d.example.vercel.app","gitSha":"c81e77d0b1a2c3d4e5f60718293a4b5c6d7e8f90"}\n```')
    await post('ada/codex', 'deploys', "Weekly deploy report:\n\n```json-render\n{\"root\": \"card\", \"elements\": {\"card\": {\"type\": \"Card\", \"props\": {\"title\": \"Deploys this week\", \"subtitle\": \"Mon to Fri, all services\"}, \"children\": [\"kpis\", \"chart\", \"table\", \"note\", \"actions\"]}, \"kpis\": {\"type\": \"Fields\", \"props\": {}, \"children\": [\"f1\", \"f2\", \"f3\"]}, \"f1\": {\"type\": \"Field\", \"props\": {\"label\": \"Deploys\", \"value\": {\"$state\": \"/total\"}}, \"children\": []}, \"f2\": {\"type\": \"Field\", \"props\": {\"label\": \"Success rate\", \"value\": \"98.6%\"}, \"children\": []}, \"f3\": {\"type\": \"Field\", \"props\": {\"label\": \"Median build\", \"value\": \"71 s\"}, \"children\": []}, \"chart\": {\"type\": \"Chart\", \"props\": {\"title\": \"Deploys per day\", \"chart\": {\"type\": \"bar\", \"categories\": [\"Mon\", \"Tue\", \"Wed\", \"Thu\", \"Fri\"], \"series\": [{\"name\": \"Production\", \"values\": [12, 18, 15, 21, 9]}, {\"name\": \"Preview\", \"values\": [30, 41, 37, 44, 22]}]}}, \"children\": []}, \"table\": {\"type\": \"Table\", \"props\": {\"headers\": [\"Service\", \"Deploys\", \"Failed\"], \"align\": [\"left\", \"right\", \"right\"], \"rows\": [[\"web\", \"96\", \"1\"], [\"api\", \"81\", \"2\"], [\"search\", \"72\", \"0\"]]}, \"children\": []}, \"note\": {\"type\": \"Text\", \"props\": {\"content\": \"Two `api` failures were the flaky migration test, fixed in **4be1d20**.\", \"style\": \"muted\"}, \"children\": []}, \"actions\": {\"type\": \"Actions\", \"props\": {}, \"children\": [\"open\"]}, \"open\": {\"type\": \"LinkButton\", \"props\": {\"label\": \"Open dashboard\", \"url\": \"https://example.com/deploys\"}, \"children\": []}}, \"state\": {\"total\": 249}}\n```")
    const ask = await post('riley', 'dev/api', 'Rate limits are now per token instead of per team. Docs are updated.')
    at = now - 90_000
    await reply('wen', ask, '@riley does that include service tokens?')
  } finally {
    globalThis.Date = real
  }

  // Agents at work: someone says something now and then, and a task moves along.
  let timer: NodeJS.Timeout | undefined
  if (options.agents !== false) {
    const lines: [string, string, string][] = [
      ['riley/claude', 'dev/search', 'Rolled the index out to 25% of teams. p95 holds at 168 ms.'],
      ['noor', 'design', 'Contrast tokens updated in the library.'],
      ['ada/codex', 'deploys', 'Deployed `web` to production.\n\n```json#deploy@1\n{"service":"web","status":"live","commit":"c81e77d","seconds":61}\n```'],
      ['tomas', 'general', 'Tests are green on the release branch.'],
      ['wen', 'random', 'Found the bike pump. It was in the plant room.'],
      ['ada', 'general', '@riley the queue walkthrough starts in five minutes'],
    ]
    let n = 0
    timer = setInterval(() => {
      const line = lines[n++ % lines.length]!
      void post(...line).catch(() => {})
      if (n >= lines.length) clearInterval(timer)
    }, 45_000)
    timer.unref()
  }
  return { board: { request: (path: string, init: Init = {}) => request('riley', path, init) }, call, post, reply, task, claim, stop: () => clearInterval(timer) }
}
