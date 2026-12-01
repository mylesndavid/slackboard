import { describe, expect, it } from 'vitest'
import { fromMarkdown, toMarkdown } from '../src/data/rich.ts'

describe('what the composer keeps', () => {
  for (const text of [
    'plain', 'a **bold** and _it_ and ~~gone~~ and `code`', 'one\ntwo\n\nthree', '- a\n- b', '3. a\n4. b', '> quoted\n> more', '```ts\nconst a = `x`\n\nb\n```',
    'hey @[x:user:noor] see [this](https://example.com/a)', '# a heading stays\n\n| a | b |\n| - | - |\n| 1 | 2 |', 'snake_case_name and 2 * 3 * 4', '```json#deploy@1\n{"service":"api","status":"live"}\n```', '- a\n  - nested\n- b', 'https://example.com/a_b_c',
  ]) it(`comes back as it was: ${JSON.stringify(text)}`, () => expect(toMarkdown(fromMarkdown(text))).toBe(text))
  it('keeps the space outside the signs', () => {
    expect(toMarkdown({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a ' }, { type: 'text', text: ' b ', marks: [{ type: 'bold' }] }, { type: 'text', text: 'c' }] }] })).toBe('a  **b** c')
  })
  it('joins neighbours under one mark', () => {
    expect(toMarkdown({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'bold' }] }, { type: 'text', text: 'b', marks: [{ type: 'bold' }, { type: 'italic' }] }] }] })).toBe('**a_b_**')
  })
  it('fences code that holds a fence', () => {
    expect(toMarkdown({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: '```\nx\n```' }] }] })).toBe('````\n```\nx\n```\n````')
  })
})
