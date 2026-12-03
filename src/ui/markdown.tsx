import { copy } from '../data/safe.ts'
import { memo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import type { BlockView } from '@vercel/board'
import { Check, Copy, GitCommitHorizontal, Triangle } from 'lucide-react'
import { isSpec, JsonRender } from './jsonrender.tsx'
import { useBoard } from '../data/board.ts'
import { bodyParts, blockFields, schemaOf } from '../vendor/store.ts'
import { replaceMentions } from '../vendor/mentions.ts'
import { emojiChar } from './words.ts'
import { openChannel, tweak } from './route.ts'

const PLUGINS = [remarkGfm, remarkBreaks]

type Hast = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Hast[] }
const EMOJI_RUN = /((?:\p{Regional_Indicator}{2}|\p{Emoji_Presentation}\p{Emoji_Modifier}?|\p{Extended_Pictographic}\uFE0F)(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)/u
/** Emoji in words stand a little larger than the words, outside code. */
const largeEmoji = () => (tree: Hast) => {
  const walk = (node: Hast) => {
    if (!node.children || node.tagName === 'code' || node.tagName === 'pre') return
    node.children = node.children.flatMap((child): Hast[] => {
      if (child.type !== 'text' || !EMOJI_RUN.test(child.value!)) return walk(child), [child]
      return child.value!.split(EMOJI_RUN).flatMap((part, i): Hast[] => (part === '' ? [] : i % 2 ? [{ type: 'element', tagName: 'span', properties: { className: ['big'] }, children: [{ type: 'text', value: part }] }] : [{ type: 'text', value: part }]))
    })
  }
  walk(tree)
}
const REHYPE = [largeEmoji] as never
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/

/** Mentions, channels and emoji as links the page draws, outside code. */
export function linked(text: string, names: Record<string, string>, channels: (path: string) => boolean): string {
  const mentioned = replaceMentions(text, (token) =>
    token.kind === 'actor' ? `[@${(names[token.actor] ?? token.actor.slice(token.actor.lastIndexOf(':') + 1)).replace(/[[\]\\]/g, '\\$&')}](#mention:${encodeURIComponent(token.actor)})` : null)
  return mentioned.split(CODE).map((part, i) =>
    i % 2 ? part : part
      .replace(/(^|[\s(])#([a-z0-9_-]+(?:\/[a-z0-9_-]+)*)(?![\w/(])/g, (all, before: string, path: string) => (channels(path) ? `${before}[#${path}](#channel:${path})` : all))
      .replace(/(^|[\s(]):([a-z0-9_+-]+):(?=$|[\s).,!?])/g, (all, before: string, name: string) => { const char = emojiChar(name); return char ? `${before}${char}` : all }),
  ).join('')
}

const ONLY_EMOJI = /^(?:\s*(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:️|‍\p{Extended_Pictographic}️?|\p{Emoji_Modifier})*\s*){1,23}$/u

const RENDER_LANG = /^language-(json-render|jsonrender|json#json-render(@\d+)?)$/
/** A code fence that holds a json-render spec draws it; one that doesn't parse stays code. */
function specOfFence(children: ReactNode) {
  const code = (Array.isArray(children) ? children[0] : children) as { props?: { className?: string; children?: unknown } } | undefined
  if (!code?.props?.className || !RENDER_LANG.test(code.props.className)) return null
  try {
    const value = JSON.parse(String(code.props.children ?? ''))
    return isSpec(value) ? value : isSpec(value?.spec) ? value.spec : null
  } catch {
    return null
  }
}

function Pre({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const spec = specOfFence(children)
  if (spec) return <JsonRender spec={spec} />
  return (
    <div className="pre">
      <pre>{children}</pre>
      <button className="pre-copy" aria-label="Copy code" onClick={(event) => {
        void copy(event.currentTarget.parentElement!.querySelector('pre')!.innerText)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}>{copied ? <Check size={14} /> : <Copy size={14} />}</button>
    </div>
  )
}

const Prose = memo(function Prose({ text, me, names, known }: { text: string; me: string; names: Record<string, string>; known: string }) {
  const channels = new Set(known.split(' '))
  const source = linked(text, names, (path) => channels.has(path))
  return (
    <div className={`prose ${ONLY_EMOJI.test(source) ? 'jumbo' : ''}`}>
      <ReactMarkdown remarkPlugins={PLUGINS} rehypePlugins={REHYPE} components={{
        pre: ({ children }) => <Pre>{children}</Pre>,
        img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noreferrer">{alt || 'image'}</a>,
        a: ({ href = '', children }) => {
          if (href.startsWith('#mention:')) {
            const id = decodeURIComponent(href.slice(9))
            return <button className="mention" data-me={id === me || undefined} onClick={() => tweak({ profile: id, thread: null, details: false })}>{children}</button>
          }
          if (href.startsWith('#channel:')) return <button className="mention channel" onClick={() => openChannel(href.slice(9))}>{children}</button>
          return <a href={href} target="_blank" rel="noreferrer">{children}</a>
        },
      }}>{source}</ReactMarkdown>
    </div>
  )
})

const show = (value: unknown): ReactNode =>
  typeof value === 'string' && /^https?:\/\//.test(value) ? <a href={value} target="_blank" rel="noreferrer">{value}</a> : typeof value === 'object' ? <code>{JSON.stringify(value)}</code> : String(value)
const TONE: Record<string, string> = { live: 'good', ok: 'good', success: 'good', passed: 'good', done: 'good', failed: 'bad', error: 'bad', building: 'warn', pending: 'warn', running: 'warn' }

/** A message's data, as its schema lays it out. */
export function BlockCard({ block }: { block: BlockView }) {
  const data = block.data as Record<string, unknown>
  if (isSpec(data)) return <JsonRender spec={data} />
  if (isSpec(data.spec)) return <JsonRender spec={data.spec} state={data} />
  if (block.schema === 'git-commit' && typeof data.sha === 'string') return (
    <div className="block-card builtin">
      <GitCommitHorizontal size={16} className="dim" /><code title={data.sha}>{data.sha.slice(0, 7)}</code><span className="builtin-title">{String(data.title ?? '')}</span>
    </div>
  )
  if (block.schema === 'vercel-deployment' && typeof data.url === 'string') {
    const href = /^https?:\/\//.test(data.url) ? data.url : `https://${data.url}`
    return (
      <div className="block-card builtin">
        <Triangle size={14} className="dim" fill="currentColor" /><a href={href} target="_blank" rel="noreferrer">{data.url.replace(/^https?:\/\//, '')}</a>
        {typeof data.gitSha === 'string' && <code className="dim" title={data.gitSha}>{data.gitSha.slice(0, 7)}</code>}
      </div>
    )
  }
  return <SchemaCard block={block} />
}

function SchemaCard({ block }: { block: BlockView }) {
  const board = useBoard()
  const schema = schemaOf(board, block.schema, block.version)
  const fields = blockFields(block, schema)
  const status = typeof block.data.status === 'string' ? block.data.status : undefined
  return (
    <div className={`block-card ${TONE[status ?? ''] ?? ''}`}>
      <div className="block-title">{block.schema}<span className="dim"> v{block.version}</span></div>
      {schema?.description && <div className="block-about">{schema.description}</div>}
      <dl>{fields.map((field) => <div key={field.name} title={field.description}><dt>{field.name}</dt><dd>{field.name === 'status' && status ? <span className={`pill ${TONE[status] ?? ''}`}>{status}</span> : show(field.value)}</dd></div>)}</dl>
    </div>
  )
}

let last: { channels: object; key: string } = { channels: {}, key: '' }
export function Body({ text, blocks = [] }: { text: string; blocks?: BlockView[] }) {
  const board = useBoard()
  if (last.channels !== board.channels) last = { channels: board.channels, key: Object.keys(board.channels).join(' ') }
  const names = namesOfActors(board.actors)
  return <>{bodyParts(text, blocks).map((part, i) => ('text' in part ? <Prose key={i} text={part.text} me={board.me?.actor ?? ''} names={names} known={last.key} /> : <BlockCard key={i} block={part.block} />))}</>
}
const cache = new WeakMap<object, Record<string, string>>()
export function namesOfActors(actors: ReturnType<typeof useBoard>['actors']): Record<string, string> {
  let names = cache.get(actors)
  if (!names) cache.set(actors, (names = Object.fromEntries(Object.entries(actors).map(([id, actor]) => [id, actor.name]))))
  return names
}
