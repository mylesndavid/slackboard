// Between what the composer edits and what the board keeps, which is markdown.
export type Node = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: Node[] }

const WRAP: [string, string][] = [['bold', '**'], ['italic', '_'], ['strike', '~~']]

function inline(nodes: Node[] = []): string {
  let out = ''
  // Neighbours under one mark share its signs, and spaces stay outside them: `** a**` isn't bold.
  const run = (list: Node[], marks: [string, string][]): string => {
    if (marks.length === 0)
      return list.map((node) => {
        if (node.type === 'hardBreak') return '\n'
        if (node.type === 'mention') return node.attrs?.mentionSuggestionChar === '#' ? `#${String(node.attrs.id)}` : `@[${String(node.attrs?.id)}]`
        const text = node.text ?? ''
        if (node.marks?.some((mark) => mark.type === 'code')) return text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``
        const link = node.marks?.find((mark) => mark.type === 'link')
        const href = link ? String(link.attrs?.href ?? '') : ''
        return link && href !== text ? `[${text}](${href})` : text
      }).join('')
    const [[name, sign], ...rest] = marks as [[string, string], ...[string, string][]]
    let text = ''
    for (let i = 0; i < list.length; ) {
      const has = (node: Node) => !!node.marks?.some((mark) => mark.type === name) && !node.marks.some((mark) => mark.type === 'code')
      const on = has(list[i]!)
      let j = i
      while (j < list.length && has(list[j]!) === on) j++
      const said = run(list.slice(i, j), rest)
      const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(said)!
      text += on && match[2] ? `${match[1]}${sign}${match[2]}${sign}${match[3]}` : said
      i = j
    }
    return text
  }
  out += run(nodes, WRAP)
  return out
}

const indent = (text: string, by: string) => text.split('\n').map((line, i) => (i === 0 || line === '' ? line : by + line)).join('\n')

function block(node: Node): string {
  switch (node.type) {
    case 'paragraph': return inline(node.content)
    case 'heading': return `${'#'.repeat(Number(node.attrs?.level ?? 1))} ${inline(node.content)}`
    case 'codeBlock': {
      const text = (node.content ?? []).map((one) => one.text ?? '').join('')
      const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((match) => match[0].length + 1)))
      return `${fence}${String(node.attrs?.language ?? '')}\n${text}\n${fence}`
    }
    case 'blockquote': return (node.content ?? []).map(block).join('\n\n').split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')
    case 'bulletList': return (node.content ?? []).map((item) => `- ${indent(list(item), '  ')}`).join('\n')
    case 'orderedList': return (node.content ?? []).map((item, i) => `${Number(node.attrs?.start ?? 1) + i}. ${indent(list(item), '   ')}`).join('\n')
    case 'horizontalRule': return '---'
    default: return node.content ? node.content.map(block).join('\n\n') : (node.text ?? '')
  }
}
const list = (item: Node) => (item.content ?? []).map(block).join('\n')

export const toMarkdown = (doc: Node): string => (doc.content ?? []).map(block).join('\n\n').replace(/\n{3,}(?![\s\S]*```)/g, '\n\n').trim()

// --- and back, for an edit ----------------------------------------------------------------------

type Name = (actor: string) => string
function spans(text: string, name: Name, marks: Node['marks'] = []): Node[] {
  const out: Node[] = []
  const plain = (value: string) => value && out.push({ type: 'text', text: value, ...(marks?.length ? { marks } : {}) })
  const PATTERN = /`([^`\n]+)`|\*\*(?=\S)([\s\S]*?\S)\*\*|~~(?=\S)([\s\S]*?\S)~~|(?<![\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])|(?<!\*)\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)|@\[([^\]\s]+)\]|\[([^\]\n]+)\]\((https?:[^)\s]+)\)|\n/g
  let at = 0
  for (const match of text.matchAll(PATTERN)) {
    plain(text.slice(at, match.index))
    at = match.index + match[0].length
    const [all, code, bold, strike, under, star, actor, label, href] = match
    if (all === '\n') out.push({ type: 'hardBreak' })
    else if (code !== undefined) out.push({ type: 'text', text: code, marks: [...(marks ?? []), { type: 'code' }] })
    else if (bold !== undefined) out.push(...spans(bold, name, [...(marks ?? []), { type: 'bold' }]))
    else if (strike !== undefined) out.push(...spans(strike, name, [...(marks ?? []), { type: 'strike' }]))
    else if (under !== undefined || star !== undefined) out.push(...spans((under ?? star)!, name, [...(marks ?? []), { type: 'italic' }]))
    else if (actor !== undefined) out.push({ type: 'mention', attrs: { id: actor, label: name(actor), mentionSuggestionChar: '@' } })
    else if (label !== undefined) out.push({ type: 'text', text: label, marks: [...(marks ?? []), { type: 'link', attrs: { href } }] })
  }
  plain(text.slice(at))
  return out
}

/** What the composer shows for a message's text. What it has no tool for (a table, a heading) stays as written. */
export function fromMarkdown(text: string, name: Name = (id) => id): Node {
  const lines = text.split('\n')
  const content: Node[] = []
  let words: string[] = []
  const flush = () => {
    const said = words.join('\n').trim()
    words = []
    if (said) content.push({ type: 'paragraph', content: spans(said, name) })
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = /^(`{3,})(\S*)\s*$/.exec(line)
    if (fence) {
      const end = lines.findIndex((one, n) => n > i && one.trim() === fence[1])
      if (end !== -1) {
        flush()
        const code = lines.slice(i + 1, end).join('\n')
        content.push({ type: 'codeBlock', attrs: { language: fence[2] || null }, ...(code ? { content: [{ type: 'text', text: code }] } : {}) })
        i = end
        continue
      }
    }
    if (/^> ?/.test(line)) {
      flush()
      const quoted: string[] = []
      while (i < lines.length && /^> ?/.test(lines[i]!)) quoted.push(lines[i++]!.replace(/^> ?/, ''))
      i--
      content.push({ type: 'blockquote', content: fromMarkdown(quoted.join('\n'), name).content ?? [] })
      continue
    }
    const item = /^([-*]|\d+\.) (.+)$/.exec(line)
    // A flat list only: one with more under its items stays as written, so an edit never loses them.
    if (item) {
      let j = i
      while (j < lines.length && /^([-*]|\d+\.) (.+)$/.test(lines[j]!)) j++
      const all = lines.slice(i, j)
      const ordered = /^\d/.test(item[1]!)
      if (!/^\s+\S/.test(lines[j] ?? '') && all.every((one) => /^\d/.test(one) === ordered)) {
        flush()
        content.push({
          type: ordered ? 'orderedList' : 'bulletList', ...(ordered ? { attrs: { start: parseInt(item[1]!, 10) } } : {}),
          content: all.map((one) => ({ type: 'listItem', content: [{ type: 'paragraph', content: spans(one.replace(/^([-*]|\d+\.) /, ''), name) }] })),
        })
        i = j - 1
        continue
      }
      let k = i
      while (k < lines.length && lines[k]!.trim() !== '' && !/^`{3,}/.test(lines[k]!)) words.push(lines[k++]!)
      i = k - 1
      continue
    }
    if (line.trim() === '') flush()
    else words.push(line)
  }
  flush()
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}
