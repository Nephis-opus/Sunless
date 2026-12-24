import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  OrbitMusicSearchItem,
  OrbitMusicSearchResult,
  OrbitSoundCloudResolveResult,
  OrbitSoundCloudTrack,
  OrbitSpotifyTrackMeta,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { IconDown, IconPlay } from '../../ui/icons'

interface AudioResponse {
  ok: boolean
  base64?: string
  mimeType?: string
  error?: string
}

function isDirectMusicLinkOrId(raw: string): boolean {
  const s = raw.trim()
  if (!s) return false
  if (/^\d{5,15}$/.test(s)) return true
  if (/^https?:\/\//i.test(s)) return true
  if (/^spotify:track:/i.test(s)) return true
  return /(?:soundcloud\.com|spotify\.com|spotify\.link|spoti\.fi)\//i.test(s)
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${rem.toString().padStart(2, '0')}`
}

function base64ToBlobUrl(b64: string, mimeType: string): string {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return URL.createObjectURL(new Blob([bytes], { type: mimeType || 'audio/mpeg' }))
}

export function OrbitMusicManiaModal({
  open,
  initialValue,
  resolvedTrack,
  onTrackResolved,
  onClose,
  onDisable,
  say,
}: {
  open: boolean
  initialValue: string
  resolvedTrack: OrbitSoundCloudTrack | null
  onTrackResolved: (track: OrbitSoundCloudTrack | null, rawValue: string) => void
  onClose: () => void
  onDisable: () => void
  say: (t: string) => void
}) {
  const [urlInput, setUrlInput] = useState(initialValue)
  const [resolving, setResolving] = useState(false)
  const [resolveError, setResolveError] = useState('')
  const [candidates, setCandidates] = useState<OrbitSoundCloudTrack[]>([])
  const [spotifyMeta, setSpotifyMeta] = useState<OrbitSpotifyTrackMeta | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState<OrbitMusicSearchItem[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [candMenuOpen, setCandMenuOpen] = useState(false)
  const candPickerRef = useRef<HTMLDivElement>(null)

  const [loadingAudio, setLoadingAudio] = useState(false)
  const [audioError, setAudioError] = useState('')
  const [isPlaying, setIsPlaying] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [duration, setDuration] = useState(0)

  const audioRef = useRef<HTMLAudioElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const blobUrlRef = useRef<string>('')
  const loadedStreamUrlRef = useRef<string>('')
  const rafRef = useRef<number>(0)
  const resolveSeqRef = useRef<number>(0)
  const searchSeqRef = useRef<number>(0)
  const lastResolvedInputRef = useRef<string>('')
  const lastSearchQueryRef = useRef<string>('')
  const onTrackResolvedRef = useRef(onTrackResolved)
  onTrackResolvedRef.current = onTrackResolved
  const resolvedTrackRef = useRef(resolvedTrack)
  resolvedTrackRef.current = resolvedTrack
  const webAudioRef = useRef<{
    ctx: AudioContext
    analyser: AnalyserNode
    source: MediaElementAudioSourceNode
    el: HTMLAudioElement
    bins: Uint8Array<ArrayBuffer>
  } | null>(null)

  const stopAndResetAudio = useCallback(() => {
    const el = audioRef.current
    if (el) {
      el.pause()
      el.currentTime = 0
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current)
      blobUrlRef.current = ''
    }
    loadedStreamUrlRef.current = ''
    setIsPlaying(false)
    setElapsed(0)
    setAudioError('')
  }, [])

  // Draw crisp baseline or real AnalyserNode spectrum bars
  const drawVisualizer = useCallback((active: boolean) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    const w = canvas.clientWidth || 440
    const h = canvas.clientHeight || 76
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
    }

    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, w, h)

    const barCount = 42
    const gap = 4
    const barW = Math.max(3, (w - gap * (barCount - 1)) / barCount)
    const grad = ctx.createLinearGradient(0, h, w, 0)
    grad.addColorStop(0, '#64759D')
    grad.addColorStop(0.5, '#826092')
    grad.addColorStop(1, '#E39986')

    const wa = webAudioRef.current
    if (active && wa) {
      wa.analyser.getByteFrequencyData(wa.bins)
      const nyquist = (wa.ctx.sampleRate || 48000) / 2
      const minFreq = 60
      const maxFreq = 12000
      for (let i = 0; i < barCount; i++) {
        const fLow = minFreq * Math.pow(maxFreq / minFreq, i / barCount)
        const fHigh = minFreq * Math.pow(maxFreq / minFreq, (i + 1) / barCount)
        const binLow = Math.max(1, Math.floor((fLow / nyquist) * wa.bins.length))
        const binHigh = Math.min(wa.bins.length - 1, Math.max(binLow, Math.floor((fHigh / nyquist) * wa.bins.length)))
        let peak = 0
        for (let b = binLow; b <= binHigh; b++) {
          if (wa.bins[b] > peak) peak = wa.bins[b]
        }
        const amp = peak / 255
        const barH = Math.max(3, amp * (h - 10))
        const x = i * (barW + gap)
        const y = h - barH - 2
        ctx.fillStyle = amp > 0.04 ? grad : 'rgba(255, 255, 255, 0.14)'
        ctx.beginPath()
        ctx.roundRect(x, y, barW, barH, Math.min(barW / 2, 3))
        ctx.fill()
      }
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
      for (let i = 0; i < barCount; i++) {
        const x = i * (barW + gap)
        ctx.beginPath()
        ctx.roundRect(x, h - 5, barW, 3, 1.5)
        ctx.fill()
      }
    }

    ctx.restore()
  }, [])

  // Animation loop bound strictly to real playback state
  useEffect(() => {
    if (!open) return
    if (!isPlaying) {
      drawVisualizer(false)
      return
    }
    let alive = true
    const tick = () => {
      if (!alive) return
      drawVisualizer(true)
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      alive = false
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
    }
  }, [open, isPlaying, drawVisualizer])

  // Cleanup everything on close or unmount
  useEffect(() => {
    if (!open) {
      stopAndResetAudio()
      setSearchOpen(false)
      setSearchResults([])
      setCandMenuOpen(false)
      return
    }
    const initStr = resolvedTrack?.url || initialValue
    setUrlInput(initStr)
    lastSearchQueryRef.current = initStr.trim()
    setResolveError('')
    setDuration(resolvedTrack?.durationMs ? resolvedTrack.durationMs / 1000 : 0)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!candMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (candPickerRef.current && !candPickerRef.current.contains(e.target as Node)) {
        setCandMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [candMenuOpen])

  useEffect(() => {
    return () => {
      stopAndResetAudio()
      if (webAudioRef.current) {
        void webAudioRef.current.ctx.close().catch(() => {})
        webAudioRef.current = null
      }
    }
  }, [stopAndResetAudio])

  const runSearch = useCallback(async (query: string, force = false) => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setSearchResults([])
      setSearchOpen(false)
      return
    }
    if (!force && lastSearchQueryRef.current === trimmed) return
    lastSearchQueryRef.current = trimmed
    const seq = ++searchSeqRef.current
    setSearching(true)
    setResolveError('')
    try {
      const res = (await desk.call('orbit:music:search', trimmed)) as OrbitMusicSearchResult
      if (seq !== searchSeqRef.current) return
      if (!res.ok) {
        setSearchResults([])
        setResolveError(res.error || 'Music search failed')
        return
      }
      setSearchResults(res.items || [])
      setSearchOpen(true)
    } catch (err) {
      if (seq !== searchSeqRef.current) return
      setResolveError(err instanceof Error ? err.message : 'Music search failed')
    } finally {
      if (seq === searchSeqRef.current) setSearching(false)
    }
  }, [])

  const runResolve = useCallback(
    async (raw: string, force = false) => {
      const trimmed = raw.trim()
      if (!trimmed) {
        lastResolvedInputRef.current = ''
        setResolveError('')
        onTrackResolvedRef.current(null, '')
        return
      }
      if (!force && lastResolvedInputRef.current === trimmed && resolvedTrackRef.current) {
        return
      }
      lastResolvedInputRef.current = trimmed
      const seq = ++resolveSeqRef.current
      setSearchOpen(false)
      setResolving(true)
      setResolveError('')
      try {
        const res = (await desk.call('orbit:soundcloud:resolve', trimmed)) as OrbitSoundCloudResolveResult
        if (seq !== resolveSeqRef.current) return
        if (!res.ok || !res.track) {
          lastResolvedInputRef.current = ''
          setCandidates([])
          setSpotifyMeta(res.spotifyMeta || null)
          setResolveError(res.error || 'Could not resolve SoundCloud track')
          return
        }
        if (resolvedTrackRef.current?.trackId !== res.track.trackId) {
          stopAndResetAudio()
        }
        setSpotifyMeta(res.spotifyMeta || null)
        setCandidates(res.candidates || [])
        setDuration(res.track.durationMs ? res.track.durationMs / 1000 : 0)
        onTrackResolvedRef.current(res.track, trimmed)
      } catch (err) {
        if (seq !== resolveSeqRef.current) return
        lastResolvedInputRef.current = ''
        setResolveError(err instanceof Error ? err.message : 'Failed to load track')
      } finally {
        if (seq === resolveSeqRef.current) setResolving(false)
      }
    },
    [stopAndResetAudio],
  )

  const selectSearchItem = useCallback(
    async (item: OrbitMusicSearchItem) => {
      setSearchOpen(false)
      setResolveError('')

      if (item.source === 'soundcloud' && item.soundcloudTrack) {
        const scTrack = item.soundcloudTrack
        const nextDisplay = scTrack.url || scTrack.trackId
        lastSearchQueryRef.current = nextDisplay
        lastResolvedInputRef.current = nextDisplay
        setUrlInput(nextDisplay)
        if (resolvedTrackRef.current?.trackId !== scTrack.trackId) {
          stopAndResetAudio()
        }
        setSpotifyMeta(null)
        setCandidates([])
        setDuration(scTrack.durationMs ? scTrack.durationMs / 1000 : 0)
        onTrackResolvedRef.current(scTrack, nextDisplay)
        return
      }

      const displayQuery = `${item.artist} — ${item.title}`
      lastSearchQueryRef.current = displayQuery
      setUrlInput(displayQuery)
      const seq = ++resolveSeqRef.current
      setResolving(true)
      try {
        const res = (await desk.call('orbit:music:match', {
          title: item.title,
          artist: item.artist,
          artworkUrl: item.artworkUrl,
          durationMs: item.durationMs,
          url: '',
        })) as OrbitSoundCloudResolveResult
        if (seq !== resolveSeqRef.current) return
        if (!res.ok || !res.track) {
          setCandidates([])
          setSpotifyMeta(res.spotifyMeta || null)
          setResolveError(res.error || `No playable SoundCloud upload found for "${item.title}"`)
          return
        }
        if (resolvedTrackRef.current?.trackId !== res.track.trackId) {
          stopAndResetAudio()
        }
        lastResolvedInputRef.current = res.track.url || res.track.trackId
        setSpotifyMeta(res.spotifyMeta || null)
        setCandidates(res.candidates || [])
        setDuration(res.track.durationMs ? res.track.durationMs / 1000 : 0)
        onTrackResolvedRef.current(res.track, res.track.url || res.track.trackId)
      } catch (err) {
        if (seq !== resolveSeqRef.current) return
        setResolveError(err instanceof Error ? err.message : 'Failed to convert song to SoundCloud')
      } finally {
        if (seq === resolveSeqRef.current) setResolving(false)
      }
    },
    [stopAndResetAudio],
  )

  // Auto-resolve numeric draft ID once when opening with an existing ID and no resolved metadata yet
  useEffect(() => {
    if (!open) {
      lastResolvedInputRef.current = ''
      lastSearchQueryRef.current = ''
      return
    }
    const trimmed = initialValue.trim()
    if (trimmed && !resolvedTrackRef.current && isDirectMusicLinkOrId(trimmed)) {
      void runResolve(trimmed)
    }
  }, [open, initialValue, runResolve])

  // Debounced URL/ID resolve OR live music search when user edits input
  useEffect(() => {
    if (!open) return
    const trimmed = urlInput.trim()
    if (!trimmed) return
    if (isDirectMusicLinkOrId(trimmed)) {
      if (trimmed === lastResolvedInputRef.current) return
      if (resolvedTrackRef.current && (resolvedTrackRef.current.url === trimmed || resolvedTrackRef.current.trackId === trimmed)) {
        lastResolvedInputRef.current = trimmed
        return
      }
      const timer = window.setTimeout(() => {
        void runResolve(trimmed)
      }, 360)
      return () => window.clearTimeout(timer)
    }
    if (trimmed.length < 2 || trimmed === lastSearchQueryRef.current) return
    const timer = window.setTimeout(() => {
      void runSearch(trimmed)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [open, urlInput, runResolve, runSearch])

  const ensureWebAudioGraph = (el: HTMLAudioElement) => {
    if (webAudioRef.current && webAudioRef.current.el === el) {
      return webAudioRef.current
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AudioCtx()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.78
    analyser.minDecibels = -90
    analyser.maxDecibels = -18
    const source = ctx.createMediaElementSource(el)
    source.connect(analyser)
    analyser.connect(ctx.destination)
    const bins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
    webAudioRef.current = { ctx, analyser, source, el, bins }
    return webAudioRef.current
  }

  const togglePlayPause = async () => {
    const el = audioRef.current
    if (!el || !resolvedTrack) return

    if (isPlaying) {
      el.pause()
      setIsPlaying(false)
      return
    }

    setAudioError('')
    const streamUrl = resolvedTrack.streamUrl
    if (!streamUrl) {
      setAudioError('This track does not expose a playable preview stream.')
      return
    }

    try {
      if (loadedStreamUrlRef.current !== streamUrl || !blobUrlRef.current) {
        setLoadingAudio(true)
        const res = (await desk.call('orbit:soundcloud:audio', {
          streamUrl,
          trackAuthorization: resolvedTrack.trackAuthorization,
          mimeType: resolvedTrack.streamMimeType,
        })) as AudioResponse
        if (!res.ok || !res.base64) {
          throw new Error(res.error || 'Could not load SoundCloud audio stream')
        }
        if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current)
        const nextUrl = base64ToBlobUrl(res.base64, res.mimeType || 'audio/mpeg')
        blobUrlRef.current = nextUrl
        loadedStreamUrlRef.current = streamUrl
        el.src = nextUrl
        el.load()
      }

      const wa = ensureWebAudioGraph(el)
      if (wa.ctx.state === 'suspended') {
        await wa.ctx.resume()
      }
      await el.play()
      setIsPlaying(true)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Audio playback failed'
      setAudioError(msg)
      say(msg)
      setIsPlaying(false)
    } finally {
      setLoadingAudio(false)
    }
  }

  const totalSecs = duration > 0 ? duration : (resolvedTrack?.durationMs ? resolvedTrack.durationMs / 1000 : 0)
  const progressPct = totalSecs > 0 ? Math.min(100, Math.max(0, (elapsed / totalSecs) * 100)) : 0

  if (!open) return null

  return createPortal(
    <div className="orbit-modal-backdrop" onClick={onClose}>
      <div
        className="orbit-modal orbit-music-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Music Mania — SoundCloud Track"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="orbit-modal-head">
          <div>
            <h3>Music Mania</h3>
            <p className="quiet">Link a SoundCloud track to play on your character card.</p>
          </div>
          <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="orbit-music-modal-body">
          <div className="orbit-music-search-wrap">
            <div className="orbit-music-input-row">
              <input
                className="orbit-input"
                value={urlInput}
                autoFocus
                placeholder="Search any song or paste Spotify / SoundCloud URL…"
                onFocus={() => {
                  if (searchResults.length > 0 && !isDirectMusicLinkOrId(urlInput)) {
                    setSearchOpen(true)
                  }
                }}
                onChange={(e) => {
                  const next = e.target.value
                  setUrlInput(next)
                  if (!next.trim()) {
                    lastResolvedInputRef.current = ''
                    lastSearchQueryRef.current = ''
                    setSearchResults([])
                    setSearchOpen(false)
                    setCandidates([])
                    setSpotifyMeta(null)
                    stopAndResetAudio()
                    onTrackResolvedRef.current(null, '')
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (isDirectMusicLinkOrId(urlInput)) {
                      void runResolve(urlInput, true)
                    } else {
                      void runSearch(urlInput, true)
                    }
                  } else if (e.key === 'Escape' && searchOpen) {
                    e.stopPropagation()
                    setSearchOpen(false)
                  }
                }}
              />
              {(resolving || searching) && (
                <span className="orbit-music-resolving" aria-label="Searching or loading track">
                  <Loader size={15} />
                </span>
              )}
            </div>

            {searchOpen && (
              <div className="orbit-music-search-dropdown" role="listbox" aria-label="Song search results">
                {searchResults.length === 0 ? (
                  <div className="orbit-music-search-empty">No matching songs found.</div>
                ) : (
                  searchResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="orbit-music-search-item"
                      onClick={() => void selectSearchItem(item)}
                    >
                      {item.artworkUrl ? (
                        <img className="orbit-music-search-thumb" src={item.artworkUrl} alt="" loading="lazy" />
                      ) : (
                        <span className="orbit-music-search-thumb is-fallback" aria-hidden="true">♪</span>
                      )}
                      <span className="orbit-music-search-info">
                        <b>{item.title}</b>
                        <small>{item.artist}{item.album ? ` · ${item.album}` : ''}</small>
                      </span>
                      <span className={`orbit-music-search-badge is-${item.source}`}>
                        {item.source === 'studio' ? 'Catalog' : 'SoundCloud'}
                      </span>
                      <span className="orbit-music-search-dur">
                        {formatClock(item.durationMs / 1000)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          {spotifyMeta && (
            <div className="orbit-music-spotify-note">
              <span className="orbit-music-spotify-badge">
                {spotifyMeta.url ? 'Spotify → SoundCloud' : 'Catalog → SoundCloud'}
              </span>
              <span className="orbit-music-spotify-query">
                {spotifyMeta.artist ? `${spotifyMeta.artist} — ${spotifyMeta.title}` : spotifyMeta.title}
              </span>
            </div>
          )}
          {resolveError && <p className="orbit-field-error" style={{ marginTop: 0 }}>{resolveError}</p>}

          <div className="orbit-music-deck">
            {/* Left area: auto-loaded cover art */}
            <div className={`orbit-music-art${isPlaying ? ' playing' : ''}`}>
              {resolvedTrack?.artworkUrl ? (
                <img src={resolvedTrack.artworkUrl} alt={resolvedTrack.title || 'SoundCloud artwork'} />
              ) : (
                <div className="orbit-music-art-empty">
                  <span className="orbit-music-vinyl-glyph" aria-hidden>
                    <span className="orbit-music-vinyl-core" />
                  </span>
                </div>
              )}
            </div>

            {/* Right area: track title + play/pause + timer */}
            <div className="orbit-music-meta">
              <div className="orbit-music-titles">
                <div className="orbit-music-title-row">
                  <div className="orbit-music-title" title={resolvedTrack?.title || ''}>
                    {resolvedTrack ? resolvedTrack.title : resolving ? 'Loading track…' : 'No track selected'}
                  </div>
                  {resolvedTrack?.isPreview && <span className="orbit-music-preview-tag">30s preview</span>}
                </div>
                <div className="orbit-music-artist">
                  {resolvedTrack ? resolvedTrack.artist : 'Paste a SoundCloud or Spotify link above'}
                </div>
              </div>

              <div className="orbit-music-transport">
                <button
                  type="button"
                  className={`orbit-music-play-btn${isPlaying ? ' playing' : ''}`}
                  disabled={!resolvedTrack || loadingAudio || resolving}
                  onClick={() => void togglePlayPause()}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  {loadingAudio ? (
                    <Loader size={14} />
                  ) : isPlaying ? (
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
                      <rect x="3.5" y="2.5" width="3.2" height="11" rx="0.8" />
                      <rect x="9.3" y="2.5" width="3.2" height="11" rx="0.8" />
                    </svg>
                  ) : (
                    <IconPlay />
                  )}
                </button>

                <div className="orbit-music-scrubber-wrap">
                  <div
                    className="orbit-music-progress"
                    role="slider"
                    aria-label="Seek track"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(totalSecs)}
                    aria-valuenow={Math.round(elapsed)}
                    onClick={(e) => {
                      const el = audioRef.current
                      if (!el || !el.duration) return
                      const rect = e.currentTarget.getBoundingClientRect()
                      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                      el.currentTime = pct * el.duration
                      setElapsed(el.currentTime)
                    }}
                  >
                    <div className="orbit-music-progress-fill" style={{ width: `${progressPct}%` }} />
                  </div>
                  <div className="orbit-music-timer">
                    <span>{formatClock(elapsed)}</span>
                    <span>{formatClock(totalSecs)}</span>
                  </div>
                </div>
              </div>
              {audioError && <p className="orbit-field-error" style={{ marginTop: 2 }}>{audioError}</p>}
            </div>
          </div>

          {/* Real Web Audio AnalyserNode Visualizer below */}
          <div className="orbit-music-vis-stage">
            <canvas ref={canvasRef} className="orbit-music-visualizer" />
          </div>

          {candidates.length > 1 && (
            <div className="orbit-music-candidates" ref={candPickerRef}>
              <span className="orbit-music-cand-label">SoundCloud match</span>
              <div className="orbit-music-cand-dropdown-wrap">
                <button
                  type="button"
                  className={`orbit-music-cand-select${candMenuOpen ? ' open' : ''}`}
                  aria-haspopup="listbox"
                  aria-expanded={candMenuOpen}
                  onClick={() => setCandMenuOpen((v) => !v)}
                >
                  <span className="orbit-music-cand-select-text">
                    {resolvedTrack ? `${resolvedTrack.artist} — ${resolvedTrack.title}` : 'Select SoundCloud match'}
                  </span>
                  <span className="orbit-music-cand-select-meta">
                    <span className="orbit-music-cand-dur">
                      {resolvedTrack?.isPreview ? '30s' : formatClock((resolvedTrack?.durationMs || 0) / 1000)}
                    </span>
                    <IconDown />
                  </span>
                </button>

                {candMenuOpen && (
                  <div className="orbit-music-cand-menu" role="listbox" aria-label="SoundCloud matches">
                    {candidates.map((cand) => {
                      const active = resolvedTrack?.trackId === cand.trackId
                      return (
                        <button
                          key={cand.trackId}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`orbit-music-cand-opt${active ? ' on' : ''}`}
                          onClick={() => {
                            setCandMenuOpen(false)
                            if (active) return
                            stopAndResetAudio()
                            setDuration(cand.durationMs ? cand.durationMs / 1000 : 0)
                            onTrackResolvedRef.current(cand, cand.url)
                          }}
                        >
                          <span className="orbit-music-cand-opt-copy">
                            <b>{cand.title}</b>
                            <small>{cand.artist}</small>
                          </span>
                          <span className="orbit-music-cand-dur">
                            {cand.isPreview ? '30s' : formatClock(cand.durationMs / 1000)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <audio
            ref={audioRef}
            onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                setDuration(e.currentTarget.duration)
              }
            }}
            onEnded={() => {
              setIsPlaying(false)
              setElapsed(0)
            }}
          />
        </div>

        <div className="orbit-modal-foot orbit-music-foot">
          <button
            type="button"
            className="btn small quiet"
            onClick={() => {
              lastResolvedInputRef.current = ''
              setCandidates([])
              setSpotifyMeta(null)
              stopAndResetAudio()
              onDisable()
            }}
          >
            Disable Music Mania
          </button>
          <button type="button" className="btn small" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
