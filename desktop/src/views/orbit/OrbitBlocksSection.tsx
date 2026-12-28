import { useEffect, useMemo, useState } from 'react'
import type { OrbitBlockList } from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { IconSearch } from '../../ui/icons'

type BlockTab = 'creators' | 'bots' | 'tags'

const EMPTY_LIST: OrbitBlockList = {
  bots: [],
  creators: [],
  keywords: [],
  tags: [],
}

function sameList(a: OrbitBlockList, b: OrbitBlockList): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function OrbitBlocksSection({
  connected,
  onOpenBotId,
  onOpenCreator,
  say,
}: {
  connected: boolean
  onOpenBotId?: (botId: string) => void
  onOpenCreator?: (creatorId: string) => void
  say: (t: string) => void
}) {
  const [tab, setTab] = useState<BlockTab>('creators')
  const [saved, setSaved] = useState<OrbitBlockList>(EMPTY_LIST)
  const [draft, setDraft] = useState<OrbitBlockList>(EMPTY_LIST)
  const [loading, setLoading] = useState(false)
  const [loadErr, setLoadErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('')
  const [addInput, setAddInput] = useState('')

  const dirty = useMemo(() => !sameList(saved, draft), [saved, draft])

  const load = async () => {
    if (!connected) {
      setSaved(EMPTY_LIST)
      setDraft(EMPTY_LIST)
      setLoadErr('')
      return
    }
    setLoading(true)
    setLoadErr('')
    try {
      const res = (await desk.call('orbit:block:get')) as {
        ok: boolean
        blockList?: OrbitBlockList
        error?: string
      }
      if (!res?.ok || !res.blockList) {
        setLoadErr(res?.error || 'Could not load block list from JanitorAI.')
        return
      }
      setSaved(res.blockList)
      setDraft(res.blockList)
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : 'Could not load block list.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [connected])

  const commit = async (next: OrbitBlockList, toastMsg: string) => {
    setSaving(true)
    try {
      const res = (await desk.call('orbit:block:update', next)) as {
        ok: boolean
        blockList?: OrbitBlockList
        error?: string
      }
      if (!res?.ok || !res.blockList) {
        say(res?.error || 'Could not update block list.')
        return false
      }
      setSaved(res.blockList)
      setDraft(res.blockList)
      say(toastMsg)
      return true
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not update block list.')
      return false
    } finally {
      setSaving(false)
    }
  }

  const handleAddEntry = async () => {
    const raw = addInput.trim()
    if (!raw) return
    if (tab === 'creators') {
      const lower = raw.toLowerCase()
      if (draft.creators.some((x) => x.toLowerCase() === lower)) {
        say('Creator is already blocked')
        return
      }
      const next = { ...draft, creators: [...draft.creators, raw] }
      setAddInput('')
      await commit(next, 'Creator blocked')
      return
    }
    if (tab === 'bots') {
      const lower = raw.toLowerCase()
      if (draft.bots.some((x) => x.toLowerCase() === lower)) {
        say('Character is already blocked')
        return
      }
      const next = { ...draft, bots: [...draft.bots, raw] }
      setAddInput('')
      await commit(next, 'Character blocked')
      return
    }
    // Tags & Keywords tab — keep #tag-like values in tags or plain text in keywords
    const clean = raw.replace(/^#+/, '').trim()
    if (!clean) return
    const lower = clean.toLowerCase()
    const isTag = raw.startsWith('#')
    if (isTag) {
      if (draft.tags.some((t) => String(t).toLowerCase() === lower)) {
        say('Tag is already blocked')
        return
      }
      setDraft((prev) => ({ ...prev, tags: [...prev.tags, clean] }))
    } else {
      if (draft.keywords.some((k) => k.toLowerCase() === lower)) {
        say('Keyword is already blocked')
        return
      }
      setDraft((prev) => ({ ...prev, keywords: [...prev.keywords, clean] }))
    }
    setAddInput('')
  }

  const q = filter.trim().toLowerCase()
  const shownCreators = q ? draft.creators.filter((c) => c.toLowerCase().includes(q)) : draft.creators
  const shownBots = q ? draft.bots.filter((b) => b.toLowerCase().includes(q)) : draft.bots
  const tagCount = draft.tags.length + draft.keywords.length

  return (
    <section className="orbit-options-section orbit-options-blocks">
      <div className="orbit-options-section-head">
        <span className="orbit-options-kicker">Blocks</span>
        {connected && (
          <button
            type="button"
            className="lg-wiki-textbtn"
            disabled={loading || saving}
            onClick={() => void load()}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        )}
      </div>

      {!connected ? (
        <p className="orbit-options-empty-note">Sign in to JanitorAI to manage blocked creators, characters, and tags.</p>
      ) : (
        <>
          <div className="orbit-blocks-bar">
            <div className="seg" role="tablist" aria-label="Block list categories">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'creators'}
                className={tab === 'creators' ? 'on' : ''}
                onClick={() => { setTab('creators'); setFilter(''); setAddInput('') }}
              >
                Creators ({draft.creators.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'bots'}
                className={tab === 'bots' ? 'on' : ''}
                onClick={() => { setTab('bots'); setFilter(''); setAddInput('') }}
              >
                Characters ({draft.bots.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'tags'}
                className={tab === 'tags' ? 'on' : ''}
                onClick={() => { setTab('tags'); setFilter(''); setAddInput('') }}
              >
                Tags ({tagCount})
              </button>
            </div>
          </div>

          {loadErr ? (
            <div className="orbit-blocks-empty">
              <span>{loadErr}</span>
              <button type="button" className="btn small quiet" onClick={() => void load()}>Retry</button>
            </div>
          ) : loading && !saved.creators.length && !saved.bots.length && !tagCount ? (
            <div className="orbit-blocks-empty">
              <Loader size={14} /> <span>Loading block list…</span>
            </div>
          ) : tab === 'creators' ? (
            <div className="orbit-blocks-body">
              <div className="orbit-options-import-row">
                <input
                  type="text"
                  className="orbit-options-import-input"
                  placeholder="Block creator by user ID…"
                  value={addInput}
                  disabled={saving}
                  onChange={(e) => setAddInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && addInput.trim()) void handleAddEntry()
                  }}
                />
                <button
                  type="button"
                  className="btn small"
                  disabled={saving || !addInput.trim()}
                  onClick={() => void handleAddEntry()}
                >
                  Block
                </button>
              </div>
              {draft.creators.length > 4 && (
                <label className="orbit-blocks-search">
                  <IconSearch />
                  <input
                    type="text"
                    placeholder="Filter blocked creators…"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </label>
              )}
              {shownCreators.length === 0 ? (
                <p className="orbit-options-empty-note">
                  {draft.creators.length === 0 ? 'No creators blocked yet.' : 'No matching creators.'}
                </p>
              ) : (
                <div className="orbit-blocks-list">
                  {shownCreators.map((cid) => (
                    <div key={cid} className="orbit-blocks-row">
                      <span className="orbit-blocks-id mono">{cid}</span>
                      <div className="orbit-options-actions">
                        {onOpenCreator && (
                          <button type="button" className="lg-wiki-textbtn" onClick={() => onOpenCreator(cid)}>
                            View
                          </button>
                        )}
                        <button
                          type="button"
                          className="lg-wiki-textbtn orbit-options-disconnect"
                          disabled={saving}
                          onClick={() => void commit({ ...draft, creators: draft.creators.filter((x) => x !== cid) }, 'Creator unblocked')}
                        >
                          Unblock
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'bots' ? (
            <div className="orbit-blocks-body">
              <div className="orbit-options-import-row">
                <input
                  type="text"
                  className="orbit-options-import-input"
                  placeholder="Block character by bot ID…"
                  value={addInput}
                  disabled={saving}
                  onChange={(e) => setAddInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && addInput.trim()) void handleAddEntry()
                  }}
                />
                <button
                  type="button"
                  className="btn small"
                  disabled={saving || !addInput.trim()}
                  onClick={() => void handleAddEntry()}
                >
                  Block
                </button>
              </div>
              {draft.bots.length > 4 && (
                <label className="orbit-blocks-search">
                  <IconSearch />
                  <input
                    type="text"
                    placeholder="Filter blocked characters…"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </label>
              )}
              {shownBots.length === 0 ? (
                <p className="orbit-options-empty-note">
                  {draft.bots.length === 0 ? 'No characters blocked yet.' : 'No matching characters.'}
                </p>
              ) : (
                <div className="orbit-blocks-list">
                  {shownBots.map((bid) => (
                    <div key={bid} className="orbit-blocks-row">
                      <span className="orbit-blocks-id mono">{bid}</span>
                      <div className="orbit-options-actions">
                        {onOpenBotId && (
                          <button type="button" className="lg-wiki-textbtn" onClick={() => onOpenBotId(bid)}>
                            View
                          </button>
                        )}
                        <button
                          type="button"
                          className="lg-wiki-textbtn orbit-options-disconnect"
                          disabled={saving}
                          onClick={() => void commit({ ...draft, bots: draft.bots.filter((x) => x !== bid) }, 'Character unblocked')}
                        >
                          Unblock
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="orbit-blocks-body">
              <span className="orbit-options-saved-status">
                Prefix with <code>#</code> to block a tag, or type a plain keyword to hide matching descriptions.
              </span>
              <div className="orbit-options-import-row">
                <input
                  type="text"
                  className="orbit-options-import-input"
                  placeholder="#tag or custom keyword…"
                  value={addInput}
                  disabled={saving}
                  onChange={(e) => setAddInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && addInput.trim()) void handleAddEntry()
                  }}
                />
                <button
                  type="button"
                  className="btn small"
                  disabled={saving || !addInput.trim()}
                  onClick={() => void handleAddEntry()}
                >
                  Add
                </button>
              </div>
              {tagCount === 0 ? (
                <p className="orbit-options-empty-note">No tags or keywords blocked yet.</p>
              ) : (
                <div className="orbit-blocks-chips">
                  {draft.tags.map((t) => (
                    <span key={`tag:${String(t)}`} className="orbit-blocks-chip">
                      <span>#{String(t)}</span>
                      <button
                        type="button"
                        aria-label={`Remove tag ${String(t)}`}
                        onClick={() => setDraft((prev) => ({ ...prev, tags: prev.tags.filter((x) => x !== t) }))}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {draft.keywords.map((kw) => (
                    <span key={`kw:${kw}`} className="orbit-blocks-chip is-keyword">
                      <span>{kw}</span>
                      <button
                        type="button"
                        aria-label={`Remove keyword ${kw}`}
                        onClick={() => setDraft((prev) => ({ ...prev, keywords: prev.keywords.filter((x) => x !== kw) }))}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {dirty && (
                <div className="orbit-blocks-save-bar">
                  <button
                    type="button"
                    className="btn small quiet"
                    disabled={saving}
                    onClick={() => setDraft(saved)}
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={saving}
                    onClick={() => void commit(draft, 'Blocked tags updated')}
                  >
                    {saving ? 'Saving…' : 'Save Changes'}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
