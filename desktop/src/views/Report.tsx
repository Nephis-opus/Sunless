import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Report } from '../../shared/types'
import { Loader, Toggle } from '../ui/bits'
import { IconClose } from '../ui/icons'
import { desk, mod, reason } from '../lib/desk'
import type { ReportOpen } from '../lib/report'

const KINDS: { id: Report['kind']; name: string; ask: string; icon: ReactNode }[] = [
  { id: 'bug', name: 'Something broke', ask: 'What were you doing, and what happened instead?', icon: <svg viewBox="0 0 16 16"><path d="M8 2.5v1.2M5.6 4.4 4.5 3.3M10.4 4.4l1.1-1.1M4.5 8H2.5M13.5 8h-2M4.6 11.6l-1.4 1.1M11.4 11.6l1.4 1.1" /><rect x="4.75" y="4.75" width="6.5" height="8.25" rx="3.25" /></svg> },
  { id: 'idea', name: 'An idea', ask: 'What would make Sunless better for you?', icon: <svg viewBox="0 0 16 16"><path d="M6 12.5h4M6.5 14.5h3M8 1.75a4.25 4.25 0 0 0-2.4 7.76c.5.35.9.9.9 1.5v.49h3v-.49c0-.6.4-1.15.9-1.5A4.25 4.25 0 0 0 8 1.75z" /></svg> },
  { id: 'question', name: 'A question', ask: 'Ask anything about how Sunless works.', icon: <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25" /><path d="M6.2 6.3a1.85 1.85 0 1 1 2.6 1.7c-.5.22-.8.66-.8 1.2v.3" /><circle cx="8" cy="11.4" r=".2" strokeWidth="1.6" /></svg> },
]

const ISSUES_URL = 'https://github.com/Nephis-opus/Singularity/issues'

// Local feedback and diagnostics. Reports stay on this machine in reports.jsonl; nothing phones
// home or uploads automatically. Closes on the X, Cancel, a click outside or Escape; ⌘Enter saves.
export function ReportSheet({ open, close, say }: { open: ReportOpen; close: () => void; say: (t: string) => void }) {
  const [kind, setKind] = useState<Report['kind']>(open.kind ?? 'bug')
  const [text, setText] = useState('')
  const [attach, setAttach] = useState(true)
  const [diag, setDiag] = useState('')
  const [peek, setPeek] = useState(false)
  const [state, setState] = useState<'idle' | 'sending' | 'saved'>('idle')
  const area = useRef<HTMLTextAreaElement>(null)
  const ready = !!(text.trim() || open.context)
  const k = KINDS.find((x) => x.id === kind)!
  const diagText = [
    open.context && `What the app showed:\n${open.context}`,
    text.trim() && `Report (${kind}):\n${text.trim()}`,
    attach && diag && `Diagnostics:\n${diag}`,
  ].filter(Boolean).join('\n\n')

  const copyDiag = async () => {
    if (!diagText) return say('Nothing to copy yet')
    try {
      await navigator.clipboard.writeText(diagText)
      say('Diagnostics copied')
    } catch {
      say('Could not copy diagnostics')
    }
  }

  const send = async () => {
    if (!ready || state !== 'idle') return
    setState('sending')
    try {
      const r = await desk.call('report:send', { kind, text: text.trim(), context: open.context, diagnostics: attach ? diag : undefined } satisfies Report)
      if (r && r.ok === false && !r.queued) {
        say('Could not save feedback')
        setState('idle')
        return
      }
      setState('saved')
    } catch (e) {
      say(reason(e))
      setState('idle')
    }
  }
  useEffect(() => {
    desk.call('report:diagnostics').then((d: string) => setDiag(d ?? '')).catch(() => {})
    area.current?.focus()
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  return (
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheetcard fb" role="dialog" aria-label="Save feedback">
        {state === 'saved' ? (
          <div className="fbdone">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" /><path d="M7.5 12.3l3 3 6-6.3" /></svg>
            <b>Saved locally</b>
            <span>Saved to reports.jsonl in your Sunless data folder. You can paste copied diagnostics into an issue if you want to report a bug.</span>
            <div className="row" style={{ marginTop: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              {diagText && <button className="btn small" onClick={copyDiag}>Copy diagnostics</button>}
              <button className="btn small quiet" onClick={() => window.open(ISSUES_URL, '_blank')}>Open GitHub Issues</button>
              <button className="btn small quiet" onClick={close}>Done</button>
            </div>
          </div>
        ) : (
          <>
            <header className="fbhead">
              <div className="grow">
                <h2>Save feedback <span className="fbtag">Beta</span></h2>
                <p>Feedback stays on your computer. Saving writes the report and diagnostics to reports.jsonl locally so nothing phones home.</p>
              </div>
              <button className="iconbtn" onClick={close} aria-label="Close"><IconClose /></button>
            </header>

            <div className="fbkinds" role="radiogroup" aria-label="Kind" style={{ '--at': KINDS.indexOf(k) } as CSSProperties}>
              <i className="fbpill" aria-hidden />
              {KINDS.map((x) => (
                <button key={x.id} role="radio" aria-checked={kind === x.id} className={kind === x.id ? 'on' : ''} onClick={() => { setKind(x.id); area.current?.focus() }}>
                  {x.icon}{x.name}
                </button>
              ))}
            </div>

            {open.context && (
              <div className="fbctx">
                <span>What the app showed</span>
                <pre>{open.context}</pre>
              </div>
            )}

            <label className="fbbox">
              <span>{k.ask}</span>
              <textarea ref={area} rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={open.context ? 'Anything you remember about what led up to it helps.' : 'A sentence or two is plenty.'} />
            </label>

            <div className="fbattach">
              <div className="grow">
                <b>Include system details</b>
                <span>
                  The version, your system and recent errors.{' '}
                  <button className="linkbtn" onClick={() => setPeek(!peek)}>{peek ? 'Hide' : 'See what is saved'}</button>
                  {diagText && <> · <button className="linkbtn" onClick={copyDiag}>Copy diagnostics</button></>}
                </span>
              </div>
              <Toggle on={attach} set={setAttach} label="Include system details" />
            </div>
            {peek && <pre className="fbpeek">{attach ? diag || 'Nothing recorded yet.' : 'Nothing extra is saved.'}</pre>}

            <footer className="fbfoot">
              <span className="grow">Saved only to reports.jsonl on this computer. Nothing is sent automatically.</span>
              <button className="btn small quiet" onClick={close}>Cancel</button>
              <button className="btn small fbsend" disabled={!ready || state === 'sending'} onClick={send}>
                {state === 'sending' ? <Loader size={10} /> : <>Save locally <kbd>{mod}↵</kbd></>}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  )
}
