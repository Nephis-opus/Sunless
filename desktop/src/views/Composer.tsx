import { useCallback, useEffect, useRef, useState } from 'react'
import type { QuoteRef } from '../../shared/types'
import { Mark, Thumb } from '../ui/bits'
import { Menu, ModePicker } from '../ui/Access'
import { CrewMenu, ThinkMenu } from '../ui/ModelPicker'
import { IconClip, IconClose, IconSplit, IconStop, IconUp } from '../ui/icons'
import { agentOf, desk, machine, unavailable, useApp, type Access } from '../lib/desk'
import { PLAYBOOKS, fillPlaybook } from '../../shared/skills'

type Suggestion = { key: string; label: string; hint: string; insert: string; mark?: string }

function createChipNode(qid: string, q: QuoteRef): HTMLSpanElement {
  const span = document.createElement('span')
  span.className = 'inline-quote-chip'
  span.contentEditable = 'false'
  span.dataset.qid = qid
  const preview = q.text.replace(/\s+/g, ' ').trim()
  span.title = q.who ? `${q.who}: ${q.text}` : q.text
  const mark = document.createElement('span')
  mark.className = 'inline-quote-mark'
  mark.setAttribute('aria-hidden', 'true')
  mark.textContent = '“'
  const txt = document.createElement('span')
  txt.className = 'inline-quote-txt'
  txt.textContent = preview
  span.appendChild(mark)
  span.appendChild(txt)
  return span
}

function serializeEditor(root: HTMLElement, store: Map<string, QuoteRef>): { text: string; orderedQuotes: QuoteRef[] } {
  const orderedQuotes: QuoteRef[] = []
  let out = ''

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? '').replace(/\u200B/g, '').replace(/\u00A0/g, ' ')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const qid = el.dataset.qid
    if (qid) {
      const q = store.get(qid)
      if (q) {
        orderedQuotes.push(q)
        out += `@[Quote ${orderedQuotes.length}]`
      }
      return
    }
    const tag = el.tagName
    if (tag === 'BR') {
      out += '\n'
      return
    }
    const isBlock = tag === 'DIV' || tag === 'P' || tag === 'LI'
    if (isBlock && out.length > 0 && !out.endsWith('\n')) {
      out += '\n'
    }
    // Empty block with just a placeholder <br> represents a single blank line.
    if (isBlock && el.childNodes.length === 1 && el.firstChild?.nodeName === 'BR') {
      if (out.length === 0) out += '\n'
      return
    }
    const kids = Array.from(el.childNodes)
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i]
      if (isBlock && i === kids.length - 1 && child.nodeName === 'BR') continue
      walk(child)
    }
  }

  const topKids = Array.from(root.childNodes)
  for (let i = 0; i < topKids.length; i++) {
    const child = topKids[i]
    if (i === topKids.length - 1 && child.nodeName === 'BR' && topKids.length === 1) continue
    walk(child)
  }

  return { text: out, orderedQuotes }
}

function getTextBeforeCaret(root: HTMLElement): string {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) return ''
  try {
    const range = document.createRange()
    range.setStart(root, 0)
    range.setEnd(sel.anchorNode!, sel.anchorOffset)
    const frag = range.cloneContents()
    // Replace any quote chips in the cloned fragment with a neutral token so '@' inside them doesn't trigger mention.
    frag.querySelectorAll('[data-qid]').forEach((el) => el.replaceWith(' '))
    return (frag.textContent ?? '').replace(/\u00A0/g, ' ')
  } catch {
    return ''
  }
}

export function Composer({ crew, setCrew, onSend, access, setAccess, busy = false, onStop, arena = false, setArena, draft, quotes = [], onClearQuotes, autoFocus = true, placeholder, pack, folder, compact = false }: {
  crew: string[]; setCrew: (c: string[]) => void; onSend: (t: string, files?: string[], quotes?: QuoteRef[]) => void; access: Access; setAccess: (a: Access) => void
  busy?: boolean; onStop?: () => void; arena?: boolean; setArena?: (a: boolean) => void; draft?: { text: string; files?: string[]; n: number }; quotes?: QuoteRef[]; onRemoveQuote?: (idx: number) => void; onClearQuotes?: () => void; autoFocus?: boolean; placeholder?: string; pack?: string; folder?: string; compact?: boolean
}) {
  const [text, setText] = useState('')
  const [beforeCaret, setBeforeCaret] = useState('')
  const [chipCount, setChipCount] = useState(0)
  const [files, setFiles] = useState<string[]>([])
  const [over, setOver] = useState(false)
  const addFiles = (paths: string[]) => setFiles((f) => [...new Set([...f, ...paths.filter(Boolean)])].slice(0, 12))
  const attach = async () => {
    try {
      const picked = await desk.call('attach')
      if (Array.isArray(picked)) addFiles(picked)
    } catch {}
  }
  // Dropped files keep their path; pasted images have none, so they are written to .sunless/attachments/.
  const take = async (list: FileList | null) => {
    if (!list?.length) return false
    const out: string[] = []
    for (const f of Array.from(list)) {
      try {
        const path = desk.pathOf?.(f)
        if (path) { out.push(path); continue }
        if (!f.type.startsWith('image/') || f.size > 12 * 1024 * 1024) continue
        const data = await new Promise<string>((done, fail) => {
          const r = new FileReader()
          r.onload = () => done(String(r.result ?? ''))
          r.onerror = () => fail(r.error ?? new Error('Read failed'))
          r.readAsDataURL(f)
        })
        const saved = await desk.call('attach:data', data, f.type.split('/')[1] || 'png', folder)
        if (saved) out.push(saved)
      } catch {}
    }
    addFiles(out)
    return out.length > 0
  }
  const [at, setAt] = useState(0)
  const editorRef = useRef<HTMLDivElement>(null)
  const savedRangeRef = useRef<Range | null>(null)
  const quoteStoreRef = useRef<Map<string, QuoteRef>>(new Map())
  const seenQuotesRef = useRef<WeakSet<QuoteRef>>(new WeakSet())
  const nextQidRef = useRef(1)
  const agents = useApp((s) => s.agents)
  const skills = useApp((s) => s.skills)
  const packs = useApp((s) => s.packs)

  const saveSelection = useCallback(() => {
    const el = editorRef.current
    const sel = window.getSelection()
    if (!el || !sel || sel.rangeCount === 0) return
    if (el.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange()
    }
  }, [])

  const syncFromDom = useCallback(() => {
    const el = editorRef.current
    if (!el) return
    const hasChips = el.querySelector('[data-qid]') !== null
    const rawText = (el.textContent ?? '').replace(/\u200B/g, '')
    if (!hasChips && !rawText) {
      if (el.innerHTML !== '') el.innerHTML = ''
    }
    const { text: serialized, orderedQuotes } = serializeEditor(el, quoteStoreRef.current)
    setText(serialized)
    setChipCount(orderedQuotes.length)
    setBeforeCaret(getTextBeforeCaret(el))
    saveSelection()
  }, [saveSelection])

  useEffect(() => {
    if (autoFocus) editorRef.current?.focus()
  }, [autoFocus])

  // Insert newly added QuoteRefs inline at the user's cursor as atomic chips.
  useEffect(() => {
    const el = editorRef.current
    if (!el || !quotes.length) return
    const fresh = quotes.filter((q) => !seenQuotesRef.current.has(q))
    if (!fresh.length) return

    let range = savedRangeRef.current
    if (!range || !el.contains(range.startContainer)) {
      range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
    } else {
      range = range.cloneRange()
    }

    let lastSpace: Text | null = null
    for (const q of fresh) {
      seenQuotesRef.current.add(q)
      const qid = String(nextQidRef.current++)
      quoteStoreRef.current.set(qid, q)
      const chip = createChipNode(qid, q)
      const space = document.createTextNode(' ')
      range.deleteContents()
      range.insertNode(space)
      range.insertNode(chip)
      range.setStartAfter(space)
      range.collapse(true)
      lastSpace = space
    }

    if (lastSpace) {
      const sel = window.getSelection()
      const caretRange = document.createRange()
      caretRange.setStart(lastSpace, lastSpace.data.length)
      caretRange.collapse(true)
      savedRangeRef.current = caretRange.cloneRange()
      el.focus()
      if (sel) {
        sel.removeAllRanges()
        sel.addRange(caretRange)
      }
    }
    syncFromDom()
  }, [quotes, syncFromDom])

  useEffect(() => {
    if (!draft) return
    const el = editorRef.current
    if (el) {
      quoteStoreRef.current.clear()
      el.innerHTML = ''
      if (draft.text) {
        el.appendChild(document.createTextNode(draft.text))
      }
      requestAnimationFrame(() => {
        el.focus()
        const sel = window.getSelection()
        const range = document.createRange()
        range.selectNodeContents(el)
        range.collapse(false)
        savedRangeRef.current = range.cloneRange()
        if (sel) {
          sel.removeAllRanges()
          sel.addRange(range)
        }
        syncFromDom()
      })
    }
    if (draft.files) setFiles(draft.files)
  }, [draft, syncFromDom])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.key === '/' && t?.tagName !== 'TEXTAREA' && t?.tagName !== 'INPUT' && !t?.isContentEditable) {
        e.preventDefault()
        editorRef.current?.focus()
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const mention = beforeCaret.match(/(^|\s)@([\w-]*)$/)
  const slash = beforeCaret.match(/^\/([\w -]*)$/)
  let suggestions: Suggestion[] = []
  if (mention) {
    // Active agents matching the @query.
    const q = mention[2].toLowerCase()
    const others = agents.filter((a) => a.ready && !crew.includes(a.id)).map((a) => a.id)
    suggestions = [...crew, ...others]
      .map((id) => agentOf(id, agents))
      .filter((a) => a.id.startsWith(q) || a.short.toLowerCase().startsWith(q))
      .map((a) => ({ key: `agent:${a.id}`, label: a.short, hint: crew.includes(a.id) ? a.good : `Joins for this message. ${a.good}`, insert: `@${a.id} `, mark: a.mark }))
  } else if (slash) {
    const q = slash[1].toLowerCase()
    const checks = packs.find((p) => p.id === pack)?.checks ?? []
    suggestions = [
      ...checks.map((c) => ({ key: c.command, label: c.label, hint: c.command, insert: `!${c.command}` })),
      ...skills.map((s) => ({ key: s.id, label: s.name, hint: `Skill, ${s.steps.length} steps`, insert: `${s.brief}\n\nSteps that worked last time:\n${s.steps.map((x) => `- ${x}`).join('\n')}` })),
      ...PLAYBOOKS.map((p) => ({ key: `p-${p.id}`, label: p.name, hint: `${p.field} · ${p.line}`, insert: fillPlaybook(p, '') })),
    ].filter((s) => s.label.toLowerCase().includes(q) || s.hint.toLowerCase().includes(q)).slice(0, 8)
  }

  const pickSuggestion = (s: Suggestion) => {
    const el = editorRef.current
    if (!el) return
    el.focus()
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
      if (savedRangeRef.current && el.contains(savedRangeRef.current.startContainer)) {
        sel?.removeAllRanges()
        sel?.addRange(savedRangeRef.current)
      }
    }
    const activeSel = window.getSelection()
    const triggerLen = mention ? mention[2].length + 1 : slash ? slash[1].length + 1 : 0
    if (activeSel && activeSel.rangeCount > 0 && activeSel.anchorNode?.nodeType === Node.TEXT_NODE && triggerLen > 0) {
      const node = activeSel.anchorNode as Text
      const end = activeSel.anchorOffset
      const start = Math.max(0, end - triggerLen)
      const val = node.data
      node.data = val.slice(0, start) + s.insert + val.slice(end)
      const nextPos = start + s.insert.length
      const nextRange = document.createRange()
      nextRange.setStart(node, nextPos)
      nextRange.collapse(true)
      activeSel.removeAllRanges()
      activeSel.addRange(nextRange)
      savedRangeRef.current = nextRange.cloneRange()
    } else {
      document.execCommand('insertText', false, s.insert)
    }
    setAt(0)
    syncFromDom()
  }

  const shell = text.startsWith('!')
  const submit = () => {
    const el = editorRef.current
    const { text: serialized, orderedQuotes } = el ? serializeEditor(el, quoteStoreRef.current) : { text, orderedQuotes: [] }
    const trimmed = serialized.trim()
    if (!trimmed && !files.length && !orderedQuotes.length) return
    onSend(
      trimmed || (orderedQuotes.length ? '@[Quote 1]' : 'Have a look at the attached files.'),
      files.length ? files : undefined,
      orderedQuotes.length ? orderedQuotes : undefined,
    )
    if (el) el.innerHTML = ''
    quoteStoreRef.current.clear()
    savedRangeRef.current = null
    setText('')
    setBeforeCaret('')
    setChipCount(0)
    setFiles([])
    onClearQuotes?.()
  }

  const hasContent = Boolean(text.trim() || files.length || chipCount > 0)
  const ready = crew.filter((id) => !unavailable(agentOf(id, agents)))
  const readyAgents = ready.map((id) => agentOf(id, agents))
  const toggle = (id: string) => setCrew(crew.includes(id) ? (crew.length > 1 ? crew.filter((w) => w !== id) : crew) : [...crew, id])
  const listed = [...agents].filter((a) => a.found || crew.includes(a.id)).sort((a, b) => Number(!!unavailable(a)) - Number(!!unavailable(b)))
  const crewMenuFooter = (
    <>
      {!listed.length && <div className="menunote">No Kimi or Codex accounts ready yet.</div>}
      <div className="sep" />
      <button className="item" onClick={() => dispatchEvent(new CustomEvent('hs:go', { detail: { name: 'cookies' } }))}>
        <span className="grow"><b>Cookies</b><span>Manage your Kimi &amp; Codex logins</span></span>
      </button>
    </>
  )

  return (
    <div className={`composer${shell ? ' shell' : ''}${arena ? ' arena' : ''}${over ? ' over' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files) }}>
      {files.length > 0 && (
        <div className="attached">
          {files.map((f) => (
            <span key={f} className="file" title={f}>
              <Thumb path={f} />
              <span>{f.split(/[\\/]/).pop()}</span>
              <button onClick={() => setFiles(files.filter((x) => x !== f))} aria-label="Remove"><IconClose /></button>
            </span>
          ))}
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="suggest" role="listbox">
          {suggestions.map((s, i) => (
            <button key={s.key} role="option" aria-selected={i === at % suggestions.length} className={i === at % suggestions.length ? 'on' : ''}
              onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); pickSuggestion(s) }}>
              {s.mark && <Mark seed={s.mark} size={12} />}<b>{s.label}</b><span>{s.hint}</span>
            </button>
          ))}
        </div>
      )}
      <div
        ref={editorRef}
        className="composer-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        spellCheck
        data-placeholder={placeholder ?? 'Message the room'}
        onInput={() => { setAt(0); syncFromDom() }}
        onKeyUp={syncFromDom}
        onMouseUp={syncFromDom}
        onBlur={saveSelection}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            take(e.clipboardData.files)
            return
          }
          e.preventDefault()
          const plain = e.clipboardData.getData('text/plain')
          if (plain) document.execCommand('insertText', false, plain)
          syncFromDom()
        }}
        onKeyDown={(e) => {
          if (suggestions.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); return setAt(at + 1) }
            if (e.key === 'ArrowUp') { e.preventDefault(); return setAt(at - 1 + suggestions.length) }
            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); return pickSuggestion(suggestions[at % suggestions.length]) }
          }
          if (e.key === 'Enter' && e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            document.execCommand('insertText', false, '\n')
            syncFromDom()
            return
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <div className="cbar">
        <Menu label="Agents in this room" button={<><span className="stack">{crew.map((w) => <span key={w}><Mark seed={agentOf(w, agents).mark} size={12} /></span>)}</span><span className="agentlbl">{crew.length === 1 ? agentOf(crew[0], agents).short : `${crew.length} agents`}</span></>}>
          {() => (
            <CrewMenu listed={listed} crew={crew} toggle={toggle} promote={(id) => setCrew([id, ...crew.filter((w) => w !== id)])} footer={crewMenuFooter} />
          )}
        </Menu>
        {!compact && setArena && crew.length > 1 && !shell && (
          <button className={`pill split${arena ? ' open' : ''}`} onClick={() => setArena(!arena)} aria-pressed={arena} title="Everyone answers on their own, you keep the best">
            <IconSplit />Side by side
          </button>
        )}
        {shell && <span className="shellnote">Runs on {machine()}</span>}
        {!shell && ready.length < crew.length && <span className="shellnote">{crew.length - ready.length} unavailable</span>}
        <span className="spacer" />
        {!shell && <ThinkMenu crewAgents={readyAgents} />}
        {!shell && <button className="iconbtn" onClick={attach} aria-label="Attach files" title="Attach files, or drop and paste them"><IconClip /></button>}
        <ModePicker value={access} onChange={setAccess} />
        {busy && !hasContent && onStop
          ? <button className="send stop" onClick={onStop} aria-label="Stop" title="Stop (Esc)"><IconStop /></button>
          : <button className="send" disabled={!hasContent} onClick={submit} aria-label="Send"><IconUp /></button>}
      </div>
    </div>
  )
}
