import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CustomProxySummary } from '../../../shared/types'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { IconCheck, IconClose, IconCopy, IconPlus, IconSearch, IconTrash } from '../../ui/icons'

const STARTERS = [
  { label: 'OpenRouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4' },
  { label: 'DeepSeek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'Ollama', name: 'Ollama Local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.3' },
  { label: 'LM Studio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', model: 'local-model' },
] as const

type DraftState = {
  id?: string
  name: string
  baseUrl: string
  model: string
  apiKey: string
  hasKey: boolean
  clearKey: boolean
  enabled: boolean
}

function emptyDraft(starter?: (typeof STARTERS)[number]): DraftState {
  return {
    id: undefined,
    name: starter?.name ?? '',
    baseUrl: starter?.baseUrl ?? '',
    model: starter?.model ?? '',
    apiKey: '',
    hasKey: false,
    clearKey: false,
    enabled: true,
  }
}

function fromPreset(p: CustomProxySummary): DraftState {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    model: p.model,
    apiKey: '',
    hasKey: p.hasKey,
    clearKey: false,
    enabled: p.enabled !== false,
  }
}

export function OrbitCustomProxyModal({
  activeModelId,
  onClose,
  onUsePreset,
  say,
}: {
  activeModelId?: string
  onClose: () => void
  onUsePreset?: (gatewayModelId: string, presetName: string) => void
  say: (msg: string) => void
}) {
  const [proxies, setProxies] = useState<CustomProxySummary[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string>('__new__')
  const [draft, setDraft] = useState<DraftState>(() => emptyDraft())
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [modelFilter, setModelFilter] = useState('')
  const [showModelList, setShowModelList] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    desk.call('proxy:list')
      .then((res) => {
        if (!alive) return
        const list = Array.isArray(res) ? (res as CustomProxySummary[]) : []
        setProxies(list)
        const activeId = activeModelId?.startsWith('custom/') ? activeModelId.slice('custom/'.length) : ''
        const initial = list.find((p) => p.id === activeId) ?? list[0]
        if (initial) {
          setSelectedId(initial.id)
          setDraft(fromPreset(initial))
        } else {
          setSelectedId('__new__')
          setDraft(emptyDraft())
        }
      })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (showModelList) setShowModelList(false)
        else onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, showModelList])

  useEffect(() => {
    if (!confirmDelId) return
    const t = window.setTimeout(() => setConfirmDelId(null), 3500)
    return () => window.clearTimeout(t)
  }, [confirmDelId])

  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase()
    if (!q) return fetchedModels.slice(0, 120)
    return fetchedModels.filter((m) => m.toLowerCase().includes(q)).slice(0, 120)
  }, [fetchedModels, modelFilter])

  const pickPreset = (p: CustomProxySummary) => {
    setSelectedId(p.id)
    setDraft(fromPreset(p))
    setError('')
    setStatus(null)
    setShowKey(false)
    setFetchedModels([])
    setShowModelList(false)
    setModelFilter('')
    setConfirmDelId(null)
  }

  const startNew = (starter?: (typeof STARTERS)[number]) => {
    setSelectedId('__new__')
    setDraft(emptyDraft(starter))
    setError('')
    setStatus(null)
    setShowKey(false)
    setFetchedModels([])
    setShowModelList(false)
    setModelFilter('')
    setConfirmDelId(null)
  }

  const duplicateCurrent = () => {
    setSelectedId('__new__')
    setDraft((d) => ({
      ...d,
      id: undefined,
      name: d.name ? `${d.name} copy` : '',
      apiKey: '',
      // User can re-enter key for the duplicate if desired, or switch hosts cleanly.
      hasKey: false,
      clearKey: false,
    }))
    setStatus({ ok: true, text: 'Duplicated draft — add key if needed, then Save.' })
    setError('')
  }

  const handleFetchModels = async (openDropdown: boolean) => {
    if (!draft.baseUrl.trim()) {
      setError('Enter a Base URL first.')
      return
    }
    setFetchingModels(true)
    setError('')
    setStatus(null)
    try {
      const res = (await desk.call('proxy:models', {
        id: draft.id,
        baseUrl: draft.baseUrl.trim(),
        apiKey: draft.apiKey.trim() || undefined,
      })) as { ok: boolean; models: string[]; latencyMs: number; error?: string }
      if (!res?.ok) {
        setError(res?.error || 'Could not reach /models on that endpoint.')
        setStatus({ ok: false, text: res?.error || 'Connection failed' })
        return
      }
      setFetchedModels(res.models || [])
      setStatus({ ok: true, text: `Connected · ${res.latencyMs}ms · ${res.models.length} models` })
      if (openDropdown && res.models.length > 0) {
        setModelFilter('')
        setShowModelList(true)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed')
    } finally {
      setFetchingModels(false)
    }
  }

  const handleSave = async (useAfter: boolean) => {
    setError('')
    if (!draft.baseUrl.trim()) {
      setError('Enter a Base URL (e.g. https://openrouter.ai/api/v1).')
      return
    }
    if (!draft.model.trim()) {
      setError('Enter or pick a model ID.')
      return
    }
    setSaving(true)
    try {
      const res = (await desk.call('proxy:save', {
        id: draft.id,
        name: draft.name.trim() || draft.model.trim(),
        baseUrl: draft.baseUrl.trim(),
        model: draft.model.trim(),
        apiKey: draft.apiKey.trim() || undefined,
        clearKey: draft.clearKey || undefined,
        enabled: draft.enabled,
      })) as { ok: boolean; id?: string; error?: string; proxies?: CustomProxySummary[] }
      if (!res?.ok || !res.id) {
        setError(res?.error || 'Could not save preset.')
        return
      }
      const list = Array.isArray(res.proxies) ? res.proxies : proxies
      setProxies(list)
      const saved = list.find((p) => p.id === res.id)
      if (saved) {
        setSelectedId(saved.id)
        setDraft(fromPreset(saved))
      }
      setStatus({ ok: true, text: 'Preset saved' })
      say(`Saved proxy "${saved?.name || draft.name || draft.model}"`)
      if (useAfter && onUsePreset) {
        onUsePreset(`custom/${res.id}`, saved?.name || draft.name || draft.model)
        onClose()
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save preset.')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (confirmDelId !== id) {
      setConfirmDelId(id)
      return
    }
    setConfirmDelId(null)
    try {
      const res = (await desk.call('proxy:delete', id)) as { ok: boolean; proxies?: CustomProxySummary[] }
      const list = Array.isArray(res?.proxies) ? res.proxies : proxies.filter((p) => p.id !== id)
      setProxies(list)
      if (list[0]) pickPreset(list[0])
      else startNew()
      say('Proxy preset deleted')
    } catch {
      setError('Could not delete preset.')
    }
  }

  return createPortal(
    <div className="orbit-modal-backdrop" onClick={onClose}>
      <div
        className="orbit-modal orbit-proxy-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Custom OpenAI-Compatible Proxies"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="orbit-proxy-head">
          <div>
            <h3>Custom Proxies</h3>
            <p>Connect OpenRouter, DeepSeek, Ollama, or any OpenAI-compatible API so every sampling slider drives generation directly.</p>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close"><IconClose /></button>
        </div>

        <div className="orbit-proxy-body">
          {/* Left preset rail */}
          <aside className="orbit-proxy-rail">
            <button
              type="button"
              className={`orbit-proxy-new-btn${selectedId === '__new__' ? ' on' : ''}`}
              onClick={() => startNew()}
            >
              <IconPlus />
              <span>New preset</span>
            </button>

            <div className="orbit-proxy-list">
              {loading ? (
                <div className="orbit-proxy-empty"><Loader size={14} /></div>
              ) : proxies.length === 0 ? (
                <div className="orbit-proxy-empty">No saved presets yet.</div>
              ) : (
                proxies.map((p) => {
                  const isActive = activeModelId === `custom/${p.id}`
                  const isSel = selectedId === p.id
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`orbit-proxy-item${isSel ? ' on' : ''}`}
                      onClick={() => pickPreset(p)}
                    >
                      <span className="orbit-proxy-item-top">
                        <b>{p.name}</b>
                        {isActive && <i className="orbit-proxy-live-dot" title="Active in this chat" />}
                      </span>
                      <span className="orbit-proxy-item-sub">{p.model}</span>
                    </button>
                  )
                })
              )}
            </div>
          </aside>

          {/* Right editor */}
          <div className="orbit-proxy-editor">
            {selectedId === '__new__' && (
              <div className="orbit-proxy-starters">
                {STARTERS.map((st) => (
                  <button
                    key={st.label}
                    type="button"
                    className="orbit-proxy-chip"
                    onClick={() => setDraft((d) => ({ ...d, name: st.name, baseUrl: st.baseUrl, model: st.model }))}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            )}

            <label className="orbit-field">
              <span>Preset name</span>
              <input
                className="orbit-input"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="e.g. OpenRouter — Claude RP"
              />
            </label>

            <label className="orbit-field">
              <span>Base URL</span>
              <input
                className="orbit-input mono"
                value={draft.baseUrl}
                onChange={(e) => {
                  setDraft((d) => ({ ...d, baseUrl: e.target.value }))
                  setStatus(null)
                }}
                placeholder="https://openrouter.ai/api/v1"
                spellCheck={false}
              />
            </label>

            <div className="orbit-field">
              <div className="orbit-proxy-label-row">
                <span>API key</span>
                {draft.hasKey && !draft.clearKey && !draft.apiKey && (
                  <span className="orbit-proxy-keystate">
                    Saved in keychain
                    <button type="button" onClick={() => setDraft((d) => ({ ...d, clearKey: true }))}>Clear</button>
                  </span>
                )}
              </div>
              <div className="orbit-proxy-key-row">
                <input
                  type={showKey ? 'text' : 'password'}
                  className="orbit-input mono"
                  value={draft.apiKey}
                  onChange={(e) => setDraft((d) => ({ ...d, apiKey: e.target.value, clearKey: false }))}
                  placeholder={draft.hasKey && !draft.clearKey ? '•••••••• (leave blank to keep)' : 'Optional for local servers'}
                  spellCheck={false}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <div className="orbit-field">
              <div className="orbit-proxy-label-row">
                <span>Model ID</span>
                <button
                  type="button"
                  className="ghostbtn mono"
                  disabled={fetchingModels || !draft.baseUrl.trim()}
                  onClick={() => void handleFetchModels(true)}
                >
                  {fetchingModels ? 'Fetching…' : 'Fetch models'}
                </button>
              </div>
              <input
                className="orbit-input mono"
                value={draft.model}
                onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value }))}
                placeholder="anthropic/claude-sonnet-4"
                spellCheck={false}
              />
              {showModelList && fetchedModels.length > 0 && (
                <div className="orbit-proxy-modelpick">
                  <div className="orbit-proxy-modelsearch">
                    <IconSearch />
                    <input
                      value={modelFilter}
                      onChange={(e) => setModelFilter(e.target.value)}
                      placeholder={`Filter ${fetchedModels.length} models…`}
                      autoFocus
                    />
                    <button type="button" className="iconbtn" onClick={() => setShowModelList(false)} aria-label="Close list">
                      <IconClose />
                    </button>
                  </div>
                  <div className="orbit-proxy-modellist">
                    {filteredModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`orbit-proxy-modelopt${draft.model === m ? ' on' : ''}`}
                        onClick={() => {
                          setDraft((d) => ({ ...d, model: m, name: d.name || m }))
                          setShowModelList(false)
                        }}
                      >
                        <span className="grow mono">{m}</span>
                        {draft.model === m && <IconCheck />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {error && <p className="orbit-proxy-err">{error}</p>}
            {status && !error && (
              <p className={`orbit-proxy-status${status.ok ? ' ok' : ' bad'}`}>{status.text}</p>
            )}

            <div className="orbit-proxy-actions">
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={fetchingModels || !draft.baseUrl.trim()}
                  onClick={() => void handleFetchModels(false)}
                >
                  {fetchingModels ? <Loader size={12} /> : 'Test'}
                </button>
                {draft.id && (
                  <>
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={duplicateCurrent}
                      title="Duplicate preset"
                    >
                      <IconCopy />
                      <span>Duplicate</span>
                    </button>
                    <button
                      type="button"
                      className={`btn ghost small${confirmDelId === draft.id ? ' is-confirm-del' : ''}`}
                      onClick={() => void handleDelete(draft.id!)}
                    >
                      <IconTrash />
                      <span>{confirmDelId === draft.id ? 'Confirm' : 'Delete'}</span>
                    </button>
                  </>
                )}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                >
                  {saving ? <Loader size={12} /> : 'Save'}
                </button>
                {onUsePreset && (
                  <button
                    type="button"
                    className="btn small"
                    disabled={saving}
                    onClick={() => void handleSave(true)}
                  >
                    Save &amp; Use
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
