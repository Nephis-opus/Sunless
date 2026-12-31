import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type {
  OrbitCard,
  OrbitChatMessage,
  OrbitChatSession,
  OrbitRpgIntentId,
  OrbitRpgPendingCheck,
  OrbitRpgState,
} from '../../../shared/orbit'
import {
  ensureMessageSwipes,
  extractOrbitEmbeddedImages,
  resolveActiveSwipeIdx,
} from '../../../shared/orbit'
import {
  INTENT_CHIPS,
  VN_ACCENT_PRESETS,
  computeWarmth,
  formatWorldClock,
  isClockNight,
  resolveExpressionSprite,
  resolveVnBackground,
  resolveWarmthStage,
} from '../../../shared/vn'
import { KoiPond } from '../../ui/KoiPond'
import { IconBack, IconCopy, IconReload, IconUp } from '../../ui/icons'
import {
  IconRpgBag,
  IconRpgCompass,
  IconRpgD20,
  IconRpgEye,
  IconRpgPhone,
  RpgCheckCard,
  RpgThoughtsBlock,
} from './OrbitRpgWidgets'
import { requestCutout, subscribeCutoutProgress } from './vnCutout'

interface OrbitVnStageProps {
  session: OrbitChatSession
  card: OrbitCard | null
  exclusiveCoverUrl?: string | null
  personaAvatar?: string | null
  personaName?: string | null
  messages: OrbitChatMessage[]
  liveMsg: { id: string; content: string; reasoning: string } | null
  streaming: boolean
  rpgState: OrbitRpgState
  activeIntent: OrbitRpgIntentId | null
  setActiveIntent: (v: OrbitRpgIntentId | null) => void
  onSend: (text?: string) => void
  onStop: () => void
  onBack: () => void
  onSwitchToLog: () => void
  onOpenInspector: (tab?: string) => void
  onOpenPhone: () => void
  onOpenQuickPopover: (kind: 'dice' | 'bag') => void
  onSwipe: (msg: OrbitChatMessage, delta: number) => void
  onRetry: () => void
  onCopy: (text: string) => void
  onBranch?: (msg: OrbitChatMessage) => void
  onSyncTurn: (msgId: string) => void
  onCutoutStateChange?: (cutouts: Record<string, string>, busy: Record<string, boolean>) => void
  syncingTurnId: string | null
  onRollCheck: (msgId: string, check: OrbitRpgPendingCheck) => void
  renderMessageProse: (text: string) => React.ReactNode
}

function IconBranch() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <path d="M6 8.5v7" />
      <path d="M18 8.5c0 4-6 3.5-12 7" />
    </svg>
  )
}

function IconEyeOff() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  )
}

const OrbitVnComposerInput = memo(function OrbitVnComposerInput({
  streaming,
  onSend,
  onStop,
}: {
  streaming: boolean
  onSend: (text: string) => void
  onStop: () => void
}) {
  const [value, setValue] = useState('')
  const submit = () => {
    if (streaming) return
    const current = value
    setValue('')
    onSend(current)
  }

  return (
    <>
      <textarea
        className="orbit-vn-input"
        rows={1}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={streaming ? 'Streaming scene…' : 'Write a reply, or press Enter to continue…'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          }
        }}
      />

      {streaming ? (
        <button type="button" className="orbit-vn-send-btn is-stop" onClick={onStop} title="Stop">
          ■
        </button>
      ) : (
        <button
          type="button"
          className="orbit-vn-send-btn"
          onClick={submit}
          title={value.trim() ? 'Send' : 'Continue scene'}
        >
          <IconUp />
        </button>
      )}
    </>
  )
})

export function OrbitVnStage({
  session,
  card,
  exclusiveCoverUrl,
  personaAvatar,
  personaName,
  messages,
  liveMsg,
  streaming,
  rpgState,
  activeIntent,
  setActiveIntent,
  onSend,
  onStop,
  onBack,
  onSwitchToLog,
  onOpenInspector,
  onOpenPhone,
  onOpenQuickPopover,
  onSwipe,
  onRetry,
  onCopy,
  onBranch,
  onSyncTurn,
  onCutoutStateChange,
  syncingTurnId,
  onRollCheck,
  renderMessageProse,
}: OrbitVnStageProps) {
  const [hideUi, setHideUi] = useState(false)
  const [toneOpen, setToneOpen] = useState(false)
  const [expandedText, setExpandedText] = useState(false)
  const [whisperText, setWhisperText] = useState<string | null>(null)
  const [prevBgUrl, setPrevBgUrl] = useState<string | null>(null)
  const [activeBgUrl, setActiveBgUrl] = useState<string>('')
  const [cutoutMap, setCutoutMap] = useState<Record<string, string>>({})
  const [cutoutPhase, setCutoutPhase] = useState<'idle' | 'working' | 'needs_model' | 'downloading' | 'error'>('idle')
  const [cutoutPct, setCutoutPct] = useState<number>(0)
  const [cutoutErr, setCutoutErr] = useState<string>('')
  const [cutoutRetryTick, setCutoutRetryTick] = useState<number>(0)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  const rpgCfg = session.rpg
  const accent = VN_ACCENT_PRESETS[rpgCfg?.accent ?? 'alabaster'] ?? VN_ACCENT_PRESETS.alabaster

  // Active message to display in the bottom dialogue veil
  const lastAssistant = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i]
    }
    return messages[messages.length - 1] ?? null
  }, [messages])

  const displayContent = liveMsg ? liveMsg.content : (lastAssistant?.content || '')
  const activeSwipes = lastAssistant ? ensureMessageSwipes(lastAssistant) : []
  const activeSwipeIdx = lastAssistant ? resolveActiveSwipeIdx(lastAssistant) : 0

  // Primary NPC & multi-actor staging list
  const npcActors = useMemo(
    () => Object.values(rpgState.actors || {}).filter((a) => !a.isUser),
    [rpgState.actors],
  )
  const primaryActor = useMemo(() => {
    const speaker = rpgState.scene.activeSpeaker
    if (speaker) {
      const hit = npcActors.find((a) => a.name.toLowerCase() === speaker.toLowerCase())
      if (hit) return hit
    }
    return npcActors[0] ?? null
  }, [npcActors, rpgState.scene.activeSpeaker])

  const warmth = computeWarmth(primaryActor?.bond, primaryActor?.trust ?? 0)
  const warmthStage = resolveWarmthStage(warmth)
  const isNight = isClockNight(rpgState.scene.clock, rpgState.worldClock)

  // Deterministic scene background resolution (honors Customize customBg override cleanly)
  const customBgOverride = useMemo(() => {
    const raw = String(session.settings.customBg || '').trim()
    return /^(?:https?:\/\/|bio-asset:\/\/|data:image\/)/i.test(raw) ? raw : ''
  }, [session.settings.customBg])

  const bgRes = useMemo(() => {
    const base = resolveVnBackground({
      explicitTagId: lastAssistant?.vnTag?.background || rpgState.scene.bgId,
      locationText: rpgState.scene.location,
      recentText: displayContent.slice(0, 600),
      worldDefaultId: rpgState.scene.bgId || 'school-hallway',
      isNight,
      warmth,
      customScenes: rpgState.customScenes,
      warmthLocks: rpgState.sceneWarmthLocks,
    })
    if (customBgOverride) {
      return { ...base, url: customBgOverride, applyNightGrade: false }
    }
    return base
  }, [
    customBgOverride,
    lastAssistant?.vnTag?.background,
    rpgState.scene.bgId,
    rpgState.scene.location,
    displayContent,
    isNight,
    warmth,
    rpgState.customScenes,
    rpgState.sceneWarmthLocks,
  ])

  // Smooth 550ms crossfade buffer when background URL changes
  useEffect(() => {
    if (!bgRes.url) return
    if (activeBgUrl && activeBgUrl !== bgRes.url) {
      setPrevBgUrl(activeBgUrl)
      const t = window.setTimeout(() => setPrevBgUrl(null), 620)
      setActiveBgUrl(bgRes.url)
      return () => window.clearTimeout(t)
    }
    setActiveBgUrl(bgRes.url)
  }, [bgRes.url])

  // Ephemeral 2.4s whisper when latest assistant message delivers deltas
  const lastDeltaSig = (lastAssistant?.rpgDelta || []).join(' · ')
  useEffect(() => {
    if (!lastDeltaSig || streaming) return
    setWhisperText(lastAssistant?.rpgDelta?.[0] ?? null)
    const t = window.setTimeout(() => setWhisperText(null), 2600)
    return () => window.clearTimeout(t)
  }, [lastAssistant?.id, lastDeltaSig, streaming])

  // Hotkeys: H = Hide UI, I = Inspector, Esc = restore UI
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing = target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)
      if (e.key === 'Escape' && hideUi) {
        setHideUi(false)
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key.toLowerCase() === 'h') {
        e.preventDefault()
        setHideUi((v) => !v)
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault()
        onOpenInspector()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hideUi, onOpenInspector])

  // Weather overlay discipline: petals strictly outdoor, rain on rain/storm
  const pondWeather: 'rain' | 'petals' | null =
    rpgCfg?.syncWeatherToPond === false
      ? null
      : rpgState.scene.weather === 'rain' || rpgState.scene.weather === 'storm'
        ? 'rain'
        : rpgState.scene.weather === 'petals' && bgRes.outdoor
          ? 'petals'
          : null

  // Extract embedded intro image from the chosen greeting (messages[0]) so intros with art automatically pop up on stage
  const activeIntroImgUrl = useMemo(() => {
    const firstMsg = messages[0]
    if (!firstMsg || firstMsg.role !== 'assistant') return ''
    return extractOrbitEmbeddedImages(firstMsg.content)[0]?.url || ''
  }, [messages])

  // Resolve Character Staging (Tier A: Expression Sprites, Tier B: Explicit Customize / Intro Art / Avatar, or Cinema Mode)
  const charDisplay = rpgCfg?.characterDisplay ?? 'auto'
  const stagedActors = useMemo(() => {
    if (charDisplay === 'cinema') return []
    const list = npcActors.slice(0, 3)
    if (list.length === 0) return []
    const defaultAvatar = exclusiveCoverUrl || session.botAvatar || card?.avatar || ''
    const customCharImg = (rpgCfg?.vnCharacterImage || '').trim()
    const resolvedFallback =
      customCharImg === 'avatar'
        ? defaultAvatar
        : customCharImg
          ? customCharImg
          : activeIntroImgUrl || defaultAvatar

    return list.map((actor, idx) => {
      const isPrimary = primaryActor ? actor.name === primaryActor.name : idx === 0
      const resolvedSprite =
        charDisplay === 'portrait'
          ? { url: null, matchedExpression: actor.expression || 'neutral' }
          : resolveExpressionSprite(
              actor.sprites,
              (isPrimary ? lastAssistant?.vnTag?.expression : undefined) || actor.expression || actor.surfaceEmotion,
              actor.outfitId || 'base',
              computeWarmth(actor.bond, actor.trust),
            )
      const fallbackUrl = isPrimary ? resolvedFallback : ''
      return {
        actor,
        isPrimary,
        spriteUrl: resolvedSprite.url,
        matchedExpression: resolvedSprite.matchedExpression,
        fallbackUrl,
      }
    })
  }, [
    charDisplay,
    npcActors,
    primaryActor,
    lastAssistant?.vnTag?.expression,
    exclusiveCoverUrl,
    session.botAvatar,
    card?.avatar,
    rpgCfg?.vnCharacterImage,
    activeIntroImgUrl,
  ])

  const autoCutoutOn = rpgCfg?.autoCutout !== false
  const cutoutBypass = rpgCfg?.vnCutoutBypass
  const customPersonaImg = (rpgCfg?.vnPersonaImage || '').trim()
  const resolvedPersonaAvatar = customPersonaImg || (personaAvatar ?? session.personaAvatar ?? '').trim()
  const resolvedPersonaName = (personaName ?? session.personaName ?? 'You').trim() || 'You'
  const showPersonaOnStage = charDisplay !== 'cinema' && Boolean(resolvedPersonaAvatar)
  const lastTurnIsUser = !streaming && messages.length > 0 && messages[messages.length - 1].role === 'user'

  // Track external model download completion (e.g. triggered from RP Studio -> Customize)
  useEffect(() => {
    return subscribeCutoutProgress((info) => {
      setCutoutPct(info.progress)
      if (info.progress >= 100) {
        setCutoutPhase('idle')
        setCutoutRetryTick((n) => n + 1)
      }
    })
  }, [])

  // Auto-run local ISNet-Anime background removal on staged character + persona visuals (skips already-transparent PNGs in <5ms)
  const stageVisualUrls = useMemo(() => {
    if (!autoCutoutOn) return []
    const urls: string[] = []
    for (const item of stagedActors) {
      const raw = item.spriteUrl || (item.isPrimary ? item.fallbackUrl : '')
      if (raw && !cutoutBypass?.[raw] && !urls.includes(raw)) urls.push(raw)
    }
    if (showPersonaOnStage && resolvedPersonaAvatar && !cutoutBypass?.[resolvedPersonaAvatar] && !urls.includes(resolvedPersonaAvatar)) {
      urls.push(resolvedPersonaAvatar)
    }
    return urls
  }, [autoCutoutOn, stagedActors, cutoutBypass, showPersonaOnStage, resolvedPersonaAvatar])

  const stageVisualKey = stageVisualUrls.join('\n')

  const [cutoutBusy, setCutoutBusy] = useState<Record<string, boolean>>({})

  useEffect(() => {
    onCutoutStateChange?.(cutoutMap, cutoutBusy)
  }, [cutoutMap, cutoutBusy])

  useEffect(() => {
    if (!autoCutoutOn || stageVisualUrls.length === 0) {
      setCutoutPhase((p) => (p === 'downloading' ? p : 'idle'))
      setCutoutBusy((prev) => (Object.keys(prev).length === 0 ? prev : {}))
      return
    }
    let alive = true
    const pending = stageVisualUrls.filter((u) => !cutoutMap[u])
    if (pending.length === 0) {
      setCutoutPhase((p) => (p === 'downloading' ? p : 'idle'))
      setCutoutBusy((prev) => (Object.keys(prev).length === 0 ? prev : {}))
      return
    }
    setCutoutPhase('working')
    setCutoutErr('')
    setCutoutBusy(Object.fromEntries(pending.map((u) => [u, true])))
    void (async () => {
      let needsModel = false
      let lastErr = ''
      for (const u of pending) {
        const res = await requestCutout(u)
        if (!alive) return
        setCutoutBusy((prev) => {
          if (!prev[u]) return prev
          const next = { ...prev }
          delete next[u]
          return next
        })
        if (res.status === 'ready' || res.status === 'passthrough') {
          setCutoutMap((prev) => (prev[u] === res.url ? prev : { ...prev, [u]: res.url }))
        } else if (res.status === 'needs_model') {
          needsModel = true
        } else if (res.status === 'error') {
          lastErr = res.error || 'Cutout failed'
        }
      }
      if (!alive) return
      if (needsModel) {
        setCutoutPhase('needs_model')
      } else if (lastErr) {
        setCutoutErr(lastErr)
        setCutoutPhase('error')
      } else {
        setCutoutPhase('idle')
      }
    })()
    return () => {
      alive = false
    }
  }, [autoCutoutOn, stageVisualKey, cutoutRetryTick])

  const handleDownloadAndCutout = async () => {
    if (cutoutPhase === 'downloading') return
    const targetUrl = stageVisualUrls[0]
    if (!targetUrl) return
    setCutoutPhase('downloading')
    setCutoutPct(0)
    setCutoutErr('')
    const res = await requestCutout(targetUrl, {
      autoDownload: true,
      onDownloadProgress: (pct) => setCutoutPct(pct),
    })
    if (res.status === 'ready' || res.status === 'passthrough') {
      setCutoutMap((prev) => ({ ...prev, [targetUrl]: res.url }))
      setCutoutPhase('idle')
      setCutoutRetryTick((n) => n + 1)
    } else {
      setCutoutErr(res.error || 'Download failed')
      setCutoutPhase('error')
    }
  }

  const resolveStageSrc = (rawUrl: string) => {
    if (!rawUrl || !autoCutoutOn || cutoutBypass?.[rawUrl]) return rawUrl
    return cutoutMap[rawUrl] || rawUrl
  }

  const clockLabel = rpgState.worldClock ? formatWorldClock(rpgState.worldClock) : rpgState.scene.clock
  const epNum = String(rpgState.currentEpisode || 1).padStart(2, '0')
  const weatherTag = rpgState.scene.weather && rpgState.scene.weather !== 'clear' ? ` · ${rpgState.scene.weather.toUpperCase()}` : ''
  const mastheadLine1 = `EP. ${epNum} · ${(rpgState.scene.location || bgRes.label || 'SCENE').toUpperCase()} · ${clockLabel.toUpperCase()}${weatherTag}`

  const activeSpeakerName = primaryActor?.name || session.botName || 'Character'
  const activeSpeakerExpr = primaryActor?.expression || primaryActor?.surfaceEmotion || ''
  const pendingCheck = lastAssistant?.rpgCheck && !lastAssistant.rpgCheck.rolled ? lastAssistant.rpgCheck : null

  return (
    <div
      className={`orbit-vn-stage${hideUi ? ' is-ui-hidden' : ''}${isNight ? ' is-night' : ''}`}
      style={{ '--vn-accent': accent.hex, '--vn-accent-soft': accent.soft } as React.CSSProperties}
      onClick={() => {
        if (hideUi) setHideUi(false)
      }}
    >
      {/* 1. Full-Bleed Crossfading Background Layer */}
      <div className="orbit-vn-bg-wrap" aria-hidden="true">
        {prevBgUrl && (
          <img
            src={prevBgUrl}
            alt=""
            className={`orbit-vn-bg-img is-fading-out${bgRes.applyNightGrade ? ' is-night-grade' : ''}`}
          />
        )}
        {activeBgUrl && (
          <img
            src={activeBgUrl}
            alt=""
            className={`orbit-vn-bg-img is-active${bgRes.applyNightGrade ? ' is-night-grade' : ''}`}
          />
        )}
        <div className="orbit-vn-bg-vignette" />
        {pondWeather && (
          <div className="orbit-vn-weather-layer">
            <KoiPond weatherOverride={pondWeather} />
          </div>
        )}
      </div>

      {/* 2. Top Architectural Masthead + 4-Control Whisper Bar */}
      <header className="orbit-vn-topbar" onClick={(e) => e.stopPropagation()}>
        <div className="orbit-vn-masthead">
          <button type="button" className="orbit-vn-back-btn" onClick={onBack} title="Back to Chats">
            <IconBack />
          </button>
          <div className="orbit-vn-masthead-text" onClick={() => onOpenInspector('world')} title="Inspect scene & clock">
            <div className="orbit-vn-masthead-sub">{mastheadLine1}</div>
            <div className="orbit-vn-masthead-bond">
              <span className="orbit-vn-bond-stage">{warmthStage.label}</span>
              <span className="orbit-vn-bond-num">{warmth}</span>
              <span className="orbit-vn-bond-bar" aria-hidden="true">
                <span className="orbit-vn-bond-fill" style={{ width: `${warmth}%` }} />
              </span>
              <span className="orbit-vn-bond-persona">· as {session.personaName || 'User'}</span>
              {rpgState.activeDate?.active && (
                <span className="orbit-vn-date-pill">
                  {rpgState.activeDate.stakes ? 'DATE' : 'HANGOUT'} · {rpgState.activeDate.rapport}%
                </span>
              )}
            </div>
            {whisperText && <div className="orbit-vn-stat-whisper">{whisperText}</div>}
            {!whisperText && cutoutPhase === 'working' && (
              <div className="orbit-vn-stat-whisper">Refining character cutout…</div>
            )}
            {!whisperText && cutoutPhase === 'downloading' && (
              <div className="orbit-vn-stat-whisper">
                Downloading ISNet-Anime model… {cutoutPct}%
              </div>
            )}
          </div>
        </div>

        {/* Max 4 Whisper Controls — Zero Arcade Icon Soup */}
        <div className="orbit-vn-controls">
          <div className="orbit-vn-mode-seg" role="tablist" aria-label="Presentation mode">
            <button type="button" className="orbit-vn-seg-btn is-on" aria-selected="true">
              Stage
            </button>
            <button type="button" className="orbit-vn-seg-btn" onClick={onSwitchToLog} aria-selected="false">
              Log
            </button>
          </div>
          <button type="button" className="orbit-vn-ctrl-btn" onClick={() => setHideUi(true)} title="Hide UI (H)">
            <IconEyeOff />
          </button>
          <button type="button" className="orbit-vn-ctrl-btn" onClick={() => onOpenInspector()} title="Inspector (I)">
            <IconRpgCompass />
          </button>
        </div>
      </header>

      {/* 3. Character Staging Layer (Bot on left, User Persona cutout on right) */}
      <div
        className={`orbit-vn-actors-layer count-${stagedActors.length}${showPersonaOnStage ? ' has-persona' : ''}`}
        onClick={(e) => {
          e.stopPropagation()
          setHideUi((v) => !v)
        }}
      >
        <div className="orbit-vn-bot-side">
          {stagedActors.map((item) => {
            const speakingClass = lastTurnIsUser ? 'is-listening' : (item.isPrimary ? 'is-speaking' : 'is-listening')
            if (item.spriteUrl) {
              const finalSrc = resolveStageSrc(item.spriteUrl)
              // Tier A: Transparent Expression Sprite Cutout
              return (
                <div
                  key={item.actor.name}
                  className={`orbit-vn-sprite-slot is-bot ${speakingClass}`}
                >
                  <img
                    key={finalSrc}
                    src={finalSrc}
                    alt={item.actor.name}
                    className="orbit-vn-sprite-img"
                  />
                </div>
              )
            }
            if (item.isPrimary && item.fallbackUrl) {
              const finalSrc = resolveStageSrc(item.fallbackUrl)
              const cutting = Boolean(autoCutoutOn && !cutoutBypass?.[item.fallbackUrl] && cutoutBusy[item.fallbackUrl])
              // Tier B: Seamless frameless character sprite/portrait (auto-cutout via ISNet-Anime when ready)
              return (
                <div
                  key={item.actor.name}
                  className={`orbit-vn-sprite-slot is-bot is-fallback ${speakingClass}${cutting ? ' is-cutting' : ''}`}
                >
                  <img
                    key={finalSrc}
                    src={finalSrc}
                    alt={item.actor.name}
                    className="orbit-vn-sprite-img"
                  />
                  {cutting && <span className="orbit-vn-cutting-badge">Cutting out…</span>}
                </div>
              )
            }
            return null
          })}
        </div>

        {showPersonaOnStage && (() => {
          const personaSrc = resolveStageSrc(resolvedPersonaAvatar)
          const cuttingPersona = Boolean(autoCutoutOn && !cutoutBypass?.[resolvedPersonaAvatar] && cutoutBusy[resolvedPersonaAvatar])
          return (
            <div className="orbit-vn-persona-side">
              <div className={`orbit-vn-sprite-slot is-persona is-fallback ${lastTurnIsUser ? 'is-speaking' : 'is-listening'}${cuttingPersona ? ' is-cutting' : ''}`}>
                <img
                  key={personaSrc}
                  src={personaSrc}
                  alt={resolvedPersonaName}
                  className="orbit-vn-sprite-img"
                />
                {cuttingPersona && <span className="orbit-vn-cutting-badge">Cutting out…</span>}
              </div>
            </div>
          )
        })()}

        {/* Quiet 1-click download prompt for first-time ISNet-Anime local cutout */}
        {!hideUi && (cutoutPhase === 'needs_model' || cutoutPhase === 'downloading' || cutoutPhase === 'error') && stageVisualUrls.length > 0 && (
          <button
            type="button"
            className={`orbit-vn-cutout-pill${cutoutPhase === 'downloading' ? ' is-busy' : ''}`}
            disabled={cutoutPhase === 'downloading'}
            onClick={(e) => {
              e.stopPropagation()
              void handleDownloadAndCutout()
            }}
            title="Download local rembg ISNet-Anime ONNX model once (~176 MB) for clean edge-decontaminated cutouts"
          >
            {cutoutPhase === 'downloading'
              ? `Downloading cutout model… ${cutoutPct}%`
              : cutoutPhase === 'error'
                ? `Cutout failed (${cutoutErr}) · Retry`
                : 'Cut out background · 176 MB anime model (once)'}
          </button>
        )}
      </div>

      {/* 4. Seamless Obsidian Bottom Stage Veil */}
      <section
        className={`orbit-vn-veil${expandedText ? ' is-expanded' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          const t = e.touches[0]
          if (t) touchStartRef.current = { x: t.clientX, y: t.clientY }
        }}
        onTouchEnd={(e) => {
          const st = touchStartRef.current
          touchStartRef.current = null
          const t = e.changedTouches[0]
          if (!st || !t) return
          const dx = t.clientX - st.x
          const dy = t.clientY - st.y
          if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) && lastAssistant && activeSwipes.length > 1) {
            onSwipe(lastAssistant, dx < 0 ? 1 : -1)
          }
        }}
      >
        <div className="orbit-vn-veil-inner">
          {/* Flush Architectural Speaker Header + Inline Turn Controls */}
          <div className="orbit-vn-dialogue-head">
            <div className="orbit-vn-speaker-tab">
              {(session.botAvatar || card?.avatar) && (
                <img src={session.botAvatar || card?.avatar} alt="" className="orbit-vn-speaker-ava" />
              )}
              <span className="orbit-vn-speaker-name">{activeSpeakerName}</span>
              {activeSpeakerExpr && <span className="orbit-vn-speaker-expr">· {activeSpeakerExpr}</span>}
            </div>

            <div className="orbit-vn-turn-actions">
              {lastAssistant && activeSwipes.length > 1 && (
                <span className="orbit-vn-swipes">
                  <button
                    type="button"
                    disabled={streaming || activeSwipeIdx <= 0}
                    onClick={() => onSwipe(lastAssistant, -1)}
                    aria-label="Previous swipe"
                  >
                    ‹
                  </button>
                  <span>
                    {activeSwipeIdx + 1}/{activeSwipes.length}
                  </span>
                  <button
                    type="button"
                    disabled={streaming || activeSwipeIdx >= activeSwipes.length - 1}
                    onClick={() => onSwipe(lastAssistant, 1)}
                    aria-label="Next swipe"
                  >
                    ›
                  </button>
                </span>
              )}
              {lastAssistant && !streaming && (
                <>
                  <button type="button" onClick={onRetry} title="Regenerate reply">
                    <IconReload />
                  </button>
                  <button
                    type="button"
                    onClick={() => onCopy(lastAssistant.content)}
                    title="Copy reply"
                  >
                    <IconCopy />
                  </button>
                  {onBranch && (
                    <button
                      type="button"
                      onClick={() => onBranch(lastAssistant)}
                      title="Branch alternate timeline from this turn"
                      aria-label="Branch timeline"
                    >
                      <IconBranch />
                    </button>
                  )}
                  <button
                    type="button"
                    className="orbit-vn-sync-btn"
                    disabled={syncingTurnId === lastAssistant.id}
                    onClick={() => onSyncTurn(lastAssistant.id)}
                    title="Re-extract RPG/Bond state from this turn"
                  >
                    {syncingTurnId === lastAssistant.id ? 'Syncing…' : 'Sync'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Literary Prose Area (Clean scroll containment, click to expand if long) */}
          <div
            className="orbit-vn-prose"
            onDoubleClick={() => setExpandedText((v) => !v)}
            title="Double-click to expand or collapse"
          >
            {displayContent ? renderMessageProse(displayContent) : (
              <span className="orbit-vn-prose-empty">
                {streaming ? 'Listening to the scene…' : 'Begin the scene below.'}
              </span>
            )}
          </div>

          {/* Inner Thoughts Inset (when ON) */}
          {rpgCfg?.showInnerThoughts && !streaming && lastAssistant?.innerThoughts && lastAssistant.innerThoughts.length > 0 && (
            <div className="orbit-vn-thoughts">
              <RpgThoughtsBlock thoughts={lastAssistant.innerThoughts} />
            </div>
          )}

          {/* Inline Pending d20 Check Card (only when a check is active) */}
          {pendingCheck && lastAssistant && !streaming && (
            <div className="orbit-vn-check-wrap">
              <RpgCheckCard
                check={pendingCheck}
                onRoll={() => onRollCheck(lastAssistant.id, pendingCheck)}
              />
            </div>
          )}

          {/* Opt-in Ghost Action Chips (OFF by default) */}
          {rpgCfg?.showActionChips && !streaming && rpgState.choices.length > 0 && (
            <div className="orbit-vn-choices">
              {rpgState.choices.slice(0, 3).map((ch, idx) => (
                <button key={idx} type="button" className="orbit-vn-choice-chip" onClick={() => onSend(ch)}>
                  {ch}
                </button>
              ))}
            </div>
          )}

          {/* Collapsed Intent Picker Strip (only opens when Tone ▾ is clicked) */}
          {toneOpen && (
            <div className="orbit-vn-intent-bar">
              <span className="orbit-vn-intent-lbl">Tone</span>
              {INTENT_CHIPS.map((it) => {
                const on = activeIntent === it.id
                return (
                  <button
                    key={it.id}
                    type="button"
                    className={`orbit-vn-intent-chip${on ? ' is-on' : ''}`}
                    onClick={() => {
                      setActiveIntent(on ? null : it.id)
                      setToneOpen(false)
                    }}
                  >
                    {it.label}
                  </button>
                )
              })}
            </div>
          )}

          {/* Single-Row Slim Glass Composer (44px) */}
          <div className="orbit-vn-composer">
            <div className="orbit-vn-composer-tools">
              <button
                type="button"
                className={`orbit-vn-tool-btn${toneOpen || activeIntent ? ' is-on' : ''}`}
                onClick={() => setToneOpen((v) => !v)}
                title="Tag your spoken tone / intent"
              >
                {activeIntent ? INTENT_CHIPS.find((x) => x.id === activeIntent)?.label : 'Tone ▾'}
              </button>
              {rpgCfg?.modules.dice_stats && (
                <button type="button" className="orbit-vn-tool-icon" onClick={() => onOpenQuickPopover('dice')} title="Roll dice">
                  <IconRpgD20 />
                </button>
              )}
              {rpgCfg?.modules.gear_status && (
                <button type="button" className="orbit-vn-tool-icon" onClick={() => onOpenQuickPopover('bag')} title="Quick-use gear or gift">
                  <IconRpgBag />
                </button>
              )}
              {rpgCfg?.modules.phone_sim && (
                <button type="button" className="orbit-vn-tool-icon" onClick={onOpenPhone} title="In-story phone">
                  <IconRpgPhone />
                  {rpgState.phone.unreadCount > 0 && <span className="orbit-vn-dot" />}
                </button>
              )}
            </div>

            {activeIntent && (
              <button
                type="button"
                className="orbit-vn-active-intent"
                onClick={() => setActiveIntent(null)}
                title="Clear tone"
              >
                {INTENT_CHIPS.find((x) => x.id === activeIntent)?.label} ×
              </button>
            )}

            <OrbitVnComposerInput streaming={streaming} onSend={onSend} onStop={onStop} />
          </div>
        </div>
      </section>

      {/* Quiet corner restore hint when UI is hidden */}
      {hideUi && (
        <button
          type="button"
          className="orbit-vn-restore-pill"
          onClick={(e) => {
            e.stopPropagation()
            setHideUi(false)
          }}
        >
          <IconRpgEye /> Restore UI
        </button>
      )}
    </div>
  )
}
