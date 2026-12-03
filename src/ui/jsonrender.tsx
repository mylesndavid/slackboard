// json-render specs in messages: json-render's own renderer, with the chat catalog's components
// (Card, Section, Text, Fields/Field, Table, Chart, Divider, Image, Actions/Button/LinkButton) drawn here.
import { Component, type ReactNode } from 'react'
import { JSONUIProvider, Renderer, type ComponentRegistry, type ComponentRenderProps } from '@json-render/react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ExternalLink } from 'lucide-react'

export type Spec = { root: string; elements: Record<string, { type: string; props?: Record<string, unknown>; children?: string[] }>; state?: Record<string, unknown> }

/** Whether a value is a json-render spec: a root that names one of its elements. */
export function isSpec(value: unknown): value is Spec {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.root === 'string' && !!v.elements && typeof v.elements === 'object' && v.root in (v.elements as object)
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))
const safeUrl = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : undefined)
const Md = ({ text }: { text: string }) => (
  <ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={['p', 'strong', 'em', 'code', 'a', 'del', 'br']} unwrapDisallowed
    components={{ a: ({ href, children }) => <a href={safeUrl(href)} target="_blank" rel="noreferrer">{children}</a> }}>{text}</ReactMarkdown>
)
type P = ComponentRenderProps<Record<string, unknown>>

const PALETTE = ['var(--jr-1)', 'var(--jr-2)', 'var(--jr-3)', 'var(--jr-4)', 'var(--jr-5)', 'var(--jr-6)']
function Chart({ chart }: { chart: Record<string, unknown> }) {
  if (chart.type === 'pie') {
    const segments = (Array.isArray(chart.segments) ? chart.segments : []) as { label: string; value: number }[]
    const total = segments.reduce((sum, s) => sum + (Number(s.value) || 0), 0) || 1
    let angle = -Math.PI / 2
    return (
      <div className="jr-chart-row">
        <svg viewBox="-1 -1 2 2" className="jr-pie" role="img" aria-label="Pie chart">
          {segments.map((s, i) => {
            const a = ((Number(s.value) || 0) / total) * Math.PI * 2
            const [x1, y1, x2, y2] = [Math.cos(angle), Math.sin(angle), Math.cos(angle + a), Math.sin(angle + a)]
            angle += a
            return segments.length === 1 ? <circle key={i} r="1" fill={PALETTE[0]} /> : <path key={i} d={`M0 0L${x1} ${y1}A1 1 0 ${a > Math.PI ? 1 : 0} 1 ${x2} ${y2}Z`} fill={PALETTE[i % PALETTE.length]} />
          })}
        </svg>
        <ul className="jr-legend">{segments.map((s, i) => <li key={i}><i style={{ background: PALETTE[i % PALETTE.length] }} />{s.label}<span className="dim">{Math.round(((Number(s.value) || 0) / total) * 100)}%</span></li>)}</ul>
      </div>
    )
  }
  const categories = (Array.isArray(chart.categories) ? chart.categories : []).map(str)
  const series = (Array.isArray(chart.series) ? chart.series : []) as { name: string; values: number[] }[]
  const max = Math.max(1, ...series.flatMap((s) => (s.values ?? []).map((v) => Number(v) || 0)))
  const W = 520, H = 130, n = Math.max(1, categories.length)
  const x = (i: number) => (n === 1 ? W / 2 : (i / (n - 1)) * W)
  const y = (v: number) => H - (Math.max(0, Number(v) || 0) / max) * H
  return (
    <div>
      <svg viewBox={`0 -6 ${W} ${H + 24}`} className="jr-series" role="img" aria-label={`${str(chart.type)} chart`}>
        <line x1="0" x2={W} y1={H} y2={H} className="jr-axis" />
        {chart.type === 'bar'
          ? series.map((s, si) => (s.values ?? []).map((v, i) => {
              const band = W / n, bw = (band * 0.7) / series.length
              return <rect key={`${si}-${i}`} x={i * band + band * 0.15 + si * bw} y={y(v)} width={Math.max(1, bw - 1)} height={H - y(v)} rx="2" fill={PALETTE[si % PALETTE.length]}><title>{`${categories[i]}: ${v}`}</title></rect>
            }))
          : series.map((s, si) => {
              const pts = (s.values ?? []).map((v, i) => `${x(i)},${y(v)}`).join(' ')
              return <g key={si}>{chart.type === 'area' && <polygon points={`0,${H} ${pts} ${x((s.values ?? []).length - 1)},${H}`} fill={PALETTE[si % PALETTE.length]} opacity="0.25" />}<polyline points={pts} fill="none" stroke={PALETTE[si % PALETTE.length]} strokeWidth="2" /></g>
            })}
        {categories.map((c, i) => <text key={i} x={chart.type === 'bar' ? (i + 0.5) * (W / n) : x(i)} y={H + 16} textAnchor="middle" className="jr-tick">{c}</text>)}
      </svg>
      {series.length > 1 && <ul className="jr-legend inline">{series.map((s, i) => <li key={i}><i style={{ background: PALETTE[i % PALETTE.length] }} />{s.name}</li>)}</ul>}
    </div>
  )
}

const registry: ComponentRegistry = {
  Card: ({ element: { props }, children }: P) => (
    <div className="jr-card">
      {props.title || props.subtitle ? <div className="jr-card-head">{props.title ? <div className="jr-title">{str(props.title)}</div> : null}{props.subtitle ? <div className="jr-subtitle">{str(props.subtitle)}</div> : null}</div> : null}
      {safeUrl(props.imageUrl) && <a className="jr-image" href={safeUrl(props.imageUrl)} target="_blank" rel="noreferrer"><ExternalLink size={13} />Image</a>}
      {children}
    </div>
  ),
  Section: ({ children }: P) => <div className="jr-section">{children}</div>,
  Text: ({ element: { props } }: P) => <div className={`jr-text ${props.style === 'bold' ? 'bold' : props.style === 'muted' ? 'muted' : ''}`}><Md text={str(props.content)} /></div>,
  Fields: ({ children }: P) => <dl className="jr-fields">{children}</dl>,
  Field: ({ element: { props } }: P) => <div className="jr-field"><dt>{str(props.label)}</dt><dd>{str(props.value)}</dd></div>,
  Table: ({ element: { props } }: P) => {
    const headers = (Array.isArray(props.headers) ? props.headers : []).map(str)
    const align = (Array.isArray(props.align) ? props.align : []) as string[]
    const rows = (Array.isArray(props.rows) ? props.rows : []).map((row) => (Array.isArray(row) ? row : typeof row === 'object' && row ? Object.values(row) : [row]))
    return (
      <div className="jr-table-wrap">
        <table className="jr-table">
          {props.caption ? <caption>{str(props.caption)}</caption> : null}
          <thead><tr>{headers.map((h, i) => <th key={i} style={{ textAlign: (align[i] as never) ?? 'left' }}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((row, r) => <tr key={r}>{headers.map((_, i) => <td key={i} style={{ textAlign: (align[i] as never) ?? 'left' }}>{str(row[i])}</td>)}</tr>)}</tbody>
        </table>
      </div>
    )
  },
  Chart: ({ element: { props } }: P) => <figure className="jr-chart">{props.title ? <figcaption>{str(props.title)}</figcaption> : null}<Chart chart={(props.chart ?? {}) as Record<string, unknown>} /></figure>,
  Divider: () => <hr className="jr-divider" />,
  // Like images in messages, a picture is a link: nothing loads from elsewhere until you open it.
  Image: ({ element: { props } }: P) => safeUrl(props.url) ? <a className="jr-image" href={safeUrl(props.url)} target="_blank" rel="noreferrer"><ExternalLink size={13} />{str(props.alt) || 'Image'}</a> : null,
  Actions: ({ children }: P) => <div className="jr-actions">{children}</div>,
  Button: ({ element: { props } }: P) => <button className={`button small ${props.style === "primary" ? "green" : props.style === "danger" ? "red" : ""}`} disabled title="This button runs in the app that posted it">{str(props.label)}</button>,
  LinkButton: ({ element: { props } }: P) => safeUrl(props.url) ? <a className="button small" href={safeUrl(props.url)} target="_blank" rel="noreferrer">{str(props.label)}<ExternalLink size={13} /></a> : null,
}
const Unknown = ({ element }: P) => <div className="jr-unknown dim">{element.type}</div>

class Guard extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

/** A spec drawn as UI; its data comes from `state`, or the spec's own. A spec that won't draw shows as its JSON. */
export function JsonRender({ spec, state }: { spec: Spec; state?: Record<string, unknown> }) {
  const fallback = <pre className="jr-raw"><code>{JSON.stringify(spec, null, 2)}</code></pre>
  return (
    <Guard fallback={fallback}>
      <div className="jr">
        <JSONUIProvider registry={registry} initialState={{ ...(state ?? {}), ...(spec.state ?? {}) }}>
          <Renderer spec={spec as never} registry={registry} fallback={Unknown} />
        </JSONUIProvider>
      </div>
    </Guard>
  )
}
