import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type MouseEvent } from 'react'
import { Band } from '../ui/Band'
import { Logo } from '../ui/Logo'
import { flow } from '../App'
import { readAvatar } from '../lib/avatar'
import { reason, reload, useApp } from '../lib/desk'

const STEPS = 3
const r = (i: number) => ({ '--i': i }) as CSSProperties

export function Onboarding(props: {
  onDone: (folder: string | null) => void; workspace: string; theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light', e?: MouseEvent) => void
}) {
  const { onDone, theme, setTheme } = props
  const [step, setStep] = useState(0)
  const [label, setLabel] = useState('')
  const [leaving, setLeaving] = useState(false)
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const next = () => flow(() => setStep((s) => Math.min(STEPS - 1, s + 1)))
  const back = () => flow(() => setStep((s) => Math.max(0, s - 1)))
  const done = () => {
    setLeaving(true)
    if (doneTimer.current) clearTimeout(doneTimer.current)
    doneTimer.current = setTimeout(() => onDone(null), 560)
  }
  useEffect(() => () => { if (doneTimer.current) clearTimeout(doneTimer.current) }, [])

  useEffect(() => {
    if (step === 0) setLabel('')
    if (step === 1) setLabel('optional profile')
    if (step === 2) setLabel(theme === 'dark' ? 'ink on black' : 'ink on paper')
  }, [step, theme])

  return (
    <div className={`onboard${leaving ? ' leaving' : ''}`}>
      <div className="obdrag" />
      <div className="obcol">
        <Band rows={18} word={step === 0 ? 'SUNLESS' : undefined} label={label} className="obband" />
        <div className="obsteps" aria-label={`Step ${step + 1} of ${STEPS}`}>
          {Array.from({ length: STEPS }, (_, i) => <i key={i} className={i < step ? 'on' : i === step ? 'cur' : ''}><b /></i>)}
          {step > 0 && <button className="obback" onClick={back}>Back</button>}
        </div>
        {step === 0 && <Welcome onNext={next} />}
        {step === 1 && <Profile onNext={next} />}
        {step === 2 && <Look theme={theme} setTheme={setTheme} onDone={done} />}
      </div>
    </div>
  )
}

function useEnter(fn: () => void, when = true) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!when) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.defaultPrevented && !(e.target as HTMLElement)?.closest?.('button, a, input, textarea, select, [contenteditable=true]')) ref.current() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [when])
}

function Welcome({ onNext }: { onNext: () => void }) {
  useEnter(onNext)
  return (
    <div className="obpage first">
      <Logo size={30} className="oblogo rise" />
      <h1 className="rise" style={r(0)}>Kimi &amp; Codex, zero clutter.</h1>
      <p className="rise" style={r(1)}>Sunless stacks your Kimi &amp; ChatGPT/Codex accounts and gives you a live OpenAI-compatible Access URL for JanitorAI RP, plus rooms right in the app.</p>
      <div className="obfacts rise" style={r(2)}>
        <span><b>Cookies</b>Sign in to Kimi (Google login) or ChatGPT / Codex</span>
        <span><b>Access Link</b>One-click HTTPS link for JanitorAI that stays online</span>
        <span><b>Rooms</b>Chat directly with Kimi or Codex in the same clean workspace</span>
      </div>
      <button className="btn big rise" style={r(3)} onClick={onNext}>Get started <kbd>↵</kbd></button>
    </div>
  )
}

function Profile({ onNext }: { onNext: () => void }) {
  const current = useApp((s) => s.settings.profile)
  const [name, setName] = useState(current?.name ?? '')
  const [avatar, setAvatar] = useState(current?.avatar ?? '')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const pickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setErr('')
    try { setAvatar(await readAvatar(file)) } catch (ex) { setErr(reason(ex, 'Could not load that image.')) }
  }

  const saveAndNext = async () => {
    const clean = name.trim()
    if (!clean && !avatar) { onNext(); return }
    setSaving(true)
    setErr('')
    try {
      await reload.settings({ profile: { ...(clean ? { name: clean } : {}), ...(avatar ? { avatar } : {}) } })
      setSaving(false)
      onNext()
    } catch (ex) {
      setSaving(false)
      setErr(reason(ex, 'Could not save profile.'))
    }
  }

  useEnter(saveAndNext, !saving)

  return (
    <div className="obpage">
      <h1 className="rise" style={r(0)}>Set up your profile</h1>
      <p className="rise" style={r(1)}>Add a username and profile picture for your rooms, or skip and set it later.</p>
      <div className="obprofile rise" style={r(2)}>
        <button type="button" className="obavatar" onClick={() => fileRef.current?.click()} title="Choose profile picture">
          {avatar ? <img src={avatar} alt="Profile preview" /> : <span>PFP</span>}
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickFile} />
        <div className="obpfpact">
          <div className="row">
            <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>{avatar ? 'Change picture' : 'Upload picture'}</button>
            {avatar && <button type="button" className="btn small quiet" onClick={() => { setAvatar(''); setErr('') }}>Remove</button>}
          </div>
          <small>Optional PNG, JPG, or WebP.</small>
        </div>
      </div>
      <label className="field rise" style={r(2)}>
        <span>Username</span>
        <input type="text" value={name} onChange={(e) => { setName(e.target.value); setErr('') }} placeholder="Optional display name" onKeyDown={(e) => { if (e.key === 'Enter') saveAndNext() }} />
      </label>
      {err && <p className="pferr rise" role="alert" style={r(2)}>{err}</p>}
      <div className="obactions rise" style={r(3)}>
        <button className="btn big" disabled={saving} onClick={saveAndNext}>Continue <kbd>↵</kbd></button>
        <button className="btn quiet" disabled={saving} onClick={onNext}>Skip</button>
      </div>
    </div>
  )
}

function Look({ theme, setTheme, onDone }: { theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light', e?: MouseEvent) => void; onDone: () => void }) {
  useEnter(onDone)
  return (
    <div className="obpage">
      <h1 className="rise" style={r(0)}>Dark or light?</h1>
      <p className="rise" style={r(1)}>Change it any time in Settings.</p>
      <div className="looks rise" style={r(2)}>
        {(['dark', 'light'] as const).map((t) => (
          <button key={t} className={`lookcard ${t}${theme === t ? ' on' : ''}`} onClick={(e) => setTheme(t, e)} aria-pressed={theme === t}>
            <span className="mini" aria-hidden="true">
              <span className="mside"><i /><i /><i /></span>
              <span className="msheet"><i className="l1" /><i className="l2" /><i className="l3" /><i className="mbox" /></span>
            </span>
            <b>{t === 'dark' ? 'Dark' : 'Light'}</b>
          </button>
        ))}
      </div>
      <button className="btn big rise" style={r(3)} onClick={onDone}>Open Sunless <kbd>↵</kbd></button>
    </div>
  )
}
