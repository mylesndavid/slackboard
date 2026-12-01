import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import { Extension } from '@tiptap/core'
import Mention from '@tiptap/extension-mention'
import StarterKit from '@tiptap/starter-kit'
import { Placeholder } from '@tiptap/extensions'
import { PluginKey } from '@tiptap/pm/state'
import Suggestion, { type SuggestionOptions, type SuggestionProps } from '@tiptap/suggestion'
import { AtSign, Bold, ChevronDown, Clock, Code, FileText, Hash, Italic, Link2, List, ListOrdered, ListTodo, Paperclip, Plus, SendHorizontal, Smile, SquareCode, Strikethrough, TextQuote, CaseSensitive, X } from 'lucide-react'
import { getState, send, toast } from '../data/board.ts'
import { getPrefs, setPrefs, usePrefs } from '../data/prefs.ts'
import { fromMarkdown, toMarkdown, type Node } from '../data/rich.ts'
import { quickScore } from '../data/derive.ts'
import { ask, Avatar, Drop, Menu, Modal, Tip, type Item } from './bits.tsx'
import { EmojiPicker } from './emoji.tsx'
import { findEmoji } from './words.ts'
import { namesOfActors } from './markdown.tsx'

const FILE_MAX = 4 * 1024 * 1024
const mac = /Mac|iPhone|iPad/.test(navigator.platform)
export const CMD = mac ? '⌘' : 'Ctrl+'

// --- what shows as you type @, # or : ----------------------------------------------------------

type Choice = { id: string; label: string; detail?: string; face: ReactNode; insert?: string }
type Shown = { items: Choice[]; rect: DOMRect | null; command: (choice: Choice) => void; char: string }
type Suggest = { set: (shown: Shown | null) => void; key: (event: KeyboardEvent) => boolean }

function choices(char: string, typed: string): Choice[] {
  const state = getState()
  const best = <T,>(all: T[], name: (one: T) => string) =>
    all.flatMap((one) => { const score = quickScore(name(one), typed); return score === null ? [] : [{ one, score }] }).sort((a, b) => b.score - a.score).slice(0, 8).map(({ one }) => one)
  if (char === '@')
    return best(Object.entries(state.actors), ([, actor]) => actor.handle).map(([id, actor]) => ({
      id, label: actor.name, detail: actor.via ? `${actor.via.name}’s agent` : actor.handle === actor.name ? '' : actor.handle, face: <Avatar actor={actor} id={id} size={20} />,
    }))
  if (char === '#') return best(Object.keys(state.channels), (path) => path).map((path) => ({ id: path, label: path, face: <Hash size={16} /> }))
  return typed.length < 2 ? [] : findEmoji(typed, 8).map((one) => ({ id: one.name, label: `:${one.name}:`, face: <span className="suggest-emoji">{one.char}</span>, insert: one.char }))
}

const suggestion = (char: string, ui: { current: Suggest }): Omit<SuggestionOptions<Choice>, 'editor'> => ({
  char,
  pluginKey: new PluginKey(`suggest${char}`),
  items: ({ query }) => choices(char, query),
  render: () => {
    const show = (props: SuggestionProps<Choice>) => ui.current.set(props.items.length ? { items: props.items, rect: props.clientRect?.() ?? null, command: props.command, char } : null)
    return { onStart: show, onUpdate: show, onKeyDown: ({ event }) => ui.current.key(event), onExit: () => ui.current.set(null) }
  },
})

const EmojiTyped = Extension.create<{ ui: { current: Suggest } }>({
  name: 'emojiTyped',
  addOptions: () => ({ ui: { current: { set: () => {}, key: () => false } } }),
  addProseMirrorPlugins() {
    return [Suggestion<Choice>({
      editor: this.editor,
      ...suggestion(':', this.options.ui),
      command: ({ editor, range, props }) => void editor.chain().focus().insertContentAt(range, `${props.insert} `).run(),
    })]
  },
})

function Suggestions({ shown, at, pick }: { shown: Shown; at: number; pick: (choice: Choice) => void }) {
  if (!shown.rect) return null
  return createPortal(
    <div className="suggest popover" role="listbox" aria-label="Suggestions" style={{ left: Math.min(shown.rect.left, innerWidth - 340), bottom: innerHeight - shown.rect.top + 8 }}>
      {shown.items.map((item, i) => (
        <button key={item.id} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onMouseDown={(event) => (event.preventDefault(), pick(item))}>
          <span className="suggest-face">{item.face}</span><b>{item.label}</b>{item.detail && <span className="dim">{item.detail}</span>}
        </button>
      ))}
    </div>, document.body)
}

// --- the editor -------------------------------------------------------------------------------

type EditorOptions = { text: string; placeholder: string; label: string; autoFocus?: boolean; onText: (text: string) => void; onEnter: () => void; onEscape?: () => boolean; onEmptyUp?: () => boolean; onFiles?: (files: File[]) => void }

function useComposer(options: EditorOptions) {
  const now = useRef(options)
  now.current = options
  const [shown, setShown] = useState<Shown | null>(null)
  const [at, setAt] = useState(0)
  const shownNow = useRef<Shown | null>(null)
  const atNow = useRef(0)
  atNow.current = at
  const pick = (choice: Choice) => {
    shownNow.current?.command(choice)
    shownNow.current = null
    setShown(null)
  }
  const ui = useRef<Suggest>({ set: () => {}, key: () => false })
  ui.current = {
    set(next) {
      shownNow.current = next
      setShown(next)
      setAt(0)
    },
    key(event) {
      const list = shownNow.current
      if (!list) return false
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setAt((i) => (i + (event.key === 'ArrowDown' ? 1 : list.items.length - 1)) % list.items.length)
      else if (event.key === 'Enter' || event.key === 'Tab') pick(list.items[atNow.current]!)
      else if (event.key === 'Escape') ui.current.set(null)
      else return false
      event.preventDefault()
      event.stopPropagation()
      return true
    },
  }
  const initial = useMemo(() => fromMarkdown(options.text, (id) => namesOfActors(getState().actors)[id] ?? id), [])
  const editor = useEditor({
    injectCSS: false,
    immediatelyRender: true,
    autofocus: options.autoFocus ? 'end' : false,
    content: initial,
    extensions: [
      StarterKit.configure({ heading: false, horizontalRule: false, underline: false, trailingNode: false, link: { openOnClick: false, autolink: true, defaultProtocol: 'https' } }),
      Placeholder.configure({ placeholder: () => now.current.placeholder }),
      Mention.configure({ HTMLAttributes: { class: 'mention' }, suggestions: [suggestion('@', ui), suggestion('#', ui)] }),
      EmojiTyped.configure({ ui }),
      Extension.create({
        name: 'sending',
        priority: 1000,
        addKeyboardShortcuts() {
          const { editor } = this
          return {
            Enter: () => {
              if (shownNow.current) return false
              now.current.onEnter()
              return true
            },
            'Mod-Enter': () => (now.current.onEnter(), true),
            'Shift-Enter': () => {
              if (editor.isActive('codeBlock')) return editor.commands.insertContent('\n')
              if (editor.isActive('listItem')) return editor.state.selection.$from.parent.textContent === '' ? editor.commands.liftListItem('listItem') : editor.commands.splitListItem('listItem')
              // Three backticks on a line of their own open a code block, whatever sends.
              const { $from } = editor.state.selection
              const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n')
              if (/(^|\n)```$/.test(before)) return editor.chain().deleteRange({ from: $from.pos - 3, to: $from.pos }).splitBlock().setCodeBlock().run()
              return editor.commands.setHardBreak()
            },
            'Mod-Shift-x': () => editor.commands.toggleStrike(), 'Mod-Shift-c': () => editor.commands.toggleCode(),
            'Mod-Shift-9': () => editor.commands.toggleBlockquote(), 'Mod-Shift-8': () => editor.commands.toggleBulletList(), 'Mod-Shift-7': () => editor.commands.toggleOrderedList(),
            'Mod-Alt-Shift-c': () => editor.commands.toggleCodeBlock(),
            'Mod-Shift-u': () => (void addLink(editor), true),
            Escape: () => (shownNow.current ? false : (now.current.onEscape?.() ?? false)),
            ArrowUp: () => editor.isEmpty && !shownNow.current && (now.current.onEmptyUp?.() ?? false),
          }
        },
      }),
    ],
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': options.label, class: 'editor' },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])]
        if (!files.length || !now.current.onFiles) return false
        now.current.onFiles(files)
        return true
      },
      // A link pasted over words links them.
      handleDOMEvents: {
        paste: (view, event) => {
          const said = event.clipboardData?.getData('text/plain').trim() ?? ''
          if (view.state.selection.empty || !/^https?:\/\/\S+$/.test(said)) return false
          event.preventDefault()
          editorNow.current?.chain().focus().setLink({ href: said }).run()
          return true
        },
      },
    },
    onUpdate: ({ editor }) => now.current.onText(toMarkdown(editor.getJSON() as Node)),
  })
  const editorNow = useRef<Editor | null>(null)
  editorNow.current = editor
  return { editor, suggestions: shown && <Suggestions shown={shown} at={at} pick={pick} /> }
}

async function addLink(editor: Editor) {
  const now = editor.getAttributes('link').href as string | undefined
  const { from, to, empty } = editor.state.selection
  const href = await ask({ title: now ? 'Edit link' : 'Add link', input: { label: 'Link', value: now ?? '', placeholder: 'https://', optional: !!now }, yes: 'Save' })
  if (href === null) return
  const chain = editor.chain().focus().setTextSelection({ from, to })
  if (!href) return void chain.unsetLink().run()
  const url = /^[a-z][a-z0-9+.-]*:/i.test(href) ? href : `https://${href}`
  if (!/^(https?|mailto):/i.test(url)) return toast('A link starts with http, https or mailto.')
  if (empty && !now) chain.insertContent([{ type: 'text', text: href, marks: [{ type: 'link', attrs: { href: url } }] }]).run()
  else chain.extendMarkRange('link').setLink({ href: url }).run()
}

function Toolbar({ editor }: { editor: Editor }) {
  const on = useEditorState({ editor, selector: ({ editor }) => Object.fromEntries(['bold', 'italic', 'strike', 'link', 'orderedList', 'bulletList', 'blockquote', 'code', 'codeBlock'].map((name) => [name, editor.isActive(name)])) })
  const tool = (name: string, label: string, keys: string, icon: ReactNode, run: () => unknown) => (
    <Tip text={label} keys={keys} key={name}><button type="button" className={`tool ${on[name] ? 'on' : ''}`} aria-label={label} aria-pressed={on[name] ?? false} onMouseDown={(event) => event.preventDefault()} onClick={run}>{icon}</button></Tip>
  )
  const c = () => editor.chain().focus()
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      {tool('bold', 'Bold', `${CMD}B`, <Bold size={17} />, () => c().toggleBold().run())}
      {tool('italic', 'Italic', `${CMD}I`, <Italic size={17} />, () => c().toggleItalic().run())}
      {tool('strike', 'Strikethrough', `${CMD}⇧X`, <Strikethrough size={17} />, () => c().toggleStrike().run())}
      <i />
      {tool('link', 'Link', `${CMD}⇧U`, <Link2 size={17} />, () => addLink(editor))}
      <i />
      {tool('orderedList', 'Ordered list', `${CMD}⇧7`, <ListOrdered size={17} />, () => c().toggleOrderedList().run())}
      {tool('bulletList', 'Bulleted list', `${CMD}⇧8`, <List size={17} />, () => c().toggleBulletList().run())}
      <i />
      {tool('blockquote', 'Blockquote', `${CMD}⇧9`, <TextQuote size={17} />, () => c().toggleBlockquote().run())}
      <i />
      {tool('code', 'Code', `${CMD}⇧C`, <Code size={17} />, () => c().toggleCode().run())}
      {tool('codeBlock', 'Code block', `${CMD}⌥⇧C`, <SquareCode size={17} />, () => c().toggleCodeBlock().run())}
    </div>
  )
}

const at = (days: number, hour: number) => { const date = new Date(); date.setDate(date.getDate() + days); date.setHours(hour, 0, 0, 0); return date }
export function laterTimes(now = new Date()): { label: string; at: Date }[] {
  const monday = (8 - now.getDay()) % 7 || 7
  const say = (date: Date, word: string) => ({ label: `${word} at ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`, at: date })
  const all = [...(now.getHours() < 12 ? [say(at(0, 13), 'Today')] : []), say(at(1, 9), 'Tomorrow'), say(at(1, 13), 'Tomorrow')]
  if (monday > 1) all.push(say(at(monday, 9), 'Monday'))
  return all
}
export async function customTime(): Promise<Date | null> {
  const start = new Date(Date.now() + 3600_000)
  start.setMinutes(0, 0, 0)
  const local = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  const value = await ask({ title: 'Schedule message', input: { label: 'When (YYYY-MM-DD HH:MM)', value: local(start).replace('T', ' ') }, yes: 'Schedule message' })
  if (!value) return null
  const date = new Date(value.replace(' ', 'T'))
  if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
    toast('Pick a time that’s still ahead.')
    return null
  }
  return date
}

function FileChip({ file, remove }: { file: File; remove: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file.type.startsWith('image/')) return
    const made = URL.createObjectURL(file)
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [file])
  return (
    <div className={`chip-file ${url ? 'image' : ''}`}>
      {url ? <img src={url} alt={file.name} /> : <><span className="file-icon"><FileText size={18} /></span><span className="chip-name"><b>{file.name}</b><span className="dim">{Math.max(1, Math.round(file.size / 1024))} KB</span></span></>}
      <button aria-label={`Remove ${file.name}`} onClick={remove}><X size={14} /></button>
    </div>
  )
}

export type ComposerHandle = { files: (files: File[]) => void; focus: () => void }

/** Where a message is written: a channel's, or a thread's. What's typed is kept as a draft until it's sent. */
export function Composer({ channel, re = null, placeholder, autoFocus, onEmptyUp, onSent, handle }: {
  channel: string; re?: string | null; placeholder: string; autoFocus?: boolean; onEmptyUp?: () => boolean; onSent?: () => void; handle?: { current: ComposerHandle | null }
}) {
  const prefs = usePrefs()
  const key = re ? `t:${re}` : `c:${channel}`
  const [text, setText] = useState(prefs.drafts[key]?.text ?? '')
  const [files, setFiles] = useState<File[]>([])
  const [asTask, setAsTask] = useState(false)
  const pickFiles = useRef<HTMLInputElement>(null)
  const saver = useRef<ReturnType<typeof setTimeout>>(undefined)
  const textNow = useRef(text)

  const keepDraft = (said: string) => setPrefs((p) => {
    const drafts = { ...p.drafts }
    if (said) drafts[key] = { text: said, at: new Date().toISOString() }
    else delete drafts[key]
    return { drafts }
  })
  useEffect(() => () => {
    // Left before the draft was saved: it's saved now.
    if (saver.current !== undefined) (clearTimeout(saver.current), keepDraft(textNow.current))
  }, [])

  const addFiles = (more: File[]) => {
    const good = more.filter((file) => file.size <= FILE_MAX)
    if (good.length < more.length) toast('A file is at most 4 MB here.')
    setFiles((now) => {
      if (now.length + good.length > 10) toast('A message takes 10 files.')
      return [...now, ...good].slice(0, 10)
    })
  }
  const { editor, suggestions } = useComposer({
    text, placeholder, label: placeholder, ...(autoFocus ? { autoFocus } : {}), ...(onEmptyUp ? { onEmptyUp } : {}),
    onText(said) {
      textNow.current = said
      setText(said)
      clearTimeout(saver.current)
      saver.current = setTimeout(() => (saver.current = undefined, keepDraft(said)), 400)
    },
    onEnter: () => submit(),
    onFiles: addFiles,
  })
  if (handle) handle.current = { files: addFiles, focus: () => editor?.commands.focus('end') }

  function submit(later?: Date) {
    const said = textNow.current.trim()
    if (!said && files.length === 0) return
    if (asTask && !said) return toast('Say what the task is.')
    void send({ channel, re, text: said, files, ...(later ? { later: later.toISOString() } : {}), ...(asTask ? { task: { needs: [], for: null } } : {}) })
    clearTimeout(saver.current)
    saver.current = undefined
    textNow.current = ''
    editor?.commands.clearContent()
    setText('')
    setFiles([])
    setAsTask(false)
    keepDraft('')
    onSent?.()
  }
  if (!editor) return null
  const ready = text.trim() !== '' || files.length > 0
  const times: Item[] = [{ heading: 'Schedule message' }, ...laterTimes().map((one) => ({ label: one.label, run: () => submit(one.at) })), '-', { label: 'Custom time', run: () => void customTime().then((date) => date && submit(date)) }]
  return (
    <div className="composer" onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'o') (event.preventDefault(), pickFiles.current?.click()) }}>
      {asTask && <div className="composer-task"><ListTodo size={15} />This will start a task that an agent or a person can claim.<button className="icon-button small" aria-label="Not a task" onClick={() => setAsTask(false)}><X size={14} /></button></div>}
      {prefs.toolbar && <Toolbar editor={editor} />}
      <EditorContent editor={editor} className="editor-wrap" />
      {suggestions}
      {files.length > 0 && <div className="chips">{files.map((file, i) => <FileChip key={i} file={file} remove={() => setFiles(files.filter((_, n) => n !== i))} />)}</div>}
      <div className="composer-foot">
        <input ref={pickFiles} type="file" multiple hidden onChange={(event) => { addFiles([...(event.target.files ?? [])]); event.target.value = '' }} />
        <Drop className="tool plus" label="Attach" above content={<Menu items={[
          { label: 'Upload from your computer', icon: <Paperclip size={16} />, keys: `${CMD}O`, run: () => pickFiles.current?.click() },
          ...(re ? [] : [{ label: 'Send as a task', icon: <ListTodo size={16} />, checked: asTask, run: () => setAsTask(!asTask) }]),
          { label: 'Code block', icon: <SquareCode size={16} />, run: () => editor.chain().focus().toggleCodeBlock().run() },
        ]} />}><Plus size={18} /></Drop>
        <Tip text={prefs.toolbar ? 'Hide formatting' : 'Show formatting'}><button className={`tool ${prefs.toolbar ? 'under' : ''}`} aria-label="Formatting" aria-pressed={prefs.toolbar} onClick={() => setPrefs({ toolbar: !getPrefs().toolbar })}><CaseSensitive size={20} /></button></Tip>
        <Drop className="tool" label="Emoji" above content={<EmojiPicker pick={(one) => editor.chain().focus().insertContent(one.char).run()} />}><Smile size={18} /></Drop>
        <Tip text="Mention someone"><button className="tool" aria-label="Mention someone" onClick={() => editor.chain().focus().insertContent(editor.isEmpty || /\s$/.test(text) ? '@' : ' @').run()}><AtSign size={18} /></button></Tip>
        <span className="grow" />
        <div className={`send ${ready ? 'ready' : ''}`}>
          <Tip text="Send now" keys="↩"><button aria-label="Send now" disabled={!ready} onClick={() => submit()}><SendHorizontal size={17} fill="currentColor" strokeWidth={1.6} /></button></Tip>
          <Drop className="send-later" label="Schedule for later" above align="end" content={<Menu items={ready ? times : [{ heading: 'Write a message to schedule it' }]} />}><ChevronDown size={14} /></Drop>
        </div>
      </div>
    </div>
  )
}

/** A message being edited, where it is. */
export function EditBox({ text, onSave, onCancel }: { text: string; onSave: (text: string) => void; onCancel: () => void }) {
  const said = useRef(text)
  const changed = useRef(false)
  const save = () => {
    const next = said.current.trim()
    // Untouched, it's left exactly as it was written.
    if (!changed.current || next === text) return onCancel()
    if (next) onSave(next)
  }
  const { editor, suggestions } = useComposer({ text, placeholder: 'Edit message', label: 'Edit message', autoFocus: true, onText: (next) => { changed.current = true; said.current = next }, onEnter: save, onEscape: () => (onCancel(), true) })
  if (!editor) return null
  return (
    <div className="composer editing">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} className="editor-wrap" />
      {suggestions}
      <div className="composer-foot">
        <Drop className="tool" label="Emoji" above content={<EmojiPicker pick={(one) => editor.chain().focus().insertContent(one.char).run()} />}><Smile size={18} /></Drop>
        <span className="grow" />
        <button className="button small" onClick={onCancel}>Cancel</button>
        <button className="button small green" onClick={save}>Save</button>
      </div>
    </div>
  )
}
export { Clock, Modal }
