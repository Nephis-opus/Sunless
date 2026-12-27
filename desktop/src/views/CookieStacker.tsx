import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CookieProvider, CookieStackResult, StackedAccount, SubscriptionAccount } from '../../shared/types'
import { ago, desk, reason, reload, useApp } from '../lib/desk'
import { AsciiWaves } from '../ui/AsciiWaves'
import { Loader, Mark, QuotaMeters, Sure } from '../ui/bits'
import { IconCheck, IconClose, IconCopy, IconDownload, IconGear, IconPanel, IconUpload } from '../ui/icons'

const SAVED_TAB = 'sl.cookietab'

type CodexDevice = {
  deviceAuthId: string
  userCode: string
  intervalSec: number
  verifyUrl: string
}

const KIMI_GUIDE_STEPS = [
  {
    num: 1,
    title: 'Click "Sign in with Kimi" (or "Add another account")',
    note: 'No DevTools, no copying tokens, no manual setup',
    detail: 'Press the white button in Kimi accounts to open the built-in kimi.ai login window.',
  },
  {
    num: 2,
    title: 'Log in with your Google (Gmail) account',
    note: 'Uses kimi.ai — no phone number needed',
    detail: 'Sign in with Gmail just like any normal site. Adding 2–3 free accounts helps you avoid rate limits.',
  },
  {
    num: 3,
    title: 'Let Sunless handle the rest automatically',
    note: 'The login window closes itself once finished',
    detail: 'Sunless automatically captures and verifies your Kimi session tokens and marks the account Ready.',
  },
  {
    num: 4,
    title: '100% local & private on your device',
    note: 'Nothing is ever sent to anyone else',
    detail: 'Your account tokens stay encrypted strictly on your own computer — nothing goes to the developer or any third party. Sunless is built to be open source so anyone can verify how it works.',
  },
] as const

const CODEX_GUIDE_STEPS = [
  {
    num: 1,
    title: 'Click "Sign in with ChatGPT" (or "Add account")',
    note: 'Works with ChatGPT Plus & Pro subscriptions',
    detail: 'Sunless requests a one-time device code and opens auth.openai.com in your default browser.',
  },
  {
    num: 2,
    title: 'Enter the code shown in Sunless',
    note: 'No API key required',
    detail: 'Approve the sign-in in your browser. Sunless detects authorization automatically and adds the account.',
  },
  {
    num: 3,
    title: 'Or import ~/.codex/auth.json',
    note: 'One click if you already use Codex CLI',
    detail: 'Press "Import CLI" inside More options (gear icon) to pull your existing local Codex login directly.',
  },
  {
    num: 4,
    title: '100% local & private on your device',
    note: 'Encrypted via OS keychain',
    detail: 'Your OAuth tokens stay strictly on your own computer and rotate automatically when quotas run low.',
  },
] as const

export function CookieStacker({ say }: { say: (text: string) => void }) {
  const agents = useApp((s) => s.agents)
  const [provider, setProvider] = useState<CookieProvider>(() => {
    try { return localStorage.getItem(SAVED_TAB) === 'codex' ? 'codex' : 'kimi' } catch { return 'kimi' }
  })
  const [accounts, setAccounts] = useState<StackedAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [autoGuideOpen, setAutoGuideOpen] = useState(false)
  const [kimiBusy, setKimiBusy] = useState(false)
  const [codexBusy, setCodexBusy] = useState(false)
  const [codexChecking, setCodexChecking] = useState(false)
  const [device, setDevice] = useState<CodexDevice | null>(null)
  const [copiedCode, setCopiedCode] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false)
  const [checkingCookies, setCheckingCookies] = useState(false)

  const listRef = useRef<HTMLDivElement | null>(null)
  const [listFade, setListFade] = useState<'none' | 'top' | 'bottom' | 'both'>('none')

  const codexAgent = useMemo(() => agents.find((a) => a.id === 'codex-oauth'), [agents])
  const codexAccounts: SubscriptionAccount[] = useMemo(() => {
    if (codexAgent?.subscription?.accounts?.length) return codexAgent.subscription.accounts
    if (codexAgent?.subscription?.account) {
      return [{
        id: 'active',
        account: codexAgent.subscription.account,
        tier: codexAgent.subscription.tier,
        quotaPct: codexAgent.subscription.quotaPct,
        quotaDetail: codexAgent.subscription.quotaDetail,
        resetAt: codexAgent.subscription.resetAt,
        active: true,
        ready: codexAgent.ready,
      }]
    }
    return []
  }, [codexAgent])

  const switchProvider = (next: CookieProvider) => {
    setProvider(next)
    setMoreOpen(false)
    try { localStorage.setItem(SAVED_TAB, next) } catch {}
  }

  const updateListFade = useCallback(() => {
    const el = listRef.current
    if (!el) return
    if (el.scrollHeight - el.clientHeight <= 4) { setListFade('none'); return }
    const hasTop = el.scrollTop > 4
    const hasBottom = el.scrollTop + el.clientHeight < el.scrollHeight - 4
    setListFade(hasTop && hasBottom ? 'both' : hasTop ? 'top' : hasBottom ? 'bottom' : 'none')
  }, [])

  useEffect(() => {
    updateListFade()
    const el = listRef.current
    if (!el) return
    const ro = new ResizeObserver(updateListFade)
    ro.observe(el)
    return () => ro.disconnect()
  }, [provider, accounts.length, codexAccounts.length, loading, updateListFade])

  const load = useCallback(async () => {
    try {
      const list = await desk.call('cookies:list', 'kimi') as StackedAccount[]
      setAccounts(Array.isArray(list) ? list : [])
    } catch (e) {
      say(reason(e))
    } finally {
      setLoading(false)
    }
  }, [say])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!moreOpen) {
      setConfirmSignOutAll(false)
      return
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])

  useEffect(() => {
    if (!confirmSignOutAll) return
    const t = window.setTimeout(() => setConfirmSignOutAll(false), 3500)
    return () => window.clearTimeout(t)
  }, [confirmSignOutAll])

  // Poll OpenAI device-code authorization while active.
  useEffect(() => {
    if (!device) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let waitSec = Math.max(2, device.intervalSec || 5)

    const tick = async () => {
      if (cancelled) return
      try {
        const res = await desk.call('oauth:codex:poll', device) as { status: string; extraSec?: number; message?: string }
        if (cancelled) return
        if (res.status === 'authorized') {
          setDevice(null)
          setCodexBusy(false)
          await reload.agents()
          say('ChatGPT / Codex account connected')
          return
        }
        if (res.status === 'slow_down') waitSec += res.extraSec ?? 5
        else if (res.status === 'expired' || res.status === 'error') {
          setDevice(null)
          setCodexBusy(false)
          say(res.message || 'Codex sign-in expired')
          return
        }
      } catch (e) {
        if (!cancelled) {
          setDevice(null)
          setCodexBusy(false)
          say(reason(e))
        }
        return
      }
      if (!cancelled) timer = setTimeout(tick, waitSec * 1000)
    }

    timer = setTimeout(tick, waitSec * 1000)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [device, say])

  const remove = async (id: string) => {
    try {
      const res = await desk.call('cookies:remove', id) as { removed: boolean; accounts: StackedAccount[] }
      setAccounts(res.accounts.filter((a) => a.provider === 'kimi'))
      if (res.removed) {
        void reload.agents()
        say('Account removed from vault')
      }
    } catch (e) {
      say(reason(e))
    }
  }

  const signInKimi = async () => {
    setKimiBusy(true)
    try {
      const had = accounts.length > 0
      const res = await desk.call('kimi:signin') as { ok: boolean; email?: string; verified?: boolean; warning?: string; result: CookieStackResult }
      if (res?.result?.accounts) setAccounts(res.result.accounts.filter((a) => a.provider === 'kimi'))
      else await load()
      void reload.agents()
      if (res?.warning) {
        say(`Kimi saved with warning: ${res.warning}`)
      } else {
        say(res?.email ? `Kimi connected: ${res.email}` : (had ? 'Kimi account added to stack' : 'Signed in with Kimi'))
      }
    } catch (e) {
      say(reason(e))
    } finally {
      setKimiBusy(false)
    }
  }

  const startCodexDevice = async () => {
    setCodexBusy(true)
    try {
      const s = await desk.call('oauth:codex:start') as CodexDevice
      setDevice(s)
    } catch (e) {
      setCodexBusy(false)
      say(reason(e))
    }
  }

  const importLocalCodex = async () => {
    setCodexBusy(true)
    try {
      const res = await desk.call('oauth:codex:import') as { ok: boolean }
      if (res?.ok) {
        await reload.agents()
        say('Imported ~/.codex/auth.json')
      } else {
        say('No ~/.codex/auth.json found on this computer')
      }
    } catch (e) {
      say(reason(e))
    } finally {
      setCodexBusy(false)
    }
  }

  const useCodexAccount = async (id: string, label: string) => {
    try {
      await desk.call('oauth:codex:use', id)
      await reload.agents()
      say(`Switched active Codex account to ${label}`)
    } catch (e) {
      say(reason(e))
    }
  }

  const removeCodexAccount = async (id: string) => {
    try {
      await desk.call('oauth:codex:remove', id)
      await reload.agents()
      say('Codex account removed')
    } catch (e) {
      say(reason(e))
    }
  }

  const checkCodex = async () => {
    setCodexChecking(true)
    try {
      const r = await desk.call('agents:test', 'codex-oauth') as { ok: boolean; note?: string; error?: string }
      await reload.agents()
      if (r.ok) say(r.note || 'Codex accounts ready')
      else say(r.error || 'Codex check failed')
    } catch (e) {
      say(reason(e))
    } finally {
      setCodexChecking(false)
    }
  }

  const copyDeviceCode = async () => {
    if (!device?.userCode) return
    try {
      await navigator.clipboard?.writeText(device.userCode)
      setCopiedCode(true)
      say(`Copied code ${device.userCode}`)
      window.setTimeout(() => setCopiedCode(false), 1800)
    } catch {
      say('Could not copy to clipboard')
    }
  }

  const exportBackup = async () => {
    try {
      const res = await desk.call('cookies:export') as { path: string | null; total: number }
      if (!res.total) { say('No stacked accounts to export'); return }
      if (res.path) say(`Exported ${res.total} account${res.total === 1 ? '' : 's'}`)
    } catch (e) {
      say(reason(e))
    }
  }

  const importBackup = async () => {
    try {
      const res = await desk.call('cookies:import') as CookieStackResult | null
      if (!res) return
      setAccounts(res.accounts.filter((a) => a.provider === 'kimi'))
      const imported = res.added + res.updated
      say(imported ? `Imported ${imported} account${imported === 1 ? '' : 's'}` : 'No new accounts imported')
      void reload.agents()
    } catch (e) {
      say(reason(e))
    }
  }

  const guideSteps = provider === 'codex' ? CODEX_GUIDE_STEPS : KIMI_GUIDE_STEPS

  return (
    <div className={`cookieview${autoGuideOpen ? ' withguide' : ''}`}>
    <div className="cookieleft">
    <AsciiWaves />
    <div className="cookiecorner" data-tour="cookie-guide">
      {!autoGuideOpen && (
        <span className="guidebtn-hint" aria-hidden="true">
          <span className="guidebtn-label">Press here for guide</span>
          <svg className="guidebtn-arrow" viewBox="0 0 64 30" fill="none">
            <path
              d="M4 18 C 14 26, 28 24, 30 12 C 31 5, 21 5, 21 13 C 21 22, 42 22, 57 15"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M50 9 L 58 15 L 51 22"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      )}
      <button
        className={`iconbtn${autoGuideOpen ? ' on' : ''}`}
        onClick={() => setAutoGuideOpen((v) => !v)}
        aria-label="Guide panel"
        aria-pressed={autoGuideOpen}
        title={autoGuideOpen ? 'Hide guide' : 'Show guide'}
      >
        <IconPanel />
      </button>
    </div>
    <div className="page cookiepage">
      <div className="pagebody">
        <header className="pagehead row rise">
          <div className="grow">
            <h1>Cookies</h1>
          </div>
          <div className="seg cookietabs" role="tablist" aria-label="Account provider">
            <button
              type="button"
              role="tab"
              aria-selected={provider === 'kimi'}
              className={provider === 'kimi' ? 'on' : ''}
              onClick={() => switchProvider('kimi')}
            >
              <Mark seed="kimi" size={12} />
              <span>Kimi</span>
              <span className="cookietab-count">{accounts.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={provider === 'codex'}
              className={provider === 'codex' ? 'on' : ''}
              onClick={() => switchProvider('codex')}
            >
              <Mark seed="codex" size={12} />
              <span>Codex</span>
              <span className="cookietab-count">{codexAccounts.length}</span>
            </button>
          </div>
        </header>

        {provider === 'kimi' ? (
          <section className="cookiesect rise" style={{ '--i': 1 } as CSSProperties}>
            <div className="cookiesecthead">
              <div className="row">
                <Mark seed="kimi" size={18} />
                <h2>Kimi accounts</h2>
                <span className="tag">{accounts.length}</span>
              </div>
              <div className="row wrap">
                <button
                  className="btn small"
                  disabled={kimiBusy}
                  onClick={signInKimi}
                  title={accounts.length > 0 ? 'Add another Kimi account' : 'Open Kimi sign-in window'}
                >
                  {kimiBusy ? <Loader size={10} /> : (accounts.length > 0 ? 'Add another account' : 'Sign in with Kimi')}
                </button>
                {accounts.length > 0 && (
                  <button
                    className="btn small quiet"
                    disabled={checkingCookies}
                    onClick={async () => {
                      setCheckingCookies(true)
                      try {
                        const res = await desk.call('cookies:check', 'kimi') as { working: number; total: number; accounts: StackedAccount[] }
                        if (Array.isArray(res.accounts)) setAccounts(res.accounts.filter((a) => a.provider === 'kimi'))
                        void reload.agents()
                        say(`${res.working}/${res.total} accounts ready`)
                      } catch (e) {
                        say(reason(e))
                      } finally {
                        setCheckingCookies(false)
                      }
                    }}
                  >
                    {checkingCookies ? <><Loader size={10} />Checking</> : 'Check accounts'}
                  </button>
                )}
                <button
                  type="button"
                  className={`iconbtn cookiegear${moreOpen ? ' on' : ''}`}
                  onClick={() => setMoreOpen(true)}
                  aria-label="More options"
                  title="More options"
                >
                  <IconGear />
                </button>
              </div>
            </div>

            {loading ? (
              <div className="cookieempty"><Loader size={14} /></div>
            ) : accounts.length === 0 ? (
              <p className="cookieempty">No Kimi accounts yet. Click Sign in with Kimi (tip: adding 2–3 accounts helps avoid limits).</p>
            ) : (
              <div className="agents">
                <div
                  ref={listRef}
                  className="cookie-list-scroll ag-fade-scroll"
                  data-fade={listFade}
                  onScroll={updateListFade}
                >
                  {accounts.map((acc) => {
                    const needsRelogin = acc.status === 'warning'
                    const rowStatus = needsRelogin ? 'error' : 'active'
                    const badgeText = needsRelogin ? 'Sign in again' : 'Ready'
                    const detail = formatMeta(acc)
                    return (
                      <div key={acc.id} className="setting cookierow" data-status={rowStatus}>
                        <Mark seed="kimi" size={20} />
                        <div className="grow">
                          <div className="row wrap">
                            <b>{acc.name}</b>
                            <span className="tag">{acc.plan}</span>
                            <span className={`tag ${needsRelogin ? 'warn' : 'active'}`}>{badgeText}</span>
                          </div>
                          <span className="mono">{acc.masked}{detail ? ` · ${detail}` : ''} · {ago(acc.updatedAt)}</span>
                          {acc.warning && <span className="hint warn">{acc.warning}</span>}
                        </div>
                        <div className="row">
                          {needsRelogin && (
                            <button className="btn small" disabled={kimiBusy} onClick={signInKimi}>
                              Sign in again
                            </button>
                          )}
                          <Sure className="btn small quiet danger" label="Remove account" act={() => remove(acc.id)}>
                            {(sure) => (sure ? 'Click to remove' : 'Remove')}
                          </Sure>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="cookiesect rise" style={{ '--i': 1 } as CSSProperties}>
            <div className="cookiesecthead">
              <div className="row">
                <Mark seed="codex" size={18} />
                <h2>Codex accounts</h2>
                <span className="tag">{codexAccounts.length}</span>
              </div>
              <div className="row wrap">
                <button
                  className="btn small"
                  disabled={codexBusy}
                  onClick={startCodexDevice}
                  title={codexAccounts.length > 0 ? 'Add another ChatGPT / Codex account' : 'Sign in with ChatGPT device code'}
                >
                  {codexBusy && !device ? <Loader size={10} /> : (codexAccounts.length > 0 ? 'Add account' : 'Sign in with ChatGPT')}
                </button>
                {codexAccounts.length > 0 && (
                  <button
                    className="btn small quiet"
                    disabled={codexChecking}
                    onClick={checkCodex}
                  >
                    {codexChecking ? <><Loader size={10} />Checking</> : 'Check accounts'}
                  </button>
                )}
                <button
                  type="button"
                  className={`iconbtn cookiegear${moreOpen ? ' on' : ''}`}
                  onClick={() => setMoreOpen(true)}
                  aria-label="More options"
                  title="More options"
                >
                  <IconGear />
                </button>
              </div>
            </div>

            {device && (
              <div className="codexdevice">
                <div className="grow">
                  <b>Waiting for approval in your browser</b>
                  <span className="hint">
                    Open{' '}
                    {/^https:\/\//i.test(device.verifyUrl) ? (
                      <a href={device.verifyUrl} target="_blank" rel="noreferrer">{device.verifyUrl}</a>
                    ) : (
                      <span>{device.verifyUrl}</span>
                    )}{' '}
                    and enter code:
                  </span>
                </div>
                <div className="row">
                  <button type="button" className="btn small quiet mono" onClick={() => void copyDeviceCode()} title="Copy device code">
                    {copiedCode ? <IconCheck /> : <IconCopy />}
                    {device.userCode}
                  </button>
                  <button type="button" className="btn small quiet" onClick={() => { setDevice(null); setCodexBusy(false) }}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {codexAccounts.length === 0 ? (
              <p className="cookieempty">No Codex accounts yet. Click Sign in with ChatGPT or import ~/.codex/auth.json from More options.</p>
            ) : (
              <div className="agents">
                <div
                  ref={listRef}
                  className="cookie-list-scroll ag-fade-scroll"
                  data-fade={listFade}
                  onScroll={updateListFade}
                >
                  {codexAccounts.map((acc) => {
                    const cooling = Boolean(acc.cooldownUntil && acc.cooldownUntil > Date.now())
                    const rowStatus = acc.ready === false ? 'error' : cooling ? 'standby' : 'active'
                    const badgeText = acc.ready === false ? 'Issue' : cooling ? 'Cooldown' : acc.active ? 'Active' : 'Ready'
                    return (
                      <div key={acc.id} className="setting cookierow" data-status={rowStatus}>
                        <Mark seed="codex" size={20} />
                        <div className="grow">
                          <div className="row wrap">
                            <b>{acc.account || 'ChatGPT account'}</b>
                            {acc.tier && <span className="tag">{acc.tier}</span>}
                            <span className={`tag ${rowStatus === 'error' ? 'warn' : 'active'}`}>{badgeText}</span>
                          </div>
                          <QuotaMeters
                            windows={acc.windows}
                            quotaPct={acc.quotaPct}
                            quotaDetail={acc.quotaDetail}
                            cooldownUntil={acc.cooldownUntil}
                          />
                          {acc.note && <span className="hint">{acc.note}</span>}
                        </div>
                        <div className="row">
                          {!acc.active && (
                            <button className="btn small quiet" onClick={() => void useCodexAccount(acc.id, acc.account || 'ChatGPT account')}>
                              Use
                            </button>
                          )}
                          <Sure className="btn small quiet danger" label="Remove account" act={() => void removeCodexAccount(acc.id)}>
                            {(sure) => (sure ? 'Click to remove' : 'Remove')}
                          </Sure>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
    </div>

    {autoGuideOpen && (
      <aside className="panel cookieguidepanel" aria-label={provider === 'codex' ? 'How to connect Codex accounts' : 'How to connect Kimi accounts'}>
        <div className="panelhead cookieguidehead">
          <Mark seed={provider} size={16} />
          <span className="grow">{provider === 'codex' ? 'Connect Codex' : 'How to connect'}</span>
          <button
            type="button"
            className="iconbtn"
            onClick={() => setAutoGuideOpen(false)}
            aria-label="Close guide"
            title="Close guide"
          >
            <IconClose />
          </button>
        </div>
        <div className="cookieguidebody">
          <div className="cstepper">
            {guideSteps.map((step, idx) => (
              <div key={step.num} className="cstep">
                <div className="csteptrack" aria-hidden="true">
                  <span className="cstepdot">{step.num}</span>
                  {idx < guideSteps.length - 1 && <span className="cstepline" />}
                </div>
                <div className="cstepbody">
                  <div className="csteptitle">{step.title}</div>
                  <em className="cstepnote">{step.note}</em>
                  <p className="cstepdesc">{step.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </aside>
    )}

    {moreOpen && (
      <div
        className="scrim center undoscrim cookiescrim"
        role="presentation"
        onMouseDown={(e) => { if (e.target === e.currentTarget) setMoreOpen(false) }}
      >
        <div className="cookiemodal" role="dialog" aria-modal="true" aria-labelledby="cookie-more-title">
          <div className="cookiemodal-head">
            <h3 id="cookie-more-title">More options</h3>
            <button
              type="button"
              className="iconbtn"
              onClick={() => setMoreOpen(false)}
              aria-label="Close"
              title="Close"
            >
              <IconClose />
            </button>
          </div>
          {provider === 'kimi' ? (
            <div className="cookiemodal-list">
              <button
                type="button"
                className="cookiemodal-opt import"
                title="Load saved Kimi accounts from a JSON backup file"
                onClick={() => { setMoreOpen(false); void importBackup() }}
              >
                <span className="cookiemodal-icon"><IconDownload /></span>
                <b>Import</b>
              </button>
              <button
                type="button"
                className="cookiemodal-opt export"
                disabled={accounts.length === 0}
                title={accounts.length === 0 ? 'Add an account first to export' : 'Save your Kimi accounts to a JSON backup file'}
                onClick={() => { setMoreOpen(false); void exportBackup() }}
              >
                <span className="cookiemodal-icon"><IconUpload /></span>
                <b>Export</b>
              </button>
            </div>
          ) : (
            <div className="cookiemodal-list">
              <button
                type="button"
                className="cookiemodal-opt import"
                disabled={codexBusy}
                title="Import your existing login from ~/.codex/auth.json"
                onClick={() => { setMoreOpen(false); void importLocalCodex() }}
              >
                <span className="cookiemodal-icon"><IconDownload /></span>
                <b>Import CLI</b>
              </button>
              <button
                type="button"
                className="cookiemodal-opt export"
                disabled={codexAccounts.length === 0 || codexBusy}
                title={codexAccounts.length === 0 ? 'No Codex accounts signed in' : confirmSignOutAll ? 'Click again to remove all Codex accounts' : 'Remove all Codex accounts from Sunless'}
                onClick={async () => {
                  if (!confirmSignOutAll) {
                    setConfirmSignOutAll(true)
                    return
                  }
                  setConfirmSignOutAll(false)
                  setMoreOpen(false)
                  setCodexBusy(true)
                  try {
                    await desk.call('oauth:signout', 'codex-oauth')
                    await reload.agents()
                    say('Signed out of all Codex accounts')
                  } catch (e) {
                    say(reason(e))
                  } finally {
                    setCodexBusy(false)
                  }
                }}
              >
                <span className="cookiemodal-icon"><IconClose /></span>
                <b>{confirmSignOutAll ? 'Confirm sign out all?' : 'Sign out all'}</b>
              </button>
            </div>
          )}
        </div>
      </div>
    )}
    </div>
  )
}

function formatMeta(acc: StackedAccount): string {
  const parts: string[] = []
  const m = acc.meta ?? {}
  if (typeof m.model_count === 'number' && m.model_count > 0) parts.push(`${m.model_count} models`)
  if (typeof m.email === 'string' && m.email) parts.push(m.email)
  if (typeof m.exp === 'number' && m.exp > 0) {
    parts.push(`exp ${new Date(m.exp * 1000).toLocaleDateString()}`)
  }
  return parts.join(' · ')
}
