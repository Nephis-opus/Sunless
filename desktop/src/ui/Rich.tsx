import { Fragment, memo, useEffect, useState, type ReactNode } from 'react'
import { tokenizeInline, type InlineToken } from '../../shared/markdown'
import { foldChecklists, sincePlan, type Step } from '../../shared/plan'
import { desk, short, useApp } from '../lib/desk'
import { A2UISurface } from './a2ui/A2UISurface'
import { FileChip, isLikelyFileRef } from './FilePane'

function renderTokens(tokens: InlineToken[]): ReactNode[] {
  return tokens.map((tok, i) => {
    switch (tok.t) {
      case 'text': return tok.text
      case 'code': return isLikelyFileRef(tok.text)
        ? <FileChip key={i} path={tok.text} />
        : <code key={i}>{tok.text}</code>
      case 'file': return <FileChip key={i} path={tok.path} label={tok.label} title={tok.path} />
      case 'link': return <a key={i} href={tok.href} target="_blank" rel="noreferrer">{renderTokens(tok.label)}</a>
      case 'bold': return <b key={i}>{renderTokens(tok.children)}</b>
      case 'italic': return <em key={i}>{renderTokens(tok.children)}</em>
      case 'bolditalic': return <b key={i}><em>{renderTokens(tok.children)}</em></b>
      case 'strike': return <del key={i}>{renderTokens(tok.children)}</del>
    }
  })
}

function inline(text: string): ReactNode[] {
  return renderTokens(tokenizeInline(text))
}

type Align = 'left' | 'center' | 'right'

type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; text: string; level?: number }
  | { t: 'hr' }
  | { t: 'quote'; text: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'image'; alt: string; path: string }
  | { t: 'list'; ordered: boolean; start?: number; items: { text: string; check?: boolean; num?: number; depth?: number }[] }
  | { t: 'table'; headers: string[]; aligns: Align[]; rows: string[][] }

function splitCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((c) => c.trim())
}

function parseSeparator(line: string): Align[] | null {
  if (!line.includes('|')) return null
  const cells = splitCells(line)
  if (!cells.length || !cells.every((c) => /^:?-{3,}:?$/.test(c))) return null
  return cells.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'))
}

function InlinePicture({ alt, path }: { alt: string; path: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let alive = true
    desk.call('file:image', path).then((url: string | null) => { if (!alive) return; if (url) setSrc(url); else setMissing(true) })
    return () => { alive = false }
  }, [path])
  if (missing || !src) return null
  return (
    <figure className="picture">
      <button className="frame loaded" onClick={() => desk.call('reveal', path)} title="Open">
        <img src={src} alt={alt || short(path)} />
      </button>
      {alt && <figcaption><span>{alt}</span><code>{short(path)}</code></figcaption>}
    </figure>
  )
}

function blocks(src: string, prior: Pick<Step, 'text' | 'done'>[] = []): Block[] {
  const out: Block[] = []
  const lines = src.replace(/\r/g, '').split('\n')
  let para: string[] = []
  const flush = () => { if (para.length) out.push({ t: 'p', text: para.join('\n') }); para = [] }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fence = line.match(/^\s*```(\S*)/)
    if (fence) {
      flush()
      const body: string[] = []
      while (++i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i])
      out.push({ t: 'code', lang: fence[1], text: body.join('\n') })
      continue
    }
    if (!line.trim()) { flush(); continue }
    if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
      flush()
      out.push({ t: 'hr' })
      continue
    }
    const quote = line.match(/^\s*>\s?(.*)$/)
    if (quote) {
      flush()
      const qLines = [quote[1]]
      while (i + 1 < lines.length) {
        const nextQ = lines[i + 1].match(/^\s*>\s?(.*)$/)
        if (!nextQ) break
        i += 1
        qLines.push(nextQ[1])
      }
      out.push({ t: 'quote', text: qLines.join('\n') })
      continue
    }
    const img = line.match(/^\s*!\[([^\]\n]*)\]\((?!https?:)([^)\n]+)\)\s*$/)
    if (img) { flush(); out.push({ t: 'image', alt: img[1], path: img[2].trim() }); continue }
    const aligns = i + 1 < lines.length && line.includes('|') ? parseSeparator(lines[i + 1]) : null
    if (aligns) {
      flush()
      const headers = splitCells(line)
      const cols = Math.max(headers.length, aligns.length)
      const norm = (row: string[]) => Array.from({ length: cols }, (_, k) => row[k] ?? '')
      const rows: string[][] = []
      i += 1
      while (i + 1 < lines.length && lines[i + 1].includes('|') && lines[i + 1].trim()) {
        i += 1
        rows.push(norm(splitCells(lines[i])))
      }
      out.push({ t: 'table', headers: norm(headers), aligns: Array.from({ length: cols }, (_, k) => aligns[k] ?? 'left'), rows })
      continue
    }
    const head = line.match(/^(#{1,6})\s+(.+)/)
    if (head) { flush(); out.push({ t: 'h', text: head[2], level: head[1].length }); continue }
    const item = line.match(/^(\s*)(?:([-*•])|(\d+)[.)])\s+(?:\[( |x|X)\]\s+)?(.*)$/)
    if (item) {
      flush()
      const depth = Math.min(3, Math.floor((item[1] || '').replace(/\t/g, '  ').length / 2))
      const ordered = !!item[3]
      const num = ordered ? Number(item[3]) : undefined
      const last = out[out.length - 1]
      const entry = { text: item[5], check: item[4] === undefined ? undefined : item[4] !== ' ', ...(num !== undefined ? { num } : {}), ...(depth > 0 ? { depth } : {}) }
      if (last?.t === 'list' && last.ordered === ordered) last.items.push(entry)
      else out.push({ t: 'list', ordered, ...(num !== undefined ? { start: num } : {}), items: [entry] })
      continue
    }
    para.push(line)
  }
  flush()
  const items = (b: Block) => (b.t === 'list' ? b.items : undefined)
  return sincePlan(foldChecklists(out, items), items, prior)
}

// One line of text with code, bold and links, for places that show a single line (the plan).
export function Inline({ text }: { text: string }) {
  return <>{inline(text)}</>
}

// prior: the room's plan before this message, so a repeated checklist shows only what changed.
export const Rich = memo(function Rich({ text, caret = false, prior, eventId }: { text: string; caret?: boolean; prior?: Pick<Step, 'text' | 'done'>[]; eventId?: string }) {
  const [previewHtml, setPreviewHtml] = useState<string | null>(null)
  const a2uiEnabled = useApp((s) => s.settings.a2ui !== false)
  const list = blocks(text, prior)
  return (
    <div className="rich">
      {list.map((b, i) => {
        const end = caret && i === list.length - 1 ? <span className="caret" /> : null
        switch (b.t) {
          case 'p': return <p key={i}>{b.text.split('\n').map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l)}</Fragment>)}{end}</p>
          case 'h': return <h4 key={i} className={b.level && b.level <= 2 ? 'rich-h-major' : undefined}>{inline(b.text)}{end}</h4>
          case 'hr': return <hr key={i} className="rich-hr" />
          case 'quote': return (
            <blockquote key={i} className="rich-quote">
              {b.text.split('\n').map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l)}</Fragment>)}
              {end}
            </blockquote>
          )
          case 'code': {
            if (/^a2ui$/i.test(b.lang.trim())) {
              if (!a2uiEnabled) return null
              return (
                <A2UISurface
                  key={i}
                  raw={b.text}
                  isStreaming={caret && i === list.length - 1}
                  blockKey={`${eventId ?? 'live'}:${i}`}
                />
              )
            }
            const isHtml = /^(html?|svg)$/i.test(b.lang)
            return (
              <div key={i} className="codewrap">
                <pre className="codeblock" data-lang={!isHtml && b.lang ? b.lang : undefined}>{b.text}{end}</pre>
                {isHtml && (
                  <button type="button" className="codepreview" onClick={() => setPreviewHtml(b.text)}>Preview</button>
                )}
              </div>
            )
          }
          case 'table': return (
            <table key={i} className="richtable">
              <thead>
                <tr>{b.headers.map((h, j) => <th key={j} style={{ textAlign: b.aligns[j] }}>{inline(h)}</th>)}</tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri}>{r.map((c, ci) => <td key={ci} style={{ textAlign: b.aligns[ci] }}>{inline(c)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          )
          case 'image': return <InlinePicture key={i} alt={b.alt} path={b.path} />
          case 'list': {
            const isChecklist = b.items.length > 0 && b.items.every((it) => it.check !== undefined)
            if (b.ordered || isChecklist) {
              return (
                <ol key={i} start={b.start} className={isChecklist ? 'rich-steps' : undefined}>
                  {b.items.map((it, j) => (
                    <li key={j} value={it.num} className={`${it.check === true ? 'step-done' : ''}${it.depth ? ' nested' : ''}`.trim() || undefined} style={it.depth ? { marginLeft: it.depth * 18 } : undefined}>
                      <span>{inline(it.text)}</span>
                    </li>
                  ))}
                  {end}
                </ol>
              )
            }
            return (
              <ul key={i}>
                {b.items.map((it, j) => (
                  <li key={j} className={`${it.check === true ? 'step-done' : ''}${it.depth ? ' nested' : ''}`.trim() || undefined} style={it.depth ? { marginLeft: it.depth * 18 } : undefined}>
                    <span>{inline(it.text)}</span>
                  </li>
                ))}
                {end}
              </ul>
            )
          }
        }
      })}
      {caret && !list.length && <span className="caret" />}
      {previewHtml !== null && (
        <div className="scrim" role="dialog" aria-modal="true" onClick={() => setPreviewHtml(null)}>
          <div className="htmlmodal" onClick={(e) => e.stopPropagation()}>
            <div className="row htmlmodalhead">
              <b>HTML Preview</b>
              <button type="button" className="btn small quiet" onClick={() => setPreviewHtml(null)}>Close</button>
            </div>
            <iframe className="htmlframe" title="HTML Preview" sandbox="allow-scripts" srcDoc={previewHtml} />
          </div>
        </div>
      )}
    </div>
  )
})
