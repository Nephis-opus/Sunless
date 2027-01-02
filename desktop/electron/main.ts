import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, resolve, sep } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, safeStorage, session, shell } from 'electron'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'bio-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
])
import { parseCredential } from '../shared/cookies'
import { formatBaseModelName, getAgentThinkingState, type EffortKey } from '../shared/models'
import type { Access, AccessProvider, CookieProvider, Report, Settings } from '../shared/types'
import { modelsFor, testAgent } from './agents'
import { checkKimiAccounts, cleanKimiToken, fetchKimiAvailableModels, parseKimiJwt, setKimiVault } from './auth/kimi'
import { type CodexDeviceSession, exchangeCodexCode, importLocalCodexAuth, mergeCodexPoolUpdate, pollCodexDeviceTokenOnce, removeCodexAccount, requestCodexDeviceCode, setActiveCodexAccount, upsertCodexAccount } from './auth/codex'
import { AccessTunnel } from './access'
import { CookieVault } from './cookies'
import { fetchOpenAiModels, normalizeOpenAiBaseUrl } from './auth/openai'
import { OpenAIGateway } from './gateway'
import { markdown, replay } from './export'
import { loadPacks } from './packs'
import { Hands } from './hands'
import { Engine } from './room/engine'
import { answer, kill, type Answer } from './shell'
import { finishStops, resetPath } from './system'
import { Updates } from './updates'
import { catchErrors, diagnostics, flush, logError, send } from './report'
import { Snapshots } from './snap'
import { Browser, bindZoom, type Device, type Placement } from './browser'
import { Toolbox } from './tools'
import { Store, type Cipher } from './store'
import {
  appendMessageSwipe,
  applyKimiWebSearchModelId,
  buildOrbitBranchSession,
  buildOrbitChatTurns,
  buildOrbitSummaryTurns,
  buildSillyTavernWorldInfo,
  sanitizeOrbitPromptDefaultsPatch,
  DEFAULT_ORBIT_CHAT_SETTINGS,
  extractOrbitSampling,
  JANI_WEB_URL,
  ORBIT_EXTRACTION_SCRIPT,
  ORBIT_INPAGE_SESSION_PROBE,
  ORBIT_PROXY_MODELS,
  parseJanitorSessionInput,
  parseSillyTavernCardJson,
  type OrbitCard,
  type OrbitCharacterDraft,
  type OrbitEditCharacterSession,
  type OrbitCharacterSettingsPatch,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitCreator,
  type OrbitPersona,
  type OrbitRpgIntentId,
  type OrbitScript,
  type OrbitScriptDebugResult,
  type OrbitScriptV2Choice,
  type OrbitScriptV2Game,
  type OrbitScriptV2Roll,
  type OrbitScriptV2Snapshot,
  type OrbitScriptV2Title,
  type OrbitScriptV2Tracker,
  type OrbitVnSceneTag,
  type OrbitCreatorSearchParams,
  type OrbitSearchParams,
} from '../shared/orbit'
import {
  applyRpgDirectorPatch,
  buildRpgSystemPrompt,
  buildRpgTurnExtractionPrompt,
  createInitialRpgState,
  parseRpgDirectorJson,
  resolveHeadRpgState,
  stripStreamingRpgTags,
} from '../shared/rpg'
import {
  applyJudgeVerdict,
  buildRelationshipJudgePrompt,
  formatIntentCue,
} from '../shared/vn'
import type { RoomMeta } from '../shared/types'
import { fetchSoundCloudAudio, matchMetadataToSoundCloud, resolveSoundCloudTrack, searchMusicCatalog } from './orbit/soundcloud'
import {
  disposeDatacatClient,
  fetchDatacatArchive,
  fetchDatacatCreatorArchive,
  fetchDatacatCreatorInfo,
  searchDatacatArchivedCreators,
  fetchDatacatCharacterMeta,
  fetchDatacatRanking,
  findDatacatCreatorRank,
  openDatacatDownloadPopup,
} from './orbit/datacat'
import {
  deleteExclusiveCover,
  fetchCoversBatch,
  uploadExclusiveCover,
  verifyCoverCreatorToken,
} from './orbit/covers'
import { extractPngTextChunk } from './orbit/png'
import {
  closeLoregateMediaServer,
  downloadLoregateEpisode,
  fetchHiAnimeEpisodes,
  fetchLoregateAnimeDetail,
  fetchLoregateDiscover,
  fetchLoregateEpisodeMeta,
  fetchLoregateSubtitles,
  fetchReanimeComments,
  resolveHiAnimeStream,
  runLoregateShell,
  searchHiAnime,
} from './orbit/loregate'
import {
  autoMatchMangaSources,
  fetchMangaChapters,
  fetchMangaDetail,
  fetchMangaDiscover,
  fetchMangaPages,
  loadMangaLibrary,
  removeMangaProgress,
  saveMangaProgress,
  searchMangaAniList,
  searchMangaSource,
  toggleMangaBookmark,
} from './orbit/loregateManga'
import type { MangaCategory, MangaProgressEntry, MangaSourceId } from '../shared/manga'
import {
  autoMatchNovelSources,
  fetchNovelChapterContent,
  fetchNovelChapters,
  fetchNovelDetail,
  fetchNovelDiscover,
  loadNovelLibrary,
  removeNovelProgress,
  saveNovelProgress,
  searchNovelSource,
  searchNovels,
  toggleNovelBookmark,
} from './orbit/loregateNovel'
import type { NovelProgressEntry, NovelSourceId } from '../shared/novel'
import {
  cancelComicDownload,
  deleteDownloadedComic,
  downloadAndExtractComic,
  fetchComicDetail,
  fetchComicDiscover,
  loadComicLibrary,
  openDownloadedComic,
  openLocalComicArchive,
  openLocalComicFolder,
  removeComicProgress,
  saveComicProgress,
  searchComics,
  toggleComicBookmark,
} from './orbit/loregateComic'
import type { ComicDiscoverItem, ComicFeed, ComicProgressEntry } from '../shared/comic'
import {
  deleteLoregateVault,
  deleteVaultSections,
  discoverWikis,
  getActiveWikiExtractions,
  importEpubToVault,
  isSafePublicWikiUrl,
  listLoregateVaults,
  listVaultFiles,
  probeCompanionMedia,
  readMangaChapterPages,
  readVaultFile,
  scanWikiIndex,
  searchVaultFiles,
  startWikiExtraction,
  stopWikiExtraction,
  type MangaProvider,
  type WikiPreset,
} from './orbit/loregateWiki'
import { buildWikiAiTools, getActiveWikiAiJobs, getWikiAiLiveForRoom, runWikiAiNormalization, stopWikiAiByRoom, stopWikiAiNormalization } from './orbit/loregateAi'
import { creatorWorkerTools, type LoregateWatchState } from './orbit/workerTools'
import { OrbitStore } from './orbit/store'
import { OrbitClient } from './orbit/client'
import { checkScriptSyntax, executeScriptsForTurn, runScriptDebugTurn, type ScriptDebugTurnInput } from './orbit/scriptRunner'
import { cancelWebpJob, convertVideoToWebp, saveBase64FileToDir } from './webpConvert'
import {
  DEFAULT_COLLAB_RELAY_URL,
  DEFAULT_DISCORD_APP_ID,
  parseInviteCode,
  sanitizeSharedWatchState,
  type CollabKind,
  type CollabSharedScriptPayload,
  type CollabWatchState,
} from '../shared/collab'
import { CollabManager } from './collab/manager'
import { DiscordPresence } from './collab/discord'


app.setName('Sunless')

let appDark = nativeTheme.shouldUseDarkColors
const mac = process.platform === 'darwin'
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }
const AUTH_PARTITION = 'persist:sunless-auth'
const DEFAULT_ZOOM_LEVEL = 2.5
const clampZoom = (level: number) => Number.isFinite(level) ? Math.max(-4, Math.min(5, Math.round(level * 2) / 2)) : DEFAULT_ZOOM_LEVEL
const zoomState = (level: number) => ({ level: clampZoom(level), defaultLevel: DEFAULT_ZOOM_LEVEL })
const currentZoom = () => clampZoom(typeof store?.settings.zoom === 'number' ? store.settings.zoom : DEFAULT_ZOOM_LEVEL)
const saveZoom = (level: number) => {
  const next = zoomState(level)
  store?.saveSettings({ zoom: next.level })
  emit('zoom', next)
  return next
}
const applyZoom = (level: number) => {
  const next = saveZoom(level)
  if (win && !win.isDestroyed()) {
    win.webContents.setZoomLevel(next.level)
    browser?.relayout()
  }
  return next
}

let win: BrowserWindow | null = null
let kimiAuthWin: BrowserWindow | null = null
let store: Store
let cookies: CookieVault
let engine: Engine
let accessTunnel: AccessTunnel
let gateway: OpenAIGateway
let browser: Browser
let toolbox: Toolbox
let hands: Hands
let orbitStore: OrbitStore
let orbitClient: OrbitClient
let collabManager: CollabManager
let discordPresence: DiscordPresence
let latestWatchCollab: CollabWatchState | null = null
let pendingJoinLink: string | null = null
let pendingBotLink: string | null = null
const extractDeepLinkJoin = (argv: string[]): string | null => {
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.toLowerCase().includes('sunless://join/')) {
      const code = parseInviteCode(arg)
      if (code) return code
    }
  }
  return null
}
const parseBotDeepLink = (raw: string): string | null => {
  const m = String(raw ?? '').trim().match(/^sunless:\/\/bot\/([^/?#]+)/i)
  if (!m) return null
  try {
    const id = decodeURIComponent(m[1]).trim()
    if (!id || id.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(id)) return null
    return id
  } catch {
    return null
  }
}
const extractDeepLinkBot = (argv: string[]): string | null => {
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.toLowerCase().includes('sunless://bot/')) {
      const id = parseBotDeepLink(arg)
      if (id) return id
    }
  }
  return null
}
const handleJoinDeepLink = (raw: string) => {
  const code = parseInviteCode(raw)
  if (!code) return
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
  if (collabManager) {
    void collabManager.joinSession(code)
  } else {
    pendingJoinLink = code
  }
}
const handleBotDeepLink = (raw: string) => {
  const botId = parseBotDeepLink(raw)
  if (!botId) return
  pendingBotLink = botId
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    emit('orbit:open-bot', botId)
  } else if (app.isReady() && !isAppQuitting) {
    createWindow()
  }
}
try {
  app.setAsDefaultProtocolClient('sunless')
} catch {}
const initialDeepLink = extractDeepLinkJoin(process.argv)
if (initialDeepLink) pendingJoinLink = initialDeepLink
const initialBotLink = extractDeepLinkBot(process.argv)
if (initialBotLink) pendingBotLink = initialBotLink
const gotSingleLock = app.requestSingleInstanceLock()
let isAppQuitting = false
if (!gotSingleLock) {
  app.exit(0)
} else {
  app.on('second-instance', (_event, argv) => {
    const code = extractDeepLinkJoin(argv)
    if (code) { handleJoinDeepLink(code); return }
    const botId = extractDeepLinkBot(argv)
    if (botId) { handleBotDeepLink(botId); return }
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    } else if (app.isReady() && !isAppQuitting) {
      createWindow()
    }
  })
}
app.on('open-url', (event, url) => {
  if (url.toLowerCase().startsWith('sunless://join/')) {
    event.preventDefault()
    handleJoinDeepLink(url)
  } else if (url.toLowerCase().startsWith('sunless://bot/')) {
    event.preventDefault()
    handleBotDeepLink(url)
  }
})
const orbitChatRuns = new Map<string, AbortController>()
let runOrbitTurnRef: ((sessionId: string, modelOverride?: string, retryTargetMsgId?: string) => Promise<unknown>) | null = null
let activeEditorScriptId: string | null = null
const liveScriptDrafts = new Map<string, OrbitScript>()
const lastScriptDebugBySession = new Map<string, import('../shared/orbit').OrbitScriptDebugResult[]>()

function readScriptOrderMap(): Record<string, string[]> {
  try {
    const raw = store.keys()['orbit:script-order']
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string[]>) : {}
  } catch {
    return {}
  }
}

function writeScriptOrderForBot(botId: string, scriptIds: string[]) {
  const key = String(botId || '').trim().toLowerCase()
  if (!key) return {}
  const map = readScriptOrderMap()
  map[key] = scriptIds.map((id) => String(id || '').trim()).filter(Boolean)
  store.setKey('orbit:script-order', JSON.stringify(map))
  return map
}

function resolveBotScripts(botId: string, extraScriptIds?: string[]): OrbitScript[] {
  const botLower = String(botId || '').trim().toLowerCase()
  const extraSet = new Set((extraScriptIds || []).map((id) => String(id || '').trim()).filter(Boolean))
  if (!botLower && extraSet.size === 0) return []
  const list = orbitClient
    .getCachedScripts()
    .map((s) => liveScriptDrafts.get(s.id) ?? s)
    .filter(
      (s) =>
        (botLower && s.attachedCharacters.some((c) => String(c.id || '').trim().toLowerCase() === botLower)) ||
        extraSet.has(s.id),
    )
  const savedOrder = readScriptOrderMap()[botLower]
  if (!savedOrder?.length) return list
  const rank = new Map(savedOrder.map((id, i) => [id, i]))
  return [...list].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999))
}
let loregateWatchState: LoregateWatchState = {
  active: false,
  anime: null,
  episodes: [],
  playing: null,
  currentTime: 0,
  duration: 0,
  paused: true,
  updatedAt: 0,
}
const loregatePendingCmds = new Map<
  string,
  { resolve: (res: Record<string, unknown>) => void; timer: ReturnType<typeof setTimeout> }
>()
let loregateReady = false
const loregateReadyWaiters = new Set<() => void>()

function setLoregateReady(ready: boolean) {
  loregateReady = ready
  if (ready && loregateReadyWaiters.size > 0) {
    const list = Array.from(loregateReadyWaiters)
    loregateReadyWaiters.clear()
    for (const wake of list) wake()
  }
}

function waitForLoregateReady(timeoutMs = 4_000): Promise<boolean> {
  if (loregateReady) return Promise.resolve(true)
  return new Promise((resolve) => {
    const onReady = () => {
      clearTimeout(timer)
      loregateReadyWaiters.delete(onReady)
      resolve(true)
    }
    const timer = setTimeout(() => {
      loregateReadyWaiters.delete(onReady)
      resolve(false)
    }, timeoutMs)
    loregateReadyWaiters.add(onReady)
  })
}
const bioPendingCmds = new Map<
  string,
  { resolve: (res: Record<string, unknown>) => void; timer: ReturnType<typeof setTimeout> }
>()
let bioEditorReady = false
const bioReadyWaiters = new Set<() => void>()

function setBioEditorReady(ready: boolean) {
  bioEditorReady = ready
  if (ready && bioReadyWaiters.size > 0) {
    const list = Array.from(bioReadyWaiters)
    bioReadyWaiters.clear()
    for (const wake of list) wake()
  }
}

function waitForBioEditorReady(timeoutMs = 4_000): Promise<boolean> {
  if (bioEditorReady) return Promise.resolve(true)
  return new Promise((resolve) => {
    const onReady = () => {
      clearTimeout(timer)
      bioReadyWaiters.delete(onReady)
      resolve(true)
    }
    const timer = setTimeout(() => {
      bioReadyWaiters.delete(onReady)
      resolve(false)
    }, timeoutMs)
    bioReadyWaiters.add(onReady)
  })
}

function pruneOrphanedBioAssets() {
  try {
    const assetsDir = join(orbitStore.rootDir, 'bio_assets')
    if (!existsSync(assetsDir)) return
    const referenced = new Set<string>()
    const raw = JSON.stringify(orbitStore.listBioProjects())
    for (const m of raw.matchAll(/bio-asset:\/\/local\/([a-zA-Z0-9._-]+)/g)) {
      referenced.add(m[1])
    }
    const cutoff = Date.now() - 60_000
    for (const file of readdirSync(assetsDir)) {
      if (file.startsWith('vn_') || referenced.has(file)) continue
      const full = join(assetsDir, file)
      try {
        const st = statSync(full)
        if (st.isFile() && st.mtimeMs < cutoff) unlinkSync(full)
      } catch {}
    }
  } catch {}
}

const BIO_ALLOWED_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif'])
const BIO_MAX_ASSET_BYTES = 20 * 1024 * 1024

function saveBioAssetLocal(opts: { filePath?: string; name?: string; mime?: string; base64?: string }) {
  const assetsDir = join(orbitStore.rootDir, 'bio_assets')
  mkdirSync(assetsDir, { recursive: true })
  const rawName = String(opts?.name ?? (opts?.filePath ? basename(opts.filePath) : 'asset'))
  const mime = String(opts?.mime ?? '').toLowerCase()
  const extFromName = extname(rawName).toLowerCase()
  const extFromMime =
    mime === 'image/svg+xml' ? '.svg'
      : mime === 'image/png' ? '.png'
        : mime === 'image/jpeg' ? '.jpg'
          : mime === 'image/webp' ? '.webp'
            : mime === 'image/gif' ? '.gif'
              : ''
  const ext = BIO_ALLOWED_EXTS.has(extFromName) ? extFromName : (extFromMime || '.png')
  const fileId = `${Date.now().toString(36)}_${randomUUID().slice(0, 8)}${ext}`
  const dest = join(assetsDir, fileId)
  if (opts?.filePath) {
    if (!existsSync(opts.filePath)) return { ok: false, error: 'Asset file not found.' }
    const fpExt = extname(opts.filePath).toLowerCase()
    if (!BIO_ALLOWED_EXTS.has(fpExt)) {
      return { ok: false, error: `Unsupported image type: ${fpExt || 'unknown'}` }
    }
    const st = statSync(opts.filePath)
    if (!st.isFile()) return { ok: false, error: 'Asset path is not a regular file.' }
    if (st.size > BIO_MAX_ASSET_BYTES) return { ok: false, error: 'Asset exceeds 20 MB limit.' }
    copyFileSync(opts.filePath, dest)
  } else if (opts?.base64) {
    const b64 = opts.base64.includes(',') ? opts.base64.slice(opts.base64.indexOf(',') + 1) : opts.base64
    const buf = Buffer.from(b64, 'base64')
    if (buf.length === 0) return { ok: false, error: 'Empty asset payload.' }
    if (buf.length > BIO_MAX_ASSET_BYTES) return { ok: false, error: 'Asset exceeds 20 MB limit.' }
    writeFileSync(dest, buf)
  } else {
    return { ok: false, error: 'Missing asset payload.' }
  }
  return {
    ok: true,
    url: `bio-asset://local/${fileId}`,
    name: rawName.replace(/\.[^.]+$/, '') || 'Asset',
  }
}
let updates: Updates

const emit = (channel: string, payload: unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

const cipher: Cipher = {
  seal: async (s) => {
    const avail = await safeStorage.isAsyncEncryptionAvailable()
    return avail ? (await safeStorage.encryptStringAsync(s)).toString('base64') : `plain:${Buffer.from(s, 'utf8').toString('base64')}`
  },
  open: async (s) => {
    if (s.startsWith('plain:')) return { value: Buffer.from(s.slice(6), 'base64').toString('utf8') }
    const res = await safeStorage.decryptStringAsync(Buffer.from(s, 'base64'))
    return { value: res.result, shouldReEncrypt: res.shouldReEncrypt }
  },
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, '').trim().split(/\s+/).filter(Boolean).slice(0, 5).join('-').slice(0, 48) || 'room'
const workspace = () => process.env.SUNLESS_WORKSPACE || process.env.HS_WORKSPACE || join(app.getPath('documents'), 'Sunless')
const packs = () => {
  const dir = join(store.dir, 'packs')
  mkdirSync(dir, { recursive: true })
  return loadPacks(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f)))
}

function roomFolder(about: string) {
  if (process.env.HS_FOLDER === 'shared') return workspace()
  const base = slug(about)
  let dir = join(workspace(), base)
  for (let n = 2; existsSync(dir); n++) dir = join(workspace(), `${base}-${n}`)
  return dir
}

async function saveAs(title: string, file: string, ext: string, contents: string | Buffer) {
  if (!win) return null
  const r = await dialog.showSaveDialog(win, { title, defaultPath: join(app.getPath('downloads'), file), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
  if (r.canceled || !r.filePath) return null
  writeFileSync(r.filePath, contents)
  return r.filePath
}

function createWindow() {
  const dark = appDark
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: dark ? '#080807' : '#f4f3ef',
    ...(mac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 15 } }
      : process.platform === 'win32' ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#f2f0ea' : '#0d0d0c', height: 52 } } : {}),
    ...(mac ? {} : { icon: join(__dirname, '../build/icon-1024.png') }),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, zoomFactor: Math.pow(1.2, currentZoom()) },
  })
  win.once('ready-to-show', () => {
    win?.maximize()
    win?.show()
  })
  win.webContents.once('did-finish-load', () => {
    const level = currentZoom()
    win?.webContents.setZoomLevel(level)
    emit('zoom', zoomState(level))
  })
  if (!mac) win.removeMenu()
  bindZoom(win.webContents, () => browser?.relayout(), DEFAULT_ZOOM_LEVEL, (level) => {
    saveZoom(level)
  })
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11' && !input.control && !input.alt && !input.meta) {
      e.preventDefault()
      win?.setFullScreen(!win.isFullScreen())
    } else if (process.env.VITE_URL) {
      if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
        e.preventDefault()
        win?.webContents.toggleDevTools()
      } else if (input.control && !input.alt && !input.meta && input.key.toLowerCase() === 'r') {
        e.preventDefault()
        if (input.shift) win?.webContents.reloadIgnoringCache()
        else win?.webContents.reload()
      }
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => { if (!process.env.VITE_URL) e.preventDefault() })
  if (process.env.VITE_URL) void win.loadURL(process.env.VITE_URL)
  else void win.loadFile(join(__dirname, 'renderer/index.html'))
  win.on('closed', () => {
    win = null
    setBioEditorReady(false)
    setLoregateReady(false)
    // On Windows/Linux, never let an orphaned hidden auth/temp BrowserWindow keep Sunless alive headless.
    if (!mac && !isAppQuitting) {
      for (const extra of BrowserWindow.getAllWindows()) {
        if (!extra.isDestroyed()) extra.destroy()
      }
      app.quit()
    }
  })
  win.webContents.on('did-start-loading', () => {
    setBioEditorReady(false)
    setLoregateReady(false)
  })
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') emit('nav', 'back')
    else if (cmd === 'browser-forward') emit('nav', 'forward')
  })
}

function notify(title: string, body: string, room: string) {
  if (!store.settings.notify || !Notification.isSupported() || win?.isFocused()) return
  const n = new Notification({ title, body, silent: body === 'Done' })
  n.on('click', () => {
    if (!win) createWindow()
    win?.show()
    win?.focus()
    emit('open-room', room)
  })
  n.show()
}

const verifyOrbitCharacterSave = (opts?: { mode?: 'create' | 'edit'; botId?: string }): Promise<string | null> => {
  const mode = opts?.mode === 'edit' ? 'edit' : 'create'
  const verb = mode === 'edit' ? 'update' : 'create'
  const targetUrl =
    mode === 'edit' && opts?.botId?.trim()
      ? `${JANI_WEB_URL}/edit_character/${encodeURIComponent(opts.botId.trim())}`
      : `${JANI_WEB_URL}/create_character`
  return new Promise((resolve) => {
    const authPartition = AUTH_PARTITION
    let settled = false
    let poll: NodeJS.Timeout | null = null
    const finish = (token: string | null) => {
      if (settled) return
      settled = true
      if (poll) clearInterval(poll)
      try {
        if (!verifyWin.isDestroyed()) verifyWin.close()
      } catch {}
      resolve(token)
    }

    const verifyWin = new BrowserWindow({
      parent: win ?? undefined,
      modal: Boolean(win),
      width: 440,
      height: 360,
      resizable: false,
      show: true,
      backgroundColor: '#080807',
      title: mode === 'edit' ? 'Verify to Update Character' : 'Verify to Save Character',
      autoHideMenuBar: true,
      webPreferences: {
        partition: authPartition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const ua = verifyWin.webContents.getUserAgent().replace(/\s*Sunless\/\S+/gi, '').replace(/\s*Singularity\/\S+/gi, '').replace(/\s*Electron\/[^\s]+/g, '')
    verifyWin.webContents.setUserAgent(ua)

    verifyWin.webContents.on('did-finish-load', async () => {
      if (settled || verifyWin.isDestroyed()) return
      try {
        await verifyWin.webContents.executeJavaScript(`(() => {
          if (window.__orbitTurnstileInit) return;
          window.__orbitTurnstileInit = true;
          window.__orbitTurnstileToken = '';
          document.documentElement.innerHTML = '<head><style>body{margin:0;background:#080807;color:#f2f0ea;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;box-sizing:border-box}.card{width:100%;max-width:360px;background:#121211;border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:20px;display:flex;flex-direction:column;gap:12px}h3{margin:0;font-size:15px}p{margin:0;font-size:12.5px;color:#a1a1aa;line-height:1.45}#cf-slot{min-height:66px;display:flex;align-items:center;justify-content:center}</style></head><body><div class="card"><h3>Verify to Save</h3><p>Complete the security check below to ${verb} your character on JanitorAI.</p><div id="cf-slot"></div></div></body>';
          const s = document.createElement('script');
          s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
          s.async = true;
          s.onload = () => {
            if (window.turnstile) {
              window.turnstile.render('#cf-slot', {
                sitekey: '0x4AAAAAAAMttfE31t8DPXZ8',
                action: 'character-save',
                theme: 'dark',
                callback: (t) => { window.__orbitTurnstileToken = String(t || ''); }
              });
            }
          };
          document.head.appendChild(s);
        })()`, true)
      } catch {}
    })

    poll = setInterval(async () => {
      if (settled || verifyWin.isDestroyed()) return
      try {
        const tok = (await verifyWin.webContents.executeJavaScript('window.__orbitTurnstileToken || ""', true)) as string
        if (tok && tok.trim()) finish(tok.trim())
      } catch {}
    }, 450)

    verifyWin.on('closed', () => finish(null))
    void verifyWin.loadURL(targetUrl).catch(() => finish(null))
  })
}

async function createOrbitCharacterWithTurnstile(input: Omit<OrbitCharacterDraft, 'updatedAt'>) {
  const firstAttempt = await orbitClient.createCharacterUpstream(input)
  if (firstAttempt.ok || !firstAttempt.needsTurnstile) return firstAttempt
  const turnstileToken = await verifyOrbitCharacterSave({ mode: 'create' })
  if (!turnstileToken) {
    return {
      ok: false,
      error: 'Security verification was canceled. Your draft is saved so you can try again anytime.',
      characters: orbitStore.listMyCards(''),
    }
  }
  return orbitClient.createCharacterUpstream(input, turnstileToken)
}

async function updateOrbitCharacterWithTurnstile(
  botId: string,
  input: Omit<OrbitCharacterDraft, 'updatedAt'>,
  notifyFollowers = false,
) {
  const firstAttempt = await orbitClient.updateCharacterUpstream(botId, input, { notifyFollowers })
  if (firstAttempt.ok || !firstAttempt.needsTurnstile) return firstAttempt
  const turnstileToken = await verifyOrbitCharacterSave({ mode: 'edit', botId })
  if (!turnstileToken) {
    return {
      ok: false,
      error: 'Security verification was canceled. Your edits are still saved in Updating Bot.',
      characters: orbitStore.listMyCards(''),
    }
  }
  const secondAttempt = await orbitClient.updateCharacterUpstream(botId, input, { notifyFollowers, turnstileToken })
  // If a single-use Turnstile token expired mid-flight, give the user one clean retry prompt
  if (!secondAttempt.ok && secondAttempt.needsTurnstile) {
    const retryToken = await verifyOrbitCharacterSave({ mode: 'edit', botId })
    if (!retryToken) {
      return {
        ok: false,
        error: 'Security verification was canceled. Your edits are still saved in Updating Bot.',
        characters: orbitStore.listMyCards(''),
      }
    }
    return orbitClient.updateCharacterUpstream(botId, input, { notifyFollowers, turnstileToken: retryToken })
  }
  return secondAttempt
}

function wire() {
  const h = (channel: string, fn: (...args: any[]) => unknown) => ipcMain.handle(channel, (_e, ...args) => fn(...args))
  const clearSpent = (...ids: string[]) => {
    let changed = false
    for (const id of ids) {
      if (store.spent[id]) { delete store.spent[id]; changed = true }
    }
    if (changed) store.saveState()
  }

  h('env', () => ({ home: homedir(), platform: process.platform, version: app.getVersion(), cwd: workspace(), data: store.dir }))
  h('theme', (dark: boolean) => {
    appDark = Boolean(dark)
    nativeTheme.themeSource = appDark ? 'dark' : 'light'
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(appDark ? '#080807' : '#f4f3ef')
      if (process.platform === 'win32') {
        win.setTitleBarOverlay({ color: '#00000000', symbolColor: appDark ? '#f2f0ea' : '#0d0d0c', height: 52 })
      }
    }
  })

  // Agents (Kimi & Codex)
  const saveKeyUpdate = (k: string, v: string) => {
    if (k === 'codex-oauth') {
      const merged = mergeCodexPoolUpdate(store.keys()[k] ?? '', v)
      if (merged) store.setKey(k, merged)
      return
    }
    store.setKey(k, v)
  }
  h('agents', () => engine.agents)
  h('agents:refresh', () => { resetPath(); return engine.refresh() })
  h('agents:models', (id: string) => modelsFor(id, store.keys(), saveKeyUpdate).catch((e: Error) => ({ error: e.message })))
  h('agents:test', async (id: string) => {
    try {
      const r = await testAgent(id, store.keys(), store.settings.models, store.health, saveKeyUpdate)
      clearSpent(id)
      delete store.health[id]
      store.saveState()
      await engine.refresh()
      return { ok: true, note: r.note, models: r.models }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { ok: false, error: msg }
    }
  })

  // Rooms
  h('rooms', () => engine.summaries())
  h('room', (id: string) => ({ meta: store.room(id), events: store.events(id), live: getWikiAiLiveForRoom(id) ?? engine.live(id) }))
  h('room:create', (opts: { crew: string[]; workspace: string; pack?: string; name?: string; about?: string }) => {
    const dir = opts.workspace || roomFolder(opts.name || opts.about || 'room')
    mkdirSync(dir, { recursive: true })
    const crew = opts.crew?.length ? opts.crew : ['kimi']
    return engine.create({ crew: crew.length ? crew : ['kimi'], workspace: dir, pack: opts.pack, name: opts.name || opts.about })
  })
  h('room:rename', (id: string, name: string) => engine.rename(id, name))
  h('room:mark', (id: string, patch: { pinned?: boolean; archived?: boolean }) => engine.mark(id, patch))
  h('inbox', () => engine.inbox())
  h('room:remove', (id: string) => engine.remove(id))
  h('room:fork', (id: string, at: string) => engine.fork(id, at))
  h('room:crew', (id: string, crew: string[]) => engine.setCrew(id, crew.length ? crew : ['kimi']))
  h('room:workspace', (id: string, path: string) => engine.setWorkspace(id, path))
  h('room:send', (id: string, text: string, access: Access, arena: boolean, files?: string[], quotes?: import('../shared/types').QuoteRef[]) => {
    engine.send(id, text, access, { arena, files, quotes })
  })
  h('room:rewind', (id: string, target: { event?: string; ref?: string }) => engine.rewind(id, target))
  h('room:undo', (id: string, eventId: string, opts?: { revertFiles?: boolean }) => engine.undo(id, eventId, opts))
  h('room:changed', (id: string, event: string) => engine.changedSince(id, event))
  h('room:changed:diff', (id: string, event: string) => engine.changedDiffSince(id, event))
  h('room:changes', (id: string, event: string) => engine.changesFor(id, event))
  h('room:show', (id: string, rel: string) => {
    const meta = store.room(id)
    if (!meta) return 'missing'
    const full = resolve(meta.workspace, rel)
    if (!full.startsWith(resolve(meta.workspace) + sep)) return 'missing'
    if (!existsSync(full)) return 'missing'
    shell.showItemInFolder(full)
    return 'ok'
  })
  h('room:file', (id: string, asked: string) => {
    const meta = store.room(id)
    if (!meta || !asked) return null
    const root = resolve(meta.workspace)
    let raw = String(asked).trim()
    if (/^file:\/\//i.test(raw)) {
      try { raw = decodeURIComponent(new URL(raw).pathname) } catch { raw = raw.replace(/^file:\/\//i, '') }
    }
    raw = raw.replace(/#L\d+(?:-L?\d+)?$/i, '').replace(/:\d+(?:-\d+)?$/, '').trim()
    if (!raw) return null
    let full = resolve(root, raw)
    if (!full.startsWith(root + sep) || !existsSync(full) || statSync(full).isDirectory()) {
      // Fallback: if given a bare filename (e.g. `Room.tsx`), find first match inside workspace.
      const base = raw.split(/[\\/]/).filter(Boolean).pop() ?? ''
      if (!base) return null
      const skip = new Set(['.git', 'node_modules', 'dist', 'out', 'build', 'target', '.next', '.turbo', '__pycache__'])
      let found: string | null = null
      const walk = (dir: string, depth: number) => {
        if (found || depth > 7) return
        let entries: import('node:fs').Dirent[] = []
        try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
        for (const e of entries) {
          if (found) return
          if (skip.has(e.name)) continue
          const p = join(dir, e.name)
          if (e.isDirectory()) walk(p, depth + 1)
          else if (e.isFile() && (e.name === base || p.replace(/\\/g, '/').endsWith('/' + raw.replace(/\\/g, '/')))) {
            found = p
            return
          }
        }
      }
      walk(root, 0)
      if (!found) return null
      full = found
    }
    if (!full.startsWith(root + sep)) return null
    try {
      const content = readFileSync(full, 'utf8')
      const relPath = full.slice(root.length + 1).replace(/\\/g, '/')
      return { path: relPath, content: content.slice(0, 200_000), truncated: content.length > 200_000 }
    } catch {
      return null
    }
  })
  h('room:export', async (id: string, kind: 'md' | 'html') => {
    const meta = store.room(id)
    if (!meta) return null
    const events = store.events(id)
    const names = (aid: string) => engine.agents.find((a) => a.id === aid)?.short ?? aid
    const content = kind === 'md' ? markdown(meta, events, names) : replay(meta, events, names)
    return saveAs('Export room', `${slug(meta.name)}.${kind}`, kind, content)
  })
  h('room:stop', (id: string) => {
    stopWikiAiByRoom(id)
    return engine.stop(id)
  })
  h('room:decide', (id: string, ref: string, index: number, access: Access) => { engine.decide(id, ref, index, access) })
  h('room:pick', (id: string, arena: string, who: string) => engine.pick(id, arena, who))
  h('room:pin', (id: string, event: string) => engine.pin(id, event))
  h('room:block', (id: string, block: string, text: string | null) => (text === null ? engine.dropBlock(id, block) : engine.editBlock(id, block, text)))
  h('room:skill', (id: string) => engine.skill(id))
  h('run:answer', (id: string, a: Answer) => answer(id, a))
  h('run:kill', (id: string) => kill(id))

  // Files & attachments
  h('save:png', (dataUrl: string, file: string) => {
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '')
    return saveAs('Save image', file, 'png', Buffer.from(b64, 'base64').toString('binary'))
  })
  h('attach', async () => {
    if (!win) return []
    const r = await dialog.showOpenDialog(win, { title: 'Attach files', properties: ['openFile', 'multiSelections'] })
    return r.canceled ? [] : r.filePaths
  })
  h('attach:data', (dataUrl: string, ext = 'png', folder?: string) => {
    const m = dataUrl.match(/^data:[^;]+;base64,(.+)$/)
    if (!m) return null
    const dir = folder && existsSync(folder) ? join(folder, '.sunless', 'attachments') : join(store.dir, 'attachments')
    mkdirSync(dir, { recursive: true })
    const dest = join(dir, `${Date.now().toString(36)}-${randomUUID().slice(0, 6)}.${ext.replace(/[^a-z0-9]/gi, '') || 'png'}`)
    writeFileSync(dest, Buffer.from(m[1], 'base64'))
    return dest
  })
  h('pick', async () => {
    if (!win) return null
    const r = await dialog.showOpenDialog(win, { title: 'Choose a folder', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  h('reveal', (path: string) => (existsSync(path) ? shell.openPath(path) : 'missing'))
  h('file:image', (path: string) => {
    const type = IMAGE_TYPES[extname(path).toLowerCase()]
    if (!type || !existsSync(path) || statSync(path).size > 12e6) return null
    return `data:${type};base64,${readFileSync(path).toString('base64')}`
  })

  // Embedded browser
  h('browser', () => browser.state())
  h('browser:place', (b: Placement | null) => browser.place(b))
  h('browser:open', (url: string, tabId?: number) => browser.open(url, tabId))
  h('browser:nav', (kind: 'back' | 'forward' | 'reload' | 'stop' | 'home', tabId?: number) => browser.nav(kind, tabId))
  h('browser:tab:new', (url?: string, background?: boolean) => browser.newTab(url, background))
  h('browser:tab:switch', (id: number) => browser.switchTab(id))
  h('browser:tab:close', (id: number) => browser.closeTab(id))
  h('browser:device', (d: Device) => browser.setDevice(d))
  h('browser:devtools', () => browser.devtools())
  h('browser:local', () => browser.local())
  h('browser:shot', async () => {
    const file = join(store.dir, `shot-${Date.now()}.png`)
    return browser.screenshot(file)
  })

  // Tools & settings
  h('tools', () => toolbox.list())
  h('settings', () => store.settings)
  h('settings:set', async (patch: Partial<Settings>) => {
    store.saveSettings(patch)
    if (patch.autoUpdate !== undefined) updates?.setAuto(patch.autoUpdate)
    if (patch.discordActivity !== undefined || patch.discordAppId !== undefined) {
      discordPresence?.configure({
        enabled: store.settings.discordActivity !== false,
        clientId: store.settings.discordAppId || DEFAULT_DISCORD_APP_ID,
      })
    }
    if (patch.collabRelayUrl !== undefined && collabManager) {
      emit('collab', collabManager.getState())
    }
    if (patch.models) clearSpent(...Object.keys(patch.models))
    if (patch.models || patch.disabled) await engine.sync()
    return store.settings
  })
  h('collab:state', () => collabManager?.getState())
  h('collab:host', (input: { kind: CollabKind; targetId: string; targetName: string }) =>
    collabManager.hostSession({
      kind: input?.kind === 'script' ? 'script' : input?.kind === 'watch' ? 'watch' : 'character',
      targetId: String(input?.targetId ?? ''),
      targetName: String(input?.targetName ?? ''),
    }),
  )
  h('collab:join', (raw: string) => collabManager.joinSession(String(raw ?? '')))
  h('collab:stop', (closeForEveryone?: boolean) => collabManager.stopSession(closeForEveryone !== false))
  h('collab:revert', (input?: { kind?: CollabKind; targetId?: string }) =>
    collabManager.revertToSnapshot(input?.kind, input?.targetId),
  )
  h('collab:field', (field: string) => {
    collabManager?.setEditingField(String(field ?? ''))
    return true
  })
  h('collab:location', (loc: unknown) => {
    collabManager?.setLocation(loc)
    return true
  })
  h('collab:chat:threads', () => collabManager?.listChatThreads() ?? [])
  h('collab:chat:messages', (roomKey?: string) => collabManager?.getChatMessages(typeof roomKey === 'string' ? roomKey : undefined) ?? [])
  h('collab:chat:send', (input: { text: string; replyToId?: string; roomKey?: string }) =>
    collabManager?.sendChatMessage({
      text: String(input?.text ?? ''),
      replyToId: typeof input?.replyToId === 'string' ? input.replyToId : undefined,
      roomKey: typeof input?.roomKey === 'string' ? input.roomKey : undefined,
    }) ?? { ok: false, error: 'Sharing is not ready yet.' },
  )
  h('collab:chat:react', (input: { messageId: string; emoji: string; roomKey?: string }) =>
    collabManager?.toggleChatReaction({
      messageId: String(input?.messageId ?? ''),
      emoji: String(input?.emoji ?? ''),
      roomKey: typeof input?.roomKey === 'string' ? input.roomKey : undefined,
    }) ?? { ok: false },
  )
  h('collab:chat:delete', (input: { messageId: string; roomKey?: string }) =>
    collabManager?.deleteChatMessage({
      messageId: String(input?.messageId ?? ''),
      roomKey: typeof input?.roomKey === 'string' ? input.roomKey : undefined,
    }) ?? { ok: false },
  )
  h('collab:chat:typing', (typing: boolean) => {
    collabManager?.sendTyping(Boolean(typing))
    return true
  })
  h('collab:chat:deleteThread', (roomKey: string) => collabManager?.deleteChatThread(String(roomKey ?? '')) ?? false)
  h('collab:chat:pinThread', (roomKey: string) => collabManager?.togglePinChatThread(String(roomKey ?? '')) ?? null)
  h('collab:pushCharacter', (draft: OrbitCharacterDraft, fields?: string[]) => {
    collabManager?.pushCharacterPatch(draft, Array.isArray(fields) ? fields.map(String) : undefined)
    return true
  })
  h('collab:pushScript', (script: CollabSharedScriptPayload, fields?: string[]) => {
    collabManager?.pushScriptPatch(script, Array.isArray(fields) ? fields.map(String) : undefined)
    return true
  })
  h('collab:notifyEvent', (input: { event: 'published' | 'updated'; targetName?: string; botId?: string }) => {
    collabManager?.notifyRoomEvent({
      event: input?.event === 'published' ? 'published' : 'updated',
      targetName: typeof input?.targetName === 'string' ? input.targetName : undefined,
      botId: typeof input?.botId === 'string' ? input.botId : undefined,
    })
    return true
  })
  h('collab:pushWatch', (watch: CollabWatchState) => {
    const clean = sanitizeSharedWatchState(watch)
    latestWatchCollab = clean
    collabManager?.pushWatchState(clean)
    return true
  })
  h('discord:status', () => ({ connected: discordPresence?.isConnected() ?? false }))
  h('discord:presence', (input: { details?: string; state?: string } | null) => {
    if (!input || !String(input.details ?? '').trim()) {
      collabManager?.setIdlePresence(null)
      return true
    }
    collabManager?.setIdlePresence({
      details: String(input.details).trim(),
      state: input.state ? String(input.state).trim() : undefined,
    })
    return true
  })
  h('zoom:get', () => zoomState(win && !win.isDestroyed() ? win.webContents.getZoomLevel() : currentZoom()))
  h('zoom:set', (level: number) => applyZoom(level))
  h('zoom:step', (delta: number) => {
    const cur = win && !win.isDestroyed() ? win.webContents.getZoomLevel() : currentZoom()
    return applyZoom(cur + (Number.isFinite(delta) ? delta : 0))
  })
  h('zoom:reset', () => applyZoom(DEFAULT_ZOOM_LEVEL))
  h('keys', () => ({ 'codex-oauth': Boolean(store.keys()['codex-oauth']) }))
  h('keys:secure', () => safeStorage.isAsyncEncryptionAvailable())

  // Codex OAuth (ChatGPT subscription device-code flow + multi-account pool)
  h('oauth:codex:start', async () => {
    const session = await requestCodexDeviceCode()
    await shell.openExternal(session.verifyUrl)
    return session
  })
  h('oauth:codex:poll', async (session: CodexDeviceSession) => {
    const res = await pollCodexDeviceTokenOnce(session)
    if (res.status !== 'authorized') return res
    const bundle = await exchangeCodexCode(res.authorizationCode, res.codeVerifier)
    const current = store.keys()['codex-oauth'] ?? ''
    store.setKey('codex-oauth', upsertCodexAccount(current, bundle))
    clearSpent('codex-oauth')
    gateway?.invalidate()
    await engine.refresh()
    return { status: 'authorized' as const }
  })
  h('oauth:codex:import', async () => {
    const bundle = importLocalCodexAuth()
    if (!bundle) return { ok: false }
    const current = store.keys()['codex-oauth'] ?? ''
    store.setKey('codex-oauth', upsertCodexAccount(current, bundle))
    clearSpent('codex-oauth')
    gateway?.invalidate()
    await engine.refresh()
    return { ok: true }
  })
  h('oauth:codex:use', async (accountId: string) => {
    const current = store.keys()['codex-oauth'] ?? ''
    store.setKey('codex-oauth', setActiveCodexAccount(current, accountId))
    clearSpent('codex-oauth')
    gateway?.invalidate()
    await engine.refresh()
    return { ok: true }
  })
  h('oauth:codex:remove', async (accountId: string) => {
    const current = store.keys()['codex-oauth'] ?? ''
    store.setKey('codex-oauth', removeCodexAccount(current, accountId))
    clearSpent('codex-oauth')
    gateway?.invalidate()
    await engine.refresh()
    return { ok: true }
  })
  h('oauth:signout', async (id: string) => {
    if (id !== 'codex-oauth') return
    store.setKey(id, '')
    clearSpent(id)
    gateway?.invalidate()
    await engine.refresh()
  })

  // Kimi Cookie Vault
  h('cookies:list', (provider?: CookieProvider) => cookies.list(provider))
  h('cookies:remove', (id: string) => {
    const res = cookies.remove(id)
    gateway?.invalidate()
    void engine?.refresh()
    return res
  })
  h('cookies:check', async () => {
    const creds = cookies.credentials('kimi')
    const checked = await checkKimiAccounts(
      creds,
      (id, status, warning) => cookies.markStatus(id, status, warning),
      (id, nextToken) => cookies.updateToken(id, nextToken),
      (id, patch) => cookies.updateMeta(id, patch),
    )
    gateway?.invalidate()
    void engine?.refresh()
    return { ...checked, accounts: cookies.list() }
  })
  h('kimi:models', async (forceRefresh = false) => {
    if (forceRefresh) {
      const creds = cookies.credentials('kimi')
      if (creds.length > 0) {
        const checked = await checkKimiAccounts(
          creds,
          (id, status, warning) => cookies.markStatus(id, status, warning),
          (id, nextToken) => cookies.updateToken(id, nextToken),
          (id, patch) => cookies.updateMeta(id, patch),
        ).catch(() => null)
        if (checked?.liveModels?.length) return checked.liveModels
      }
    }
    return fetchKimiAvailableModels({ forceRefresh: Boolean(forceRefresh) })
  })
  h('kimi:signin', async () => {
    if (kimiAuthWin && !kimiAuthWin.isDestroyed()) {
      kimiAuthWin.focus()
      throw new Error('Kimi sign-in window is already open')
    }

    const authSession = session.fromPartition(AUTH_PARTITION)
    authSession.setPermissionRequestHandler((_w, _p, done) => done(false))
    authSession.setPermissionCheckHandler(() => false)

    // Clear only Kimi cookies & origin storage so stacking multiple Kimi accounts always
    // starts logged out of Kimi while keeping saved Google accounts inside persist:sunless-auth.
    const clearKimiOriginData = async () => {
      try {
        const all = await authSession.cookies.get({})
        await Promise.all(
          all
            .filter((c) => /(?:^|\.)kimi\.(?:ai|com)$/i.test(c.domain || ''))
            .map((c) => {
              const host = (c.domain || '').replace(/^\./, '')
              const url = `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`
              return authSession.cookies.remove(url, c.name).catch(() => {})
            }),
        )
      } catch {}
      for (const origin of ['https://www.kimi.ai', 'https://kimi.ai', 'https://www.kimi.com', 'https://kimi.com', 'https://auth.kimi.com']) {
        await authSession.clearStorageData({ origin }).catch(() => {})
      }
    }

    return await new Promise<{ ok: boolean; email?: string; verified?: boolean; warning?: string; result: ReturnType<typeof cookies.stack> }>((resolvePromise, reject) => {
      let settled = false
      let capturing = false
      let pollTimer: ReturnType<typeof setInterval> | null = null
      let capturedEmail = ''
      const rejectedTokens = new Set<string>()
      const pendingCandidates: { token: string; fromAuthRpc: boolean }[] = []
      const childWins = new Set<BrowserWindow>()
      const trackedRpcRequests = new Set<string>()
      const cookieUrlFilter = { urls: ['https://*.kimi.com/*', 'https://*.kimi.ai/*'] }
      const googleOauthFilter = { urls: ['https://accounts.google.com/o/oauth2/*'] }

      const isAllowedHttps = (rawUrl: string): boolean => {
        try { return new URL(rawUrl).protocol === 'https:' } catch { return false }
      }

      const authWin = new BrowserWindow({
        parent: win ?? undefined,
        width: 520,
        height: 760,
        minWidth: 420,
        minHeight: 580,
        show: true,
        backgroundColor: '#080807',
        title: 'Sign in with Kimi',
        autoHideMenuBar: true,
        webPreferences: {
          partition: AUTH_PARTITION,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      kimiAuthWin = authWin

      const stripUa = (wc: Electron.WebContents) => {
        const cleanUa = wc.getUserAgent().replace(/\s*Sunless\/\S+/gi, '').replace(/\s*Singularity\/\S+/gi, '').replace(/\s*Electron\/[^\s]+/g, '')
        if (cleanUa) wc.setUserAgent(cleanUa)
      }
      stripUa(authWin.webContents)

      const isUsableRefreshJwt = (raw: string, fromAuthRpc: boolean, explicitKey = false): string | null => {
        const tok = cleanKimiToken(raw)
        if (!/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(tok)) return null
        if (rejectedTokens.has(tok)) return null
        const jwt = parseKimiJwt(tok)
        if (!jwt) return null
        if (jwt.typ === 'access') return null
        if (typeof jwt.exp === 'number' && jwt.exp * 1000 < Date.now()) return null
        if (jwt.is_visitor === true || jwt.visitor === true || jwt.anonymous === true || jwt.is_anonymous === true || jwt.guest === true) return null
        if (typeof jwt.scope === 'string' && /visitor|guest|anon/i.test(jwt.scope)) return null
        if (!fromAuthRpc) {
          const hasUserId = (typeof jwt.sub === 'string' && jwt.sub.trim().length > 0) || (typeof jwt.abstract_user_id === 'string' && jwt.abstract_user_id.trim().length > 0)
          if (!hasUserId) return null
          if (jwt.typ !== 'refresh' && !explicitKey) return null
        }
        return tok
      }

      const enqueueCandidate = (raw: string, fromAuthRpc: boolean, explicitKey = false) => {
        const tok = isUsableRefreshJwt(raw, fromAuthRpc, explicitKey)
        if (!tok) return
        const existingIdx = pendingCandidates.findIndex((c) => c.token === tok)
        if (existingIdx >= 0) {
          if (fromAuthRpc) pendingCandidates[existingIdx].fromAuthRpc = true
          return
        }
        if (fromAuthRpc) pendingCandidates.unshift({ token: tok, fromAuthRpc: true })
        else pendingCandidates.push({ token: tok, fromAuthRpc: false })
      }

      const extractRefreshFromJson = (val: unknown, depth = 0): void => {
        if (depth > 4 || !val || typeof val !== 'object') return
        if (Array.isArray(val)) {
          for (const item of val) extractRefreshFromJson(item, depth + 1)
          return
        }
        const rec = val as Record<string, unknown>
        for (const [k, v] of Object.entries(rec)) {
          if (typeof v === 'string') {
            if (/^(?:refresh_token|refreshToken|kimi[-_]?refresh[-_]?token)$/i.test(k) && v.includes('eyJ')) {
              enqueueCandidate(v, true, true)
            } else if (/^email$/i.test(k) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) && !capturedEmail) {
              capturedEmail = v.trim()
            }
          } else if (v && typeof v === 'object') {
            extractRefreshFromJson(v, depth + 1)
          }
        }
      }

      const extractCookieRefresh = (cookieHeader: string) => {
        for (const part of cookieHeader.split(';')) {
          const eq = part.indexOf('=')
          if (eq <= 0) continue
          const name = part.slice(0, eq).trim()
          const value = part.slice(eq + 1).trim()
          if (!value) continue
          if (/^(?:kimi[-_]?refresh[-_]?token|refresh[-_]?token|refreshToken)$/i.test(name)) {
            enqueueCandidate(decodeURIComponent(value), false, true)
          } else if (value.startsWith('eyJ')) {
            enqueueCandidate(value, false, false)
          }
        }
      }

      authSession.webRequest.onBeforeSendHeaders(cookieUrlFilter, (details, cb) => {
        const headers = details.requestHeaders || {}
        const cookie = headers['Cookie'] || headers['cookie']
        if (typeof cookie === 'string' && cookie) extractCookieRefresh(cookie)
        cb({ requestHeaders: details.requestHeaders })
      })

      authWin.webContents.setWindowOpenHandler(({ url }) => {
        if (!isAllowedHttps(url)) return { action: 'deny' }
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: authWin,
            width: 500,
            height: 700,
            backgroundColor: '#080807',
            autoHideMenuBar: true,
            webPreferences: {
              partition: AUTH_PARTITION,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        }
      })

      authWin.webContents.on('did-create-window', (childWin) => {
        childWins.add(childWin)
        stripUa(childWin.webContents)
        childWin.webContents.on('will-navigate', (ev, targetUrl) => {
          if (targetUrl !== 'about:blank' && !isAllowedHttps(targetUrl)) ev.preventDefault()
        })
        childWin.on('closed', () => { childWins.delete(childWin) })
      })

      authWin.webContents.on('will-navigate', (ev, targetUrl) => {
        if (targetUrl !== 'about:blank' && !isAllowedHttps(targetUrl)) ev.preventDefault()
      })

      const setOverlayStatus = (text: string, tone: 'wait' | 'ok' = 'wait') => {
        if (authWin.isDestroyed()) return
        void authWin.webContents.executeJavaScript(
          `(() => {
            if (!document.body) return;
            let el = document.getElementById('__sl_capture_pill');
            if (!el) {
              el = document.createElement('div');
              el.id = '__sl_capture_pill';
              Object.assign(el.style, {
                position: 'fixed',
                top: '10px',
                right: '12px',
                zIndex: '2147483647',
                padding: '6px 11px',
                borderRadius: '999px',
                fontFamily: 'system-ui, -apple-system, sans-serif',
                fontSize: '12px',
                fontWeight: '500',
                pointerEvents: 'none',
                boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
                border: '1px solid rgba(255,255,255,0.14)',
                backdropFilter: 'blur(8px)',
              });
              document.body.appendChild(el);
            }
            el.style.background = ${tone === 'ok' ? "'rgba(16, 185, 129, 0.92)'" : "'rgba(18, 17, 16, 0.9)'"};
            el.style.color = '#f5f4f0';
            el.textContent = ${JSON.stringify(text)};
          })()`,
          true,
        ).catch(() => {})
      }

      let dbgAttached = false
      const cleanup = () => {
        try { authSession.webRequest.onBeforeSendHeaders(cookieUrlFilter, null) } catch {}
        try { authSession.webRequest.onBeforeRequest(googleOauthFilter, null) } catch {}
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
        if (dbgAttached && !authWin.isDestroyed()) {
          try { if (authWin.webContents.debugger.isAttached()) authWin.webContents.debugger.detach() } catch {}
        }
        for (const cw of childWins) {
          try { if (!cw.isDestroyed()) cw.destroy() } catch {}
        }
        childWins.clear()
        if (!authWin.isDestroyed()) authWin.destroy()
        if (kimiAuthWin === authWin) kimiAuthWin = null
        void clearKimiOriginData()
      }

      const fail = (err: Error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(err)
      }

      const tryCapture = async () => {
        if (settled || capturing || authWin.isDestroyed()) return
        const currentUrl = authWin.webContents.getURL()
        const onKimiOrigin = /^https:\/\/(?:www\.)?kimi\.(?:com|ai)(?:\/|$)/i.test(currentUrl)

        capturing = true
        try {
          if (onKimiOrigin || pendingCandidates.length === 0) {
            const cookieSets = await Promise.all([
              authSession.cookies.get({ url: 'https://www.kimi.com/' }).catch(() => []),
              authSession.cookies.get({ url: 'https://www.kimi.ai/' }).catch(() => []),
              authSession.cookies.get({ url: 'https://auth.kimi.com/' }).catch(() => []),
            ])
            for (const c of cookieSets.flat()) {
              if (!c.name || !c.value) continue
              if (/^(?:kimi[-_]?refresh[-_]?token|refresh[-_]?token|refreshToken)$/i.test(c.name)) {
                enqueueCandidate(decodeURIComponent(c.value), false, true)
              } else if (c.value.startsWith('eyJ')) {
                enqueueCandidate(c.value, false, false)
              }
            }
          }

          if (onKimiOrigin) {
            const probe = (await authWin.webContents
              .executeJavaScript(
                `(() => {
                  const found = [];
                  try {
                    const keys = ['refresh_token', 'refreshToken', 'kimi-refresh-token', 'kimi_refresh_token'];
                    for (const k of keys) {
                      const v = localStorage.getItem(k);
                      if (v) found.push({ raw: v, explicit: true });
                    }
                    for (let i = 0; i < localStorage.length; i++) {
                      const k = localStorage.key(i) || '';
                      const v = localStorage.getItem(k) || '';
                      if (!v || !v.includes('eyJ')) continue;
                      if (/refresh/i.test(k)) {
                        found.push({ raw: v, explicit: true });
                      } else if (v.trim().startsWith('{')) {
                        try {
                          const obj = JSON.parse(v);
                          const rt = obj && (obj.refresh_token || obj.refreshToken || obj['kimi-refresh-token']);
                          if (typeof rt === 'string' && rt.includes('eyJ')) found.push({ raw: rt, explicit: true });
                        } catch {}
                      }
                    }
                  } catch {}
                  let email = '';
                  try {
                    const emailRe = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i;
                    for (const el of document.querySelectorAll('[data-email], [aria-label*="@"]')) {
                      const cand = el.getAttribute('data-email') || el.getAttribute('aria-label') || '';
                      const m = cand.match(emailRe);
                      if (m) { email = m[0]; break; }
                    }
                  } catch {}
                  return { found, email };
                })()`,
                true,
              )
              .catch(() => null)) as { found?: { raw: string; explicit: boolean }[]; email?: string } | null
            if (probe?.email && !capturedEmail) capturedEmail = String(probe.email)
            for (const item of probe?.found ?? []) {
              if (typeof item?.raw === 'string') enqueueCandidate(item.raw, false, Boolean(item.explicit))
            }
          }

          if (!pendingCandidates.length) return
          const next = pendingCandidates.shift()!
          if (rejectedTokens.has(next.token)) return

          authWin.setTitle('Kimi — Verifying session…')
          setOverlayStatus('Sunless: Verifying Kimi session…', 'wait')

          let activeToken = next.token
          let authRejected = false
          const check = await checkKimiAccounts(
            [{ id: '__kimi_probe__', name: 'Kimi', token: next.token }],
            (_id, status) => { if (status === 'warning') authRejected = true },
            (_id, rotated) => { if (rotated) activeToken = rotated },
          ).catch(() => null)

          if (authRejected) {
            rejectedTokens.add(next.token)
            rejectedTokens.add(activeToken)
            authWin.setTitle('Sign in with Kimi')
            setOverlayStatus('Waiting for Kimi sign-in…', 'wait')
            return
          }

          if (!check?.ok && !next.fromAuthRpc) {
            authWin.setTitle('Sign in with Kimi')
            return
          }

          const finalToken = cleanKimiToken(activeToken) || next.token
          let result = cookies.stack('kimi', finalToken)
          const parsedCred = parseCredential('kimi', finalToken)
          const stackedId = parsedCred
            ? result.accounts.find((a) => a.provider === 'kimi' && a.identifier === parsedCred.identifier)?.id
            : undefined

          if (stackedId && capturedEmail) cookies.updateMeta(stackedId, { email: capturedEmail })
          const verified = Boolean(check?.ok)
          const warning = !verified ? (check?.results[0]?.reason || 'Could not verify token live right now') : undefined
          if (stackedId && !verified && warning) cookies.markStatus(stackedId, 'warning', warning)
          result = { ...result, accounts: cookies.list() }
          gateway?.invalidate()
          void engine?.refresh()

          if (result.added + result.updated > 0) {
            settled = true
            setOverlayStatus('✓ Session captured! Closing…', 'ok')
            authWin.setTitle('Kimi — Captured!')
            setTimeout(() => {
              cleanup()
              resolvePromise({ ok: true, email: capturedEmail || undefined, verified, warning, result })
            }, 350)
          }
        } catch {
          // Wait for next poll tick while page finishes settling
        } finally {
          capturing = false
        }
      }

      authWin.webContents.on('did-finish-load', () => { void tryCapture() })
      authWin.webContents.on('did-navigate', () => { void tryCapture() })
      authWin.webContents.on('did-navigate-in-page', () => { void tryCapture() })
      authWin.on('closed', () => {
        if (!settled) fail(new Error('Kimi sign-in window closed before session finished'))
      })

      void (async () => {
        try {
          await authWin.loadURL('about:blank')
          try {
            const dbg = authWin.webContents.debugger
            dbg.attach('1.3')
            dbgAttached = true
            await dbg.sendCommand('Network.enable')
            dbg.on('message', (_ev, method, params) => {
              if (settled) return
              if (method === 'Network.responseReceived') {
                const reqId = String(params?.requestId || '')
                const url = String(params?.response?.url || '')
                const mime = String(params?.response?.mimeType || '')
                if (reqId && /json/i.test(mime) && /^https:\/\/(?:auth\.kimi\.com|(?:www\.)?kimi\.(?:com|ai))\/api(?:v\d+)?\//i.test(url)) {
                  trackedRpcRequests.add(reqId)
                }
              } else if (method === 'Network.loadingFinished') {
                const reqId = String(params?.requestId || '')
                if (!trackedRpcRequests.delete(reqId)) return
                void dbg
                  .sendCommand('Network.getResponseBody', { requestId: reqId })
                  .then((res) => {
                    const text = res.base64Encoded
                      ? Buffer.from(String(res.body || ''), 'base64').toString('utf8')
                      : String(res.body || '')
                    if (!text || (!text.includes('eyJ') && !text.includes('@'))) return
                    try {
                      extractRefreshFromJson(JSON.parse(text))
                      void tryCapture()
                    } catch {}
                  })
                  .catch(() => {})
              } else if (method === 'Network.loadingFailed') {
                trackedRpcRequests.delete(String(params?.requestId || ''))
              }
            })
          } catch {}

          await clearKimiOriginData()
          // Force Google's account picker so users with one saved Gmail can still switch / add accounts.
          authSession.webRequest.onBeforeRequest(googleOauthFilter, (details, cb) => {
            try {
              if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') {
                cb({})
                return
              }
              const u = new URL(details.url)
              if (u.hostname !== 'accounts.google.com' || !/^\/o\/oauth2\/(?:v\d+\/)?auth\/?$/i.test(u.pathname)) {
                cb({})
                return
              }
              const current = (u.searchParams.get('prompt') || '').trim()
              const parts = current ? current.split(/\s+/).filter((p) => p && p.toLowerCase() !== 'none') : []
              if (parts.some((p) => p.toLowerCase() === 'select_account')) {
                cb({})
                return
              }
              parts.push('select_account')
              u.searchParams.set('prompt', parts.join(' '))
              cb({ redirectURL: u.toString() })
            } catch {
              cb({})
            }
          })
          pollTimer = setInterval(() => { void tryCapture() }, 900)
          await authWin.loadURL('https://www.kimi.ai/')
        } catch (e) {
          fail(e instanceof Error ? e : new Error(String(e)))
        }
      })()
    })
  })
  h('cookies:export', () => {
    const dump = cookies.exportBackup()
    if (!dump.total_accounts) return { path: null, total: 0 }
    const day = new Date().toISOString().slice(0, 10)
    return saveAs('Export stacked accounts', `sunless-cookies-${day}.json`, 'json', JSON.stringify(dump, null, 2))
      .then((path) => ({ path, total: dump.total_accounts }))
  })
  h('cookies:import', async () => {
    if (!win) return null
    const r = await dialog.showOpenDialog(win, {
      title: 'Import accounts backup',
      filters: [{ name: 'Sunless backup', extensions: ['json'] }],
      properties: ['openFile'],
    })
    if (r.canceled || !r.filePaths[0]) return null
    const res = cookies.importBackup(readFileSync(r.filePaths[0], 'utf8'))
    gateway?.invalidate()
    void engine?.refresh()
    return res
  })

  // Access Gateway & Tunnels
  h('access:status', () => accessTunnel.status())
  h('access:refresh', async () => {
    const cur = await accessTunnel.status()
    if (cur.state === 'online') {
      await gateway.start(cur.port || accessTunnel.getPort())
    }
    return accessTunnel.refresh()
  })
  h('access:provider', (provider: AccessProvider) => accessTunnel.setProvider(provider))
  h('access:kimiWebSearch', (enabled: boolean) => accessTunnel.setKimiWebSearch(Boolean(enabled)))
  h('access:apiKey:get', () => (store.keys()['access:api-key'] ?? '').trim())
  h('access:apiKey:set', (rawKey: string) => {
    const clean = String(rawKey ?? '').trim()
    store.setKey('access:api-key', clean)
    return { set: Boolean(clean) }
  })
  h('access:start', async (port?: number) => {
    const prevPort = accessTunnel.getPort()
    const targetPort = port ?? prevPort
    await gateway.start(targetPort)
    try {
      const next = await accessTunnel.start(port)
      if (next.state !== 'online' && next.state !== 'needs_login' && next.port !== targetPort) {
        await gateway.start(next.port).catch(() => {})
      }
      if (next.state === 'needs_login' && next.authUrl) void shell.openExternal(next.authUrl)
      return next
    } catch (e) {
      if (prevPort !== targetPort) await gateway.start(prevPort).catch(() => {})
      throw e
    }
  })
  h('access:login', async () => {
    const next = await accessTunnel.login()
    if (next.authUrl) void shell.openExternal(next.authUrl)
    return next
  })
  h('access:stop', () => accessTunnel.stop())
  h('access:install', async () => {
    const next = await accessTunnel.install()
    if (!next.installed && next.authUrl) void shell.openExternal(next.authUrl)
    return next
  })
  h('access:open', (url?: string) => {
    const safe = typeof url === 'string' && /^https:\/\/(login\.tailscale\.com|tailscale\.com|developers\.cloudflare\.com)\//i.test(url)
      ? url
      : accessTunnel.getProvider() === 'tailscale'
        ? 'https://tailscale.com/kb/1223/funnel'
        : 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/'
    return shell.openExternal(safe)
  })

  // Updates, notices, diagnostics, packs, skills, search
  h('update', () => updates?.state)
  h('update:install', () => updates?.install())
  h('update:download', () => updates?.download())
  h('notices', () => updates?.shown() ?? [])
  h('notice:dismiss', (id: string) => updates?.dismiss(String(id)))
  h('report:diagnostics', () => diagnostics(engine.agents))
  h('report:send', (r: Report) => send(r, store.dir, Object.values(store.keys())))
  h('error:log', (message: string) => logError('window', String(message).slice(0, 4000)))
  h('packs', () => packs())
  h('skills', () => store.skills)
  h('search', (q: string) => engine.search(q))

  // ---- Orbit (Character Hub, SillyTavern Cards, Proxy Unmask & Dedicated RP Chat) ----
  const buildScriptV2Snapshot = (
    results: OrbitScriptDebugResult[],
    prevRecord: Record<string, boolean | number | string>,
    lastTitleName: string,
  ): {
    snapshot: OrbitScriptV2Snapshot | null
    nextRecord: Record<string, boolean | number | string>
    nextStates: Record<string, Record<string, unknown>>
    nextSaves: Record<string, Record<string, unknown>>
  } => {
    let record: Record<string, boolean | number | string> = { ...prevRecord }
    const nextStates: Record<string, Record<string, unknown>> = {}
    const nextSaves: Record<string, Record<string, unknown>> = {}
    let mood: string | undefined
    let waiting: string | undefined
    let title: OrbitScriptV2Title | undefined
    const trackers: OrbitScriptV2Tracker[] = []
    const rolls: OrbitScriptV2Roll[] = []
    const choices: OrbitScriptV2Choice[] = []
    const games: OrbitScriptV2Game[] = []

    const matchesWhen = (when: unknown): boolean => {
      if (!when || typeof when !== 'object') return true
      for (const [k, v] of Object.entries(when as Record<string, unknown>)) {
        if (record[k] !== v) return false
      }
      return true
    }

    for (const r of results) {
      if (r.v2?.state) nextStates[r.scriptId] = r.v2.state
      if (r.v2?.save) nextSaves[r.scriptId] = r.v2.save
      if (r.v2?.scene?.record) record = { ...record, ...r.v2.scene.record }
    }

    for (const r of results) {
      const onItems = Array.isArray(r.v2?.scene?.on) ? (r.v2!.scene!.on as Record<string, unknown>[]) : []
      for (const item of onItems) {
        if (!item || typeof item !== 'object') continue
        if (!matchesWhen(item.when)) continue
        const place = String(item.place || '')
        const name = String(item.name || '').trim()
        if (!name) continue
        if (place === 'mood' && !mood) {
          mood = name
        } else if (place === 'waiting' && !waiting && typeof item.text === 'string' && item.text.trim()) {
          waiting = item.text.trim().slice(0, 80)
        } else if (place === 'title' && !title && typeof item.title === 'string' && item.title.trim()) {
          if (name !== lastTitleName || item.ending === true) {
            title = {
              name,
              title: item.title.trim().slice(0, 60),
              ...(typeof item.subtitle === 'string' && item.subtitle.trim() ? { subtitle: item.subtitle.trim().slice(0, 90) } : {}),
              ...(item.ending === true ? { ending: true } : {}),
            }
          }
        } else if (place === 'tracker' && trackers.length < 4 && record[name] !== undefined) {
          if (!trackers.some((t) => t.name === name)) {
            trackers.push({
              name,
              label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 24) : name,
              value: record[name],
              ...(typeof item.max === 'number' && Number.isFinite(item.max) ? { max: item.max } : {}),
              ...(prevRecord[name] !== undefined ? { prev: prevRecord[name] } : {}),
            })
          }
        } else if (place === 'roll' && rolls.length < 2 && Array.isArray(item.rolls) && item.rolls.length > 0) {
          rolls.push({
            name,
            label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 36) : name,
            sides: typeof item.sides === 'number' ? item.sides : 20,
            rolls: item.rolls.filter((n): n is number => typeof n === 'number').slice(0, 6),
            ...(typeof item.bonus === 'number' ? { bonus: item.bonus } : {}),
            ...(typeof item.target === 'number' ? { target: item.target } : {}),
          })
        } else if (place === 'choice' && choices.length < 4 && typeof item.text === 'string' && item.text.trim()) {
          choices.push({
            name,
            text: item.text.trim().slice(0, 80),
            ...(typeof item.hint === 'string' && item.hint.trim() ? { hint: item.hint.trim().slice(0, 60) } : {}),
            locked: typeof item.locked === 'string' && item.locked.trim() ? item.locked.trim().slice(0, 60) : null,
          })
        }
      }
      if (games.length < 1 && Array.isArray(r.v2?.games)) {
        for (const gRaw of r.v2!.games!) {
          if (!gRaw || typeof gRaw !== 'object') continue
          const g = gRaw as Record<string, unknown>
          if (g.show !== true) continue
          if (typeof g.name !== 'string' || !g.name.trim()) continue
          if (!g.html && !g.js) continue
          games.push({
            name: g.name.trim(),
            ...(typeof g.title === 'string' && g.title.trim() ? { title: g.title.trim().slice(0, 60) } : {}),
            ...(typeof g.engine === 'string' ? { engine: g.engine } : {}),
            ...(typeof g.html === 'string' ? { html: g.html } : {}),
            ...(typeof g.css === 'string' ? { css: g.css } : {}),
            ...(typeof g.js === 'string' ? { js: g.js } : {}),
            ...(g.data && typeof g.data === 'object' ? { data: g.data as Record<string, unknown> } : {}),
          })
          break
        }
      }
    }

    const hasAny = Boolean(mood || waiting || title || trackers.length || rolls.length || choices.length || games.length)
    return {
      snapshot: hasAny
        ? {
            ...(mood ? { mood } : {}),
            ...(waiting ? { waiting } : {}),
            ...(title ? { title } : {}),
            ...(trackers.length ? { trackers } : {}),
            ...(rolls.length ? { rolls } : {}),
            ...(choices.length ? { choices } : {}),
            ...(games.length ? { games } : {}),
          }
        : null,
      nextRecord: record,
      nextStates,
      nextSaves,
    }
  }

  const runOrbitTurn = async (sessionId: string, modelOverride?: string, retryTargetMsgId?: string) => {
    // Register cancellation BEFORE any async hydration/card fetch so Stop works immediately.
    orbitChatRuns.get(sessionId)?.abort()
    const ac = new AbortController()
    orbitChatRuns.set(sessionId, ac)
    const runAuthGen = orbitClient.getAuthGeneration()

    const msgId = retryTargetMsgId || `msg_${Date.now().toString(36)}_${randomUUID().slice(0, 4)}`
    let accumulated = ''
    let reasoning = ''
    let lastEmit = 0

    try {
      let data = orbitStore.getSession(sessionId)
      if (data?.session.upstreamChatId && (!data.session.messagesHydrated || data.messages.length === 0)) {
        data = (await orbitClient.hydrateSessionUpstream(sessionId).catch(() => null)) ?? data
      }
      if (ac.signal.aborted || orbitClient.getAuthGeneration() !== runAuthGen) return null
      if (!data) throw new Error('Orbit chat session not found')
      const { session, messages } = data
      const card = (await orbitClient.fetchBotDetails(session.botId)) ?? orbitStore.getCard(session.botId)
      if (ac.signal.aborted || orbitClient.getAuthGeneration() !== runAuthGen) return null
      if (!card) throw new Error('Character card not found')

      const personas = orbitStore.listPersonas()
      const persona = personas.items.find((p) => p.id === session.personaId) ?? orbitStore.getActivePersona()
      const retryIdx = retryTargetMsgId ? messages.findIndex((m) => m.id === retryTargetMsgId) : -1
      const promptHistory = retryIdx >= 0 ? messages.slice(0, retryIdx) : messages

      // Execute attached Scripts & Lorebooks (bot-attached + RPG session-attached) in persisted priority order
      const botScripts = resolveBotScripts(session.botId, session.rpg?.attachedLorebookIds)
      const isRegen = retryIdx >= 0
      const lastUserPromptMsg = [...promptHistory].reverse().find((m) => m.role === 'user')
      let effectiveCard = card
      let scriptV2Snapshot: OrbitScriptV2Snapshot | null = null
      let nextScriptStates: Record<string, Record<string, unknown>> | undefined
      let nextScriptSceneRecord: Record<string, boolean | number | string> | undefined
      if (botScripts.length > 0) {
        const prevSceneRecord = session.scriptSceneRecord ?? {}
        const prevSaves = orbitStore.getScriptSaves(session.botId)
        const lastTitleName =
          [...promptHistory].reverse().find((m) => m.scriptV2?.title?.name)?.scriptV2?.title?.name ?? ''
        const exec = executeScriptsForTurn({
          scripts: botScripts,
          character: {
            name: card.chatName || card.name,
            personality: card.personality || '',
            scenario: card.scenario || '',
            example_dialogs: card.exampleDialogs || '',
          },
          messages: promptHistory.map((m) => ({ role: m.role, content: m.content })),
          personaName: persona.name || 'User',
          mode: isRegen ? 'regenerate' : 'new',
          pickedChoice: lastUserPromptMsg?.pickedChoice ?? null,
          states: session.scriptStates ?? {},
          saves: prevSaves,
          sceneRecord: prevSceneRecord,
        })
        effectiveCard = {
          ...card,
          personality: exec.character.personality,
          scenario: exec.character.scenario,
          exampleDialogs: exec.character.example_dialogs,
        }
        const v2Out = buildScriptV2Snapshot(exec.results, prevSceneRecord, lastTitleName)
        scriptV2Snapshot = v2Out.snapshot
        nextScriptSceneRecord = v2Out.nextRecord
        nextScriptStates = { ...(session.scriptStates ?? {}), ...v2Out.nextStates }
        // Player saves (`context.save`) only advance on NEW replies, never on regenerate.
        if (!isRegen && Object.keys(v2Out.nextSaves).length > 0) {
          orbitStore.setScriptSaves(session.botId, { ...prevSaves, ...v2Out.nextSaves })
        }
        lastScriptDebugBySession.set(sessionId, exec.results)
        emit('orbit:script-debug-results', exec.results)
      } else {
        lastScriptDebugBySession.delete(sessionId)
      }

      const { system: baseSystem, turns } = buildOrbitChatTurns(effectiveCard, persona, promptHistory, session.settings)
      const isRpg = Boolean(session.rpg?.enabled)
      const charName = effectiveCard.chatName || effectiveCard.name || session.botName || 'Character'
      const personaName = persona.name || session.personaName || 'User'
      const baseRpgState = isRpg
        ? (resolveHeadRpgState(promptHistory, session.rpgState) ?? createInitialRpgState(charName, personaName, session.rpg!))
        : null
      const recentAssistantTexts = promptHistory.filter((m) => m.role === 'assistant').slice(-3).map((m) => m.content)
      const lastUserMsg = [...promptHistory].reverse().find((m) => m.role === 'user')
      const rpgPrompt = isRpg
        ? buildRpgSystemPrompt(session.rpg, baseRpgState, charName, personaName, {
            recentAssistantTexts,
            lastUserText: lastUserMsg?.content,
            activeIntentCue: formatIntentCue(lastUserMsg?.intent),
          })
        : ''
      const system = rpgPrompt ? `${baseSystem}\n\n${rpgPrompt}` : baseSystem
      const rawModel = (modelOverride || session.settings.model || '').trim()
      const targetModel = rawModel ? applyKimiWebSearchModelId(rawModel, session.settings.webSearch) : ''

      const result = await gateway.complete({
        model: targetModel,
        system,
        turns,
        sampling: extractOrbitSampling(session.settings),
        signal: ac.signal,
        onDelta: (delta, kind = 'content') => {
          if (kind === 'reasoning') reasoning += delta
          else accumulated += delta
          const now = Date.now()
          if (now - lastEmit >= 24) {
            lastEmit = now
            const visibleContent = isRpg ? stripStreamingRpgTags(accumulated, false).visibleText : accumulated
            emit('orbit:chat', { sessionId, messageId: msgId, kind: 'delta', delta, content: visibleContent, reasoning })
          }
        },
      })

      if (orbitClient.getAuthGeneration() !== runAuthGen) return null
      const latestData = orbitStore.getSession(sessionId)
      // Never resurrect a session that was deleted while generation was running.
      if (!latestData) return null
      const latestSession = latestData.session
      const latest = latestData.messages
      const existingTarget = retryTargetMsgId ? latest.find((m) => m.id === retryTargetMsgId) : undefined

      let finalContent = accumulated.trim() || '...'
      let rpgExtras: {
        rpgSnapshot?: typeof baseRpgState extends null ? never : NonNullable<typeof baseRpgState>
        rpgDelta?: string[]
        innerThoughts?: Array<{ speaker: string; text: string }>
        rpgCheck?: OrbitChatMessage['rpgCheck']
        rpgEpisodeStart?: number
        vnTag?: OrbitVnSceneTag | null
      } = {}

      if (isRpg && latestSession.rpg?.enabled && baseRpgState) {
        const parsedStream = stripStreamingRpgTags(accumulated, true)
        finalContent = parsedStream.visibleText || '...'
        const patchObj = parseRpgDirectorJson(parsedStream.completedRpgRaw)
        const applied = applyRpgDirectorPatch(
          baseRpgState,
          patchObj,
          latestSession.rpg,
          promptHistory.length + 1,
          charName,
          personaName,
          parsedStream.vnTag,
        )
        let workingState = applied.nextState
        let workingDeltas = [...applied.deltaLabels]

        // App-Owned Judge Pass (default when scoringMode !== 'single_pass') — anti-cheese 7-stat scoring
        if (latestSession.rpg.scoringMode !== 'single_pass' && lastUserMsg?.content) {
          try {
            const judgeBuilt = buildRelationshipJudgePrompt({
              charName,
              personaName,
              userMessage: lastUserMsg.content,
              assistantReply: finalContent,
              intent: lastUserMsg.intent,
              state: workingState,
              config: latestSession.rpg,
            })
            const judgeAc = new AbortController()
            const judgeTimer = setTimeout(() => judgeAc.abort(), 11000)
            let judgeRaw = ''
            try {
              await gateway.complete({
                model: (latestSession.rpg.judgeModel || '').trim() || targetModel,
                system: judgeBuilt.system,
                turns: [{ role: 'user', content: judgeBuilt.user }],
                sampling: { temperature: 0.35, maxTokens: 260 },
                signal: judgeAc.signal,
                onDelta: (d, kind = 'content') => {
                  if (kind !== 'reasoning') judgeRaw += d
                },
              })
            } finally {
              clearTimeout(judgeTimer)
            }
            const verdictObj = parseRpgDirectorJson(judgeRaw)
            if (verdictObj) {
              const judged = applyJudgeVerdict(workingState, verdictObj, latestSession.rpg, charName)
              workingState = judged.nextState
              if (judged.whispers.length > 0) {
                workingDeltas = [...judged.whispers, ...workingDeltas].slice(0, 5)
              }
            }
          } catch {
            // Non-fatal: keep deterministic patch state cleanly if judge times out or errors
          }
        }

        rpgExtras = {
          rpgSnapshot: workingState,
          ...(workingDeltas.length > 0 ? { rpgDelta: workingDeltas } : {}),
          ...(parsedStream.innerThoughts.length > 0 ? { innerThoughts: parsedStream.innerThoughts } : {}),
          ...(applied.pendingCheck ? { rpgCheck: applied.pendingCheck } : {}),
          ...(applied.openedNewEpisode ? { rpgEpisodeStart: applied.openedNewEpisode } : {}),
          ...(parsedStream.vnTag ? { vnTag: parsedStream.vnTag } : {}),
        }
      }

      if (existingTarget) {
        if (existingTarget.upstreamMessageId) {
          await orbitClient.setChatMessageMainUpstream(latestSession, existingTarget.upstreamMessageId, false).catch(() => {})
        }
        const swipeId = `sw_${Date.now().toString(36)}_${randomUUID().slice(0, 4)}`
        const draftSwipeMsg: OrbitChatMessage = {
          id: swipeId,
          role: 'assistant',
          author: charName,
          avatar: card.avatar,
          content: finalContent,
          ...(reasoning.trim() ? { reasoning: reasoning.trim() } : {}),
          ...rpgExtras,
          ...(scriptV2Snapshot ? { scriptV2: scriptV2Snapshot } : {}),
          timestamp: Date.now(),
        }
        const syncedSwipe = await orbitClient.pushChatMessageUpstream(latestSession, draftSwipeMsg).catch(() => ({ ...draftSwipeMsg, syncPending: true }))
        if (orbitClient.getAuthGeneration() !== runAuthGen) return null
        // Re-read after async upload so deleted chats never reappear and concurrent setting edits stick.
        const freshAfterSwipe = orbitStore.getSession(sessionId)
        if (!freshAfterSwipe) return null
        const targetAfterSwipe = freshAfterSwipe.messages.find((m) => m.id === existingTarget.id) ?? existingTarget
        const updatedBotMsg = appendMessageSwipe(targetAfterSwipe, {
          id: syncedSwipe.id,
          ...(syncedSwipe.upstreamMessageId ? { upstreamMessageId: syncedSwipe.upstreamMessageId } : {}),
          content: syncedSwipe.content,
          ...(syncedSwipe.reasoning ? { reasoning: syncedSwipe.reasoning } : {}),
          ...rpgExtras,
          ...(scriptV2Snapshot ? { scriptV2: scriptV2Snapshot } : {}),
          timestamp: syncedSwipe.timestamp,
        })
        const nextMsgs = freshAfterSwipe.messages.map((m) => (m.id === updatedBotMsg.id ? updatedBotMsg : m))
        const mergedSwipeSession: OrbitChatSession = {
          ...freshAfterSwipe.session,
          ...(isRpg && rpgExtras.rpgSnapshot ? { localOnly: true, rpgState: rpgExtras.rpgSnapshot } : {}),
          ...(nextScriptStates ? { scriptStates: nextScriptStates } : {}),
          ...(nextScriptSceneRecord ? { scriptSceneRecord: nextScriptSceneRecord } : {}),
          updatedAt: Date.now(),
        }
        const savedSess = orbitStore.saveSession(mergedSwipeSession, nextMsgs)
        // Demote previous swipe(s) to is_main: false upstream so JanitorAI doesn't show every regen as a separate message.
        if (syncedSwipe.upstreamMessageId) {
          void orbitClient
            .syncSessionUpdateUpstream(freshAfterSwipe.session, freshAfterSwipe.messages, mergedSwipeSession, nextMsgs)
            .catch(() => {})
        }
        emit('orbit:chat', { sessionId, messageId: updatedBotMsg.id, kind: 'done', message: updatedBotMsg, session: savedSess, model: result.model })
        return updatedBotMsg
      }

      const draftBotMsg: OrbitChatMessage = {
        id: msgId,
        role: 'assistant',
        author: charName,
        avatar: card.avatar,
        content: finalContent,
        ...(reasoning.trim() ? { reasoning: reasoning.trim() } : {}),
        ...rpgExtras,
        ...(scriptV2Snapshot ? { scriptV2: scriptV2Snapshot } : {}),
        timestamp: Date.now(),
      }
      const syncedBotMsg = await orbitClient.pushChatMessageUpstream(latestSession, draftBotMsg).catch(() => ({ ...draftBotMsg, syncPending: true }))
      if (orbitClient.getAuthGeneration() !== runAuthGen) return null
      const freshAfterPost = orbitStore.getSession(sessionId)
      if (!freshAfterPost) return null
      const nextMsgs = [...freshAfterPost.messages, syncedBotMsg]
      const mergedPostSession: OrbitChatSession = {
        ...freshAfterPost.session,
        ...(isRpg && rpgExtras.rpgSnapshot ? { localOnly: true, rpgState: rpgExtras.rpgSnapshot } : {}),
        ...(nextScriptStates ? { scriptStates: nextScriptStates } : {}),
        ...(nextScriptSceneRecord ? { scriptSceneRecord: nextScriptSceneRecord } : {}),
        updatedAt: Date.now(),
      }
      const savedSess = orbitStore.saveSession(mergedPostSession, nextMsgs)
      emit('orbit:chat', { sessionId, messageId: msgId, kind: 'done', message: syncedBotMsg, session: savedSess, model: result.model })
      return syncedBotMsg
    } catch (err) {
      const msg = ac.signal.aborted ? 'Stopped' : err instanceof Error ? err.message : String(err)
      emit('orbit:chat', { sessionId, messageId: msgId, kind: 'error', error: msg, content: accumulated })
      if (!ac.signal.aborted) throw err
      return null
    } finally {
      if (orbitChatRuns.get(sessionId) === ac) orbitChatRuns.delete(sessionId)
    }
  }

  const abortAllOrbitChatRuns = () => {
    for (const ac of orbitChatRuns.values()) {
      try { ac.abort() } catch {}
    }
    orbitChatRuns.clear()
  }

  const clearJanitorBrowserSession = async () => {
    try {
      const authSession = session.fromPartition(AUTH_PARTITION)
      // Only clear JanitorAI origins/cookies so saved Google/OAuth accounts stay remembered
      const janitorOrigins = [
        'https://janitorai.com',
        'https://www.janitorai.com',
        'https://jani.com',
        'https://www.jani.com',
      ]
      for (const origin of janitorOrigins) {
        await authSession.clearStorageData({ origin, storages: ['cookies', 'localstorage'] }).catch(() => {})
      }
      const allCookies = await authSession.cookies.get({})
      for (const c of allCookies) {
        const domain = (c.domain || '').replace(/^\./, '').toLowerCase()
        if (domain === 'janitorai.com' || domain.endsWith('.janitorai.com') || domain === 'jani.com' || domain.endsWith('.jani.com')) {
          const scheme = c.secure ? 'https' : 'http'
          const cookieUrl = `${scheme}://${domain}${c.path || '/'}`
          await authSession.cookies.remove(cookieUrl, c.name).catch(() => {})
        }
      }
    } catch {}
  }

  let orbitAccountSwitchInFlight = false
  let orbitAuthWin: BrowserWindow | null = null
  const startOrbitBrowserLogin = async (opts?: {
    freshAccount?: boolean
  }): Promise<{ ok: boolean; status: ReturnType<OrbitClient['getAccountStatus']>; accounts?: ReturnType<OrbitClient['listSavedAccounts']>; canceled?: boolean; error?: string }> => {
    if (orbitAuthWin && !orbitAuthWin.isDestroyed()) {
      orbitAuthWin.focus()
      return { ok: false, status: orbitClient.getAccountStatus(), error: 'Sign-in window is already open.' }
    }
    if (orbitAccountSwitchInFlight) {
      return { ok: false, status: orbitClient.getAccountStatus(), error: 'An account switch is already in progress.' }
    }
    if (opts?.freshAccount) {
      await clearJanitorBrowserSession()
    }

    return new Promise((resolve) => {
      const authPartition = AUTH_PARTITION
      const authSession = session.fromPartition(authPartition)
      let settled = false
      let captured = false
      let probing = false
      let timer: NodeJS.Timeout | null = null

      const closeAuthWindow = () => {
        if (timer) {
          clearInterval(timer)
          timer = null
        }
        try {
          if (orbitAuthWin && !orbitAuthWin.isDestroyed()) orbitAuthWin.close()
        } catch {}
        orbitAuthWin = null
      }

      const finish = (payload: { ok: boolean; status: ReturnType<OrbitClient['getAccountStatus']>; accounts?: ReturnType<OrbitClient['listSavedAccounts']>; canceled?: boolean; error?: string }) => {
        if (settled) return
        settled = true
        closeAuthWindow()
        resolve(payload)
      }

      const authWin = new BrowserWindow({
        parent: win ?? undefined,
        width: 480,
        height: 740,
        minWidth: 400,
        minHeight: 560,
        show: true,
        backgroundColor: '#080807',
        title: 'Sign in with JanitorAI',
        autoHideMenuBar: true,
        webPreferences: {
          partition: authPartition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      orbitAuthWin = authWin

      // Strip Electron token so Google/Discord OAuth flows render natively in the in-app window
      const ua = authWin.webContents.getUserAgent().replace(/\sElectron\/[^\s]+/g, '')
      authWin.webContents.setUserAgent(ua)

      const extractFromAuthWindow = async (): Promise<string | null> => {
        if (settled || authWin.isDestroyed()) return null
        const url = authWin.webContents.getURL()
        if (!/^https:\/\/(?:[\w-]+\.)?(?:jani\.com|janitorai\.com)\b/i.test(url)) return null

        try {
          const fromStorage = (await authWin.webContents.executeJavaScript(ORBIT_INPAGE_SESSION_PROBE, true)) as string | null
          if (fromStorage) return fromStorage
        } catch {}

        try {
          const allCookies = await authSession.cookies.get({ url })
          const chunks = allCookies
            .filter((c) => /auth-token/i.test(c.name) && !/verifier|flow/i.test(c.name))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
          if (chunks.length) {
            let raw = decodeURIComponent(chunks.map((c) => c.value).join(''))
            if (raw.startsWith('base64-')) {
              raw = Buffer.from(raw.slice(7).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
            }
            if (raw) return raw
          }
        } catch {}
        return null
      }

      const tryCapture = async () => {
        if (settled || captured || probing || authWin.isDestroyed()) return
        probing = true
        try {
          const raw = await extractFromAuthWindow()
          if (!raw) return
          const parsed = parseJanitorSessionInput(raw)
          if (!parsed?.accessToken) return
          // Avoid picking up an already-expired leftover token; wait for Supabase/user to mint a valid one
          if (typeof parsed.expiresAt === 'number' && parsed.expiresAt <= Date.now() + 60_000) return

          // Immediately close the heavy JanitorAI popup window before starting vault sync
          if (orbitAccountSwitchInFlight) {
            captured = true
            closeAuthWindow()
            finish({ ok: false, status: orbitClient.getAccountStatus(), accounts: orbitClient.listSavedAccounts(), error: 'An account switch is already in progress.' })
            return
          }
          captured = true
          orbitAccountSwitchInFlight = true
          closeAuthWindow()
          abortAllOrbitChatRuns()
          emit('orbit:login:progress', { active: true, reset: true, label: 'Connecting JanitorAI session…', progress: 5 })

          try {
            const res = await orbitClient.connectAccount(raw, 'in-app-browser', (step) => {
              emit('orbit:login:progress', { active: true, ...step })
            })
            if (res.ok) {
              emit('orbit:login:progress', { active: true, label: 'Opening Orbit…', progress: 100 })
              finish({ ok: true, status: res.status, accounts: orbitClient.listSavedAccounts() })
            } else {
              emit('orbit:login:progress', { active: false, label: '', progress: 0 })
              finish({ ok: false, status: res.status, accounts: orbitClient.listSavedAccounts(), error: res.error })
            }
          } catch (e) {
            emit('orbit:login:progress', { active: false, label: '', progress: 0 })
            finish({
              ok: false,
              status: orbitClient.getAccountStatus(),
              accounts: orbitClient.listSavedAccounts(),
              error: e instanceof Error ? e.message : 'Failed to connect account.',
            })
          } finally {
            orbitAccountSwitchInFlight = false
          }
        } finally {
          probing = false
        }
      }

      authWin.webContents.on('did-finish-load', () => { void tryCapture() })
      authWin.webContents.on('did-navigate', () => { void tryCapture() })
      authWin.webContents.on('did-navigate-in-page', () => { void tryCapture() })
      timer = setInterval(() => { void tryCapture() }, 900)

      authWin.on('closed', () => {
        if (!captured) {
          finish({ ok: false, canceled: true, status: orbitClient.getAccountStatus() })
        }
      })

      void authWin.loadURL(`${JANI_WEB_URL}/login`).catch(() => authWin.loadURL(JANI_WEB_URL).catch(() => {}))
    })
  }

  h('orbit:info', async () => ({
    proxyUrl: `http://127.0.0.1:${accessTunnel.getPort()}/v1`,
    proxyModels: [...ORBIT_PROXY_MODELS],
    extractionScript: ORBIT_EXTRACTION_SCRIPT,
    interceptCount: orbitStore.listIntercepts(100).length,
    account: await orbitClient.getFreshAccountStatusWithProfile(),
    accounts: orbitClient.listSavedAccounts(),
  }))
  h('orbit:models', () => gateway.listConnectedModels())
  const listCustomProxies = () => {
    const keys = store.keys()
    return (store.settings.connectors ?? [])
      .filter((c) => c.kind === 'openai')
      .map((c) => ({
        id: c.id,
        name: c.name || c.model || 'Custom Proxy',
        baseUrl: c.base || '',
        model: c.model || '',
        hasKey: Boolean(keys[`conn:${c.id}`]),
        enabled: c.enabled !== false,
      }))
  }
  h('proxy:list', () => listCustomProxies())
  h('proxy:save', async (input: {
    id?: string
    name: string
    baseUrl: string
    model: string
    apiKey?: string
    clearKey?: boolean
    enabled?: boolean
  }) => {
    const name = String(input?.name ?? '').trim().slice(0, 64)
    const baseUrl = normalizeOpenAiBaseUrl(input?.baseUrl ?? '')
    const model = String(input?.model ?? '').trim().slice(0, 160)
    if (!baseUrl) return { ok: false, error: 'Enter a valid http:// or https:// base URL.' }
    if (!model) return { ok: false, error: 'Enter or pick a model ID.' }
    const existing = [...(store.settings.connectors ?? [])]
    const rawId = typeof input?.id === 'string' && input.id.trim() ? input.id.trim().replace(/[^a-zA-Z0-9_-]/g, '') : ''
    const id = rawId || `px_${randomUUID().slice(0, 8)}`
    const idx = existing.findIndex((c) => c.id === id)
    const nextConn = {
      id,
      name: name || model,
      kind: 'openai' as const,
      base: baseUrl,
      model,
      enabled: input?.enabled !== false,
    }
    if (idx >= 0) existing[idx] = { ...existing[idx], ...nextConn }
    else existing.push(nextConn)
    store.saveSettings({ connectors: existing })
    if (input?.clearKey) {
      store.setKey(`conn:${id}`, '')
    } else if (typeof input?.apiKey === 'string' && input.apiKey.trim()) {
      store.setKey(`conn:${id}`, input.apiKey.trim())
    }
    gateway.invalidateCache()
    const list = listCustomProxies()
    emit('proxy:updated', list)
    return { ok: true, id, proxies: list }
  })
  h('proxy:delete', (id: string) => {
    const cleanId = String(id ?? '').trim()
    if (!cleanId) return { ok: false, proxies: listCustomProxies() }
    const next = (store.settings.connectors ?? []).filter((c) => !(c.kind === 'openai' && c.id === cleanId))
    store.saveSettings({ connectors: next })
    store.setKey(`conn:${cleanId}`, '')
    gateway.invalidateCache()
    const list = listCustomProxies()
    emit('proxy:updated', list)
    return { ok: true, proxies: list }
  })
  h('proxy:models', async (input: { id?: string; baseUrl: string; apiKey?: string }) => {
    const savedKey = input?.id ? (store.keys()[`conn:${String(input.id).trim()}`] ?? '') : ''
    const apiKey = typeof input?.apiKey === 'string' && input.apiKey.trim() ? input.apiKey.trim() : savedKey
    return fetchOpenAiModels({ baseUrl: String(input?.baseUrl ?? ''), apiKey })
  })
  h('orbit:search', (params?: OrbitSearchParams) => orbitClient.searchCards(params))
  h('orbit:creators:search', (params?: OrbitCreatorSearchParams) => orbitClient.searchCreators(params))
  h('orbit:notifications', (opts?: { limit?: number; offset?: number; archived?: boolean }) =>
    orbitClient.fetchNotifications(opts),
  )
  h('orbit:notifications:readAll', () => orbitClient.markAllNotificationsRead())
  h('orbit:notifications:archiveAll', () => orbitClient.archiveAllNotifications())
  h('orbit:resolve', (q: string) => orbitClient.resolveQuery(String(q ?? '')))
  h('orbit:bot', (botId: string) => {
    const id = String(botId ?? '').trim()
    if (id.toLowerCase().startsWith('datacat:')) return orbitStore.getCard(id)
    return orbitClient.fetchBotDetails(id, { ensureFull: true })
  })
  h('orbit:bot:scripts', (botId: string, isOwner?: boolean) => orbitClient.fetchBotScripts(String(botId ?? ''), Boolean(isOwner)))
  h('orbit:bot:reviews', (botId: string, page?: number, size?: number, sortBy?: 'likes' | 'latest' | 'oldest') =>
    orbitClient.fetchBotReviews(String(botId ?? ''), page, size, sortBy),
  )
  h('orbit:review:replies', (reviewId: string) => orbitClient.fetchReviewReplies(String(reviewId ?? '')))
  h('orbit:review:gif', (contentType: string, slug: string) =>
    orbitClient.resolveReviewGif(String(contentType ?? 'gif'), String(slug ?? '')),
  )
  h('orbit:review:create', (botId: string, content: string) => orbitClient.createBotReview(String(botId ?? ''), String(content ?? '')))
  h('orbit:review:reply', (reviewId: string, content: string) => orbitClient.createReviewReply(String(reviewId ?? ''), String(content ?? '')))
  h('orbit:review:like', (kind: 'review' | 'comment', targetId: string) =>
    orbitClient.toggleReviewLike(kind === 'comment' ? 'comment' : 'review', String(targetId ?? '')),
  )
  let ensureAccessPromise: Promise<{
    action: 'already_online' | 'starting' | 'started' | 'fallback_tailscale' | 'needs_setup'
    status: Awaited<ReturnType<typeof accessTunnel.status>>
  }> | null = null
  const ensureOrbitAccessOnline = async () => {
    if (ensureAccessPromise) return ensureAccessPromise
    const task = (async () => {
      const pre = await accessTunnel.status()
      if (pre.state === 'online') return { action: 'already_online' as const, status: pre }
      if (pre.state === 'starting') return { action: 'starting' as const, status: pre }
      if (!accessTunnel.hasSavedProvider()) {
        const tsReady = await accessTunnel.canUseTailscaleSilently().catch(() => false)
        await accessTunnel.setProvider(tsReady ? 'tailscale' : 'cloudflare').catch(() => {})
      }
      const st = await accessTunnel.status()
      if (st.state === 'online') return { action: 'already_online' as const, status: st }
      if (st.state === 'starting') return { action: 'starting' as const, status: st }
      if (st.provider === 'cloudflare' && accessTunnel.isCloudflareRateLimited()) {
        if (await accessTunnel.canUseTailscaleSilently().catch(() => false)) {
          await accessTunnel.setProvider('tailscale')
          await gateway.start(accessTunnel.getPort())
          const tsNext = await accessTunnel.start()
          return {
            action: tsNext.state === 'online' ? ('fallback_tailscale' as const) : ('needs_setup' as const),
            status: tsNext,
          }
        }
      }
      if (st.installed && (st.provider === 'cloudflare' || st.loggedIn)) {
        await gateway.start(accessTunnel.getPort())
        const next = await accessTunnel.start()
        if (
          next.state !== 'online' &&
          next.provider === 'cloudflare' &&
          /\b429\b|rate[- ]?limit|too many requests/i.test(next.error || '') &&
          (await accessTunnel.canUseTailscaleSilently().catch(() => false))
        ) {
          await accessTunnel.setProvider('tailscale')
          await gateway.start(accessTunnel.getPort())
          const tsNext = await accessTunnel.start()
          return {
            action: tsNext.state === 'online' ? ('fallback_tailscale' as const) : ('needs_setup' as const),
            status: tsNext,
          }
        }
        return {
          action:
            next.state === 'online'
              ? ('started' as const)
              : next.state === 'starting'
                ? ('starting' as const)
                : ('needs_setup' as const),
          status: next,
        }
      }
      return { action: 'needs_setup' as const, status: st }
    })().finally(() => {
      if (ensureAccessPromise === task) ensureAccessPromise = null
    })
    ensureAccessPromise = task
    return task
  }

  h('orbit:access:ensure', () => ensureOrbitAccessOnline())
  h('orbit:pending-bot', () => {
    const id = pendingBotLink
    pendingBotLink = null
    return id
  })
  h('orbit:bot:unmask', async (botId: string) => {
    let proxyEndpointUrl: string | undefined
    try {
      const { status: st } = await ensureOrbitAccessOnline()
      if (st.state === 'online' && st.endpointUrl) {
        proxyEndpointUrl = st.endpointUrl
      }
    } catch {}
    const proxyApiKey = (store.keys()['access:api-key'] ?? '').trim() || undefined
    return orbitClient.triggerUnmask(String(botId ?? ''), { proxyEndpointUrl, proxyApiKey })
  })
  h('orbit:bot:import', (botId: string, patch: { personality?: string; scenario?: string; firstMessage?: string }) =>
    orbitClient.importManualDefinition(String(botId ?? ''), patch ?? {}),
  )

  h('orbit:bio:list', () => orbitStore.listBioProjects())
  h('orbit:bio:save', (project: any) => orbitStore.saveBioProject(project))
  h('orbit:bio:delete', (id: string) => {
    const ok = orbitStore.deleteBioProject(String(id ?? ''))
    if (ok) pruneOrphanedBioAssets()
    return ok
  })
  h('orbit:bio:ready', (ready: boolean) => {
    setBioEditorReady(Boolean(ready))
    return true
  })
  h('orbit:bio:save-asset', (opts: { filePath?: string; name?: string; mime?: string; base64?: string }) => saveBioAssetLocal(opts))
  h('orbit:bio:worker-cmd-reply', (reqId: string, result: Record<string, unknown>) => {
    const pending = bioPendingCmds.get(String(reqId || ''))
    if (!pending) return false
    clearTimeout(pending.timer)
    bioPendingCmds.delete(String(reqId || ''))
    pending.resolve(result && typeof result === 'object' ? result : { ok: false, error: 'Empty Bio Studio reply.' })
    return true
  })
  h('orbit:bio:export-png', async (opts: { filename?: string; dataUrl?: string; format?: 'png' | 'webp' }) => {
    const rawUrl = String(opts?.dataUrl ?? '')
    const base64 = rawUrl.includes(',') ? rawUrl.slice(rawUrl.indexOf(',') + 1) : rawUrl
    if (!base64) return { ok: false, error: 'Empty image payload.' }
    const fmt = opts?.format === 'webp' || rawUrl.startsWith('data:image/webp') ? 'webp' : 'png'
    const baseName = String(opts?.filename ?? 'bio-frame').replace(/\.(png|webp)$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '-') || 'bio-frame'
    const defaultName = `${baseName}.${fmt}`
    const dialogOpts = {
      title: fmt === 'webp' ? 'Export WebP' : 'Export PNG',
      defaultPath: join(app.getPath('downloads'), defaultName),
      filters: [{ name: fmt === 'webp' ? 'WebP Image' : 'PNG Image', extensions: [fmt] }],
    }
    const res = win ? await dialog.showSaveDialog(win, dialogOpts) : await dialog.showSaveDialog(dialogOpts)
    if (res.canceled || !res.filePath) return { ok: false, canceled: true }
    writeFileSync(res.filePath, Buffer.from(base64, 'base64'))
    return { ok: true, filePath: res.filePath }
  })
  h('orbit:bot:exportJson', async (botId: string) => {
    const out = await orbitClient.exportCardJson(String(botId ?? ''))
    if (!out) return null
    return saveAs('Export Character Card JSON', out.filename, 'json', out.content)
  })
  h('orbit:bot:exportPng', async (botId: string) => {
    const out = await orbitClient.exportCardPng(String(botId ?? ''))
    if (!out) return null
    return saveAs('Export SillyTavern Character Card PNG', out.filename, 'png', out.bytes)
  })
  h('orbit:characters:exportAllPng', async (opts?: { dir?: string }) => {
    const cards = orbitStore.listMyCards('')
    if (cards.length === 0) {
      return { ok: true, total: 0, saved: 0, failed: 0, errors: [] as Array<{ id: string; name: string; error: string }> }
    }
    let dir = typeof opts?.dir === 'string' ? opts.dir.trim() : ''
    if (!dir) {
      const dialogOpts = {
        title: 'Choose folder for ST character cards',
        defaultPath: app.getPath('downloads'),
        properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
      }
      const picked = win ? await dialog.showOpenDialog(win, dialogOpts) : await dialog.showOpenDialog(dialogOpts)
      if (picked.canceled || !picked.filePaths[0]) {
        return { ok: false, canceled: true, total: cards.length, saved: 0, failed: 0, errors: [] }
      }
      dir = picked.filePaths[0]
    }
    mkdirSync(dir, { recursive: true })

    const usedNames = new Set<string>()
    const errors: Array<{ id: string; name: string; error: string }> = []
    let saved = 0
    let failed = 0
    let totalIntros = 0

    const startAuthGen = orbitClient.getAuthGeneration()
    let aborted = false
    for (let i = 0; i < cards.length; i++) {
      if (orbitClient.getAuthGeneration() !== startAuthGen) {
        aborted = true
        break
      }
      const card = cards[i]
      emit('orbit:characters:exportProgress', {
        done: i,
        total: cards.length,
        saved,
        failed,
        currentName: card.name || card.id,
      })
      try {
        const out = await orbitClient.exportCardPng(card.id)
        if (!out) {
          failed++
          errors.push({ id: card.id, name: card.name || card.id, error: 'Card not found' })
        } else {
          const base = (out.filename.replace(/\.png$/i, '') || card.id).replace(/[^a-z0-9-_]+/gi, '_').slice(0, 64) || card.id
          let candidate = `${base}.png`
          let n = 2
          while (usedNames.has(candidate.toLowerCase())) {
            candidate = `${base}_${n}.png`
            n++
          }
          usedNames.add(candidate.toLowerCase())
          writeFileSync(join(dir, candidate), out.bytes)
          saved++
          totalIntros += out.intros
        }
      } catch (e) {
        failed++
        errors.push({ id: card.id, name: card.name || card.id, error: e instanceof Error ? e.message : String(e) })
      }
      if (i < cards.length - 1) {
        await new Promise((r) => setTimeout(r, 120))
      }
    }

    emit('orbit:characters:exportProgress', {
      done: cards.length,
      total: cards.length,
      saved,
      failed,
      currentName: '',
    })

    return { ok: failed === 0 && !aborted, aborted, dir, total: cards.length, saved, failed, totalIntros, errors }
  })
  h('orbit:creator', (creatorId: string) => orbitClient.fetchCreatorProfile(String(creatorId ?? '')))
  h('orbit:creator:bots', (creatorId: string, page?: number, limit?: number, sort?: string) =>
    orbitClient.fetchCreatorBots(String(creatorId ?? ''), page, limit, sort),
  )
  h('orbit:library', (q?: string) => orbitStore.listSavedCards(q ?? ''))
  h('orbit:library:downloaded', (q?: string) => orbitStore.listDownloadedCards(q ?? ''))
  h('orbit:library:sync', () => orbitClient.syncFavorites())
  h('orbit:library:syncDetailed', () => orbitClient.syncFavoritesDetailed())
  h('orbit:library:folders', () => orbitStore.listLibraryFolders())
  h('orbit:library:folder:create', (name: string) => orbitStore.createLibraryFolder(String(name ?? '')))
  h('orbit:library:folder:rename', (folderId: string, name: string) =>
    orbitStore.renameLibraryFolder(String(folderId ?? ''), String(name ?? '')),
  )
  h('orbit:library:folder:delete', (folderId: string) => orbitStore.deleteLibraryFolder(String(folderId ?? '')))
  h('orbit:library:folder:toggleBot', (folderId: string, botId: string) =>
    orbitStore.toggleBotInLibraryFolder(String(folderId ?? ''), String(botId ?? '')),
  )
  h('orbit:characters', (q?: string) => orbitStore.listMyCards(q ?? ''))
  h('orbit:characters:sync', () => orbitClient.syncMyCharacters())
  h('orbit:characters:syncDetailed', () => orbitClient.syncMyCharactersDetailed())
  h('orbit:character:delete', (botId: string) => orbitClient.deleteMyCharacterUpstream(String(botId ?? '')))
  h('orbit:tags', () => orbitClient.listOfficialTags())
  h('orbit:tags:suggest', (prefix: string) => orbitClient.suggestCustomTags(String(prefix ?? '')))
  h('orbit:character:draft:get', () => orbitStore.getCharacterDraft())
  h('orbit:character:draft:save', (draft: OrbitCharacterDraft) => orbitStore.saveCharacterDraft(draft))
  h('orbit:character:draft:clear', () => orbitStore.clearCharacterDraft())
  h('orbit:character:uploadImage', (payload: { base64: string; filename: string; mimeType: string }) =>
    orbitClient.uploadBotImage(payload),
  )
  h('orbit:webp:defaultDir', () => app.getPath('downloads'))
  h('orbit:webp:pickDir', async (currentDir?: string) => {
    if (!win) return null
    const fallback = app.getPath('downloads')
    const base = typeof currentDir === 'string' && currentDir.trim() && existsSync(currentDir.trim()) ? currentDir.trim() : fallback
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose WebP output folder',
      defaultPath: base,
      properties: ['openDirectory', 'createDirectory'],
    })
    return r.canceled ? null : r.filePaths[0]
  })
  h(
    'orbit:webp:convert',
    (req: { jobId?: string; inputPath?: string; inputBase64?: string; inputName?: string; outputDir?: string }) =>
      convertVideoToWebp(
        {
          jobId: String(req?.jobId ?? ''),
          inputPath: typeof req?.inputPath === 'string' ? req.inputPath : undefined,
          inputBase64: typeof req?.inputBase64 === 'string' ? req.inputBase64 : undefined,
          inputName: typeof req?.inputName === 'string' ? req.inputName : undefined,
          outputDir: String(req?.outputDir || app.getPath('downloads')),
        },
        (progress) => emit('orbit:webp:progress', progress),
      ),
  )
  h('orbit:webp:cancel', (jobId: string) => cancelWebpJob(String(jobId ?? '')))
  h('orbit:webp:reveal', (filePath: string) => {
    const clean = String(filePath ?? '').trim()
    if (!clean || !existsSync(clean)) return 'missing'
    shell.showItemInFolder(clean)
    return 'ok'
  })
  h('orbit:strip:save', (req: { base64?: string; filename?: string; ext?: string; outputDir?: string }) =>
    saveBase64FileToDir({
      base64: String(req?.base64 ?? ''),
      filename: String(req?.filename ?? 'strip'),
      ext: String(req?.ext ?? '.png'),
      outputDir: String(req?.outputDir || app.getPath('downloads')),
    }),
  )
  h('orbit:bio:uploadMedia', (req: { base64?: string; filename?: string; mimeType?: string }) =>
    orbitClient.uploadBioMediaFile({
      base64: String(req?.base64 ?? ''),
      filename: String(req?.filename ?? 'strip.webp'),
      mimeType: String(req?.mimeType ?? 'image/webp'),
      folderId: null,
    }),
  )
  h('orbit:character:parsePng', (base64: string) => orbitClient.parseCharacterPngBase64(String(base64 ?? '')))
  h('orbit:character:create', (input: Omit<OrbitCharacterDraft, 'updatedAt'>) =>
    createOrbitCharacterWithTurnstile(input),
  )
  h('orbit:character:edit:get', () => orbitStore.getEditCharacterSession())
  h('orbit:character:edit:save', (session: OrbitEditCharacterSession) => orbitStore.saveEditCharacterSession(session))
  h('orbit:character:edit:clear', () => orbitStore.clearEditCharacterSession())
  h('orbit:character:edit:load', (botId: string) => orbitClient.fetchCharacterForEditUpstream(String(botId ?? '')))
  h(
    'orbit:character:update',
    (botId: string, input: Omit<OrbitCharacterDraft, 'updatedAt'>, notifyFollowers?: boolean) =>
      updateOrbitCharacterWithTurnstile(String(botId ?? ''), input, Boolean(notifyFollowers)),
  )
  h('orbit:character:settings', (botId: string, patch: OrbitCharacterSettingsPatch) =>
    orbitClient.updateCharacterSettingsUpstream(String(botId ?? ''), patch ?? {}),
  )
  h('orbit:soundcloud:resolve', (input: string) => resolveSoundCloudTrack(String(input ?? '')))
  h('orbit:soundcloud:audio', (opts: { streamUrl: string; trackAuthorization?: string; mimeType?: string }) =>
    fetchSoundCloudAudio(opts ?? { streamUrl: '' }),
  )
  h('orbit:music:search', (query: string) => searchMusicCatalog(String(query ?? '')))
  h('orbit:music:match', (meta: { title: string; artist: string; artworkUrl: string; durationMs: number; url?: string }) =>
    matchMetadataToSoundCloud({
      title: String(meta?.title ?? ''),
      artist: String(meta?.artist ?? ''),
      artworkUrl: String(meta?.artworkUrl ?? ''),
      durationMs: Number(meta?.durationMs ?? 0),
      url: String(meta?.url ?? ''),
    }),
  )
  h('orbit:save', (botId: string, card?: OrbitCard) => orbitClient.saveFavoriteUpstream(String(botId ?? ''), card))
  h('orbit:saveDetailed', (botId: string, card?: OrbitCard) => orbitClient.saveFavoriteUpstreamDetailed(String(botId ?? ''), card))
  h('orbit:unsave', (botId: string) => orbitClient.removeFavoriteUpstream(String(botId ?? '')))
  h('orbit:unsaveDetailed', (botId: string) => orbitClient.removeFavoriteUpstreamDetailed(String(botId ?? '')))
  h('orbit:following', () => ({
    ids: orbitStore.listFollowing(),
    creators: orbitStore.getCreatorsBatch(orbitStore.listFollowing()),
  }))
  h('orbit:following:sync', () => orbitClient.syncFollowingList())
  h('orbit:following:feed', (opts?: number | { page?: number; pageSize?: number; forceRefresh?: boolean }) =>
    orbitClient.fetchFollowingFeed(opts),
  )
  h('orbit:follow', (creatorId: string, creator?: OrbitCreator) => orbitClient.followCreatorUpstream(String(creatorId ?? ''), creator))
  h('orbit:unfollow', (creatorId: string) => orbitClient.unfollowCreatorUpstream(String(creatorId ?? '')))
  h('orbit:block:status', (creatorId: string) => orbitClient.getCreatorBlockStatus(String(creatorId ?? '')))
  h('orbit:block:get', async () => {
    const list = await orbitClient.getBlockList()
    if (!list) return { ok: false, error: 'Could not read block list from JanitorAI.' }
    return { ok: true, blockList: list }
  })
  h('orbit:block:update', (patch: Partial<{ bots: string[]; creators: string[]; keywords: string[]; tags: (string | number)[] }>) =>
    orbitClient.updateBlockList(patch ?? {}),
  )
  h('orbit:media:list', (folderId?: string | null, page?: number) =>
    orbitClient.listJanitorMedia(folderId ?? null, Number(page) || 1),
  )
  h('orbit:media:folder:create', (name: string, parentId?: string | null) =>
    orbitClient.createJanitorMediaFolder(String(name ?? ''), parentId ?? null),
  )
  h('orbit:media:folder:rename', (folderId: string, name: string) =>
    orbitClient.renameJanitorMediaFolder(String(folderId ?? ''), String(name ?? '')),
  )
  h('orbit:media:folder:delete', (folderIds: string[]) =>
    orbitClient.deleteJanitorMediaFolders(Array.isArray(folderIds) ? folderIds : []),
  )
  h('orbit:media:file:update', (fileId: string, patch: { name?: string; folderId?: string | null }) =>
    orbitClient.updateJanitorMediaFile(String(fileId ?? ''), patch ?? {}),
  )
  h('orbit:media:file:delete', (fileId: string) =>
    orbitClient.deleteJanitorMediaFile(String(fileId ?? '')),
  )
  h('orbit:media:upload', (params: { base64: string; filename: string; mimeType: string; folderId?: string | null }) =>
    orbitClient.uploadBioMediaFile({
      base64: String(params?.base64 ?? ''),
      filename: String(params?.filename ?? 'image.webp'),
      mimeType: String(params?.mimeType ?? 'image/webp'),
      folderId: params?.folderId ?? null,
    }),
  )
  h('orbit:block:set', (creatorId: string, blocked: boolean) =>
    orbitClient.setCreatorBlocked(String(creatorId ?? ''), Boolean(blocked)),
  )
  h('orbit:leaderboard', (params?: Record<string, unknown>) => fetchDatacatRanking(params as any))
  h('orbit:leaderboard:rank', (params?: Record<string, unknown>) => findDatacatCreatorRank(params as any))
  h('orbit:archive:list', (params?: Record<string, unknown>) => fetchDatacatArchive(params as any))
  h('orbit:archive:byCreator', (params?: Record<string, unknown>) => fetchDatacatCreatorArchive(params as any))
  h('orbit:archive:creatorInfo', (creatorId: string) => fetchDatacatCreatorInfo(String(creatorId ?? '')))
  h('orbit:archive:creators', (params?: Record<string, unknown>) => searchDatacatArchivedCreators(params as any))

  // ---- Orbit Exclusive Covers (verified creators only) ----
  h('orbit:covers:batch', (ids: string[], opts?: { forceRefresh?: boolean }) =>
    fetchCoversBatch(Array.isArray(ids) ? ids.map(String) : [], opts),
  )
  h('orbit:covers:me', async () => {
    const token = store.keys()['orbit:covers-token'] ?? ''
    if (!token.trim()) return { ok: false, configured: false }
    return verifyCoverCreatorToken(token)
  })
  h('orbit:covers:setToken', async (rawToken: string) => {
    const clean = String(rawToken ?? '').trim()
    if (!clean) {
      store.setKey('orbit:covers-token', '')
      return { ok: false, configured: false }
    }
    const verified = await verifyCoverCreatorToken(clean)
    if (!verified.ok) return verified
    store.setKey('orbit:covers-token', clean)
    return verified
  })
  h('orbit:covers:clearToken', () => {
    store.setKey('orbit:covers-token', '')
    return { ok: true, configured: false }
  })
  h('orbit:covers:upload', async (payload: { botId: string; bytes: Uint8Array | ArrayBuffer | number[]; mimeType: string }) => {
    const token = store.keys()['orbit:covers-token'] ?? ''
    if (!token.trim()) return { ok: false, error: 'Verified creator key required' }
    const raw = payload?.bytes
    const bytes = raw instanceof Uint8Array
      ? raw
      : raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : Array.isArray(raw)
          ? new Uint8Array(raw)
          : new Uint8Array(0)
    return uploadExclusiveCover(String(payload?.botId ?? ''), bytes, String(payload?.mimeType ?? ''), token)
  })
  h('orbit:covers:delete', async (botId: string) => {
    const token = store.keys()['orbit:covers-token'] ?? ''
    if (!token.trim()) return { ok: false, error: 'Verified creator key required' }
    return deleteExclusiveCover(String(botId ?? ''), token)
  })

  h('orbit:chats:folders', () => orbitClient.listChatFolders())
  h('orbit:chats:folder:create', (name: string) => orbitClient.createChatFolder(String(name ?? '')))
  h('orbit:chats:folder:rename', (folderId: string, name: string) =>
    orbitClient.renameChatFolder(String(folderId ?? ''), String(name ?? '')),
  )
  h('orbit:chats:folder:delete', (folderId: string) => orbitClient.deleteChatFolder(String(folderId ?? '')))
  h('orbit:chats:folder:items', (folderId: string, page?: number, pageSize?: number) =>
    orbitClient.listChatFolderItems(String(folderId ?? ''), page, pageSize),
  )
  h('orbit:chats:folder:addChats', (folderId: string, chatIds: number[]) =>
    orbitClient.addChatsToFolder(String(folderId ?? ''), Array.isArray(chatIds) ? chatIds : []),
  )
  h('orbit:chats:folder:removeChat', (folderId: string, chatId: number) =>
    orbitClient.removeChatFromFolder(String(folderId ?? ''), Number(chatId)),
  )
  h('orbit:datacat:pullCard', async (botId: string, opts?: { namespace?: boolean; preview?: Record<string, unknown> }) => {
    const rawInput = String(botId ?? '').trim().toLowerCase()
    const rawId = rawInput.replace(/^datacat:/i, '')
    if (!rawId) return { ok: false, error: 'Missing character ID' }
    const storageId = opts?.namespace ? `datacat:${rawId}` : rawId
    const preview = opts?.preview && typeof opts.preview === 'object' ? opts.preview : undefined

    const existing = orbitStore.getCard(storageId)
    const sessionFallback = !existing?.avatar || !existing?.name
      ? orbitStore.listSessions().find((s) => String(s.botId || '').toLowerCase() === storageId)
      : undefined
    let creatorId = existing?.creatorId || String(preview?.creatorId ?? '').trim().toLowerCase() || ''
    let metaName = String(preview?.name ?? '').trim()
    let metaCreatorName = String(preview?.creatorName ?? '').trim()
    let metaDesc = String(preview?.description ?? '').trim()

    if (!creatorId) {
      const meta = await fetchDatacatCharacterMeta(rawId)
      if (!meta.ok) return meta
      creatorId = meta.creatorId
      metaName = metaName || meta.name
      metaCreatorName = metaCreatorName || meta.creatorName
      metaDesc = metaDesc || meta.description
    }

    const dl = await openDatacatDownloadPopup(win, {
      botId: rawId,
      botName: existing?.name || metaName || undefined,
      creatorId,
    })
    if (!dl.ok) return dl

    let raw: Record<string, any> | null = null
    const lowerName = dl.filename.toLowerCase()
    if (lowerName.endsWith('.png')) {
      const b64 = extractPngTextChunk(dl.bytes, 'ccv3') || extractPngTextChunk(dl.bytes, 'chara')
      if (!b64) return { ok: false, error: 'Downloaded PNG does not contain character card data.' }
      try {
        raw = JSON.parse(Buffer.from(b64.trim(), 'base64').toString('utf8')) as Record<string, any>
      } catch {
        return { ok: false, error: 'Could not decode character card metadata from PNG.' }
      }
    } else {
      try {
        raw = JSON.parse(dl.bytes.toString('utf8')) as Record<string, any>
      } catch {
        return { ok: false, error: 'Downloaded file is not valid JSON or PNG card data.' }
      }
    }

    const candidate =
      raw && raw.data && typeof raw.data === 'object' && (raw.spec === 'chara_card_v2' || raw.spec === 'chara_card_v3')
        ? raw
        : raw && raw.card && typeof raw.card === 'object'
          ? raw.card
          : raw
    const parsed = parseSillyTavernCardJson(candidate)
    if (!parsed) {
      return { ok: false, error: 'Downloaded file is not a recognized SillyTavern character card.' }
    }
    const d =
      candidate &&
      (candidate.spec === 'chara_card_v2' || candidate.spec === 'chara_card_v3') &&
      candidate.data &&
      typeof candidate.data === 'object'
        ? (candidate.data as Record<string, any>)
        : ((candidate ?? {}) as Record<string, any>)

    const creatorUrl = String(d.creator ?? '').trim()
    const creatorMatch = creatorUrl.match(/profiles\/([0-9a-f-]{36})/i)
    const creatorNotes = String(d.creator_notes ?? '').trim()

    // Datacat V2 cards place JanitorAI personality in data.description and bio HTML in data.creator_notes
    const personality = parsed.personality || parsed.description || existing?.personality || ''
    const description = existing?.description || metaDesc || (parsed.personality ? parsed.description : creatorNotes) || ''

    const greetings: Array<{ title: string; text: string }> = []
    const seen = new Set<string>()
    for (const text of [parsed.first_message, ...parsed.alternate_greetings]) {
      const clean = String(text ?? '').trim()
      if (!clean || seen.has(clean)) continue
      seen.add(clean)
      greetings.push({ title: greetings.length === 0 ? 'Greeting 1 (Default)' : `Greeting ${greetings.length + 1}`, text: clean })
    }
    const firstMessage = greetings[0]?.text || existing?.firstMessage || ''

    const nextCard: OrbitCard = {
      id: storageId,
      name: existing?.name || sessionFallback?.botName || metaName || parsed.name || 'Unnamed Character',
      chatName: existing?.chatName || parsed.chat_name || (parsed.name && (existing?.name || metaName) && parsed.name !== (existing?.name || metaName) ? parsed.name : undefined),
      avatar: existing?.avatar || sessionFallback?.botAvatar || String(preview?.avatar ?? '').trim() || '',
      creatorId: existing?.creatorId || creatorId || creatorMatch?.[1]?.toLowerCase() || '',
      creatorName:
        existing?.creatorName && existing.creatorName !== 'Creator'
          ? existing.creatorName
          : metaCreatorName || (creatorMatch ? 'Creator' : String(d.creator || 'Creator')),
      creatorAvatar: existing?.creatorAvatar || '',
      category: existing?.category || parsed.tags[0] || 'General',
      tags: existing?.tags?.length ? existing.tags : parsed.tags,
      tokens: existing?.tokens || Number(preview?.totalTokens ?? 0) || 0,
      chats: existing?.chats || Number(preview?.chats ?? 0) || 0,
      messages: existing?.messages || Number(preview?.messages ?? 0) || 0,
      description,
      personality,
      scenario: parsed.scenario || existing?.scenario || '',
      exampleDialogs: parsed.example_dialogs || existing?.exampleDialogs,
      firstMessage,
      greetings: greetings.length > 0 ? greetings : existing?.greetings || [],
      isUnmasked: Boolean(personality),
      definitionPrivate: false,
      isNsfw: existing?.isNsfw ?? (typeof preview?.isNsfw === 'boolean' ? preview.isNsfw : true),
      isPublic: existing?.isPublic,
      source: 'datacat',
      createdAt: existing?.createdAt || String(preview?.createdAt ?? '').trim() || '',
      updatedAt: Date.now(),
    }
    const saved = orbitStore.saveCard(nextCard)
    return { ok: true, bot: saved, intros: saved.greetings.length }
  })
  h('orbit:personas', () => orbitStore.listPersonas())
  h('orbit:personas:sync', () => orbitClient.syncPersonasDetailed())
  h('orbit:persona:save', (persona: Partial<OrbitPersona> & { name: string }) => orbitClient.savePersonaUpstream(persona))
  h('orbit:persona:uploadImage', (payload: { base64: string; filename: string; mimeType: string }) => orbitClient.uploadPersonaImage(payload))
  h('orbit:persona:activate', (id: string) => orbitStore.activatePersona(String(id ?? '')))
  h('orbit:persona:delete', (id: string) => orbitClient.deletePersonaUpstream(String(id ?? '')))
  h('orbit:persona:group:create', (name: string, color?: string, description?: string) =>
    orbitClient.createPersonaGroupUpstream(String(name ?? ''), color, description),
  )
  h('orbit:persona:group:rename', (groupId: string, name: string, color?: string, description?: string) =>
    orbitClient.renamePersonaGroupUpstream(String(groupId ?? ''), String(name ?? ''), color, description),
  )
  h('orbit:persona:group:delete', (groupId: string) => orbitClient.deletePersonaGroupUpstream(String(groupId ?? '')))
  h('orbit:scripts:cached', () => orbitClient.getCachedScripts())
  h('orbit:scripts:sync', async () => {
    const res = await orbitClient.fetchMyScripts()
    if (res.ok) emit('orbit:scripts', res.scripts)
    return res
  })
  h('orbit:scripts:exportAll', async (opts?: { dir?: string; ids?: string[] }) => {
    const allScripts = orbitClient.getCachedScripts()
    const idFilter = Array.isArray(opts?.ids) && opts.ids.length > 0 ? new Set(opts.ids.map(String)) : null
    const list = idFilter ? allScripts.filter((s) => idFilter.has(s.id)) : allScripts
    if (list.length === 0) {
      return {
        ok: true,
        total: 0,
        saved: 0,
        failed: 0,
        lorebooks: 0,
        scripts: 0,
        errors: [] as Array<{ id: string; name: string; error: string }>,
      }
    }
    let dir = typeof opts?.dir === 'string' ? opts.dir.trim() : ''
    if (!dir) {
      const dialogOpts = {
        title: 'Choose folder for scripts & lorebooks',
        defaultPath: app.getPath('downloads'),
        properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
      }
      const picked = win ? await dialog.showOpenDialog(win, dialogOpts) : await dialog.showOpenDialog(dialogOpts)
      if (picked.canceled || !picked.filePaths[0]) {
        return { ok: false, canceled: true, total: list.length, saved: 0, failed: 0, lorebooks: 0, scripts: 0, errors: [] }
      }
      dir = picked.filePaths[0]
    }
    mkdirSync(dir, { recursive: true })

    const loreDir = join(dir, 'lorebooks')
    const scriptDir = join(dir, 'scripts')
    const usedLoreNames = new Set<string>()
    const usedScriptNames = new Set<string>()
    const errors: Array<{ id: string; name: string; error: string }> = []
    let saved = 0
    let failed = 0
    let lorebooks = 0
    let scripts = 0
    let hydratedAny = false

    const startAuthGen = orbitClient.getAuthGeneration()
    let aborted = false
    for (let i = 0; i < list.length; i++) {
      if (orbitClient.getAuthGeneration() !== startAuthGen) {
        aborted = true
        break
      }
      const sc = list[i]
      emit('orbit:scripts:exportProgress', {
        done: i,
        total: list.length,
        saved,
        failed,
        currentName: sc.name || sc.id,
      })

      let target = sc
      let fetchedRemote = false
      const needsHydrate =
        (sc.kind === 'lorebook' && sc.entries === undefined) ||
        (sc.kind === 'script' && sc.code === undefined)
      try {
        if (needsHydrate) {
          fetchedRemote = true
          const detail = await orbitClient.fetchScriptDetail(sc.id)
          if (orbitClient.getAuthGeneration() !== startAuthGen) {
            aborted = true
            break
          }
          if (!detail.ok || !detail.script) {
            throw new Error(detail.error || 'Failed to load script details')
          }
          target = detail.script
          hydratedAny = true
          const stillMissing =
            (target.kind === 'lorebook' && target.entries === undefined) ||
            (target.kind === 'script' && target.code === undefined)
          if (stillMissing) {
            throw new Error('Contents unavailable (private or empty response)')
          }
        }

        const isLore = target.kind === 'lorebook'
        const targetDir = isLore ? loreDir : scriptDir
        const usedNames = isLore ? usedLoreNames : usedScriptNames
        const suffix = isLore ? '.worldinfo.json' : '.json'
        const base =
          (target.name || target.id).replace(/[^a-z0-9-_]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 64) ||
          target.id.replace(/[^a-z0-9-_]+/gi, '_') ||
          'script'
        let candidate = `${base}${suffix}`
        let n = 2
        while (usedNames.has(candidate.toLowerCase())) {
          candidate = `${base}_${n}${suffix}`
          n++
        }
        usedNames.add(candidate.toLowerCase())
        mkdirSync(targetDir, { recursive: true })
        const payload = isLore ? buildSillyTavernWorldInfo(target) : target
        writeFileSync(join(targetDir, candidate), JSON.stringify(payload, null, 2), 'utf8')
        saved++
        if (isLore) lorebooks++
        else scripts++
      } catch (e) {
        failed++
        errors.push({ id: sc.id, name: sc.name || sc.id, error: e instanceof Error ? e.message : String(e) })
      }
      if (fetchedRemote && i < list.length - 1) {
        await new Promise((r) => setTimeout(r, 120))
      }
    }

    if (hydratedAny && !aborted) {
      emit('orbit:scripts', orbitClient.getCachedScripts())
    }
    emit('orbit:scripts:exportProgress', {
      done: list.length,
      total: list.length,
      saved,
      failed,
      currentName: '',
    })

    return { ok: failed === 0 && !aborted, aborted, dir, total: list.length, saved, failed, lorebooks, scripts, errors }
  })
  h('orbit:script:detail', async (id: string) => {
    const res = await orbitClient.fetchScriptDetail(String(id ?? ''))
    if (res.ok) emit('orbit:scripts', orbitClient.getCachedScripts())
    return res
  })
  h('orbit:script:attach', async (scriptId: string, characterId: string) => {
    const res = await orbitClient.attachScriptToCharacter(String(scriptId ?? ''), String(characterId ?? ''))
    if (res.ok) emit('orbit:scripts', orbitClient.getCachedScripts())
    return res
  })
  h('orbit:script:detach', async (scriptId: string, characterId: string) => {
    const res = await orbitClient.detachScriptFromCharacter(String(scriptId ?? ''), String(characterId ?? ''))
    if (res.ok) emit('orbit:scripts', orbitClient.getCachedScripts())
    return res
  })
  h('orbit:script:set-characters', async (scriptId: string, characterIds: string[]) => {
    const res = await orbitClient.setScriptCharacters(String(scriptId ?? ''), Array.isArray(characterIds) ? characterIds : [])
    if (res.ok) emit('orbit:scripts', orbitClient.getCachedScripts())
    return res
  })
  h('orbit:script:delete', async (scriptId: string) => {
    const res = await orbitClient.deleteScript(String(scriptId ?? ''))
    if (res.ok) emit('orbit:scripts', orbitClient.getCachedScripts())
    return res
  })
  h('orbit:script:create', async (input: { title: string; type: 'lorebook' | 'script'; theme: string; description?: string; depth?: number; image?: string }) => {
    const res = await orbitClient.createScript(input)
    if (res.ok) emit('orbit:scripts', orbitClient.getCachedScripts())
    return res
  })
  h('orbit:script:update', async (scriptId: string, patch: Record<string, unknown>) => {
    const res = await orbitClient.updateScript(String(scriptId ?? ''), patch as any)
    if (res.ok) emit('orbit:scripts', orbitClient.getCachedScripts())
    return res
  })
  h('orbit:script:debug-run', (payload: ScriptDebugTurnInput) => runScriptDebugTurn(payload))
  h('orbit:script:check-syntax', (code: string) => checkScriptSyntax(String(code ?? '')))
  h('orbit:script:order:get', () => readScriptOrderMap())
  h('orbit:script:order:set', (botId: string, scriptIds: string[]) =>
    writeScriptOrderForBot(String(botId ?? ''), Array.isArray(scriptIds) ? scriptIds.map(String) : []),
  )
  h('loregate:ani:search', (query: string) => searchHiAnime(String(query ?? '')))
  h('loregate:ani:episodes', (animeId: string) => fetchHiAnimeEpisodes(String(animeId ?? '')))
  h('loregate:ani:resolve', (payload: { animeId: string; epNo: string; epId?: string; mode?: 'sub' | 'dub'; quality?: string }) =>
    resolveHiAnimeStream(payload),
  )
  h('loregate:comments', (payload: { animeTitle: string; epNo: string; page?: number; sort?: 'top' | 'newest' | 'oldest'; slug?: string }) =>
    fetchReanimeComments(payload),
  )
  h('loregate:discover', (force?: boolean) => fetchLoregateDiscover(Boolean(force)))
  h('loregate:anime:detail', (anilistId: number) => fetchLoregateAnimeDetail(Number(anilistId)))
  h('loregate:anime:episodes-meta', (anilistId: number) => fetchLoregateEpisodeMeta(Number(anilistId)))
  h('loregate:manga:discover', (force?: boolean, category?: MangaCategory, includeAdult?: boolean) =>
    fetchMangaDiscover(Boolean(force), category || 'all', Boolean(includeAdult)),
  )
  h('loregate:manga:search', (query: string, category?: MangaCategory, includeAdult?: boolean) =>
    searchMangaAniList(String(query ?? ''), category || 'all', Boolean(includeAdult)),
  )
  h('loregate:manga:detail', (anilistId: number) => fetchMangaDetail(Number(anilistId)))
  h('loregate:manga:match', (title: string, altTitles?: string[], includeAdult?: boolean) =>
    autoMatchMangaSources(
      String(title ?? ''),
      Array.isArray(altTitles) ? altTitles.map(String) : [],
      Boolean(includeAdult),
    ),
  )
  h('loregate:manga:source-search', (source: MangaSourceId, query: string, targets?: string[]) => {
    const safeSource: MangaSourceId =
      source === 'mangakatana' || source === 'manhwa18' || source === 'toonily' ? source : 'weebcentral'
    return searchMangaSource(
      safeSource,
      String(query ?? ''),
      Array.isArray(targets) ? targets.map(String) : undefined,
    )
  })
  h('loregate:manga:chapters', (source: MangaSourceId, seriesId: string, lang?: string, force?: boolean) => {
    const safeSource: MangaSourceId =
      source === 'mangakatana' || source === 'manhwa18' || source === 'toonily' ? source : 'weebcentral'
    return fetchMangaChapters(
      safeSource,
      String(seriesId ?? ''),
      String(lang || 'en'),
      Boolean(force),
    )
  })
  h('loregate:manga:pages', (source: MangaSourceId, chapterId: string, dataSaver?: boolean) => {
    const safeSource: MangaSourceId =
      source === 'mangakatana' || source === 'manhwa18' || source === 'toonily' ? source : 'weebcentral'
    return fetchMangaPages(
      safeSource,
      String(chapterId ?? ''),
      Boolean(dataSaver),
    )
  })
  h('loregate:manga:library', () => loadMangaLibrary())
  h('loregate:manga:progress:save', (entry: Omit<MangaProgressEntry, 'updatedAt' | 'readChapterIds'> & { markRead?: boolean }) =>
    saveMangaProgress(entry),
  )
  h('loregate:manga:progress:remove', (anilistId: number) => removeMangaProgress(Number(anilistId)))
  h('loregate:manga:bookmark:toggle', (item: { anilistId: number; title: string; cover?: string; country?: string; format?: string; score?: number }) =>
    toggleMangaBookmark(item),
  )
  h('loregate:novel:discover', (force?: boolean, includeAdult?: boolean) =>
    fetchNovelDiscover(Boolean(force), Boolean(includeAdult)),
  )
  h('loregate:novel:search', (query: string, includeAdult?: boolean) =>
    searchNovels(String(query ?? ''), Boolean(includeAdult)),
  )
  h('loregate:novel:detail', (id: string) => fetchNovelDetail(String(id ?? '')))
  h('loregate:novel:match', (title: string, altTitles?: string[]) =>
    autoMatchNovelSources(String(title ?? ''), Array.isArray(altTitles) ? altTitles.map(String) : []),
  )
  h('loregate:novel:source-search', (source: NovelSourceId, query: string, targets?: string[]) => {
    const safeSource: NovelSourceId = source === 'novelfull' || source === 'novgo' ? source : 'novelbuddy'
    return searchNovelSource(
      safeSource,
      String(query ?? ''),
      Array.isArray(targets) ? targets.map(String) : undefined,
    )
  })
  h('loregate:novel:chapters', (source: NovelSourceId, seriesId: string, force?: boolean) => {
    const safeSource: NovelSourceId = source === 'novelfull' || source === 'novgo' ? source : 'novelbuddy'
    return fetchNovelChapters(
      safeSource,
      String(seriesId ?? ''),
      Boolean(force),
    )
  })
  h('loregate:novel:content', (source: NovelSourceId, chapterId: string) => {
    const safeSource: NovelSourceId = source === 'novelfull' || source === 'novgo' ? source : 'novelbuddy'
    return fetchNovelChapterContent(
      safeSource,
      String(chapterId ?? ''),
    )
  })
  h('loregate:novel:library', () => loadNovelLibrary())
  h('loregate:novel:progress:save', (entry: Omit<NovelProgressEntry, 'updatedAt' | 'readChapterIds'> & { markRead?: boolean }) =>
    saveNovelProgress(entry),
  )
  h('loregate:novel:progress:remove', (id: string) => removeNovelProgress(String(id ?? '')))
  h('loregate:novel:bookmark:toggle', (item: { id: string; anilistId?: number; sourceHint?: NovelSourceId; sourceSeriesId?: string; title: string; cover?: string; score?: number }) =>
    toggleNovelBookmark(item),
  )
  h('loregate:comic:discover', (feed?: ComicFeed, force?: boolean, page?: number) =>
    fetchComicDiscover(feed || 'latest', Boolean(force), Number(page) || 1),
  )
  h('loregate:comic:search', (query: string, page?: number) => searchComics(String(query ?? ''), Number(page) || 1))
  h('loregate:comic:detail', (item: ComicDiscoverItem) => fetchComicDetail(item))
  h('loregate:comic:download', (item: ComicDiscoverItem, dlUrl: string) =>
    downloadAndExtractComic(item, String(dlUrl ?? ''), (p) => emit('loregate:comic:dl-progress', p)),
  )
  h('loregate:comic:cancel-download', (id: string) => cancelComicDownload(String(id ?? '')))
  h('loregate:comic:open-downloaded', (id: string) => openDownloadedComic(String(id ?? '')))
  h('loregate:comic:delete-downloaded', (id: string) => deleteDownloadedComic(String(id ?? '')))
  h('loregate:comic:open-cbz', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Open Comic Archive (.cbz / .cbr / .zip / .rar)',
      properties: ['openFile'],
      filters: [{ name: 'Comic Archives', extensions: ['cbz', 'cbr', 'zip', 'rar'] }],
    })
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true, title: '', pages: [] }
    return openLocalComicArchive(res.filePaths[0])
  })
  h('loregate:comic:open-folder', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Open Comic Image Folder',
      properties: ['openDirectory'],
    })
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true, title: '', pages: [] }
    return openLocalComicFolder(res.filePaths[0])
  })
  h('loregate:comic:library', () => loadComicLibrary())
  h('loregate:comic:progress:save', (entry: Omit<ComicProgressEntry, 'updatedAt'>) =>
    saveComicProgress(entry),
  )
  h('loregate:comic:progress:remove', (id: string) => removeComicProgress(String(id ?? '')))
  h('loregate:comic:bookmark:toggle', (item: ComicDiscoverItem) => toggleComicBookmark(item))
  h('loregate:wiki:default-root', () => join(workspace(), 'Loregate'))
  h('loregate:wiki:discover', (input: string) => discoverWikis(String(input ?? '')))
  h('loregate:wiki:scan', (apiUrl: string, preset?: WikiPreset) => scanWikiIndex(String(apiUrl ?? ''), preset))
  h('loregate:wiki:start', (payload: {
    jobId: string
    apiUrl: string
    seriesName: string
    outputRoot?: string
    preset?: WikiPreset
    selectedSections: string[]
    includeImages?: boolean
    includeNovel?: boolean
    novelFrom?: number
    novelTo?: number
    includeSubtitles?: boolean
    selectedAnimeIds?: string[]
    includeManga?: boolean
    mangaProvider?: MangaProvider
    mangaIndexOnly?: boolean
    mangaFrom?: number
    mangaTo?: number
    includePortraits?: boolean
  }) => {
    const outRoot = payload.outputRoot?.trim() || join(workspace(), 'Loregate')
    void startWikiExtraction(
      {
        jobId: String(payload.jobId || `wiki_${Date.now()}`),
        apiUrl: String(payload.apiUrl || ''),
        seriesName: String(payload.seriesName || 'Series'),
        outputRoot: outRoot,
        preset: payload.preset,
        selectedSections: Array.isArray(payload.selectedSections) ? payload.selectedSections : [],
        includeImages: Boolean(payload.includeImages),
        includeNovel: Boolean(payload.includeNovel),
        novelFrom: payload.novelFrom,
        novelTo: payload.novelTo,
        includeSubtitles: Boolean(payload.includeSubtitles),
        selectedAnimeIds: Array.isArray(payload.selectedAnimeIds) ? payload.selectedAnimeIds : undefined,
        includeManga: Boolean(payload.includeManga),
        mangaProvider: payload.mangaProvider,
        mangaIndexOnly: Boolean(payload.mangaIndexOnly),
        mangaFrom: payload.mangaFrom,
        mangaTo: payload.mangaTo,
        includePortraits: Boolean(payload.includePortraits),
      },
      (progress) => emit('loregate:wiki-progress', progress),
    )
    return { ok: true, outputRoot: outRoot }
  })

  const ensureWikiWorkerRoom = (
    vaultPath: string,
    preferredAgentId?: string,
    opts?: { fresh?: boolean; labelSuffix?: string },
  ): string => {
    const manifestPath = join(vaultPath, 'manifest.json')
    let manifest: Record<string, any> = {}
    if (existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) || {}
      } catch {}
    }
    const seriesTitle = String(manifest.seriesName || vaultPath.split(/[\\/]/).pop() || 'Vault').trim()
    const agentId = preferredAgentId || engine.agents.find((a) => a.ready)?.id || engine.agents[0]?.id || 'codex-oauth'
    const existingId = typeof manifest.workerRoomId === 'string' ? manifest.workerRoomId : ''
    if (!opts?.fresh && existingId && store.room(existingId)) {
      store.update(existingId, (m) => {
        m.workspace = vaultPath
        m.pack = 'loregate-wiki'
        if (agentId && !m.crew.includes(agentId)) m.crew = [agentId, ...m.crew]
      })
      emit('rooms', engine.summaries())
      return existingId
    }
    const roomId = `wiki_${randomUUID().slice(0, 8)}`
    const now = Date.now()
    const suffix = opts?.labelSuffix ? ` · ${opts.labelSuffix}` : ''
    const meta: RoomMeta = {
      id: roomId,
      name: `Wiki · ${seriesTitle}${suffix}`,
      created: now,
      updated: now,
      crew: agentId ? [agentId] : [],
      workspace: vaultPath,
      pack: 'loregate-wiki',
      sessions: {},
      seen: {},
      heard: {},
      blocks: [],
      saved: { full: 0, sent: 0 },
    }
    store.create(meta)
    try {
      manifest.workerRoomId = roomId
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
    } catch {}
    emit('rooms', engine.summaries())
    return roomId
  }

  h('loregate:wiki:open-worker', (vaultPath: string, agentId?: string) => {
    const clean = String(vaultPath || '').trim()
    if (!clean || !existsSync(clean)) return { ok: false, error: 'Vault folder not found.' }
    const roomId = ensureWikiWorkerRoom(clean, agentId)
    return { ok: true, roomId }
  })

  h('loregate:wiki:active-jobs', () => ({
    extractions: getActiveWikiExtractions(),
    ai: getActiveWikiAiJobs(),
  }))

  h('loregate:wiki:ai-start', (payload: {
    jobId: string
    vaultPath: string
    agentId: string
    model: string
    sections?: string[]
    accountIds?: string[]
    allowWebSearch?: boolean
    includeCompanionText?: boolean
    forceRerun?: boolean
  }) => {
    const vaultPath = String(payload.vaultPath || '')
    const agentId = String(payload.agentId || '')
    const secSuffix =
      Array.isArray(payload.sections) && payload.sections.length === 1 ? payload.sections[0] : undefined
    // Always create a fresh clean Worker chat for each new AI Cleanup run
    const roomId =
      vaultPath && existsSync(vaultPath)
        ? ensureWikiWorkerRoom(vaultPath, agentId, { fresh: true, labelSuffix: secSuffix })
        : undefined
    void runWikiAiNormalization(
      {
        jobId: String(payload.jobId || `wikiai_${Date.now()}`),
        vaultPath,
        agentId,
        model: String(payload.model || ''),
        sections: Array.isArray(payload.sections) ? payload.sections : undefined,
        accountIds: Array.isArray(payload.accountIds) ? payload.accountIds.map(String) : undefined,
        allowWebSearch: Boolean(payload.allowWebSearch),
        includeCompanionText: Boolean(payload.includeCompanionText),
        forceRerun: Boolean(payload.forceRerun),
        workerRoomId: roomId,
        onRoomLog: roomId
          ? (role, text, acts, ms) => {
              const ev =
                role === 'user'
                  ? { id: randomUUID().slice(0, 12), at: Date.now(), kind: 'you' as const, text }
                  : { id: randomUUID().slice(0, 12), at: Date.now(), kind: 'say' as const, who: agentId, text, acts: acts ?? [], ...(ms ? { ms } : {}) }
              store.append(roomId, ev)
              emit('room:event', { room: roomId, event: ev })
              emit('rooms', engine.summaries())
            }
          : undefined,
        onLive: roomId
          ? (live) => {
              emit('room:live', { room: roomId, live })
            }
          : undefined,
        keys: store.keys(),
        onKeyUpdate: saveKeyUpdate,
      },
      (p) => emit('loregate:wiki-ai-progress', p),
    )
    return { ok: true, workerRoomId: roomId }
  })
  h('loregate:wiki:ai-stop', (jobId: string) => stopWikiAiNormalization(String(jobId || '')))
  h('loregate:wiki:probe-media', (seriesName: string, mangaProvider?: MangaProvider) =>
    probeCompanionMedia(String(seriesName || ''), mangaProvider || 'auto'),
  )
  h('loregate:wiki:stop', (jobId: string) => stopWikiExtraction(String(jobId || '')))
  h('loregate:wiki:pick-dir', async () => {
    if (!win) return null
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose Loregate Wiki Output Folder',
      properties: ['openDirectory', 'createDirectory'],
    })
    return res.canceled ? null : res.filePaths[0] ?? null
  })
  h('loregate:wiki:open-dir', async (dirPath: string) => {
    if (!dirPath) return false
    await shell.openPath(String(dirPath))
    return true
  })
  h('loregate:wiki:vaults', (rootDir?: string) => listLoregateVaults(rootDir?.trim() || join(workspace(), 'Loregate')))
  h('loregate:wiki:files', (vaultPath: string) => listVaultFiles(String(vaultPath || '')))
  h('loregate:wiki:read', (vaultPath: string, relPath: string) => readVaultFile(String(vaultPath || ''), String(relPath || '')))
  h('loregate:wiki:manga-pages', (vaultPath: string, relDir: string) =>
    readMangaChapterPages(String(vaultPath || ''), String(relDir || '')),
  )
  h('loregate:wiki:import-epub', async (vaultPath: string) => {
    if (!win || !vaultPath) return { ok: false, imported: 0, error: 'No vault selected.' }
    const res = await dialog.showOpenDialog(win, {
      title: 'Import Light Novel (.epub) into Vault',
      properties: ['openFile'],
      filters: [{ name: 'EPUB Books', extensions: ['epub'] }],
    })
    if (res.canceled || !res.filePaths[0]) return { ok: false, imported: 0, canceled: true }
    return importEpubToVault(String(vaultPath), res.filePaths[0])
  })
  h('loregate:wiki:search', (vaultPath: string, query: string, limit?: number) =>
    searchVaultFiles(String(vaultPath || ''), String(query || ''), limit),
  )
  h('loregate:wiki:delete-sections', (vaultPath: string, sections: string[]) =>
    deleteVaultSections(String(vaultPath || ''), Array.isArray(sections) ? sections.map(String) : []),
  )
  h('loregate:wiki:delete-vault', (vaultPath: string, rootDir?: string) =>
    deleteLoregateVault(String(vaultPath || ''), rootDir?.trim() || join(workspace(), 'Loregate')),
  )
  h('loregate:shell:run', (runId: string, command: string) => {
    const id = String(runId || 'default')
    runLoregateShell(id, String(command ?? ''), workspace(), (kind, text, code) => {
      emit('loregate:term', { runId: id, kind, text, code })
    })
    return true
  })
  h('loregate:ready', (ready: boolean) => {
    setLoregateReady(Boolean(ready))
    return true
  })
  h('loregate:download-episode', (opts: { url?: string; referer?: string; filename?: string }) =>
    downloadLoregateEpisode(
      {
        url: String(opts?.url || ''),
        referer: typeof opts?.referer === 'string' ? opts.referer : undefined,
        filename: String(opts?.filename || 'episode.mp4'),
      },
      workspace(),
      (kind, text, code) => {
        emit('loregate:term', { runId: 'loregate-main', kind, text, code })
      },
    ),
  )
  h('loregate:state:sync', (state: Partial<LoregateWatchState>) => {
    if (state && typeof state === 'object') {
      loregateWatchState = {
        ...loregateWatchState,
        ...state,
        updatedAt: Date.now(),
      }
    }
    return true
  })
  h('loregate:worker-cmd-reply', (reqId: string, result: Record<string, unknown>) => {
    const pending = loregatePendingCmds.get(String(reqId || ''))
    if (!pending) return false
    clearTimeout(pending.timer)
    loregatePendingCmds.delete(String(reqId || ''))
    pending.resolve(result && typeof result === 'object' ? result : { ok: false, error: 'Empty player reply.' })
    return true
  })
  h('orbit:script:active', (scriptId: string | null, draft?: OrbitScript | null) => {
    activeEditorScriptId = scriptId ? String(scriptId).trim() || null : null
    if (activeEditorScriptId && draft && draft.id === activeEditorScriptId) {
      liveScriptDrafts.set(activeEditorScriptId, draft)
    } else if (!activeEditorScriptId) {
      liveScriptDrafts.clear()
    }
    return true
  })
  h('orbit:sessions', (botId?: string) => orbitStore.listSessions(botId))
  h('orbit:sessions:search', (q: string) => orbitStore.searchSessionTranscripts(String(q ?? '')))
  h('orbit:sessions:applyDefaults', (rawPatch: unknown) => {
    const clean = sanitizeOrbitPromptDefaultsPatch(rawPatch)
    const updated = orbitStore.applyChatSettingsPatchAll(clean)
    return { ok: true, updated }
  })
  h('orbit:sessions:sync', () => orbitClient.syncChats())
  h('orbit:session:get', (sessionId: string) => orbitClient.hydrateSessionUpstream(String(sessionId ?? '')))
  h('orbit:session:create', (session: OrbitChatSession, messages?: OrbitChatMessage[]) =>
    orbitClient.createChatUpstream(session, Array.isArray(messages) ? messages : []),
  )
  h('orbit:session:save', async (session: OrbitChatSession, messages?: OrbitChatMessage[]) => {
    const prev = orbitStore.getSession(session.id)
    const saved = orbitStore.saveSession(session, messages)
    await orbitClient.syncSessionUpdateUpstream(prev?.session, prev?.messages ?? [], saved, messages).catch(() => {})
    return orbitStore.getSession(session.id)?.session ?? saved
  })
  h('orbit:session:delete', (sessionId: string) => {
    orbitChatRuns.get(sessionId)?.abort()
    return orbitClient.deleteSessionUpstream(String(sessionId ?? ''))
  })
  h('orbit:session:branch', (sessionId: string, msgId: string, branchName?: string) => {
    const src = orbitStore.getSession(String(sessionId ?? ''))
    if (!src) return { ok: false, error: 'Source chat session not found' }
    const built = buildOrbitBranchSession(src.session, src.messages, String(msgId ?? ''), {
      branchName: typeof branchName === 'string' ? branchName : undefined,
      rand: randomUUID().slice(0, 4),
    })
    if (!built) return { ok: false, error: 'Branch message not found in timeline' }
    const saved = orbitStore.saveSession(built.session, built.messages)
    return { ok: true, session: saved, messages: built.messages }
  })
  h('orbit:account:status', () => orbitClient.getFreshAccountStatusWithProfile())
  h('orbit:accounts:list', () => orbitClient.listSavedAccounts())
  h('orbit:account:login', (opts?: { freshAccount?: boolean }) =>
    startOrbitBrowserLogin({ freshAccount: opts?.freshAccount ?? true }),
  )
  h('orbit:account:connect', async (raw: string) => {
    const cleanRaw = String(raw ?? '').trim()
    if (!cleanRaw) {
      return { ok: false, status: orbitClient.getAccountStatus(), accounts: orbitClient.listSavedAccounts(), error: 'Paste a JanitorAI session JSON or token first.' }
    }
    if (orbitAccountSwitchInFlight) {
      return { ok: false, status: orbitClient.getAccountStatus(), accounts: orbitClient.listSavedAccounts(), error: 'An account switch is already in progress.' }
    }
    orbitAccountSwitchInFlight = true
    try {
      abortAllOrbitChatRuns()
      emit('orbit:login:progress', { active: true, reset: true, label: 'Connecting JanitorAI session…', progress: 5 })
      const res = await orbitClient.connectAccount(cleanRaw, 'extracted-session', (step) => {
        emit('orbit:login:progress', { active: true, ...step })
      })
      if (res.ok) {
        emit('orbit:login:progress', { active: true, label: 'Opening Orbit…', progress: 100 })
      } else {
        emit('orbit:login:progress', { active: false, label: '', progress: 0 })
      }
      return { ...res, accounts: orbitClient.listSavedAccounts() }
    } catch (e) {
      emit('orbit:login:progress', { active: false, label: '', progress: 0 })
      return {
        ok: false,
        status: orbitClient.getAccountStatus(),
        accounts: orbitClient.listSavedAccounts(),
        error: e instanceof Error ? e.message : 'Failed to connect session.',
      }
    } finally {
      orbitAccountSwitchInFlight = false
    }
  })
  h('orbit:account:sync', () => orbitClient.syncAccount())
  h('orbit:account:switch', async (targetUserId: string) => {
    const cleanId = String(targetUserId ?? '').trim()
    if (!cleanId) return { ok: false, status: orbitClient.getAccountStatus(), accounts: orbitClient.listSavedAccounts(), error: 'Missing account id.' }
    if (orbitAccountSwitchInFlight) {
      return { ok: false, status: orbitClient.getAccountStatus(), accounts: orbitClient.listSavedAccounts(), error: 'Account switch already in progress.' }
    }
    orbitAccountSwitchInFlight = true
    try {
      abortAllOrbitChatRuns()
      emit('orbit:login:progress', { active: true, reset: true, label: 'Switching Orbit account…', progress: 5 })
      const res = await orbitClient.switchAccount(cleanId, (step) => {
        emit('orbit:login:progress', { active: true, ...step })
      })
      if (res.ok) {
        emit('orbit:login:progress', { active: true, label: 'Opening Orbit…', progress: 100 })
      } else {
        emit('orbit:login:progress', { active: false, label: '', progress: 0 })
      }
      return { ...res, accounts: orbitClient.listSavedAccounts() }
    } catch (e) {
      emit('orbit:login:progress', { active: false, label: '', progress: 0 })
      return {
        ok: false,
        status: orbitClient.getAccountStatus(),
        accounts: orbitClient.listSavedAccounts(),
        error: e instanceof Error ? e.message : 'Account switch failed.',
      }
    } finally {
      orbitAccountSwitchInFlight = false
    }
  })
  h('orbit:account:remove', async (targetUserId: string) => {
    if (orbitAccountSwitchInFlight) {
      return {
        ok: false,
        wasActive: false,
        status: orbitClient.getAccountStatus(),
        accounts: orbitClient.listSavedAccounts(),
        error: 'Wait for the current account switch to finish.',
      }
    }
    orbitAccountSwitchInFlight = true
    try {
      const cleanId = String(targetUserId ?? '').trim()
      const isRemovingActive = cleanId && cleanId === orbitClient.getActiveUserId()
      if (isRemovingActive) {
        abortAllOrbitChatRuns()
        await clearJanitorBrowserSession()
      }
      return orbitClient.removeSavedAccount(cleanId)
    } finally {
      orbitAccountSwitchInFlight = false
    }
  })
  h('orbit:account:disconnect', async () => {
    if (orbitAccountSwitchInFlight) {
      throw new Error('Wait for the current account switch to finish.')
    }
    orbitAccountSwitchInFlight = true
    try {
      abortAllOrbitChatRuns()
      await clearJanitorBrowserSession()
      return orbitClient.disconnectAccount()
    } finally {
      orbitAccountSwitchInFlight = false
    }
  })

  app.on('before-quit', () => {
    try {
      closeLoregateMediaServer()
      orbitStore.flushAllSync()
    } catch {}
  })

  runOrbitTurnRef = runOrbitTurn
  h('orbit:chat:send', async (sessionId: string, userText: string, modelOverride?: string, clientMsgId?: string, intent?: OrbitRpgIntentId | null, pickedChoice?: string | null) => {
    await orbitClient.waitForPendingSessionSync(sessionId)
    let data = orbitStore.getSession(sessionId)
    if (data?.session.upstreamChatId && (!data.session.messagesHydrated || data.messages.length === 0)) {
      data = (await orbitClient.hydrateSessionUpstream(sessionId).catch(() => null)) ?? data
    }
    if (!data) throw new Error('Orbit chat session not found')
    const { session, messages } = data
    const persona = orbitStore.listPersonas().items.find((p) => p.id === session.personaId) ?? orbitStore.getActivePersona()
    const clean = String(userText ?? '').trim()
    if (clean) {
      const localId = typeof clientMsgId === 'string' && clientMsgId.trim() ? clientMsgId.trim() : `msg_${Date.now().toString(36)}_u`
      const draftUserMsg: OrbitChatMessage = {
        id: localId,
        role: 'user',
        author: persona.name || 'User',
        avatar: persona.avatar,
        content: clean,
        ...(intent ? { intent } : {}),
        ...(typeof pickedChoice === 'string' && pickedChoice.trim() ? { pickedChoice: pickedChoice.trim() } : {}),
        timestamp: Date.now(),
      }
      const syncedUserMsg = await orbitClient.pushChatMessageUpstream(session, draftUserMsg).catch(() => draftUserMsg)
      orbitStore.saveSession(session, [...messages, syncedUserMsg])
      emit('orbit:chat', {
        sessionId,
        messageId: syncedUserMsg.id,
        clientMsgId: localId,
        kind: 'user_synced',
        message: syncedUserMsg,
      })
    }
    return runOrbitTurn(sessionId, modelOverride)
  })
  h('orbit:chat:regenerate', async (sessionId: string, modelOverride?: string) => {
    const data = orbitStore.getSession(sessionId)
    if (!data) throw new Error('Orbit chat session not found')
    const msgs = data.messages
    const last = msgs[msgs.length - 1]
    const targetId = msgs.length > 1 && last?.role === 'assistant' ? last.id : undefined
    return runOrbitTurn(sessionId, modelOverride, targetId)
  })
  h('orbit:script:arrive', async (sessionId: string) => {
    const data = orbitStore.getSession(sessionId)
    if (!data || data.messages.length !== 1 || data.messages[0].role !== 'assistant' || data.messages[0].scriptV2) {
      return null
    }
    const { session, messages } = data
    const botScripts = resolveBotScripts(session.botId, session.rpg?.attachedLorebookIds)
    if (!botScripts.length) return null
    const card = orbitStore.getCard(session.botId)
    const persona = orbitStore.listPersonas().items.find((p) => p.id === session.personaId) ?? orbitStore.getActivePersona()
    const exec = executeScriptsForTurn({
      scripts: botScripts,
      character: {
        name: card?.chatName || card?.name || session.botName,
        personality: card?.personality || '',
        scenario: card?.scenario || '',
        example_dialogs: card?.exampleDialogs || '',
      },
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      personaName: persona.name || 'User',
      mode: 'arrive',
      states: session.scriptStates ?? {},
      sceneRecord: session.scriptSceneRecord ?? {},
    })
    const v2Out = buildScriptV2Snapshot(exec.results, session.scriptSceneRecord ?? {}, '')
    if (!v2Out.snapshot) return null
    const nextMsgs = [{ ...messages[0], scriptV2: v2Out.snapshot }]
    const savedSess = orbitStore.saveSession(
      {
        ...session,
        scriptStates: { ...(session.scriptStates ?? {}), ...v2Out.nextStates },
        scriptSceneRecord: v2Out.nextRecord,
      },
      nextMsgs,
    )
    return { session: savedSess, messages: nextMsgs }
  })

  h('orbit:chat:stop', (sessionId: string) => {
    orbitChatRuns.get(sessionId)?.abort()
    return true
  })
  h('orbit:rpg:syncTurn', async (sessionId: string, msgId: string) => {
    const data = orbitStore.getSession(sessionId)
    const rpgConfig = data?.session.rpg
    if (!data || !rpgConfig?.enabled) return { ok: false, error: 'RPG mode is not active on this chat' }
    const { session, messages } = data
    const idx = messages.findIndex((m) => m.id === msgId)
    if (idx < 0) return { ok: false, error: 'Message not found' }
    const targetMsg = messages[idx]
    const charName = session.botName || 'Character'
    const personaName = session.personaName || 'User'
    const prevState = resolveHeadRpgState(messages.slice(0, idx), session.rpgState) ?? createInitialRpgState(charName, personaName, rpgConfig)
    const built = buildRpgTurnExtractionPrompt(targetMsg.content, rpgConfig, prevState, charName, personaName)
    const targetModel = (session.settings.model || '').trim() || 'default'
    let raw = ''
    const ac = new AbortController()
    try {
      await gateway.complete({
        model: targetModel,
        system: built.system,
        turns: [{ role: 'user', content: built.user }],
        signal: ac.signal,
        onDelta: (d, kind = 'content') => {
          if (kind !== 'reasoning') raw += d
        },
      })
      const stripped = stripStreamingRpgTags(raw, true)
      const patchObj = parseRpgDirectorJson(stripped.completedRpgRaw || raw)
      if (!patchObj) return { ok: false, error: 'No state changes detected in this turn' }
      const applied = applyRpgDirectorPatch(prevState, patchObj, rpgConfig, idx + 1, charName, personaName)
      const activeSwipeIdx = Array.isArray(targetMsg.swipes) && targetMsg.swipes.length > 0
        ? Math.max(0, Math.min(targetMsg.swipes.length - 1, targetMsg.swipeIdx ?? targetMsg.swipes.length - 1))
        : -1
      const updatedMsg: OrbitChatMessage = {
        ...targetMsg,
        rpgSnapshot: applied.nextState,
        ...(applied.deltaLabels.length > 0 ? { rpgDelta: applied.deltaLabels } : {}),
        ...(applied.pendingCheck ? { rpgCheck: applied.pendingCheck } : {}),
        ...(activeSwipeIdx >= 0 && targetMsg.swipes
          ? {
              swipes: targetMsg.swipes.map((sw, sIdx) =>
                sIdx === activeSwipeIdx
                  ? {
                      ...sw,
                      rpgSnapshot: applied.nextState,
                      ...(applied.deltaLabels.length > 0 ? { rpgDelta: applied.deltaLabels } : {}),
                      ...(applied.pendingCheck ? { rpgCheck: applied.pendingCheck } : {}),
                    }
                  : sw,
              ),
            }
          : {}),
      }
      const nextMsgs = messages.map((m, i) => (i === idx ? updatedMsg : m))
      const nextSess: OrbitChatSession = {
        ...session,
        localOnly: true,
        rpgState: idx === messages.length - 1 ? applied.nextState : (resolveHeadRpgState(nextMsgs, applied.nextState) ?? applied.nextState),
        updatedAt: Date.now(),
      }
      const saved = orbitStore.saveSession(nextSess, nextMsgs)
      return { ok: true, session: saved, message: updatedMsg, deltas: applied.deltaLabels }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'RPG sync failed' }
    }
  })
  h('orbit:rpg:import', (payload: { session?: OrbitChatSession; messages?: OrbitChatMessage[]; card?: OrbitCard | null }) => {
    if (!payload?.session || !Array.isArray(payload.messages)) {
      return { ok: false, error: 'Invalid RPG campaign JSON file' }
    }
    if (payload.card?.id) {
      try { orbitStore.saveCard(payload.card) } catch {}
    }
    const importedId = `rpg_${payload.session.botId || 'local'}_${Date.now().toString(36)}`
    const nextSess: OrbitChatSession = {
      ...payload.session,
      id: importedId,
      upstreamChatId: undefined,
      localOnly: true,
      updatedAt: Date.now(),
      createdAt: payload.session.createdAt || Date.now(),
      messageCount: payload.messages.length,
    }
    const saved = orbitStore.saveSession(nextSess, payload.messages)
    return { ok: true, session: saved }
  })
  h('orbit:vn:saveAsset', (payload: { dataUrl?: string; filename?: string }) => {
    const raw = String(payload?.dataUrl || '').trim()
    const match = raw.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i)
    if (!match) return { ok: false, error: 'Unsupported image payload' }
    const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()
    const buf = Buffer.from(match[2], 'base64')
    const dir = join(orbitStore.rootDir, 'bio_assets')
    mkdirSync(dir, { recursive: true })
    const safeStem = String(payload?.filename || 'asset')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-z0-9_-]+/gi, '_')
      .slice(0, 36)
    const file = `vn_${safeStem}_${Date.now().toString(36)}_${randomUUID().slice(0, 4)}.${ext}`
    writeFileSync(join(dir, file), buf)
    return { ok: true, url: `bio-asset://local/${encodeURIComponent(file)}` }
  })

  // ---- Local Anime Cutout (rembg ISNet-Anime ONNX) ----
  const ISNET_ANIME_URL = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx'
  const ISNET_ANIME_FILE = 'isnet-anime.onnx'
  const cutoutModelPath = () => join(orbitStore.rootDir, 'models', ISNET_ANIME_FILE)
  const cutoutCacheFileFor = (srcUrl: string) => {
    const hash = createHash('sha256').update(`isnet-anime:v2:${srcUrl.trim()}`).digest('hex').slice(0, 20)
    return `vn_cut_${hash}.webp`
  }
  let cutoutDownloadPromise: Promise<{ ok: boolean; modelUrl?: string; error?: string }> | null = null
  let cutoutDownloadPct = 0

  h('orbit:vn:cutout:modelStatus', () => {
    const p = cutoutModelPath()
    const ready = existsSync(p) && statSync(p).size > 50 * 1024 * 1024
    return {
      ready,
      downloading: Boolean(cutoutDownloadPromise),
      progress: ready ? 100 : cutoutDownloadPct,
      modelUrl: `bio-asset://model/${ISNET_ANIME_FILE}`,
      sizeBytes: ready ? statSync(p).size : 0,
    }
  })

  h('orbit:vn:cutout:ensureModel', async () => {
    const p = cutoutModelPath()
    if (existsSync(p) && statSync(p).size > 50 * 1024 * 1024) {
      return { ok: true, modelUrl: `bio-asset://model/${ISNET_ANIME_FILE}` }
    }
    if (cutoutDownloadPromise) return cutoutDownloadPromise
    cutoutDownloadPct = 0
    cutoutDownloadPromise = (async () => {
      const modelsDir = join(orbitStore.rootDir, 'models')
      mkdirSync(modelsDir, { recursive: true })
      const partPath = `${p}.part`
      try {
        const res = await net.fetch(ISNET_ANIME_URL, { redirect: 'follow' })
        if (!res.ok || !res.body) {
          throw new Error(`Model download failed (HTTP ${res.status})`)
        }
        const totalBytes = Number(res.headers.get('content-length') || 0) || 176_000_000
        let downloadedBytes = 0
        let lastEmitMs = 0
        const ws = createWriteStream(partPath)
        const reader = res.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value && value.byteLength > 0) {
            ws.write(Buffer.from(value))
            downloadedBytes += value.byteLength
            const now = Date.now()
            const pct = Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
            cutoutDownloadPct = pct
            if (now - lastEmitMs >= 160) {
              lastEmitMs = now
              emit('orbit:vn:cutout-progress', { progress: pct, downloadedBytes, totalBytes })
            }
          }
        }
        await new Promise<void>((resolveWrite, rejectWrite) => {
          ws.on('finish', () => resolveWrite())
          ws.on('error', rejectWrite)
          ws.end()
        })
        if (!existsSync(partPath) || statSync(partPath).size < 50 * 1024 * 1024) {
          try { unlinkSync(partPath) } catch {}
          throw new Error('Downloaded model file was incomplete')
        }
        renameSync(partPath, p)
        cutoutDownloadPct = 100
        emit('orbit:vn:cutout-progress', { progress: 100, downloadedBytes: statSync(p).size, totalBytes: statSync(p).size })
        return { ok: true, modelUrl: `bio-asset://model/${ISNET_ANIME_FILE}` }
      } catch (err) {
        try { if (existsSync(partPath)) unlinkSync(partPath) } catch {}
        return { ok: false, error: err instanceof Error ? err.message : 'Model download failed' }
      } finally {
        cutoutDownloadPromise = null
      }
    })()
    return cutoutDownloadPromise
  })

  h('orbit:vn:cutout:checkCache', (srcUrl: string) => {
    const clean = String(srcUrl || '').trim()
    if (!clean) return { hit: false }
    if (clean.includes('vn_cut_')) return { hit: true, url: clean }
    const file = cutoutCacheFileFor(clean)
    const full = join(orbitStore.rootDir, 'bio_assets', file)
    if (existsSync(full) && statSync(full).size > 256) {
      return { hit: true, url: `bio-asset://local/${encodeURIComponent(file)}` }
    }
    return { hit: false }
  })

  h('orbit:vn:cutout:fetchImage', async (srcUrl: string) => {
    const clean = String(srcUrl || '').trim()
    if (!clean) return { ok: false, error: 'Empty URL' }
    try {
      if (clean.startsWith('data:image/')) return { ok: true, dataUrl: clean }
      if (clean.startsWith('bio-asset://')) {
        const parsed = new URL(clean)
        const safeFile = basename(decodeURIComponent(parsed.pathname))
        const full = join(orbitStore.rootDir, 'bio_assets', safeFile)
        if (!existsSync(full)) return { ok: false, error: 'Local asset not found' }
        const ext = extname(safeFile).toLowerCase()
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg'
        return { ok: true, dataUrl: `data:${mime};base64,${readFileSync(full).toString('base64')}` }
      }
      if (!/^https?:\/\//i.test(clean)) return { ok: false, error: 'Unsupported URL scheme' }
      const res = await net.fetch(clean, { redirect: 'follow' })
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
      const ct = (res.headers.get('content-type') || 'image/webp').split(';')[0].trim()
      const buf = Buffer.from(await res.arrayBuffer())
      return { ok: true, dataUrl: `data:${ct};base64,${buf.toString('base64')}` }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to fetch image' }
    }
  })

  h('orbit:vn:cutout:saveCache', (payload: { srcUrl?: string; dataUrl?: string }) => {
    const cleanSrc = String(payload?.srcUrl || '').trim()
    const raw = String(payload?.dataUrl || '').trim()
    const match = raw.match(/^data:image\/(png|webp);base64,(.+)$/i)
    if (!cleanSrc || !match) return { ok: false, error: 'Invalid cutout image' }
    const dir = join(orbitStore.rootDir, 'bio_assets')
    mkdirSync(dir, { recursive: true })
    const file = cutoutCacheFileFor(cleanSrc)
    writeFileSync(join(dir, file), Buffer.from(match[2], 'base64'))
    return { ok: true, url: `bio-asset://local/${encodeURIComponent(file)}` }
  })
  h('orbit:vn:inspectPrompt', async (sessionId: string) => {
    const data = orbitStore.getSession(sessionId)
    if (!data) return { ok: false, error: 'Session not found' }
    const { session, messages } = data
    const card = orbitStore.getCard(session.botId)
    if (!card) return { ok: false, error: 'Card not cached locally' }
    const persona = orbitStore.listPersonas().items.find((p) => p.id === session.personaId) ?? orbitStore.getActivePersona()
    const botScripts = resolveBotScripts(session.botId, session.rpg?.attachedLorebookIds)
    let effectiveCard = card
    if (botScripts.length > 0) {
      const exec = executeScriptsForTurn({
        scripts: botScripts,
        character: {
          name: card.chatName || card.name,
          personality: card.personality || '',
          scenario: card.scenario || '',
          example_dialogs: card.exampleDialogs || '',
        },
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        personaName: persona.name || 'User',
      })
      effectiveCard = {
        ...card,
        personality: exec.character.personality,
        scenario: exec.character.scenario,
        exampleDialogs: exec.character.example_dialogs,
      }
    }
    const { system: baseSystem, turns } = buildOrbitChatTurns(effectiveCard, persona, messages, session.settings)
    const charName = effectiveCard.chatName || effectiveCard.name || session.botName || 'Character'
    const personaName = persona.name || session.personaName || 'User'
    const isRpg = Boolean(session.rpg?.enabled)
    const baseState = isRpg
      ? (resolveHeadRpgState(messages, session.rpgState) ?? createInitialRpgState(charName, personaName, session.rpg!))
      : null
    const recentAssistant = messages.filter((m) => m.role === 'assistant').slice(-3).map((m) => m.content)
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')
    const rpgPrompt = isRpg
      ? buildRpgSystemPrompt(session.rpg, baseState, charName, personaName, {
          recentAssistantTexts: recentAssistant,
          lastUserText: lastUser?.content,
          activeIntentCue: formatIntentCue(lastUser?.intent),
        })
      : ''
    const historyChars = turns.reduce((acc, t) => acc + t.content.length, 0)
    const estTok = (s: string) => Math.ceil(s.length / 4)
    return {
      ok: true,
      baseSystem,
      rpgPrompt,
      scriptsCount: botScripts.length,
      turnsCount: turns.length,
      tokens: {
        base: estTok(baseSystem),
        rpg: estTok(rpgPrompt),
        history: Math.ceil(historyChars / 4),
        total: estTok(baseSystem) + estTok(rpgPrompt) + Math.ceil(historyChars / 4),
      },
    }
  })
  h('orbit:chat:summarize', async (sessionId: string, modelOverride?: string, presetOverride?: 'fast' | 'balanced' | 'best') => {
    const t0 = Date.now()
    let data = orbitStore.getSession(sessionId)
    let hydrateMs = 0
    if (data?.session.upstreamChatId && (!data.session.messagesHydrated || data.messages.length === 0)) {
      const th = Date.now()
      data = (await orbitClient.hydrateSessionUpstream(sessionId).catch(() => null)) ?? data
      hydrateMs = Date.now() - th
    }
    if (!data) return { ok: false, error: 'Orbit chat session not found' }
    const { session, messages } = data
    if (!messages.length) return { ok: false, error: 'No messages to summarize yet' }

    // Cache-only lookup — never stall summary generation with a live JanitorAI fetch.
    const cachedCard = orbitStore.getCard(session.botId)
    const charName = cachedCard?.chatName || cachedCard?.name || session.botName || 'Character'
    const personas = orbitStore.listPersonas()
    const persona = personas.items.find((p) => p.id === session.personaId) ?? orbitStore.getActivePersona()

    const built = buildOrbitSummaryTurns(
      charName,
      persona,
      messages,
      session.settings.memorySummary,
      session.settings.lastSummarizedMsgId,
      session.settings.lastSummarizedHash,
    )
    if (built.upToDate) {
      const timing = {
        hydrateMs,
        ttftMs: 0,
        llmMs: 0,
        totalMs: Date.now() - t0,
        msgCount: 0,
        remainingCount: 0,
        inputChars: 0,
        incremental: true,
        modelUsed: 'cached',
      }
      return {
        ok: true,
        summary: session.settings.memorySummary,
        lastMsgId: built.lastMsgId,
        lastMsgHash: built.lastMsgHash,
        remainingCount: 0,
        upToDate: true,
        timing,
      }
    }

    // Resolve summary model preset (default: Kimi K3 Low, balanced: Kimi K3 High, best: Kimi K3 Max).
    const requestedModel = (modelOverride || session.settings.model || '').trim() || 'default'
    const preset: 'fast' | 'balanced' | 'best' =
      presetOverride === 'balanced' || presetOverride === 'best' || presetOverride === 'fast'
        ? presetOverride
        : session.settings.summaryPreset === 'balanced' || session.settings.summaryPreset === 'best'
          ? session.settings.summaryPreset
          : 'fast'
    const desiredEffortByPreset: Record<'fast' | 'balanced' | 'best', EffortKey[]> = {
      fast: ['low', 'extra-low', 'minimal', 'none', 'medium', 'high'],
      balanced: ['high', 'medium', 'xhigh', 'low', 'max'],
      best: ['max', 'ultra', 'xhigh', 'high', 'medium'],
    }
    let targetModel = requestedModel
    try {
      const connected = await gateway.listConnectedModels()
      const ids = Array.isArray(connected) ? connected.map((m) => m.id).filter(Boolean) : []
      if (ids.length > 0) {
        const k3Ids = ids.filter((id) => formatBaseModelName(id).toLowerCase() === 'kimi k3' || /(?:^|-)k3(?:$|-)/i.test(id))
        const pool = k3Ids.length > 0 ? k3Ids : ids
        const st = getAgentThinkingState(pool[0], undefined, pool)
        const order = desiredEffortByPreset[preset]
        if (st.family && st.family.options.length > 0) {
          const picked = order.find((eff) => st.family!.options.some((o) => o.effort === eff))
          targetModel = picked
            ? st.family.options.find((o) => o.effort === picked)!.modelId
            : st.family.options[0].modelId
        } else if (k3Ids.length > 0) {
          targetModel = k3Ids[0]
        }
      }
    } catch {}

    const ac = new AbortController()
    let accumulated = ''
    let ttftMs = 0
    let lastEmit = 0
    const tLlm = Date.now()
    const stripFences = (raw: string) =>
      raw
        .trim()
        .replace(/^```(?:markdown|md|text)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim()

    try {
      await gateway.complete({
        model: targetModel,
        system: built.system,
        turns: built.turns,
        signal: ac.signal,
        onDelta: (delta, kind = 'content') => {
          if (kind === 'reasoning') return
          if (!ttftMs) ttftMs = Date.now() - tLlm
          accumulated += delta
          const now = Date.now()
          if (now - lastEmit >= 24) {
            lastEmit = now
            emit('orbit:chat:summary', { sessionId, kind: 'delta', content: stripFences(accumulated) })
          }
        },
      })
      const llmMs = Date.now() - tLlm
      const summary = stripFences(accumulated)
      if (!summary) {
        emit('orbit:chat:summary', { sessionId, kind: 'error' })
        return { ok: false, error: 'Model returned an empty summary' }
      }
      const timing = {
        hydrateMs,
        ttftMs,
        llmMs,
        totalMs: Date.now() - t0,
        msgCount: built.msgCount,
        remainingCount: built.remainingCount,
        inputChars: built.inputChars,
        incremental: built.incremental,
        invalidated: built.invalidated,
        modelUsed: targetModel,
      }
      emit('orbit:chat:summary', { sessionId, kind: 'done', content: summary, timing })
      return {
        ok: true,
        summary,
        lastMsgId: built.lastMsgId,
        lastMsgHash: built.lastMsgHash,
        remainingCount: built.remainingCount,
        timing,
      }
    } catch (err) {
      emit('orbit:chat:summary', { sessionId, kind: 'error' })
      return { ok: false, error: err instanceof Error ? err.message : 'Auto summary failed' }
    }
  })
}

app.whenReady().then(async () => {
  catchErrors()
  try { mkdirSync(workspace(), { recursive: true }) } catch {}
  store = new Store(join(app.getPath('userData'), 'data'), cipher)
  await store.initKeys()
  cookies = new CookieVault(store.dir, cipher)
  await cookies.init()
  setKimiVault(cookies)

  const cleanChromeUa = session.defaultSession
    .getUserAgent()
    .replace(/\s*Sunless\/\S+/gi, '')
    .replace(/\s*Singularity\/\S+/gi, '')
    .replace(/\s*Electron\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleanChromeUa) session.defaultSession.setUserAgent(cleanChromeUa)

  orbitStore = new OrbitStore(store.dir)
  discordPresence = new DiscordPresence({
    onJoinInvite: (code) => handleJoinDeepLink(code),
    onStatus: (connected) => collabManager?.setDiscordConnected(connected),
  })
  const getCollabProfile = () => {
    const customName = store.settings.profile?.name?.trim()
    const customAvatar = store.settings.profile?.avatar?.trim() || ''
    const acc = orbitStore.getActivePersona()
    return {
      name: customName || acc?.name?.trim() || 'Friend',
      avatar: customAvatar || (acc?.avatar?.startsWith('http') ? acc.avatar : ''),
    }
  }
  collabManager = new CollabManager(store.dir, {
    getRelayUrl: () => store.settings.collabRelayUrl || DEFAULT_COLLAB_RELAY_URL,
    getProfile: getCollabProfile,
    getCharacterDraft: (targetId) => {
      const editSess = orbitStore.getEditCharacterSession()
      if (editSess && (targetId === editSess.botId || targetId === 'edit-session')) return editSess.draft
      return orbitStore.getCharacterDraft()
    },
    applyCharacterDraft: (targetId, draft) => {
      const editSess = orbitStore.getEditCharacterSession()
      if (editSess && (targetId === editSess.botId || targetId === 'edit-session')) {
        const nextSess = orbitStore.saveEditCharacterSession({ ...editSess, draft, updatedAt: Date.now() })
        emit('orbit:edit-draft', nextSess.draft)
        emit('orbit:edit-session', nextSess)
        return
      }
      const saved = orbitStore.saveCharacterDraft(draft)
      emit('orbit:draft', saved)
    },
    getScriptPayload: (targetId) => {
      const sc = liveScriptDrafts.get(targetId) ?? orbitStore.getScript(targetId)
      if (!sc) return null
      return {
        id: sc.id,
        name: sc.name,
        kind: sc.kind,
        description: sc.description,
        color: sc.color,
        depth: sc.depth,
        entries: sc.entries,
        code: sc.code,
        updatedAt: sc.updatedAt,
      }
    },
    applyScriptPayload: (targetId, incoming) => {
      const existing = liveScriptDrafts.get(targetId) ?? orbitStore.getScript(targetId)
      const nowIso = incoming.updatedAt || new Date().toISOString()
      const merged: OrbitScript = existing
        ? {
            ...existing,
            name: incoming.name,
            description: incoming.description,
            color: incoming.color,
            depth: incoming.depth,
            entries: incoming.entries ?? existing.entries,
            code: incoming.code ?? existing.code,
            updatedAt: nowIso,
          }
        : {
            id: incoming.id || targetId,
            name: incoming.name || 'Shared lorebook',
            kind: incoming.kind,
            description: incoming.description || '',
            color: incoming.color,
            depth: incoming.depth,
            isPublic: false,
            messageCount: 0,
            characterCount: 0,
            attachedCharacters: [],
            entries: incoming.entries,
            code: incoming.code,
            createdAt: nowIso,
            updatedAt: nowIso,
            syncedAt: Date.now(),
          }
      liveScriptDrafts.set(merged.id, merged)
      orbitStore.saveScript(merged)
      emit('orbit:scripts', orbitStore.listScripts())
    },
    getWatchState: () => latestWatchCollab,
    applyWatchState: (_targetId, watch) => {
      latestWatchCollab = watch
      emit('orbit:watch-sync', watch)
    },
    onState: (s) => emit('collab', s),
    onRemoteJoinedTarget: (info) => emit('collab:open', info),
    onRoomEvent: (evt) => emit('collab:event', evt),
    onChatEvent: (evt) => emit('collab:chat', evt),
    discord: discordPresence,
  })
  discordPresence.configure({
    enabled: store.settings.discordActivity !== false,
    clientId: store.settings.discordAppId || DEFAULT_DISCORD_APP_ID,
  })

  // Packaged Windows/macOS builds load from file:// (Origin: null). Strip file:// / null Origin &
  // Referer on outbound media requests and relax CORP/PNA headers so bot avatars, bot bio images,
  // Loregate anime posters, and local 127.0.0.1 HLS/MP4 streams load identically to dev mode.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
    const headers = { ...details.requestHeaders }
    const origin = headers.Origin || headers.origin || ''
    const referer = headers.Referer || headers.referer || ''
    if (!origin || origin === 'null' || origin.startsWith('file://')) {
      delete headers.Origin
      delete headers.origin
    }
    if (referer.startsWith('file://')) {
      delete headers.Referer
      delete headers.referer
    }
    if (cleanChromeUa) {
      delete headers['user-agent']
      headers['User-Agent'] = cleanChromeUa
    }
    const urlLower = details.url.toLowerCase()
    if (urlLower.includes('ella.janitorai.com/')) {
      delete headers.referer
      headers.Referer = 'https://janitorai.com/'
    } else if (
      urlLower.includes('hianime.') ||
      urlLower.includes('noitatnemucod.net') ||
      urlLower.includes('flawlessfiles.com') ||
      urlLower.includes('gogocdn.') ||
      urlLower.includes('megacloud.')
    ) {
      delete headers.referer
      headers.Referer = 'https://hianime.fm/'
    }
    cb({ requestHeaders: headers })
  })

  session.defaultSession.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
    const resHeaders = { ...(details.responseHeaders ?? {}) }
    if (details.url.startsWith('http://127.0.0.1:') || details.url.startsWith('http://localhost:')) {
      resHeaders['Access-Control-Allow-Origin'] = ['*']
      resHeaders['Access-Control-Allow-Private-Network'] = ['true']
      resHeaders['Cross-Origin-Resource-Policy'] = ['cross-origin']
    } else if (details.resourceType === 'image' || details.resourceType === 'media') {
      delete resHeaders['cross-origin-resource-policy']
      delete resHeaders['Cross-Origin-Resource-Policy']
      resHeaders['Cross-Origin-Resource-Policy'] = ['cross-origin']
    }
    cb({ responseHeaders: resHeaders })
  })

  protocol.handle('bio-asset', (req) => {
    try {
      const parsed = new URL(req.url)
      const safeFile = basename(decodeURIComponent(parsed.pathname))
      let fullPath = ''
      if (parsed.hostname === 'ort' || parsed.hostname === 'three') {
        const sub = parsed.hostname
        const candidates = [
          join(app.getAppPath(), 'out', 'renderer', sub, safeFile),
          join(app.getAppPath(), 'public', sub, safeFile),
          join(__dirname, 'renderer', sub, safeFile),
          join(process.cwd(), 'public', sub, safeFile),
        ]
        fullPath = candidates.find((p) => existsSync(p)) || ''
      } else {
        const folder = parsed.hostname === 'model' ? 'models' : 'bio_assets'
        fullPath = join(orbitStore.rootDir, folder, safeFile)
      }
      if (!safeFile || !fullPath || !existsSync(fullPath)) {
        return new Response('Not found', { status: 404 })
      }
      const ext = extname(safeFile).toLowerCase()
      const mime =
        ext === '.svg' ? 'image/svg+xml'
          : ext === '.png' ? 'image/png'
            : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
              : ext === '.webp' ? 'image/webp'
                : ext === '.gif' ? 'image/gif'
                  : ext === '.wasm' ? 'application/wasm'
                    : ext === '.mjs' || ext === '.js' ? 'text/javascript; charset=utf-8'
                      : 'application/octet-stream'
      return new Response(readFileSync(fullPath), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      })
    } catch {
      return new Response('Bad request', { status: 400 })
    }
  })
  orbitClient = new OrbitClient({
    store: orbitStore,
    readAuthRaw: () => store.keys()['orbit:janitor-session'] ?? '',
    writeAuthRaw: (raw) => store.setKey('orbit:janitor-session', raw),
    readAccountPoolRaw: () => store.keys()['orbit:janitor-accounts'] ?? '',
    writeAccountPoolRaw: (raw) => store.setKey('orbit:janitor-accounts', raw),
    fetchFn: (url, init) => net.fetch(url, init),
    toPng: async (buf) => {
      try {
        const img = nativeImage.createFromBuffer(buf)
        if (!img.isEmpty()) return img.toPNG()
      } catch {}
      // Electron's nativeImage does not decode WebP/AVIF buffers; decode via Chromium canvas when needed.
      const mime =
        buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP'
          ? 'image/webp'
          : buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
            ? 'image/jpeg'
            : buf.subarray(0, 4).toString('ascii') === 'GIF8'
              ? 'image/gif'
              : 'image/webp'
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`
      const script = `(async () => {
        const img = new Image();
        img.src = ${JSON.stringify(dataUrl)};
        await img.decode();
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return '';
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) return '';
        ctx.drawImage(img, 0, 0);
        const url = c.toDataURL('image/png');
        return url.slice(url.indexOf(',') + 1);
      })()`
      const targetWin = win && !win.isDestroyed() ? win : null
      let tempWin: BrowserWindow | null = null
      try {
        const host = targetWin ?? (tempWin = new BrowserWindow({ show: false, width: 1, height: 1 }))
        if (tempWin) await tempWin.loadURL('about:blank')
        const b64 = (await host.webContents.executeJavaScript(script, false)) as string
        return b64 ? Buffer.from(b64, 'base64') : null
      } catch {
        return null
      } finally {
        if (tempWin && !tempWin.isDestroyed()) tempWin.destroy()
      }
    },
  })
  hands = new Hands()
  await hands.start(47621).catch(() => {})
  const buildCreatorWorkerTools = (getWorkspace: () => string) =>
    creatorWorkerTools({
      get workspace() {
        return getWorkspace()
      },
      getDraft: () => {
        const editSess = orbitStore.getEditCharacterSession()
        return editSess ? editSess.draft : orbitStore.getCharacterDraft()
      },
      saveDraft: (d) => {
        const editSess = orbitStore.getEditCharacterSession()
        if (editSess) {
          const nextSess = orbitStore.saveEditCharacterSession({ ...editSess, draft: { ...d, updatedAt: Date.now() } })
          return nextSess.draft
        }
        return orbitStore.saveCharacterDraft(d)
      },
      clearDraft: () => orbitStore.clearCharacterDraft(),
      listMyCards: (q) => orbitStore.listMyCards(q),
      listOfficialTags: () => orbitClient.listOfficialTags(),
      suggestCustomTags: (prefix) => orbitClient.suggestCustomTags(prefix),
      uploadBotImage: (p) => orbitClient.uploadBotImage(p),
      parseCharacterPngBase64: (b64) => orbitClient.parseCharacterPngBase64(b64),
      createCharacterUpstream: (input) => createOrbitCharacterWithTurnstile(input),
      emitDraft: (d) => {
        if (orbitStore.getEditCharacterSession()) emit('orbit:edit-draft', d)
        else emit('orbit:draft', d)
      },
      emitSection: (s) => emit('orbit:create-section', s),
      emitTab: (t) => emit('orbit:creator-tab', t),
      getEditSession: () => orbitStore.getEditCharacterSession(),
      openBotForEdit: async (botId: string) => {
        const res = await orbitClient.fetchCharacterForEditUpstream(botId)
        if (!res.ok || !res.draft || !res.botId) {
          return { ok: false, error: res.error || 'Failed to load bot from JanitorAI.' }
        }
        const sess = orbitStore.saveEditCharacterSession({
          botId: res.botId,
          botName: res.botName || res.draft.name || 'Character',
          isPublic: Boolean(res.isPublic),
          draft: res.draft,
          initialScriptIds: (res.attachedScripts ?? []).map((s) => s.id),
          updatedAt: Date.now(),
        })
        return { ok: true, session: sess }
      },
      saveBotUpdateUpstream: (botId, input, notifyFollowers) =>
        updateOrbitCharacterWithTurnstile(botId, input, Boolean(notifyFollowers)),
      emitEditSession: (sess) => emit('orbit:edit-session', sess),
      emitBotUpdated: (payload) => emit('orbit:bot-updated', payload),
      fetchBotReviews: (botId, page, size, sortBy) => orbitClient.fetchBotReviews(botId, page, size, sortBy),
      fetchReviewReplies: (reviewId) => orbitClient.fetchReviewReplies(reviewId),
      scripts: {
        getActiveScriptId: () => activeEditorScriptId,
        listScripts: () => {
          const cached = orbitClient.getCachedScripts()
          return cached.map((s) => liveScriptDrafts.get(s.id) ?? s)
        },
        getScript: (id) => {
          const clean = String(id || '').trim()
          return liveScriptDrafts.get(clean) ?? orbitStore.getScript(clean)
        },
        hydrateScript: async (id) => {
          const res = await orbitClient.fetchScriptDetail(id)
          if (res.ok && res.script) {
            emit('orbit:scripts', orbitClient.getCachedScripts())
            return liveScriptDrafts.get(res.script.id) ?? res.script
          }
          return liveScriptDrafts.get(id) ?? orbitStore.getScript(id)
        },
        saveLocalScript: (sc) => {
          const saved = orbitStore.saveScript(sc)
          liveScriptDrafts.set(saved.id, saved)
          emit('orbit:scripts', orbitClient.getCachedScripts())
          return saved
        },
        createScriptUpstream: async (input) => {
          const res = await orbitClient.createScript(input)
          if (res.ok && res.script) {
            activeEditorScriptId = res.script.id
            liveScriptDrafts.set(res.script.id, res.script)
            emit('orbit:scripts', orbitClient.getCachedScripts())
          }
          return res
        },
        updateScriptUpstream: async (id, patch) => {
          const res = await orbitClient.updateScript(id, patch)
          if (res.ok && res.script) {
            liveScriptDrafts.delete(res.script.id)
            emit('orbit:scripts', orbitClient.getCachedScripts())
          }
          return res
        },
        setScriptCharactersUpstream: async (id, characterIds) => {
          const res = await orbitClient.setScriptCharacters(id, characterIds)
          if (res.ok && res.script) {
            const prevDraft = liveScriptDrafts.get(res.script.id)
            if (prevDraft) {
              liveScriptDrafts.set(res.script.id, {
                ...prevDraft,
                attachedCharacters: res.script.attachedCharacters,
                characterCount: res.script.characterCount,
              })
            }
            emit('orbit:scripts', orbitClient.getCachedScripts())
          }
          return res
        },
        deleteScriptUpstream: async (id) => {
          const res = await orbitClient.deleteScript(id)
          if (res.ok) {
            liveScriptDrafts.delete(id)
            if (activeEditorScriptId === id) activeEditorScriptId = null
            emit('orbit:scripts', orbitClient.getCachedScripts())
          }
          return res
        },
        getBotCard: async (botId) => {
          const cached = orbitStore.getCard(botId)
          if (cached && (cached.personality || cached.scenario || cached.firstMessage)) {
            return cached
          }
          return (await orbitClient.fetchBotDetails(botId).catch(() => null)) ?? cached
        },
        listPersonas: () => orbitStore.listPersonas().items,
        runScriptDebug: (input) => runScriptDebugTurn(input),
        runLiveTestChatTurn: async ({ botId, sessionId, personaId, message, model }) => {
          const bot =
            (await orbitClient.fetchBotDetails(botId).catch(() => null)) ??
            orbitStore.getCard(botId)
          if (!bot) return { ok: false, error: `Character ${botId} not found.` }
          const personas = orbitStore.listPersonas().items
          const persona =
            (personaId ? personas.find((p) => p.id === personaId) : undefined) ??
            orbitStore.getActivePersona()

          let sid = sessionId || ''
          if (!sid) {
            const now = Date.now()
            const opening =
              bot.greetings?.[0]?.text ||
              bot.firstMessage ||
              `*${bot.chatName || bot.name} greets ${persona.name || 'User'}.*`
            const newSession: OrbitChatSession = {
              id: `local_${now}_${Math.random().toString(36).slice(2, 7)}`,
              botId: bot.id,
              botName: bot.chatName || bot.name,
              botAvatar: bot.avatar || '',
              botDescription: bot.description || '',
              creatorId: bot.creatorId,
              creatorName: bot.creatorName,
              greetingIdx: 0,
              summary: '[Worker Test]',
              personaId: persona.id,
              personaName: persona.name || 'User',
              personaAvatar: persona.avatar || '',
              createdAt: now,
              updatedAt: now,
              messageCount: 1,
              messagesHydrated: true,
              settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...(model ? { model } : {}) },
            }
            const firstMsg: OrbitChatMessage = {
              id: `msg_${now}`,
              role: 'assistant',
              author: newSession.botName,
              content: opening,
              timestamp: now,
            }
            const created = await orbitClient.createChatUpstream(newSession, [firstMsg])
            sid = created.id
          }

          const existing = orbitStore.getSession(sid)
          if (!existing) return { ok: false, error: `Test session ${sid} could not be loaded.` }
          const draftUserMsg: OrbitChatMessage = {
            id: `msg_${Date.now().toString(36)}_u`,
            role: 'user',
            author: persona.name || 'User',
            avatar: persona.avatar,
            content: message,
            timestamp: Date.now(),
          }
          const syncedUserMsg = await orbitClient
            .pushChatMessageUpstream(existing.session, draftUserMsg)
            .catch(() => draftUserMsg)
          const nextMsgs = [...existing.messages, syncedUserMsg]
          orbitStore.saveSession(existing.session, nextMsgs)

          if (!runOrbitTurnRef) {
            return { ok: false, error: 'Orbit chat runner is not ready yet.' }
          }
          // runOrbitTurn executes attached scripts/lorebooks in priority order and injects them into the prompt
          await runOrbitTurnRef(sid, model)
          const debugResults = lastScriptDebugBySession.get(sid) ?? []
          const after = orbitStore.getSession(sid)
          const lastBotMsg = after?.messages
            .slice()
            .reverse()
            .find((m) => m.role === 'assistant')
          return {
            ok: true,
            sessionId: sid,
            reply: lastBotMsg?.content || '',
            debugResults,
          }
        },
        emitScriptLive: (script, opts) =>
          emit('orbit:script-live', { script, dirty: opts?.dirty, snapshotReason: opts?.snapshotReason }),
        emitScriptOpen: (scriptId, section) =>
          emit('orbit:script-open', { scriptId, section }),
        emitScriptDebugResults: (results) =>
          emit('orbit:script-debug-results', results),
      },
      loregate: {
        getWatchState: () => loregateWatchState,
        searchAnime: (q) => searchHiAnime(q),
        fetchEpisodes: (animeId) => fetchHiAnimeEpisodes(animeId),
        resolveStream: (params) => resolveHiAnimeStream(params),
        fetchSubtitles: (url) => fetchLoregateSubtitles(url),
        fetchComments: (params) => fetchReanimeComments(params),
        sendPlayerCommand: async (action, payload) => {
          if (!win || win.isDestroyed()) {
            return { ok: false, error: 'App window is not available.' }
          }
          if (!loregateReady) {
            const mounted = await waitForLoregateReady(4_000)
            if (!mounted) {
              return { ok: false, error: 'Loregate Watch player did not mount in time (open the Loregate tab first).' }
            }
          }
          return new Promise<Record<string, unknown>>((resolve) => {
            if (!win || win.isDestroyed()) {
              resolve({ ok: false, error: 'App window is not available.' })
              return
            }
            const reqId = `lg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
            const timer = setTimeout(() => {
              loregatePendingCmds.delete(reqId)
              resolve({
                ok: false,
                error: 'Loregate Watch player did not respond in time (make sure Loregate is mounted or an episode is loaded).',
              })
            }, 15_000)
            loregatePendingCmds.set(reqId, { resolve, timer })
            emit('loregate:worker-cmd', { reqId, action, payload: payload ?? {} })
          })
        },
      },
      bio: {
        listProjects: () => orbitStore.listBioProjects(),
        saveProject: (project) => orbitStore.saveBioProject(project),
        deleteProject: (id) => {
          const ok = orbitStore.deleteBioProject(id)
          if (ok) pruneOrphanedBioAssets()
          return ok
        },
        saveAsset: (opts) => saveBioAssetLocal(opts),
        uploadMediaFile: (opts) => orbitClient.uploadBioMediaFile(opts),
        listJanitorMedia: (folderId) => orbitClient.listJanitorMedia(folderId),
        createJanitorMediaFolder: (name, parentId) => orbitClient.createJanitorMediaFolder(name, parentId),
        emitLive: (payload) => emit('orbit:bio-live', payload),
        runCommand: async (action, payload) => {
          if (!win || win.isDestroyed()) {
            return { ok: false, error: 'App window is not available.' }
          }
          if (!bioEditorReady) {
            const mounted = await waitForBioEditorReady(4_000)
            if (!mounted) {
              return { ok: false, error: 'Bio Studio did not mount in time (open the Bio Studio tab first).' }
            }
          }
          return new Promise<Record<string, unknown>>((resolve) => {
            if (!win || win.isDestroyed()) {
              resolve({ ok: false, error: 'App window is not available.' })
              return
            }
            const reqId = `bio_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
            const timer = setTimeout(() => {
              bioPendingCmds.delete(reqId)
              resolve({
                ok: false,
                error: 'Bio Studio did not respond in time (open the Bio Studio tab first).',
              })
            }, 15_000)
            bioPendingCmds.set(reqId, { resolve, timer })
            emit('orbit:bio:worker-cmd', { reqId, action, payload: payload ?? {} })
          })
        },
      },
    })
  browser = new Browser(() => win, emit)
  toolbox = new Toolbox(store, emit)
  const CREATOR_READ_ONLY_TOOLS = new Set([
    'creator_get_character',
    'creator_list_tags',
    'creator_list_characters',
    'creator_get_bot_card',
    'creator_get_bot_comments',
    'creator_get_comment_replies',
    'script_list',
    'script_get',
    'loregate_get_watch_state',
    'loregate_get_subtitles',
    'loregate_get_comments',
    'loregate_list_vaults',
    'loregate_search_vault',
    'loregate_read_vault_page',
    'bio_list_projects',
    'bio_get_project',
    'bio_get_selection',
    'bio_render_preview',
    'bio_list_janitor_media',
  ])
  const tools = (who: string, folder: string, access: Access, room?: RoomMeta) => {
    const isCreatorWorker = room?.pack === 'creator-hub'
    const isWikiVaultWorker = room?.pack === 'loregate-wiki'
    let wikiTools: ReturnType<typeof buildWikiAiTools> = []
    if (isWikiVaultWorker && folder) {
      let apiUrl = ''
      let baseUrl = ''
      let preset: WikiPreset = 'anime'
      try {
        const m = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
        const rawApi = String(m?.apiUrl || '').trim()
        const rawBase = String(m?.baseUrl || '').trim()
        if (rawApi && isSafePublicWikiUrl(rawApi)) apiUrl = rawApi
        if (rawBase && isSafePublicWikiUrl(rawBase)) baseUrl = rawBase
        if (m?.preset === 'anime' || m?.preset === 'manga' || m?.preset === 'novel' || m?.preset === 'game') {
          preset = m.preset
        }
      } catch {}
      wikiTools = buildWikiAiTools({
        vaultPath: folder,
        apiUrl,
        baseUrl,
        preset,
        allowWebSearch: true,
        includeCompanionText: true,
      })
    }
    const creatorTools = isCreatorWorker
      ? buildCreatorWorkerTools(() => folder).filter((t) => access !== 'plan' || CREATOR_READ_ONLY_TOOLS.has(t.name))
      : []
    return [
      ...(store.settings.browser !== false && !isCreatorWorker && (access === 'workspace' || access === 'full') ? browser.tools(who, folder) : []),
      ...(access === 'plan' ? [] : toolbox.tools()),
      ...wikiTools,
      ...creatorTools,
    ]
  }
  engine = new Engine(store, { emit, notify, packs, tools }, hands, new Snapshots(join(app.getPath('userData'), 'checkpoints')))
  accessTunnel = new AccessTunnel(store.dir, (s) => emit('access', s))
  gateway = new OpenAIGateway({
    readKeys: () => store.keys(),
    writeKey: (k, v) => store.setKey(k, v),
    getSelectedModels: () => store.settings.models,
    getConnectors: () => store.settings.connectors ?? [],
    getCookieCredentials: (p) => cookies.credentials(p),
    markCookieStatus: (id, status, warning) => cookies.markStatus(id, status, warning),
    updateCookieToken: (id, nextToken) => cookies.updateToken(id, nextToken),
    getKimiWebSearch: () => accessTunnel.getKimiWebSearch(),
    getApiKey: () => (store.keys()['access:api-key'] ?? '').trim(),
    onProxyIntercept: (input) => {
      const { intercept, card } = orbitStore.recordProxyIntercept(input)
      emit('orbit:intercept', { intercept, card })
      return { botName: intercept.botName, systemLength: intercept.systemPrompt.length }
    },
  })
  await gateway.start(accessTunnel.getPort()).catch((e) => logError('main', `gateway: ${e instanceof Error ? e.message : String(e)}`))
  if (hands.portOf() > 0) {
    const SUNLESS_MCP_INSTRUCTIONS = [
      'Sunless Desktop MCP server — live control over Orbit (Create Character, My Characters, Library, Personas, Datacat Archive), Scripts & Lorebooks, Bio Studio, LoreGate Anime/Wiki, and Gateway/Access status.',
      '- Always read before editing: call creator_get_character before updating character fields, and script_get before editing a script or lorebook.',
      '- When writing lorebooks or JS scripts for a character, call creator_get_bot_card first to cross-reference the character’s real personality, scenario, greetings, and example dialogs.',
      '- Prefer surgical script_patch_code over script_set_code. Always run script_validate_and_test after editing any JS script or lorebook.',
      '- Only call script_live_test_chat when explicitly asked to test real LLM replies.',
      '- Confirm with the user before creator_publish_character, clearing an entire draft, or script_delete.',
      '- Never ask for or output raw cookies, API keys, or tokens. Use sunless_status for safe runtime diagnostics.',
    ].join('\n')
    const sunlessExtraTools = [
      {
        name: 'sunless_status',
        description: 'Inspect safe Sunless Desktop runtime status: gateway port, Access tunnel state/URL, stacked cookie account counts (no secrets), active Orbit account label, and cached script count.',
        input: {},
        required: [] as string[],
        run: async () => {
          const access = await accessTunnel.status().catch(() => null)
          const orbitAcc = orbitClient.getAccountStatus()
          const kimiCount = cookies.list('kimi').length
          const codexCount = cookies.list('codex').length
          return JSON.stringify({
            version: app.getVersion(),
            gatewayPort: gateway.getPort(),
            mcpPort: hands.portOf(),
            access: access
              ? { provider: access.provider, state: access.state, publicUrl: access.publicUrl || '', endpointUrl: access.endpointUrl || '', kimiWebSearch: accessTunnel.getKimiWebSearch(), apiKeySet: Boolean((store.keys()['access:api-key'] ?? '').trim()) }
              : null,
            stackedAccounts: { kimi: kimiCount, codex: codexCount },
            orbitAccount: { connected: orbitAcc.connected, username: orbitAcc.username || '' },
            cachedScripts: orbitClient.getCachedScripts().length,
          }, null, 2)
        },
      },
      {
        name: 'orbit_list_personas',
        description: 'List all local Orbit personas, groups, and which persona is currently active.',
        input: {},
        required: [] as string[],
        run: async () => JSON.stringify(orbitStore.listPersonas(), null, 2),
      },
      {
        name: 'orbit_library_list',
        description: 'List saved favorite bots or downloaded Datacat cards from the local Orbit library.',
        input: {
          kind: { type: 'string', enum: ['saved', 'downloaded'], description: 'Which library list to return (default: saved).' },
          query: { type: 'string', description: 'Optional search filter.' },
        },
        required: [] as string[],
        run: async (args: Record<string, unknown>) => {
          const kind = String(args.kind || 'saved')
          const q = String(args.query || '')
          const cards = kind === 'downloaded' ? orbitStore.listDownloadedCards(q) : orbitStore.listSavedCards(q)
          return JSON.stringify({ kind, count: cards.length, cards: cards.slice(0, 60) }, null, 2)
        },
      },
      {
        name: 'orbit_datacat_archive',
        description: 'Search the Datacat Archive of JanitorAI bots (including deleted bots).',
        input: {
          search: { type: 'string', description: 'Optional bot name/keyword search.' },
          creatorId: { type: 'string', description: 'Optional creator ID to list that creator’s archived bots.' },
          tag: { type: 'string', description: 'Optional lowercase tag filter.' },
          sort: { type: 'string', description: 'Optional sort (e.g. fresh, chats).' },
          limit: { type: 'number', description: 'Max results (1-48, default 12).' },
          offset: { type: 'number', description: 'Pagination offset (default 0).' },
        },
        required: [] as string[],
        run: async (args: Record<string, unknown>) => {
          const res = await fetchDatacatArchive({
            search: typeof args.search === 'string' ? args.search : undefined,
            creatorId: typeof args.creatorId === 'string' ? args.creatorId : undefined,
            tag: typeof args.tag === 'string' ? args.tag : undefined,
            sort: typeof args.sort === 'string' ? (args.sort as any) : undefined,
            limit: typeof args.limit === 'number' ? args.limit : 12,
            offset: typeof args.offset === 'number' ? args.offset : 0,
            hideDegraded: true,
          })
          return JSON.stringify(res, null, 2)
        },
      },
      {
        name: 'orbit_datacat_creators',
        description: 'Search Datacat archived creators by current handle or former snapshot names.',
        input: {
          search: { type: 'string', description: 'Creator handle or former name.' },
          limit: { type: 'number', description: 'Max results (1-50, default 12).' },
          offset: { type: 'number', description: 'Pagination offset (default 0).' },
        },
        required: [] as string[],
        run: async (args: Record<string, unknown>) => {
          const res = await searchDatacatArchivedCreators({
            search: typeof args.search === 'string' ? args.search : '',
            limit: typeof args.limit === 'number' ? args.limit : 12,
            offset: typeof args.offset === 'number' ? args.offset : 0,
          })
          return JSON.stringify(res, null, 2)
        },
      },
      {
        name: 'orbit_datacat_ranking',
        description: 'Fetch the Datacat creator leaderboard.',
        input: {
          search: { type: 'string', description: 'Optional filter.' },
          limit: { type: 'number', description: 'Max results (default 15).' },
          offset: { type: 'number', description: 'Pagination offset (default 0).' },
        },
        required: [] as string[],
        run: async (args: Record<string, unknown>) => {
          const res = await fetchDatacatRanking({
            search: typeof args.search === 'string' ? args.search : undefined,
            limit: typeof args.limit === 'number' ? args.limit : 15,
            offset: typeof args.offset === 'number' ? args.offset : 0,
          } as any)
          return JSON.stringify(res, null, 2)
        },
      },
    ]
    const mcpFile = join(store.dir, 'mcp.json')
    let mcpToken = ''
    try {
      if (existsSync(mcpFile)) {
        const prev = JSON.parse(readFileSync(mcpFile, 'utf8')) as { token?: unknown }
        if (typeof prev?.token === 'string' && /^[\w-]{16,}$/.test(prev.token)) {
          mcpToken = prev.token
        }
      }
    } catch {}
    if (!mcpToken) mcpToken = randomBytes(24).toString('base64url')
    const granted = hands.grantPersistent(
      mcpToken,
      [...buildCreatorWorkerTools(() => workspace()), ...sunlessExtraTools],
      SUNLESS_MCP_INSTRUCTIONS,
    )
    if (granted.url) {
      try {
        writeFileSync(
          mcpFile,
          JSON.stringify(
            {
              url: granted.url,
              port: hands.portOf(),
              token: mcpToken,
              pid: process.pid,
              updatedAt: Date.now(),
            },
            null,
            2,
          ),
          { mode: 0o600 },
        )
        chmodSync(mcpFile, 0o600)
      } catch (e) {
        logError('main', `mcp.json write failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }
  wire()
  const icon = join(__dirname, '../build/icon-1024.png')
  if (mac && existsSync(icon)) app.dock?.setIcon(icon)
  if (!mac) Menu.setApplicationMenu(null)
  createWindow()
  updates = new Updates(store, emit)
  updates.start()
  flush(store.dir).catch(() => {})
  await engine.refresh()
  toolbox.startAll()
  if (pendingJoinLink) {
    const code = pendingJoinLink
    pendingJoinLink = null
    void collabManager.joinSession(code)
  }
})

app.on('browser-window-created', (_event, window) => {
  window.setBackgroundColor(appDark ? '#080807' : '#f4f3ef')
})
let forceExitTimer: NodeJS.Timeout | null = null
app.on('before-quit', () => {
  isAppQuitting = true
  engine?.stopAll()
  void accessTunnel?.shutdown()
  void gateway?.stop()
  hands?.stop()
  toolbox?.stopAll()
  collabManager?.dispose()
  discordPresence?.dispose()
  disposeDatacatClient()
  store?.flush()
  void store?.flushKeys()
  void cookies?.flush()
})
app.on('will-quit', () => {
  finishStops()
  // Guarantee Windows never keeps a zombie single-instance process stuck holding the lock.
  if (!forceExitTimer) {
    forceExitTimer = setTimeout(() => {
      app.exit(0)
    }, 2500)
    forceExitTimer.unref?.()
  }
})
app.on('window-all-closed', () => { if (!mac) app.quit() })
app.on('activate', () => { if (!win) createWindow() })
