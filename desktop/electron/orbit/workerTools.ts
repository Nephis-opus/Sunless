import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import vm from 'node:vm'
import {
  normalizeLorebookEntry,
  serializeLorebookEntriesForJanitor,
  type OrbitCard,
  type OrbitCharacterDraft,
  type OrbitCreateScriptInput,
  type OrbitEditCharacterSession,
  type OrbitLorebookEntry,
  type OrbitMusicSearchItem,
  type OrbitOfficialTag,
  type OrbitPersona,
  type OrbitReviewReply,
  type OrbitReviewsResult,
  type OrbitScript,
  type OrbitScriptDebugResult,
  type OrbitScriptEditorSection,
  type OrbitSoundCloudTrack,
  type OrbitUpdateScriptInput,
} from '../../shared/orbit'
import type { Tool } from '../hands'
import { optimizeImageForUpload } from '../imageUtil'
import {
  formatLoregateTime,
  type AniEpisodeItem,
  type AniResolvedStream,
  type AniSearchResult,
  type ReanimeCommentsPage,
  type SubtitleCue,
} from './loregate'
import {
  isSafePublicWikiUrl,
  listLoregateVaults,
  listVaultFiles,
  readVaultFile,
  searchVaultFiles,
} from './loregateWiki'
import {
  matchMetadataToSoundCloud,
  resolveSoundCloudTrack,
  searchMusicCatalog,
} from './soundcloud'

export type CreatorSection = 'overview' | 'bio' | 'definition'
import { buildBioWorkerTools, type CreatorWorkerBioHost } from './bioWorkerTools'

export type CreatorTab = 'characters' | 'scripts' | 'loregate' | 'leaderboard' | 'bio-editor' | 'create' | 'edit'

export type LoregateWatchState = {
  active: boolean
  anime: AniSearchResult | null
  episodes: AniEpisodeItem[]
  playing: {
    epNo: string
    epTitle?: string
    mode: 'sub' | 'dub'
    quality: string
    subtitleProxyUrl?: string
    skipTimes?: { type: 'op' | 'ed'; start: number; end: number }[]
    malId?: string
  } | null
  currentTime: number
  duration: number
  paused: boolean
  commentsSlug?: string
  updatedAt: number
}

function resolveVaultPathInsideWorkspace(raw: string, workspaceDir: string): string | null {
  const wsRoot = resolve(workspaceDir)
  const trimmed = raw.trim()
  if (!trimmed) return null
  const candidate = isAbsolute(trimmed) ? resolve(trimmed) : resolve(wsRoot, 'Loregate', trimmed)
  if (candidate === wsRoot || candidate.startsWith(wsRoot + sep)) return candidate
  return null
}

export type CreatorWorkerLoregateHost = {
  getWatchState(): LoregateWatchState
  searchAnime(query: string): Promise<AniSearchResult[]>
  fetchEpisodes(animeId: string): Promise<AniEpisodeItem[]>
  resolveStream(params: {
    animeId: string
    epNo: string
    epId?: string
    mode?: 'sub' | 'dub'
    quality?: string
  }): Promise<AniResolvedStream>
  fetchSubtitles(subtitleProxyUrl: string): Promise<{ ok: boolean; cues: SubtitleCue[]; error?: string }>
  fetchComments(params: {
    animeTitle: string
    epNo: string
    page?: number
    sort?: 'top' | 'newest' | 'oldest'
    slug?: string
  }): Promise<ReanimeCommentsPage>
  sendPlayerCommand(
    action: string,
    payload?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>
}

export type CreatorWorkerScriptsHost = {
  getActiveScriptId(): string | null
  listScripts(): OrbitScript[]
  getScript(id: string): OrbitScript | null
  hydrateScript(id: string): Promise<OrbitScript | null>
  saveLocalScript(script: OrbitScript): OrbitScript
  createScriptUpstream(input: OrbitCreateScriptInput): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }>
  updateScriptUpstream(id: string, patch: OrbitUpdateScriptInput): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }>
  setScriptCharactersUpstream(id: string, characterIds: string[]): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }>
  deleteScriptUpstream(id: string): Promise<{ ok: boolean; error?: string }>
  getBotCard(botId: string): Promise<OrbitCard | null>
  listPersonas(): OrbitPersona[]
  runScriptDebug(input: {
    scripts: OrbitScript[]
    character: { name: string; personality: string; scenario: string; example_dialogs: string }
    messages: { role: 'user' | 'assistant'; content: string; date?: string }[]
    personaName: string
    mode?: 'new' | 'regenerate' | 'continue' | 'summary' | 'suggestion' | 'opening' | 'arrive'
    pickedChoice?: string | null
    heardCue?: string | null
    contextLength?: number
    states?: Record<string, Record<string, unknown>>
    saves?: Record<string, Record<string, unknown>>
    boards?: Record<string, { top: number[]; players: number; best: number | null; rank: number | null }>
    sceneRecord?: Record<string, boolean | number | string>
    enableState?: boolean
    enableSave?: boolean
    enableBoard?: boolean
  }): OrbitScriptDebugResult[]
  runLiveTestChatTurn?(input: {
    botId: string
    sessionId?: string
    personaId?: string
    message: string
    model?: string
  }): Promise<{
    ok: boolean
    sessionId?: string
    reply?: string
    error?: string
    debugResults?: OrbitScriptDebugResult[]
  }>
  emitScriptLive(script: OrbitScript, opts?: { dirty?: boolean; snapshotReason?: string }): void
  emitScriptOpen(scriptId: string, section?: OrbitScriptEditorSection | 'terminal'): void
  emitScriptDebugResults(results: OrbitScriptDebugResult[]): void
}

export type ParsedPngFields = {
  name: string
  description: string
  personality: string
  scenario: string
  first_message: string
  alternate_greetings: string[]
  example_dialogs: string
  tags: string[]
}

export type CreatorWorkerHost = {
  workspace: string
  getDraft(): OrbitCharacterDraft | null
  saveDraft(draft: OrbitCharacterDraft): OrbitCharacterDraft
  clearDraft(): boolean
  listMyCards(query?: string): OrbitCard[]
  listOfficialTags(): Promise<OrbitOfficialTag[]>
  suggestCustomTags(prefix: string): Promise<string[]>
  uploadBotImage(params: {
    base64: string
    filename: string
    mimeType: string
  }): Promise<{
    ok: boolean
    filename?: string
    avatarUrl?: string
    mediaSaved?: boolean
    path?: string
    url?: string
    error?: string
  }>
  parseCharacterPngBase64(base64: string): ParsedPngFields | null
  createCharacterUpstream(input: Omit<OrbitCharacterDraft, 'updatedAt'>): Promise<{
    ok: boolean
    bot?: OrbitCard
    error?: string
    needsTurnstile?: boolean
    characters: OrbitCard[]
  }>
  emitDraft(draft: OrbitCharacterDraft): void
  emitSection(section: CreatorSection): void
  emitTab(tab: CreatorTab): void
  getEditSession?: () => OrbitEditCharacterSession | null
  openBotForEdit?: (botId: string) => Promise<{
    ok: boolean
    session?: OrbitEditCharacterSession
    error?: string
  }>
  saveBotUpdateUpstream?: (
    botId: string,
    input: Omit<OrbitCharacterDraft, 'updatedAt'>,
    notifyFollowers?: boolean,
  ) => Promise<{
    ok: boolean
    bot?: OrbitCard
    error?: string
    needsTurnstile?: boolean
    characters: OrbitCard[]
  }>
  emitEditSession?: (session: OrbitEditCharacterSession | null) => void
  emitBotUpdated?: (payload: { bot: OrbitCard; characters: OrbitCard[] }) => void
  fetchBotReviews?: (
    botId: string,
    page?: number,
    size?: number,
    sortBy?: 'likes' | 'latest' | 'oldest',
  ) => Promise<OrbitReviewsResult>
  fetchReviewReplies?: (reviewId: string) => Promise<{ ok: boolean; reviewId: string; replies: OrbitReviewReply[] }>
  scripts?: CreatorWorkerScriptsHost
  loregate?: CreatorWorkerLoregateHost
  bio?: CreatorWorkerBioHost
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
}

export function blankCharacterDraft(): OrbitCharacterDraft {
  return {
    avatar: '',
    avatarUrl: '',
    name: '',
    chat_name: '',
    description: '',
    personality: '',
    scenario: '',
    first_messages: [''],
    example_dialogs: '',
    is_nsfw: true,
    tag_ids: [],
    custom_tags: [],
    soundcloud_track_id: '',
    updatedAt: 0,
  }
}

export function normalizeCharacterDraft(raw: OrbitCharacterDraft | null | undefined): OrbitCharacterDraft {
  const base = blankCharacterDraft()
  if (!raw || typeof raw !== 'object') return base
  const greetings = Array.isArray(raw.first_messages)
    ? raw.first_messages.map((m) => String(m ?? '')).filter((_, i, a) => i === 0 || a.length > 1)
    : ['']
  return {
    ...base,
    ...raw,
    first_messages: greetings.length ? greetings : [''],
    tag_ids: Array.isArray(raw.tag_ids) ? raw.tag_ids.map(Number).filter((n) => Number.isFinite(n)) : [],
    custom_tags: Array.isArray(raw.custom_tags)
      ? raw.custom_tags.map((t) => String(t ?? '').trim()).filter(Boolean)
      : [],
  }
}

function estimateTokens(text: string): number {
  const cleaned = text.trim()
  return cleaned ? Math.ceil(cleaned.length / 4) : 0
}

function summarizeDraft(draft: OrbitCharacterDraft, myCount: number) {
  const permanentTokens =
    estimateTokens(draft.name) +
    estimateTokens(draft.chat_name) +
    estimateTokens(draft.personality) +
    estimateTokens(draft.scenario) +
    estimateTokens(draft.example_dialogs)
  const totalTokens = permanentTokens + draft.first_messages.reduce((sum, g) => sum + estimateTokens(g), 0)
  return {
    ...draft,
    stats: {
      permanentTokens,
      totalTokens,
      firstMessageCount: draft.first_messages.filter((m) => m.trim().length > 0).length,
      bioLength: draft.description.length,
      totalTags: draft.tag_ids.length + draft.custom_tags.length,
      myCharactersCount: myCount,
    },
  }
}

const MAX_IMAGE_SOURCE_BYTES = 20 * 1024 * 1024

async function readImageSource(
  source: string,
  workspace: string,
  optimize = false,
): Promise<{ base64: string; filename: string; mimeType: string }> {
  const trimmed = source.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    if (!isSafePublicWikiUrl(trimmed)) {
      throw new Error('Disallowed image URL (must be a public http/https URL).')
    }
    const res = await fetch(trimmed, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`Failed to fetch image URL (${res.status})`)
    const lenHdr = Number(res.headers.get('content-length') || '0')
    if (lenHdr > MAX_IMAGE_SOURCE_BYTES) {
      throw new Error('Image URL exceeds 20 MB limit.')
    }
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_SOURCE_BYTES) {
      throw new Error('Image URL is empty or exceeds 20 MB limit.')
    }
    const ct = res.headers.get('content-type')?.split(';')[0]?.trim()
    const urlPath = new URL(trimmed).pathname
    const filename = basename(urlPath) || 'image.png'
    const mimeType = ct && ct.startsWith('image/') ? ct : (MIME_BY_EXT[extname(filename).toLowerCase()] ?? 'image/png')
    return optimize ? optimizeImageForUpload(buf, filename, mimeType) : { base64: buf.toString('base64'), filename, mimeType }
  }

  const wsRoot = resolve(workspace)
  const abs = isAbsolute(trimmed) ? resolve(trimmed) : resolve(wsRoot, trimmed)
  if (abs !== wsRoot && !abs.startsWith(wsRoot + sep)) {
    throw new Error('Image path must be inside the active workspace.')
  }
  if (!existsSync(abs)) throw new Error(`File not found: ${abs}`)
  const st = statSync(abs)
  if (!st.isFile() || st.size <= 0 || st.size > MAX_IMAGE_SOURCE_BYTES) {
    throw new Error('Image file is invalid, empty, or exceeds 20 MB limit.')
  }
  const buf = readFileSync(abs)
  const filename = basename(abs) || 'image.png'
  const mimeType = MIME_BY_EXT[extname(filename).toLowerCase()] ?? 'image/png'
  return optimize ? optimizeImageForUpload(buf, filename, mimeType) : { base64: buf.toString('base64'), filename, mimeType }
}

const json = (v: unknown) => JSON.stringify(v, null, 2)

export function creatorWorkerTools(h: CreatorWorkerHost): Tool[] {
  return [
    {
      name: 'creator_get_character',
      description:
        'Read the complete live Create Character or active Updating Bot draft (avatar, name, chat_name, description Bio HTML, personality, scenario, first_messages, example_dialogs, is_nsfw, tag_ids, custom_tags, soundcloud_track_id), mode ("create" | "edit"), token stats, and total count of My Characters.',
      input: {},
      run: async () => {
        const editSess = h.getEditSession?.() ?? null
        const draft = normalizeCharacterDraft(h.getDraft())
        return json({
          mode: editSess ? 'edit' : 'create',
          ...(editSess
            ? {
                editBotId: editSess.botId,
                editBotName: editSess.botName,
                isPublic: editSess.isPublic,
                initialScriptIds: editSess.initialScriptIds,
              }
            : {}),
          ...summarizeDraft(draft, h.listMyCards('').length),
        })
      },
    },
    {
      name: 'creator_update_character',
      description:
        'Directly update any fields on the live Create Character form & preview. Only fields provided are overwritten; omitted fields are preserved. Immediately updates the Create Character UI.',
      input: {
        name: { type: 'string', description: 'Character title / name' },
        chat_name: { type: 'string', description: 'Name shown inside chat (defaults to title if empty)' },
        description: {
          type: 'string',
          description: 'Character Bio rich HTML content shown on the character page (does not cost prompt tokens)',
        },
        personality: { type: 'string', description: 'Character personality & definition prompt' },
        scenario: { type: 'string', description: 'Roleplay setting, context, and current situation' },
        first_messages: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered array of opening greetings (first element is initial message; additional are alts)',
        },
        example_dialogs: { type: 'string', description: 'Example conversation formatting / speech style' },
        is_nsfw: { type: 'boolean', description: 'true = Limitless (NSFW Allowed), false = Limited (SFW)' },
        tag_ids: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Official tag IDs from creator_list_tags',
        },
        custom_tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Custom tags (alphanumeric, 3-21 chars each; also includes #event tags like musicmania2, xmas, kinktober)',
        },
        soundcloud_track_id: {
          type: 'string',
          description: 'SoundCloud numeric track ID for Music Mania (empty string disables Music Mania)',
        },
        avatar: { type: 'string', description: 'Uploaded avatar server path (from creator_upload_image)' },
        avatarUrl: { type: 'string', description: 'Resolved preview image URL for the avatar' },
        section: {
          type: 'string',
          enum: ['overview', 'bio', 'definition'],
          description: 'Optional Create Character section to reveal after applying edits',
        },
        clear: {
          type: 'boolean',
          description: 'When true, resets the entire character draft back to blank before applying any other provided fields',
        },
      },
      run: async (args) => {
        const editSess = h.getEditSession?.() ?? null
        if (args.clear === true && editSess) {
          return json({
            ok: false,
            error: `Cannot clear all fields while Updating Bot "${editSess.botName}" (${editSess.botId}). Patch only the specific fields you want to change.`,
          })
        }
        if (args.clear === true) {
          h.clearDraft()
        }
        const current = args.clear === true ? blankCharacterDraft() : normalizeCharacterDraft(h.getDraft())
        const next: OrbitCharacterDraft = { ...current }

        if (typeof args.name === 'string') next.name = args.name
        if (typeof args.chat_name === 'string') next.chat_name = args.chat_name
        if (typeof args.description === 'string') next.description = args.description
        if (typeof args.personality === 'string') next.personality = args.personality
        if (typeof args.scenario === 'string') next.scenario = args.scenario
        if (typeof args.example_dialogs === 'string') next.example_dialogs = args.example_dialogs
        if (typeof args.is_nsfw === 'boolean') next.is_nsfw = args.is_nsfw
        if (typeof args.avatar === 'string') next.avatar = args.avatar
        if (typeof args.avatarUrl === 'string') next.avatarUrl = args.avatarUrl
        if (typeof args.soundcloud_track_id === 'string') next.soundcloud_track_id = args.soundcloud_track_id.trim()
        if (Array.isArray(args.first_messages)) {
          const cleaned = args.first_messages.map((m) => String(m ?? ''))
          next.first_messages = cleaned.length ? cleaned : ['']
        }
        if (Array.isArray(args.tag_ids)) {
          next.tag_ids = [...new Set(args.tag_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))]
        }
        if (Array.isArray(args.custom_tags)) {
          next.custom_tags = [
            ...new Set(
              args.custom_tags
                .map((t) => String(t ?? '').trim().toLowerCase().replace(/^#/, '').replace(/[^a-z0-9]/g, ''))
                .filter((t) => t.length >= 3 && t.length <= 21),
            ),
          ]
        }

        const saved = h.saveDraft(next)
        h.emitTab(editSess ? 'edit' : 'create')
        if (args.section === 'overview' || args.section === 'bio' || args.section === 'definition') {
          h.emitSection(args.section)
        }
        h.emitDraft(saved)
        return json({
          ok: true,
          mode: editSess ? 'edit' : 'create',
          ...(editSess ? { editBotId: editSess.botId } : {}),
          draft: summarizeDraft(saved, h.listMyCards('').length),
        })
      },
    },
    {
      name: 'creator_set_section',
      description: 'Switch the visible Creator Hub tab (characters, scripts, loregate, leaderboard, bio-editor, create, or edit) or Create/Update Character section (overview, bio, definition).',
      input: {
        tab: { type: 'string', enum: ['characters', 'scripts', 'loregate', 'leaderboard', 'bio-editor', 'create', 'edit'], description: 'Top-level Creator Hub tab' },
        section: {
          type: 'string',
          enum: ['overview', 'bio', 'definition'],
          description: 'Create Character subsection',
        },
      },
      run: async (args) => {
        const editSess = h.getEditSession?.() ?? null
        const validTabs = new Set(['characters', 'scripts', 'loregate', 'leaderboard', 'bio-editor', 'create', 'edit'])
        const reqTab = typeof args.tab === 'string' && validTabs.has(args.tab) ? (args.tab as CreatorTab) : null
        if (reqTab === 'edit' && !editSess) {
          return json({ ok: false, error: 'No active Updating Bot session. Call creator_open_bot_for_edit first.' })
        }
        if (reqTab) {
          h.emitTab(reqTab)
        }
        if (args.section === 'overview' || args.section === 'bio' || args.section === 'definition') {
          const targetTab: CreatorTab = reqTab === 'edit' || (!reqTab && editSess) ? 'edit' : 'create'
          h.emitTab(targetTab)
          h.emitSection(args.section)
          return json({ ok: true, tab: targetTab, section: args.section })
        }
        return json({ ok: true, tab: reqTab ?? (editSess ? 'edit' : 'create'), section: null })
      },
    },
    {
      name: 'creator_upload_image',
      description:
        'Upload an image from a local file path (absolute or workspace-relative) or HTTPS URL to JanitorAI image storage. By default applies it directly as the character avatar in Create Character; set target="bio" to upload an image and get its hosted URL to embed inside Character Bio HTML.',
      input: {
        source: { type: 'string', description: 'Local file path or https:// image URL' },
        target: {
          type: 'string',
          enum: ['avatar', 'bio'],
          description: 'avatar (default) updates the character avatar immediately; bio returns the hosted URL only',
        },
      },
      required: ['source'],
      run: async (args) => {
        const source = typeof args.source === 'string' ? args.source.trim() : ''
        if (!source) throw new Error('source is required')
        const img = await readImageSource(source, h.workspace, true)
        const uploaded = await h.uploadBotImage(img)
        const uploadedPath = (uploaded.filename ?? uploaded.path ?? '').trim()
        const uploadedUrl = (uploaded.avatarUrl ?? uploaded.url ?? '').trim()
        if (!uploaded.ok || (!uploadedPath && !uploadedUrl)) {
          return json({
            ok: false,
            error: uploaded.error ?? 'Failed to upload image',
            note: 'The upload endpoint rejected this image after automatic optimization. Do not retry with Python/shell conversion scripts or browser workarounds; report the error and the saved file path to the user.',
          })
        }
        const resolvedAvatar = uploadedPath || uploadedUrl
        const target = args.target === 'bio' ? 'bio' : 'avatar'
        if (target === 'avatar') {
          const editSess = h.getEditSession?.() ?? null
          const current = normalizeCharacterDraft(h.getDraft())
          const saved = h.saveDraft({
            ...current,
            avatar: resolvedAvatar,
            avatarUrl: uploadedUrl || current.avatarUrl,
          })
          h.emitTab(editSess ? 'edit' : 'create')
          h.emitDraft(saved)
        }
        return json({ ok: true, target, filename: uploadedPath, path: resolvedAvatar, url: uploadedUrl, avatarUrl: uploadedUrl })
      },
    },
    {
      name: 'creator_import_png',
      description:
        'Parse a SillyTavern/JanitorAI V2 character card PNG file from disk, upload its image as the avatar, and load its fields into the live Create Character form.',
      input: {
        path: { type: 'string', description: 'Local path to the .png character card file' },
        apply: { type: 'boolean', description: 'Apply parsed fields + image directly to the live draft (default true)' },
      },
      required: ['path'],
      run: async (args) => {
        const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
        if (!rawPath) throw new Error('path is required')
        const img = await readImageSource(rawPath, h.workspace)
        const parsed = h.parseCharacterPngBase64(img.base64)
        if (!parsed) {
          return json({ ok: false, error: 'Could not read character card metadata from PNG' })
        }
        const firstMessages = [parsed.first_message, ...(parsed.alternate_greetings ?? [])].filter(
          (m, idx) => idx === 0 || m.trim().length > 0,
        )
        const fields: Partial<OrbitCharacterDraft> = {
          name: parsed.name || undefined,
          description: parsed.description || undefined,
          personality: parsed.personality || undefined,
          scenario: parsed.scenario || undefined,
          first_messages: firstMessages.length ? firstMessages : [''],
          example_dialogs: parsed.example_dialogs || undefined,
          custom_tags: parsed.tags?.filter(Boolean) ?? undefined,
        }
        const shouldApply = args.apply !== false
        if (shouldApply) {
          const editSess = h.getEditSession?.() ?? null
          if (editSess) {
            return json({
              ok: false,
              error: `An Updating Bot session is currently active for "${editSess.botName}" (${editSess.botId}). Pass apply=false to inspect the PNG without overwriting it, or finish/cancel the update first.`,
            })
          }
          const uploaded = await h.uploadBotImage(img)
          const uploadedPath = (uploaded.filename ?? uploaded.path ?? '').trim()
          const uploadedUrl = (uploaded.avatarUrl ?? uploaded.url ?? '').trim()
          const current = normalizeCharacterDraft(h.getDraft())
          const next = normalizeCharacterDraft({
            ...current,
            ...fields,
            avatar: uploaded.ok && uploadedPath ? uploadedPath : current.avatar,
            avatarUrl: uploaded.ok && uploadedUrl ? uploadedUrl : current.avatarUrl,
          })
          const saved = h.saveDraft(next)
          h.emitTab('create')
          h.emitDraft(saved)
          return json({ ok: true, applied: true, draft: summarizeDraft(saved, h.listMyCards('').length) })
        }
        return json({ ok: true, applied: false, fields })
      },
    },
    {
      name: 'creator_list_tags',
      description:
        'List available official tags (id, name, slug) optionally filtered by query, and suggest matching custom tags if query is provided.',
      input: {
        query: { type: 'string', description: 'Optional filter/prefix to search official & custom tags' },
      },
      run: async (args) => {
        const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
        const official = await h.listOfficialTags()
        const filtered = q
          ? official.filter(
              (t) =>
                t.name.toLowerCase().includes(q) ||
                t.slug.toLowerCase().includes(q) ||
                (t.description ?? '').toLowerCase().includes(q),
            )
          : official
        const customSuggestions = q.length >= 3 ? await h.suggestCustomTags(q.replace(/[^a-z0-9]/g, '')) : []
        return json({ official: filtered.slice(0, 60), totalOfficial: filtered.length, customSuggestions })
      },
    },
    {
      name: 'creator_search_music',
      description:
        'Search Music Mania catalog (Spotify/Apple-matched songs + SoundCloud streams) or resolve a SoundCloud/Spotify URL or track ID. Optionally attach the matched SoundCloud track directly to the character draft.',
      input: {
        query: { type: 'string', description: 'Song title/artist query, Spotify URL, SoundCloud URL, or SoundCloud track ID' },
        attach: { type: 'boolean', description: 'If true, immediately links the resolved SoundCloud track to soundcloud_track_id' },
      },
      required: ['query'],
      run: async (args) => {
        const q = typeof args.query === 'string' ? args.query.trim() : ''
        if (!q) throw new Error('query is required')

        let resolved: Awaited<ReturnType<typeof resolveSoundCloudTrack>> | null = null
        let catalogMatches: OrbitMusicSearchItem[] = []
        let scAlternatives: OrbitSoundCloudTrack[] = []

        if (/soundcloud\.com|spotify\.com|^\d{5,}$/i.test(q)) {
          resolved = await resolveSoundCloudTrack(q)
          scAlternatives = resolved.candidates ?? (resolved.track ? [resolved.track] : [])
        } else {
          const searchRes = await searchMusicCatalog(q)
          catalogMatches = searchRes.ok ? searchRes.items : []
          if (catalogMatches.length > 0) {
            const top = catalogMatches[0]
            const matchRes = await matchMetadataToSoundCloud({
              title: top.title,
              artist: top.artist,
              artworkUrl: top.artworkUrl,
              durationMs: top.durationMs,
              url: top.soundcloudTrack?.url ?? '',
            })
            if (matchRes.ok) {
              resolved = matchRes
              scAlternatives = matchRes.candidates ?? (matchRes.track ? [matchRes.track] : [])
            }
          }
          if (!resolved?.ok) {
            resolved = await resolveSoundCloudTrack(q)
            if (resolved.ok) scAlternatives = resolved.candidates ?? (resolved.track ? [resolved.track] : [])
          }
        }

        const track = resolved?.ok ? resolved.track : undefined
        if (args.attach === true && track?.trackId) {
          const current = normalizeCharacterDraft(h.getDraft())
          const saved = h.saveDraft({ ...current, soundcloud_track_id: track.trackId })
          h.emitTab('create')
          h.emitDraft(saved)
        }

        return json({
          attached: Boolean(args.attach === true && track?.trackId),
          track: track ?? null,
          catalogMatches: catalogMatches.slice(0, 5),
          soundCloudMatches: scAlternatives.slice(0, 5),
          error: !track ? (resolved?.error ?? 'No matching track found') : undefined,
        })
      },
    },
    {
      name: 'creator_list_characters',
      description:
        'List or search the creator’s saved/published characters (My Characters), or inspect full details for a single bot_id.',
      input: {
        query: { type: 'string', description: 'Optional search string matching character name or description' },
        bot_id: { type: 'string', description: 'Optional specific bot ID to inspect full stored card definition' },
      },
      run: async (args) => {
        const botId = typeof args.bot_id === 'string' ? args.bot_id.trim().toLowerCase() : ''
        const cards = h.listMyCards(typeof args.query === 'string' ? args.query : '')
        if (botId) {
          const match = cards.find((c) => c.id.toLowerCase() === botId)
          return json(match ?? { error: `Character ${botId} not found in My Characters` })
        }
        return json(
          cards.slice(0, 50).map((c) => ({
            id: c.id,
            name: c.name,
            isNsfw: c.isNsfw,
            isPublic: c.isPublic,
            tags: c.tags,
            tokens: c.tokens,
            chats: c.chats,
            messages: c.messages,
            updatedAt: c.updatedAt,
          })),
        )
      },
    },
    {
      name: 'creator_publish_character',
      description:
        'Submit and publish the current live Create Character draft upstream to JanitorAI / Orbit as a brand-new character. Only call this when the user asks to create/publish a NEW character (to update an existing character, use creator_open_bot_for_edit + creator_save_bot_update).',
      input: {},
      run: async () => {
        const editSess = h.getEditSession?.() ?? null
        if (editSess) {
          return json({
            ok: false,
            error: `An Updating Bot session is currently active for "${editSess.botName}" (${editSess.botId}). Use creator_save_bot_update instead of creator_publish_character so you update the existing bot rather than creating a duplicate.`,
          })
        }
        const draft = normalizeCharacterDraft(h.getDraft())
        const res = await h.createCharacterUpstream({
          avatar: draft.avatar,
          avatarUrl: draft.avatarUrl,
          name: draft.name,
          chat_name: draft.chat_name,
          description: draft.description,
          personality: draft.personality,
          scenario: draft.scenario,
          first_messages: draft.first_messages,
          example_dialogs: draft.example_dialogs,
          is_nsfw: draft.is_nsfw,
          tag_ids: draft.tag_ids,
          custom_tags: draft.custom_tags,
          soundcloud_track_id: draft.soundcloud_track_id,
        })
        if (res.ok) {
          h.emitDraft(blankCharacterDraft())
        }
        return json(res)
      },
    },
    ...(h.openBotForEdit
      ? [
          {
            name: 'creator_open_bot_for_edit',
            description:
              'Load an existing owned character from JanitorAI (full definition, greetings, bio, tags, Music Mania, attached scripts) into the live Updating Bot editor so you can inspect and modify it with creator_update_character and push changes with creator_save_bot_update. Never clobbers an already-open Updating Bot session unless force=true.',
            input: {
              bot: { type: 'string', description: 'Bot UUID or character name from My Characters' },
              force: {
                type: 'boolean',
                description: 'Set true ONLY if the user explicitly confirms discarding an already-open Updating Bot session for a different bot',
              },
            },
            required: ['bot'],
            run: async (args: Record<string, unknown>) => {
              const ref = typeof args.bot === 'string' ? args.bot.trim() : ''
              if (!ref) return json({ ok: false, error: 'Missing bot UUID or character name.' })
              const mine = h.listMyCards('')
              const lower = ref.toLowerCase()
              const match =
                mine.find((c) => c.id.toLowerCase() === lower) ??
                mine.find((c) => c.name.toLowerCase() === lower) ??
                mine.find((c) => c.name.toLowerCase().includes(lower))
              const botId = (match?.id || ref).trim().toLowerCase()

              const existingSess = h.getEditSession?.() ?? null
              if (existingSess && existingSess.botId === botId) {
                h.emitEditSession?.(existingSess)
                h.emitTab('edit')
                return json({
                  ok: true,
                  alreadyOpen: true,
                  botId: existingSess.botId,
                  botName: existingSess.botName,
                  isPublic: existingSess.isPublic,
                  initialScriptIds: existingSess.initialScriptIds,
                  draft: summarizeDraft(normalizeCharacterDraft(existingSess.draft), mine.length),
                })
              }
              if (existingSess && args.force !== true) {
                return json({
                  ok: false,
                  conflict: true,
                  currentEditBotId: existingSess.botId,
                  currentEditBotName: existingSess.botName,
                  error: `Already updating "${existingSess.botName}" (${existingSess.botId}). Ask the user before discarding unsaved edits, or pass force: true if they confirmed switching.`,
                })
              }

              const loaded = await h.openBotForEdit!(botId)
              if (!loaded.ok || !loaded.session) {
                return json({ ok: false, botId, error: loaded.error || 'Could not load bot for editing.' })
              }
              h.emitEditSession?.(loaded.session)
              h.emitTab('edit')
              h.emitSection('overview')
              return json({
                ok: true,
                botId: loaded.session.botId,
                botName: loaded.session.botName,
                isPublic: loaded.session.isPublic,
                initialScriptIds: loaded.session.initialScriptIds,
                draft: summarizeDraft(normalizeCharacterDraft(loaded.session.draft), mine.length),
              })
            },
          },
        ]
      : []),
    ...(h.saveBotUpdateUpstream
      ? [
          {
            name: 'creator_save_bot_update',
            description:
              'Save and push the active Updating Bot edits upstream to JanitorAI (PATCH /characters/:id), handling Cloudflare Turnstile verification automatically if required. Preserves visibility/definition-privacy/proxy settings. NEVER notifies followers unless notifyFollowers is explicitly set to true by the user. Only call this when the user asks to save/update the bot.',
            input: {
              notifyFollowers: {
                type: 'boolean',
                description:
                  'Notify followers about this update (default FALSE; forced false on Private bots; ONLY set true if the user explicitly requested pinging followers)',
              },
            },
            run: async (args: Record<string, unknown>) => {
              const editSess = h.getEditSession?.() ?? null
              if (!editSess?.botId) {
                return json({
                  ok: false,
                  error: 'No active Updating Bot session. Call creator_open_bot_for_edit first (and apply edits with creator_update_character) before calling creator_save_bot_update.',
                })
              }
              const draft = normalizeCharacterDraft(editSess.draft)
              if (!draft.name.trim()) {
                return json({ ok: false, error: 'Character name is required before updating.' })
              }
              if (!draft.personality.trim()) {
                return json({ ok: false, error: 'Character personality is required before updating.' })
              }
              if (!draft.first_messages[0]?.trim()) {
                return json({ ok: false, error: 'At least one non-empty initial message is required before updating.' })
              }

              // Strictly default notifyFollowers to false and force false on Private bots
              const notify = Boolean(args.notifyFollowers === true && editSess.isPublic)
              const hasMusicTag = draft.custom_tags.some((t) => t.toLowerCase() === 'musicmania2')
              const res = await h.saveBotUpdateUpstream!(
                editSess.botId,
                {
                  avatar: draft.avatar,
                  avatarUrl: draft.avatarUrl,
                  name: draft.name.trim(),
                  chat_name: draft.chat_name.trim(),
                  description: draft.description,
                  personality: draft.personality,
                  scenario: draft.scenario,
                  first_messages: draft.first_messages,
                  example_dialogs: draft.example_dialogs,
                  is_nsfw: draft.is_nsfw,
                  tag_ids: draft.tag_ids,
                  custom_tags: draft.custom_tags,
                  soundcloud_track_id: hasMusicTag ? draft.soundcloud_track_id?.trim() : '',
                },
                notify,
              )

              if (!res.ok || !res.bot) {
                return json({
                  ok: false,
                  botId: editSess.botId,
                  needsTurnstile: Boolean(res.needsTurnstile),
                  error: res.error || 'Failed to update character on JanitorAI. Your edits remain saved in Updating Bot.',
                })
              }

              h.emitEditSession?.(null)
              h.emitBotUpdated?.({ bot: res.bot, characters: res.characters })
              return json({
                ok: true,
                botId: res.bot.id,
                name: res.bot.name,
                notifiedFollowers: notify,
              })
            },
          },
        ]
      : []),
    ...(h.scripts ? buildScriptWorkerTools(h, h.scripts) : []),
    ...(h.loregate ? buildLoregateWorkerTools(h, h.loregate) : []),
    ...(h.bio ? buildBioWorkerTools(h, h.bio) : []),
  ]
}

const VALID_SCRIPT_THEMES = new Set([
  'purple',
  'indigo',
  'sky',
  'teal',
  'green',
  'emerald',
  'mint',
  'orange',
  'sunset',
  'red',
  'candy',
])

export function checkJsSyntax(code: string): { ok: boolean; error?: string; line?: number; column?: number } {
  try {
    // Wrap inside an async/regular function body like JanitorAI's script runner so top-level `return` is valid too.
    new vm.Script(`(function(context){\n${code}\n})`, { filename: 'script.js' })
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const stack = err instanceof Error ? err.stack || '' : ''
    const lineMatch = stack.match(/script\.js:(\d+)(?::(\d+))?/)
    const rawLine = lineMatch ? Number(lineMatch[1]) : undefined
    const line = rawLine && rawLine > 1 ? rawLine - 1 : rawLine
    const column = lineMatch?.[2] ? Number(lineMatch[2]) : undefined
    return { ok: false, error: msg, line, column }
  }
}

export function lintLorebookEntries(entries: OrbitLorebookEntry[]): {
  warnings: { entryId: string; entryName: string; message: string }[]
  totalTokens: number
  activeEntries: number
  constantEntries: number
} {
  const warnings: { entryId: string; entryName: string; message: string }[] = []
  const keyOwners = new Map<string, string>()
  let totalTokens = 0
  let activeEntries = 0
  let constantEntries = 0

  for (const e of entries) {
    const tokens = estimateTokens(e.content)
    totalTokens += tokens
    if (!e.enabled) continue
    activeEntries += 1
    if (e.constant) constantEntries += 1
    if (!e.constant && e.keys.length === 0) {
      warnings.push({ entryId: e.id, entryName: e.name, message: 'No trigger keys set on a non-constant entry.' })
    }
    for (const k of e.keys) {
      const trimmed = k.trim()
      if (!trimmed) continue
      const rm = trimmed.match(/^\/(.+)\/([gimsuy]*)$/)
      if (rm) {
        try {
          new RegExp(rm[1], rm[2])
        } catch {
          warnings.push({ entryId: e.id, entryName: e.name, message: `Invalid RegEx key: ${trimmed}` })
        }
      } else {
        const lower = trimmed.toLowerCase()
        const prev = keyOwners.get(lower)
        if (prev && prev !== e.name) {
          warnings.push({
            entryId: e.id,
            entryName: e.name,
            message: `Duplicate trigger keyword "${trimmed}" (also used by "${prev}").`,
          })
        } else {
          keyOwners.set(lower, e.name)
        }
      }
    }
    if (!e.content.trim()) {
      warnings.push({ entryId: e.id, entryName: e.name, message: 'Entry content is empty.' })
    } else if (tokens > 1500) {
      warnings.push({ entryId: e.id, entryName: e.name, message: `Large entry (~${tokens} tokens).` })
    }
  }
  return { warnings, totalTokens, activeEntries, constantEntries }
}

function summarizeScript(sc: OrbitScript, activeId: string | null) {
  const entries = sc.entries ?? []
  const code = sc.code ?? ''
  const tokens =
    sc.kind === 'lorebook'
      ? entries.reduce((sum, e) => sum + estimateTokens(e.content), 0)
      : estimateTokens(code)
  return {
    id: sc.id,
    name: sc.name,
    kind: sc.kind,
    theme: sc.color || 'purple',
    description: sc.description,
    depth: sc.depth ?? 3,
    isActiveInEditor: sc.id === activeId,
    isPublic: Boolean(sc.isPublic),
    isCodePublic: Boolean(sc.isCodePublic),
    isCommentAllowed: Boolean(sc.isCommentAllowed),
    entryCount: sc.kind === 'lorebook' ? entries.length : undefined,
    codeLines: sc.kind === 'script' ? (code ? code.split('\n').length : 0) : undefined,
    codeChars: sc.kind === 'script' ? code.length : undefined,
    tokens,
    assignedCharacters: sc.attachedCharacters.map((c) => ({ id: c.id, name: c.name || c.id })),
    updatedAt: sc.updatedAt,
  }
}

async function resolveScriptRef(
  sh: CreatorWorkerScriptsHost,
  ref?: unknown,
): Promise<{ ok: true; script: OrbitScript } | { ok: false; error: string; candidates?: { id: string; name: string; kind: string }[] }> {
  const raw = typeof ref === 'string' ? ref.trim() : ''
  const targetId = raw || sh.getActiveScriptId() || ''
  if (!targetId) {
    const all = sh.listScripts()
    return {
      ok: false,
      error: 'No script_id provided and no script is currently open in the editor. Pass script_id or call script_list first.',
      candidates: all.slice(0, 15).map((s) => ({ id: s.id, name: s.name, kind: s.kind })),
    }
  }

  let found = sh.getScript(targetId)
  if (!found) {
    const all = sh.listScripts()
    const lower = targetId.toLowerCase()
    const exactTitle = all.filter((s) => s.name.toLowerCase() === lower)
    if (exactTitle.length === 1) {
      found = exactTitle[0]
    } else {
      const partial = all.filter((s) => s.name.toLowerCase().includes(lower) || s.id.toLowerCase() === lower)
      if (partial.length === 1) {
        found = partial[0]
      } else if (partial.length > 1) {
        return {
          ok: false,
          error: `Ambiguous script reference "${targetId}". Specify exact script_id.`,
          candidates: partial.slice(0, 10).map((s) => ({ id: s.id, name: s.name, kind: s.kind })),
        }
      }
    }
  }

  if (!found) {
    const all = sh.listScripts()
    return {
      ok: false,
      error: `Script "${targetId}" not found.`,
      candidates: all.slice(0, 15).map((s) => ({ id: s.id, name: s.name, kind: s.kind })),
    }
  }

  // Hydrate full detail if entries/code haven't been loaded yet
  const needsHydrate =
    (found.kind === 'lorebook' && found.entries === undefined) ||
    (found.kind === 'script' && found.code === undefined)
  if (needsHydrate) {
    const hydrated = await sh.hydrateScript(found.id).catch(() => null)
    if (hydrated) found = hydrated
  }

  return { ok: true, script: found }
}

function resolveCharacterRefs(
  h: CreatorWorkerHost,
  refs: string[],
): { ok: true; ids: string[]; resolved: { id: string; name: string }[] } | { ok: false; error: string; available: { id: string; name: string }[] } {
  const mine = h.listMyCards('')
  const ids: string[] = []
  const resolved: { id: string; name: string }[] = []

  for (const raw of refs) {
    const q = String(raw || '').trim()
    if (!q) continue
    const lower = q.toLowerCase()
    const byId = mine.find((c) => c.id.toLowerCase() === lower)
    if (byId) {
      if (!ids.includes(byId.id.toLowerCase())) {
        ids.push(byId.id.toLowerCase())
        resolved.push({ id: byId.id, name: byId.name })
      }
      continue
    }
    const exactName = mine.filter((c) => c.name.toLowerCase() === lower)
    if (exactName.length === 1) {
      const m = exactName[0]
      if (!ids.includes(m.id.toLowerCase())) {
        ids.push(m.id.toLowerCase())
        resolved.push({ id: m.id, name: m.name })
      }
      continue
    }
    const fuzzy = mine.filter((c) => c.name.toLowerCase().includes(lower))
    if (fuzzy.length === 1) {
      const m = fuzzy[0]
      if (!ids.includes(m.id.toLowerCase())) {
        ids.push(m.id.toLowerCase())
        resolved.push({ id: m.id, name: m.name })
      }
      continue
    }
    return {
      ok: false,
      error:
        fuzzy.length > 1
          ? `Ambiguous character "${q}". Use exact bot_id from available.`
          : `Character "${q}" not found in My Characters. Only characters you own can be assigned to scripts.`,
      available: mine.slice(0, 30).map((c) => ({ id: c.id, name: c.name })),
    }
  }

  return { ok: true, ids, resolved }
}

function buildScriptWorkerTools(h: CreatorWorkerHost, sh: CreatorWorkerScriptsHost): Tool[] {
  const json = (v: unknown) => JSON.stringify(v, null, 2)

  return [
    {
      name: 'creator_get_bot_card',
      description:
        'Fetch the FULL character definition (name, chatName, description, personality, scenario, greetings, exampleDialogs, tags) for any owned or assigned bot by bot_id or name. Always call this before writing lorebook entries or JS scripts for a character so you cross-reference real canon instead of guessing.',
      input: {
        bot: { type: 'string', description: 'Bot UUID or character name from My Characters' },
      },
      required: ['bot'],
      run: async (args) => {
        const ref = typeof args.bot === 'string' ? args.bot.trim() : ''
        if (!ref) return json({ ok: false, error: 'Missing bot name or ID.' })
        const mine = h.listMyCards('')
        const lower = ref.toLowerCase()
        const match =
          mine.find((c) => c.id.toLowerCase() === lower) ??
          mine.find((c) => c.name.toLowerCase() === lower) ??
          mine.find((c) => c.name.toLowerCase().includes(lower))
        const botId = match?.id || ref
        const full = await sh.getBotCard(botId)
        if (!full) {
          return json({
            ok: false,
            error: `Could not load character "${ref}".`,
            available: mine.slice(0, 25).map((c) => ({ id: c.id, name: c.name })),
          })
        }
        return json({
          ok: true,
          bot: {
            id: full.id,
            name: full.name,
            chatName: full.chatName || full.name,
            description: full.description || '',
            personality: full.personality || '',
            scenario: full.scenario || '',
            firstMessage: full.firstMessage || '',
            greetings: (full.greetings ?? []).map((g, i) => ({ index: i, text: g.text })),
            exampleDialogs: full.exampleDialogs || '',
            tags: full.tags ?? [],
            tokens: full.tokens,
            definitionPrivate: Boolean(full.definitionPrivate),
          },
        })
      },
    },
    ...(h.fetchBotReviews
      ? [
          {
            name: 'creator_get_bot_comments',
            description:
              'Read comments/reviews on any JanitorAI character (by bot UUID, URL, or character name from My Characters), including overall thumbs-up/down counts, pinned status, per-comment likes, and nested replies with their likes.',
            input: {
              bot: { type: 'string', description: 'Bot UUID, JanitorAI URL, or character name from My Characters' },
              page: { type: 'number', description: 'Page number (default 1)' },
              size: { type: 'number', description: 'Comments per page (default 20, max 50)' },
              sortBy: { type: 'string', enum: ['likes', 'latest', 'oldest'], description: 'Sort order (default likes)' },
              includeReplies: {
                type: 'boolean',
                description: 'Auto-fetch nested replies (and their likes) for comments that have replies (default true)',
              },
            },
            required: ['bot'],
            run: async (args: Record<string, unknown>) => {
              const ref = typeof args.bot === 'string' ? args.bot.trim() : ''
              if (!ref) return json({ ok: false, error: 'Missing bot name, URL, or ID.' })
              const mine = h.listMyCards('')
              const lower = ref.toLowerCase()
              const match =
                mine.find((c) => c.id.toLowerCase() === lower) ??
                mine.find((c) => c.name.toLowerCase() === lower) ??
                mine.find((c) => c.name.toLowerCase().includes(lower))
              const botId = match?.id || ref
              const page = Math.max(1, Number(args.page ?? 1) || 1)
              const size = Math.max(1, Math.min(50, Number(args.size ?? 20) || 20))
              const sortBy: 'likes' | 'latest' | 'oldest' =
                args.sortBy === 'latest' || args.sortBy === 'oldest' ? args.sortBy : 'likes'
              const includeReplies = args.includeReplies !== false

              const res = await h.fetchBotReviews!(botId, page, size, sortBy)
              if (!res.ok) {
                return json({ ok: false, botId, error: res.error || 'Failed to fetch bot comments.' })
              }

              const repliesByReviewId = new Map<string, OrbitReviewReply[]>()
              if (includeReplies && h.fetchReviewReplies) {
                const withReplies = res.reviews.filter((r) => (r.commentCount ?? 0) > 0).slice(0, 15)
                const fetched = await Promise.all(
                  withReplies.map(async (r) => {
                    const rr = await h.fetchReviewReplies!(r.id).catch(() => ({
                      ok: false,
                      reviewId: r.id,
                      replies: [] as OrbitReviewReply[],
                    }))
                    return [r.id, rr.replies] as const
                  }),
                )
                for (const [rid, list] of fetched) repliesByReviewId.set(rid, list)
              }

              return json({
                ok: true,
                botId: res.botId,
                botName: match?.name,
                page: res.page,
                size: res.size,
                sortBy: res.sortBy,
                total: res.total,
                hasMore: res.hasMore,
                counts: res.counts,
                comments: res.reviews.map((r) => ({
                  id: r.id,
                  author: r.user?.name || 'Anonymous',
                  authorId: r.user?.id || '',
                  isVerified: Boolean(r.user?.isVerified),
                  isPinned: Boolean(r.isPinned),
                  isPositive: Boolean(r.isLike),
                  content: r.content,
                  likeCount: r.likeCount,
                  dislikeCount: r.dislikeCount,
                  repliesCount: r.commentCount,
                  createdAt: r.createdAt,
                  replies: (repliesByReviewId.get(r.id) ?? []).map((rep) => ({
                    id: rep.id,
                    author: rep.user?.name || 'Anonymous',
                    authorId: rep.user?.id || '',
                    content: rep.content,
                    likeCount: rep.likeCount,
                    dislikeCount: rep.dislikeCount,
                    createdAt: rep.createdAt,
                  })),
                })),
              })
            },
          },
        ]
      : []),
    ...(h.fetchReviewReplies
      ? [
          {
            name: 'creator_get_comment_replies',
            description: 'Fetch all nested replies (including author, text, and likeCount) for a specific bot comment/review ID.',
            input: {
              reviewId: { type: 'string', description: 'The review/comment ID returned by creator_get_bot_comments' },
            },
            required: ['reviewId'],
            run: async (args: Record<string, unknown>) => {
              const reviewId = typeof args.reviewId === 'string' ? args.reviewId.trim() : ''
              if (!reviewId) return json({ ok: false, error: 'Missing reviewId.' })
              const res = await h.fetchReviewReplies!(reviewId)
              return json({
                ok: res.ok,
                reviewId: res.reviewId,
                count: res.replies.length,
                replies: res.replies.map((rep) => ({
                  id: rep.id,
                  author: rep.user?.name || 'Anonymous',
                  authorId: rep.user?.id || '',
                  content: rep.content,
                  likeCount: rep.likeCount,
                  dislikeCount: rep.dislikeCount,
                  createdAt: rep.createdAt,
                })),
              })
            },
          },
        ]
      : []),
    {
      name: 'script_list',
      description:
        'List all Scripts & Lorebooks in the creator’s account (with IDs, kind, theme, token count, entry count, assigned characters, and which script is currently open in the editor).',
      input: {
        query: { type: 'string', description: 'Optional search string matching script title or description' },
        kind: { type: 'string', enum: ['lorebook', 'script'], description: 'Optional filter by kind' },
      },
      run: async (args) => {
        const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
        const kind = args.kind === 'lorebook' || args.kind === 'script' ? args.kind : null
        const activeId = sh.getActiveScriptId()
        const items = sh
          .listScripts()
          .filter((s) => (!kind || s.kind === kind) && (!q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)))
          .map((s) => summarizeScript(s, activeId))
        return json({ ok: true, activeScriptId: activeId, count: items.length, scripts: items })
      },
    },
    {
      name: 'script_get',
      description:
        'Read a Script or Lorebook in full (defaults to the script currently open in the editor). For large Lorebooks pass summary_only=true or filter by entry_id/tag; for large JS scripts pass line_start/line_end.',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to the currently open script)' },
        summary_only: { type: 'boolean', description: 'For lorebooks, return entry metadata/keys/token counts without full content bodies' },
        entry_id: { type: 'string', description: 'For lorebooks, return only one specific entry by ID' },
        tag: { type: 'string', description: 'For lorebooks, filter entries by tag' },
        line_start: { type: 'number', description: 'For JS scripts, 1-based start line to slice code' },
        line_end: { type: 'number', description: 'For JS scripts, 1-based end line to slice code' },
      },
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script
        const meta = summarizeScript(sc, sh.getActiveScriptId())

        if (sc.kind === 'lorebook') {
          const allEntries = sc.entries ?? []
          const lint = lintLorebookEntries(allEntries)
          let subset = allEntries
          if (typeof args.entry_id === 'string' && args.entry_id.trim()) {
            const eid = args.entry_id.trim()
            subset = subset.filter((e) => e.id === eid)
          }
          if (typeof args.tag === 'string' && args.tag.trim()) {
            const t = args.tag.trim().toLowerCase()
            subset = subset.filter((e) => (e.tags ?? []).some((x) => x.toLowerCase() === t))
          }
          return json({
            ok: true,
            script: meta,
            lint,
            entries: args.summary_only
              ? subset.map((e, idx) => ({
                  index: idx,
                  id: e.id,
                  name: e.name,
                  enabled: e.enabled,
                  constant: e.constant,
                  keys: e.keys,
                  secondaryKeys: e.secondaryKeys ?? [],
                  tags: e.tags ?? [],
                  priority: e.priority,
                  tokens: estimateTokens(e.content),
                }))
              : subset,
          })
        }

        const fullCode = sc.code ?? ''
        const syntax = checkJsSyntax(fullCode)
        const lines = fullCode.split('\n')
        const start = typeof args.line_start === 'number' && args.line_start >= 1 ? Math.floor(args.line_start) : 1
        const end =
          typeof args.line_end === 'number' && args.line_end >= start
            ? Math.min(lines.length, Math.floor(args.line_end))
            : lines.length
        const sliced = lines
          .slice(start - 1, end)
          .map((ln, idx) => `${start + idx}: ${ln}`)
          .join('\n')

        return json({
          ok: true,
          script: meta,
          syntax,
          lineRange: { start, end, totalLines: lines.length },
          code: sliced,
        })
      },
    },
    {
      name: 'script_create',
      description:
        'Create a new Lorebook or Advanced JS Script on JanitorAI, save it locally, and open it in the editor.',
      input: {
        title: { type: 'string', description: 'Script or lorebook title (required)' },
        kind: { type: 'string', enum: ['lorebook', 'script', 'advanced'], description: 'lorebook or script/advanced (Advanced JS)' },
        theme: { type: 'string', description: 'Theme color: purple, indigo, sky, teal, green, emerald, mint, orange, sunset, red, candy' },
        description: { type: 'string', description: 'Short description of what this script/lorebook does' },
        depth: { type: 'number', description: 'Message depth (1 to 10, default 3)' },
        open_in_editor: { type: 'boolean', description: 'Open the new script in the editor immediately (default true)' },
      },
      required: ['title', 'kind'],
      run: async (args) => {
        const title = typeof args.title === 'string' ? args.title.trim() : ''
        if (!title) return json({ ok: false, error: 'Title is required.' })
        const kind = args.kind === 'script' || args.kind === 'advanced' ? 'script' : 'lorebook'
        const rawTheme = typeof args.theme === 'string' ? args.theme.trim().toLowerCase() : 'purple'
        const theme = VALID_SCRIPT_THEMES.has(rawTheme) ? rawTheme : 'purple'
        const depth = typeof args.depth === 'number' ? Math.max(1, Math.min(10, Math.round(args.depth))) : 3
        const description = typeof args.description === 'string' ? args.description.trim().slice(0, 500) : ''

        const res = await sh.createScriptUpstream({
          title,
          type: kind,
          theme,
          description,
          depth,
        })
        if (!res.ok || !res.script) {
          return json({ ok: false, error: res.error || 'Failed to create script on JanitorAI.' })
        }
        if (args.open_in_editor !== false) {
          h.emitTab('scripts')
          sh.emitScriptOpen(res.script.id, 'entries')
        }
        return json({ ok: true, script: summarizeScript(res.script, res.script.id) })
      },
    },
    {
      name: 'script_update_config',
      description:
        'Update a script or lorebook’s configuration (title, theme, description, depth, visibility flags) in the live editor. Changes appear immediately and are synced upstream when script_publish is called.',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to active open script)' },
        title: { type: 'string', description: 'New title' },
        theme: { type: 'string', description: 'Theme color (purple, indigo, sky, teal, green, emerald, mint, orange, sunset, red, candy)' },
        description: { type: 'string', description: 'Description (max 500 chars)' },
        depth: { type: 'number', description: 'Message depth (1-10)' },
        is_public: { type: 'boolean', description: 'Public visibility' },
        is_code_public: { type: 'boolean', description: 'Allow others to view source code / entries' },
        is_comment_allowed: { type: 'boolean', description: 'Allow comments on script page' },
      },
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const prev = resolved.script
        const nextTheme =
          typeof args.theme === 'string' && VALID_SCRIPT_THEMES.has(args.theme.trim().toLowerCase())
            ? args.theme.trim().toLowerCase()
            : prev.color
        if (typeof args.theme === 'string' && !VALID_SCRIPT_THEMES.has(args.theme.trim().toLowerCase())) {
          return json({
            ok: false,
            error: `Invalid theme "${args.theme}". Valid themes: ${[...VALID_SCRIPT_THEMES].join(', ')}`,
          })
        }
        const next: OrbitScript = {
          ...prev,
          name: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : prev.name,
          color: nextTheme,
          description: typeof args.description === 'string' ? args.description.slice(0, 500) : prev.description,
          depth: typeof args.depth === 'number' ? Math.max(1, Math.min(10, Math.round(args.depth))) : prev.depth,
          isPublic: typeof args.is_public === 'boolean' ? args.is_public : prev.isPublic,
          isCodePublic: typeof args.is_code_public === 'boolean' ? args.is_code_public : prev.isCodePublic,
          isCommentAllowed: typeof args.is_comment_allowed === 'boolean' ? args.is_comment_allowed : prev.isCommentAllowed,
          updatedAt: new Date().toISOString(),
        }
        const saved = sh.saveLocalScript(next)
        sh.emitScriptLive(saved, { dirty: true, snapshotReason: 'Worker updated config' })
        return json({ ok: true, script: summarizeScript(saved, sh.getActiveScriptId()) })
      },
    },
    {
      name: 'script_upsert_entries',
      description:
        'Add new Lorebook entries or surgically update existing entries by id (preserving untouched fields). Runs deterministic lorebook lint checks and updates the live editor immediately.',
      input: {
        script_id: { type: 'string', description: 'Optional lorebook ID or title (defaults to active open script)' },
        entries: {
          type: 'array',
          items: { type: 'object' },
          description:
            'Array of entry objects. Include "id" to update an existing entry (only specified fields are overwritten); omit "id" to create a new entry. Supported fields: id, name, content, keys (string[]), secondaryKeys (string[]), secondaryLogic (0=AND ANY, 1=NOT ALL, 2=NOT ANY, 3=AND ALL), enabled, constant, caseSensitive, wholeWords, priority, inclusionOrder, placement, tags (string[]), probability (0-100), minMessages, sticky, cooldown, delay, groupLabels (string[]), groupWeight, activationMode ("standard"|"advanced"), conditionScript.',
        },
      },
      required: ['entries'],
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script
        if (sc.kind !== 'lorebook') {
          return json({ ok: false, error: `"${sc.name}" is an Advanced JS script, not a Lorebook. Use script_patch_code or script_set_code instead.` })
        }
        if (!Array.isArray(args.entries) || args.entries.length === 0) {
          return json({ ok: false, error: 'entries must be a non-empty array.' })
        }

        const current = [...(sc.entries ?? [])]
        const addedIds: string[] = []
        const updatedIds: string[] = []

        for (const rawItem of args.entries) {
          if (!rawItem || typeof rawItem !== 'object') continue
          const patch = rawItem as Record<string, unknown>
          const reqId = typeof patch.id === 'string' ? patch.id.trim() : ''
          const existingIdx = reqId ? current.findIndex((e) => e.id === reqId) : -1

          if (existingIdx >= 0) {
            const base = current[existingIdx]
            const merged = normalizeLorebookEntry(
              {
                ...base,
                ...patch,
                id: base.id,
                keys: Array.isArray(patch.keys) ? patch.keys : base.keys,
                secondaryKeys: Array.isArray(patch.secondaryKeys) ? patch.secondaryKeys : base.secondaryKeys,
                tags: Array.isArray(patch.tags) ? patch.tags : base.tags,
                groupLabels: Array.isArray(patch.groupLabels) ? patch.groupLabels : base.groupLabels,
              },
              existingIdx,
            )
            current[existingIdx] = merged
            updatedIds.push(merged.id)
          } else {
            const created = normalizeLorebookEntry(
              {
                ...patch,
                id: reqId || `entry_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
              },
              current.length,
            )
            current.push(created)
            addedIds.push(created.id)
          }
        }

        const next: OrbitScript = {
          ...sc,
          entries: current,
          updatedAt: new Date().toISOString(),
        }
        const saved = sh.saveLocalScript(next)
        sh.emitScriptLive(saved, {
          dirty: true,
          snapshotReason: `Worker upserted ${addedIds.length} new / ${updatedIds.length} updated entries`,
        })
        const lint = lintLorebookEntries(current)
        return json({
          ok: true,
          scriptId: saved.id,
          addedIds,
          updatedIds,
          totalEntries: current.length,
          lint,
        })
      },
    },
    {
      name: 'script_manage_entries',
      description:
        'Delete, enable/disable, or reorder Lorebook entries by ID without resending entry text.',
      input: {
        script_id: { type: 'string', description: 'Optional lorebook ID or title (defaults to active open script)' },
        delete_ids: { type: 'array', items: { type: 'string' }, description: 'Entry IDs to delete' },
        enable_ids: { type: 'array', items: { type: 'string' }, description: 'Entry IDs to enable' },
        disable_ids: { type: 'array', items: { type: 'string' }, description: 'Entry IDs to disable' },
        reorder_ids: { type: 'array', items: { type: 'string' }, description: 'Ordered array of entry IDs to set new priority order (unlisted entries stay after in existing order)' },
      },
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script
        if (sc.kind !== 'lorebook') {
          return json({ ok: false, error: `"${sc.name}" is an Advanced JS script, not a Lorebook.` })
        }

        let current = [...(sc.entries ?? [])]
        const delSet = new Set(Array.isArray(args.delete_ids) ? args.delete_ids.map(String) : [])
        const enSet = new Set(Array.isArray(args.enable_ids) ? args.enable_ids.map(String) : [])
        const disSet = new Set(Array.isArray(args.disable_ids) ? args.disable_ids.map(String) : [])

        const beforeCount = current.length
        if (delSet.size) current = current.filter((e) => !delSet.has(e.id))
        if (enSet.size || disSet.size) {
          current = current.map((e) =>
            enSet.has(e.id) ? { ...e, enabled: true } : disSet.has(e.id) ? { ...e, enabled: false } : e,
          )
        }
        if (Array.isArray(args.reorder_ids) && args.reorder_ids.length) {
          const rank = new Map(args.reorder_ids.map((id, i) => [String(id), i]))
          current.sort((a, b) => (rank.get(a.id) ?? 99999) - (rank.get(b.id) ?? 99999))
          current = current.map((e, i) => ({ ...e, inclusionOrder: i + 1 }))
        }

        const next: OrbitScript = { ...sc, entries: current, updatedAt: new Date().toISOString() }
        const saved = sh.saveLocalScript(next)
        sh.emitScriptLive(saved, { dirty: true, snapshotReason: 'Worker managed lorebook entries' })
        return json({
          ok: true,
          scriptId: saved.id,
          deletedCount: beforeCount - current.length,
          totalEntries: current.length,
          lint: lintLorebookEntries(current),
        })
      },
    },
    {
      name: 'script_patch_code',
      description:
        'Surgically patch an Advanced JS Script by replacing an exact target snippet with replacement code. Automatically runs a JavaScript syntax check and updates the live editor immediately. Prefer this over script_set_code for existing scripts.',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to active open script)' },
        target: { type: 'string', description: 'Exact existing code snippet to replace (must match uniquely)' },
        replacement: { type: 'string', description: 'Replacement code snippet' },
      },
      required: ['target', 'replacement'],
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script
        if (sc.kind !== 'script') {
          return json({ ok: false, error: `"${sc.name}" is a Lorebook, not an Advanced JS script. Use script_upsert_entries instead.` })
        }
        const target = typeof args.target === 'string' ? args.target : ''
        const replacement = typeof args.replacement === 'string' ? args.replacement : ''
        if (!target) return json({ ok: false, error: 'target must be a non-empty string.' })

        const code = sc.code ?? ''
        const firstIdx = code.indexOf(target)
        if (firstIdx < 0) {
          return json({
            ok: false,
            error: 'target snippet not found in script. Call script_get to inspect exact lines before patching.',
            totalLines: code.split('\n').length,
          })
        }
        if (code.indexOf(target, firstIdx + 1) >= 0) {
          return json({
            ok: false,
            error: 'target snippet appears multiple times in script. Include more surrounding lines so target is unique.',
          })
        }

        const nextCode = code.slice(0, firstIdx) + replacement + code.slice(firstIdx + target.length)
        const syntax = checkJsSyntax(nextCode)
        const next: OrbitScript = { ...sc, code: nextCode, updatedAt: new Date().toISOString() }
        const saved = sh.saveLocalScript(next)
        sh.emitScriptLive(saved, { dirty: true, snapshotReason: 'Worker patched JS code' })

        return json({
          ok: true,
          scriptId: saved.id,
          syntax,
          tokens: estimateTokens(nextCode),
          lines: nextCode.split('\n').length,
          warning: !syntax.ok ? `Code saved to live editor but has a syntax error at line ${syntax.line ?? '?'}: ${syntax.error}` : undefined,
        })
      },
    },
    {
      name: 'script_set_code',
      description:
        'Replace the entire JavaScript source of an Advanced JS Script (best for new/empty scripts or full rewrites). Automatically runs a JavaScript syntax check and updates the live editor immediately.',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to active open script)' },
        code: { type: 'string', description: 'Complete JavaScript code for the script' },
      },
      required: ['code'],
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script
        if (sc.kind !== 'script') {
          return json({ ok: false, error: `"${sc.name}" is a Lorebook, not an Advanced JS script.` })
        }
        const nextCode = typeof args.code === 'string' ? args.code : ''
        if (!nextCode.trim()) {
          return json({ ok: false, error: 'code cannot be empty.' })
        }
        const syntax = checkJsSyntax(nextCode)
        const next: OrbitScript = { ...sc, code: nextCode, updatedAt: new Date().toISOString() }
        const saved = sh.saveLocalScript(next)
        sh.emitScriptLive(saved, { dirty: true, snapshotReason: 'Worker updated full JS script' })
        return json({
          ok: true,
          scriptId: saved.id,
          syntax,
          tokens: estimateTokens(nextCode),
          lines: nextCode.split('\n').length,
          warning: !syntax.ok ? `Code saved to live editor but has a syntax error at line ${syntax.line ?? '?'}: ${syntax.error}` : undefined,
        })
      },
    },
    {
      name: 'script_set_characters',
      description:
        'Assign, add, remove, or replace which of the creator’s characters this script/lorebook is attached to, and sync immediately to JanitorAI. Accepts bot UUIDs or character names.',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to active open script)' },
        mode: { type: 'string', enum: ['add', 'remove', 'replace'], description: 'add = attach bots, remove = unlink bots, replace = set exact list' },
        characters: { type: 'array', items: { type: 'string' }, description: 'Array of character UUIDs or names from My Characters (empty array with mode="replace" unlinks all)' },
      },
      required: ['mode', 'characters'],
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script
        const mode = args.mode === 'add' || args.mode === 'remove' || args.mode === 'replace' ? args.mode : 'replace'
        const rawChars = Array.isArray(args.characters) ? args.characters.map(String) : []

        const currentIds = sc.attachedCharacters.map((c) => c.id.toLowerCase())
        let nextIds: string[] = []

        if (mode === 'replace' && rawChars.length === 0) {
          nextIds = []
        } else if (mode === 'remove') {
          // For remove, match against either attachedCharacters or My Characters
          const removeIds = new Set<string>()
          for (const raw of rawChars) {
            const lower = raw.trim().toLowerCase()
            const att = sc.attachedCharacters.find(
              (c) => c.id.toLowerCase() === lower || (c.name || '').toLowerCase() === lower || (c.name || '').toLowerCase().includes(lower),
            )
            if (att) {
              removeIds.add(att.id.toLowerCase())
            } else {
              const r = resolveCharacterRefs(h, [raw])
              if (r.ok && r.ids[0]) removeIds.add(r.ids[0])
            }
          }
          nextIds = currentIds.filter((id) => !removeIds.has(id))
        } else {
          const check = resolveCharacterRefs(h, rawChars)
          if (!check.ok) return json(check)
          nextIds = mode === 'add' ? [...new Set([...currentIds, ...check.ids])] : check.ids
        }

        const res = await sh.setScriptCharactersUpstream(sc.id, nextIds)
        if (!res.ok || !res.script) {
          return json({ ok: false, error: res.error || 'Failed to sync assigned characters to JanitorAI.' })
        }
        // Preserve any unpublished live draft fields (code/entries/config) and leave dirty untouched!
        const merged: OrbitScript = {
          ...sc,
          attachedCharacters: res.script.attachedCharacters,
          characterCount: res.script.characterCount,
        }
        sh.emitScriptLive(merged)
        return json({
          ok: true,
          scriptId: merged.id,
          assignedCharacters: merged.attachedCharacters.map((c) => ({ id: c.id, name: c.name || c.id })),
        })
      },
    },
    {
      name: 'script_validate_and_test',
      description:
        'Run deterministic static checks (JS syntax check or Lorebook lint warnings) AND execute a fast sandboxed simulation against a real character card and test messages. Pushes live results directly into the editor Terminal tab with zero chat clutter.',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to active open script)' },
        bot: { type: 'string', description: 'Optional bot UUID or name to test against (defaults to first assigned bot, or synthetic character)' },
        persona_name: { type: 'string', description: 'Optional user persona name for the simulation (defaults to active/first persona)' },
        test_messages: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of test messages (strings treated as user turns, or { role: "user"|"assistant", content: string } objects).',
        },
        include_bot_stack: { type: 'boolean', description: 'If true and bot is assigned multiple scripts, run the full stack in order (default false: runs target script)' },
        mode: { type: 'string', enum: ['new', 'regenerate', 'continue', 'summary', 'suggestion', 'opening', 'arrive'], description: 'Scripts v2 context.chat.mode (default: new).' },
        picked_choice: { type: 'string', description: 'Optional Scripts v2 context.chat.picked_choice name.' },
        heard_cue: { type: 'string', description: 'Optional Scripts v2 context.chat.heard_cue name.' },
        context_length: { type: 'number', description: 'Optional context window size in tokens (default: 128000).' },
        state: { type: 'object', description: 'Optional initial context.state object for testing stateful scripts.' },
        save: { type: 'object', description: 'Optional initial context.save object for testing cross-chat player saves.' },
        scene_record: { type: 'object', description: 'Optional initial context.scene.record object.' },
        enable_state: { type: 'boolean', description: 'Enable context.state during simulation even if not saved on script config.' },
        enable_save: { type: 'boolean', description: 'Enable context.save during simulation even if not saved on script config.' },
        enable_board: { type: 'boolean', description: 'Enable context.board during simulation even if not saved on script config.' },
      },
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script

        const staticCheck =
          sc.kind === 'script'
            ? { kind: 'script', syntax: checkJsSyntax(sc.code ?? '') }
            : { kind: 'lorebook', lint: lintLorebookEntries(sc.entries ?? []) }

        // Resolve bot card for realistic personality/scenario/greetings context
        let botCard: OrbitCard | null = null
        const botRef = typeof args.bot === 'string' && args.bot.trim() ? args.bot.trim() : sc.attachedCharacters[0]?.id || ''
        if (botRef) {
          const mine = h.listMyCards('')
          const lower = botRef.toLowerCase()
          const m =
            mine.find((c) => c.id.toLowerCase() === lower) ??
            mine.find((c) => c.name.toLowerCase() === lower) ??
            mine.find((c) => c.name.toLowerCase().includes(lower))
          botCard = await sh.getBotCard(m?.id || botRef).catch(() => null)
        }

        const personas = sh.listPersonas()
        const personaName =
          typeof args.persona_name === 'string' && args.persona_name.trim()
            ? args.persona_name.trim()
            : personas[0]?.name || 'User'

        const rawMsgs = Array.isArray(args.test_messages) ? args.test_messages : []
        const messages: { role: 'user' | 'assistant'; content: string }[] = []
        if (botCard?.firstMessage && !rawMsgs.some((m) => typeof m === 'object' && m && (m as any).role === 'assistant')) {
          messages.push({ role: 'assistant', content: botCard.firstMessage })
        }
        for (const item of rawMsgs) {
          if (typeof item === 'string' && item.trim()) {
            messages.push({ role: 'user', content: item })
          } else if (item && typeof item === 'object') {
            const o = item as Record<string, unknown>
            const role = o.role === 'assistant' ? 'assistant' : 'user'
            const content = typeof o.content === 'string' ? o.content : ''
            if (content.trim()) messages.push({ role, content })
          }
        }
        if (messages.length === 0) {
          messages.push({ role: 'user', content: 'Hello! Tell me about yourself.' })
        }

        let scriptsToRun: OrbitScript[] = [sc]
        if (args.include_bot_stack === true && botCard) {
          const botIdLower = botCard.id.toLowerCase()
          const stack = sh
            .listScripts()
            .map((s) => (s.id === sc.id ? sc : s))
            .filter((s) => s.attachedCharacters.some((c) => c.id.toLowerCase() === botIdLower))
          if (stack.length) scriptsToRun = stack
        }

        const results = sh.runScriptDebug({
          scripts: scriptsToRun,
          character: {
            name: botCard?.chatName || botCard?.name || 'Test Character',
            personality: botCard?.personality || '',
            scenario: botCard?.scenario || '',
            example_dialogs: botCard?.exampleDialogs || '',
          },
          messages,
          personaName,
          ...(typeof args.mode === 'string' ? { mode: args.mode as any } : {}),
          ...(typeof args.picked_choice === 'string' ? { pickedChoice: args.picked_choice } : {}),
          ...(typeof args.heard_cue === 'string' ? { heardCue: args.heard_cue } : {}),
          ...(typeof args.context_length === 'number' ? { contextLength: args.context_length } : {}),
          ...(args.state && typeof args.state === 'object' ? { states: { [sc.id]: args.state as Record<string, unknown> } } : {}),
          ...(args.save && typeof args.save === 'object' ? { saves: { [sc.id]: args.save as Record<string, unknown> } } : {}),
          ...(args.scene_record && typeof args.scene_record === 'object' ? { sceneRecord: args.scene_record as Record<string, boolean | number | string> } : {}),
          ...(args.enable_state === true ? { enableState: true } : {}),
          ...(args.enable_save === true ? { enableSave: true } : {}),
          ...(args.enable_board === true ? { enableBoard: true } : {}),
        })

        sh.emitScriptDebugResults(results)
        return json({
          ok: true,
          scriptId: sc.id,
          testedAgainstBot: botCard ? { id: botCard.id, name: botCard.name } : null,
          personaName,
          messageCount: messages.length,
          staticCheck,
          results,
        })
      },
    },
    ...(sh.runLiveTestChatTurn
      ? [
          {
            name: 'script_live_test_chat',
            description:
              'Send a real LLM test chat message to an assigned character (reusing session_id or creating a dedicated [Worker Test] session) so you can verify how the live model responds with the script/lorebook active. Only call this when the user asks for a live RP test chat; prefer script_validate_and_test for fast sandbox checks.',
            input: {
              bot: { type: 'string', description: 'Bot UUID or name (defaults to first assigned bot of the active script)' },
              message: { type: 'string', description: 'User message to send in the test chat' },
              session_id: { type: 'string', description: 'Optional existing test chat session ID to continue' },
              persona_name: { type: 'string', description: 'Optional persona name to use' },
              model: { type: 'string', description: 'Optional model ID override' },
            },
            required: ['message'],
            run: async (args: Record<string, unknown>) => {
              const msg = typeof args.message === 'string' ? args.message.trim() : ''
              if (!msg) return json({ ok: false, error: 'message is required.' })
              let botId = ''
              const botRef = typeof args.bot === 'string' ? args.bot.trim() : ''
              if (botRef) {
                const check = resolveCharacterRefs(h, [botRef])
                if (!check.ok) return json(check)
                botId = check.ids[0]
              } else {
                const active = await resolveScriptRef(sh)
                if (active.ok && active.script.attachedCharacters[0]?.id) {
                  botId = active.script.attachedCharacters[0].id
                }
              }
              if (!botId) {
                return json({ ok: false, error: 'No bot specified and active script has no assigned characters.' })
              }
              const personas = sh.listPersonas()
              const pName = typeof args.persona_name === 'string' ? args.persona_name.trim().toLowerCase() : ''
              const persona = pName
                ? personas.find((p) => p.name.toLowerCase() === pName || p.name.toLowerCase().includes(pName))
                : personas[0]

              const out = await sh.runLiveTestChatTurn!({
                botId,
                sessionId: typeof args.session_id === 'string' ? args.session_id.trim() || undefined : undefined,
                personaId: persona?.id,
                message: msg,
                model: typeof args.model === 'string' ? args.model.trim() || undefined : undefined,
              })
              if (out.debugResults?.length) {
                sh.emitScriptDebugResults(out.debugResults)
              }
              return json(out)
            },
          } satisfies Tool,
        ]
      : []),
    {
      name: 'script_open',
      description:
        'Open a specific Script or Lorebook in the Creator Hub editor and optionally switch to a section (entries, json, characters, test, terminal).',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to active script)' },
        section: { type: 'string', enum: ['entries', 'json', 'characters', 'test', 'terminal'], description: 'Optional editor section to focus' },
      },
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sec =
          args.section === 'entries' ||
          args.section === 'json' ||
          args.section === 'characters' ||
          args.section === 'test' ||
          args.section === 'terminal'
            ? args.section
            : undefined
        h.emitTab('scripts')
        sh.emitScriptOpen(resolved.script.id, sec)
        return json({ ok: true, opened: resolved.script.id, name: resolved.script.name, section: sec ?? 'entries' })
      },
    },
    {
      name: 'script_publish',
      description:
        'Publish/sync the current local Script or Lorebook edits (code, entries, and config) upstream to JanitorAI. Checks JS syntax first and refuses to publish broken syntax unless force=true.',
      input: {
        script_id: { type: 'string', description: 'Optional script ID or title (defaults to active open script)' },
        force: { type: 'boolean', description: 'Force publish even if static checks warn (default false)' },
      },
      run: async (args) => {
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const sc = resolved.script

        if (sc.kind === 'script') {
          const syntax = checkJsSyntax(sc.code ?? '')
          if (!syntax.ok && args.force !== true) {
            return json({
              ok: false,
              error: `Refused to publish: JavaScript syntax error at line ${syntax.line ?? '?'}: ${syntax.error}. Fix the error first.`,
              syntax,
            })
          }
        }

        const patch: OrbitUpdateScriptInput = {
          title: sc.name,
          description: sc.description,
          theme: sc.color || 'purple',
          depth: sc.depth ?? 3,
          isPublic: sc.isPublic,
          isCodePublic: sc.isCodePublic,
          isCommentAllowed: sc.isCommentAllowed,
          ...(sc.kind === 'lorebook'
            ? {
                entries: sc.entries ?? [],
                scriptPayload: serializeLorebookEntriesForJanitor(sc.entries ?? []),
              }
            : {
                code: sc.code ?? '',
              }),
        }

        const res = await sh.updateScriptUpstream(sc.id, patch)
        if (!res.ok || !res.script) {
          return json({ ok: false, error: res.error || 'Failed to publish script to JanitorAI.' })
        }
        sh.emitScriptLive(res.script, { dirty: false, snapshotReason: 'Worker published to JanitorAI' })
        return json({ ok: true, published: true, script: summarizeScript(res.script, sh.getActiveScriptId()) })
      },
    },
    {
      name: 'script_delete',
      description:
        'Permanently delete a Script or Lorebook on JanitorAI and locally. ALWAYS ask the user for explicit confirmation first and pass confirm=true.',
      input: {
        script_id: { type: 'string', description: 'Script ID or exact title to delete' },
        confirm: { type: 'boolean', description: 'Must be true after explicit user confirmation' },
      },
      required: ['script_id', 'confirm'],
      run: async (args) => {
        if (args.confirm !== true) {
          return json({ ok: false, error: 'Deletion aborted: confirm=true is required after explicit user confirmation.' })
        }
        const resolved = await resolveScriptRef(sh, args.script_id)
        if (!resolved.ok) return json(resolved)
        const res = await sh.deleteScriptUpstream(resolved.script.id)
        if (!res.ok) return json({ ok: false, error: res.error || 'Failed to delete script.' })
        return json({ ok: true, deletedId: resolved.script.id, deletedName: resolved.script.name })
      },
    },
  ]
}

function buildLoregateWorkerTools(h: CreatorWorkerHost, lh: CreatorWorkerLoregateHost): Tool[] {
  const json = (v: unknown) => JSON.stringify(v, null, 2)

  return [
    {
      name: 'loregate_get_watch_state',
      description:
        'Read what is currently loaded and playing in the Loregate Watch player: anime title/ID, episode list, active episode number/title, exact playback timestamp, duration, play/pause state, OP/ED skip markers, and whether subtitles are available.',
      input: {},
      run: async () => {
        const st = lh.getWatchState()
        return json({
          ok: true,
          active: st.active,
          anime: st.anime,
          episodeCount: st.episodes.length,
          episodes: st.episodes.slice(0, 60).map((e) => ({ epNo: e.epNo, title: e.title || `Episode ${e.epNo}` })),
          playing: st.playing
            ? {
                epNo: st.playing.epNo,
                epTitle: st.playing.epTitle,
                mode: st.playing.mode,
                quality: st.playing.quality,
                malId: st.playing.malId,
                hasSubtitles: Boolean(st.playing.subtitleProxyUrl),
                skipTimes: st.playing.skipTimes ?? [],
              }
            : null,
          currentTime: Math.round(st.currentTime * 10) / 10,
          currentTimeFormatted: formatLoregateTime(st.currentTime),
          duration: Math.round(st.duration * 10) / 10,
          durationFormatted: formatLoregateTime(st.duration),
          paused: st.paused,
        })
      },
    },
    {
      name: 'loregate_get_subtitles',
      description:
        'Read the real English subtitle transcript from the Loregate Watch episode so you can extract exact canon dialogue, speech patterns, quotes, and plot details. Supports reading around the current playback timestamp (default), a specific time range, keyword search across the episode, or the full episode transcript. Can also read another episode of the current anime by passing ep_no.',
      input: {
        mode: {
          type: 'string',
          enum: ['around_now', 'range', 'search', 'full'],
          description: 'around_now (default: ±window/2 around currentTime), range (start_seconds..end_seconds), search (keyword match with ±2 context cues), or full (entire episode)',
        },
        window_seconds: {
          type: 'number',
          description: 'Total seconds window around currentTime for mode="around_now" (default 120, i.e. ±60s)',
        },
        start_seconds: {
          type: 'number',
          description: 'Start timestamp in seconds for mode="range"',
        },
        end_seconds: {
          type: 'number',
          description: 'End timestamp in seconds for mode="range"',
        },
        query: {
          type: 'string',
          description: 'Keyword or phrase to search inside the episode subtitles (automatically switches mode to "search" if provided)',
        },
        ep_no: {
          type: 'string',
          description: 'Optional episode number of the currently loaded anime to fetch subtitles for without switching the player',
        },
      },
      required: [],
      run: async (args) => {
        const st = lh.getWatchState()
        const reqEp = typeof args.ep_no === 'string' && args.ep_no.trim() ? args.ep_no.trim() : null
        let subUrl = st.playing?.subtitleProxyUrl || ''
        let targetEp = st.playing?.epNo || ''

        if (reqEp && reqEp !== st.playing?.epNo) {
          if (!st.anime) {
            return json({ ok: false, error: 'No anime is currently loaded in Loregate Watch.' })
          }
          const epItem = st.episodes.find((e) => e.epNo === reqEp)
          const resolved = await lh.resolveStream({
            animeId: st.anime.id,
            epNo: reqEp,
            epId: epItem?.epId,
            mode: 'sub',
          })
          if (!resolved.ok || !resolved.subtitleProxyUrl) {
            return json({ ok: false, error: resolved.error || `No subtitles found for Episode ${reqEp}.` })
          }
          subUrl = resolved.subtitleProxyUrl
          targetEp = reqEp
        } else if (!subUrl && st.anime && st.playing?.epNo && st.playing.mode === 'dub') {
          // If user is watching DUB, transparently pull the SUB track for the same episode
          const epItem = st.episodes.find((e) => e.epNo === st.playing!.epNo)
          const resolved = await lh.resolveStream({
            animeId: st.anime.id,
            epNo: st.playing.epNo,
            epId: epItem?.epId,
            mode: 'sub',
          })
          if (resolved.ok && resolved.subtitleProxyUrl) {
            subUrl = resolved.subtitleProxyUrl
          }
        }

        if (!subUrl) {
          return json({
            ok: false,
            error: 'No subtitle track is available right now. Load an anime episode in Loregate Watch first.',
          })
        }

        const fetched = await lh.fetchSubtitles(subUrl)
        if (!fetched.ok) {
          return json({ ok: false, error: fetched.error || 'Failed to fetch subtitles.' })
        }

        const cues = fetched.cues
        const query = typeof args.query === 'string' ? args.query.trim() : ''
        const mode = query
          ? 'search'
          : args.mode === 'range' || args.mode === 'search' || args.mode === 'full'
            ? args.mode
            : 'around_now'

        const fmtLine = (c: SubtitleCue) => `[${c.startFormatted}] ${c.text}`

        if (mode === 'search') {
          if (!query) return json({ ok: false, error: 'query is required when mode="search".' })
          const lower = query.toLowerCase()
          const hitIndices = new Set<number>()
          const matchedStarts: number[] = []
          for (let i = 0; i < cues.length; i++) {
            if (cues[i].text.toLowerCase().includes(lower)) {
              matchedStarts.push(cues[i].start)
              for (let j = Math.max(0, i - 2); j <= Math.min(cues.length - 1, i + 2); j++) {
                hitIndices.add(j)
              }
            }
          }
          const picked = [...hitIndices].sort((a, b) => a - b).slice(0, 120).map((i) => cues[i])
          return json({
            ok: true,
            anime: st.anime?.title ?? null,
            epNo: targetEp,
            mode: 'search',
            query,
            matchCount: matchedStarts.length,
            firstMatchSeconds: matchedStarts[0] ?? null,
            firstMatchFormatted: matchedStarts[0] !== undefined ? formatLoregateTime(matchedStarts[0]) : null,
            transcript: picked.map(fmtLine).join('\n'),
          })
        }

        if (mode === 'full') {
          const lines = cues.map(fmtLine)
          const joined = lines.join('\n')
          const maxChars = 24_000
          const truncated = joined.length > maxChars
          return json({
            ok: true,
            anime: st.anime?.title ?? null,
            epNo: targetEp,
            mode: 'full',
            totalCues: cues.length,
            truncated,
            transcript: truncated ? joined.slice(0, maxChars) + '\n…(truncated; use mode="range" or mode="search" for specific parts)' : joined,
          })
        }

        if (mode === 'range') {
          const startSec = Math.max(0, Number(args.start_seconds) || 0)
          const endSec = Number(args.end_seconds) > startSec ? Number(args.end_seconds) : startSec + 180
          const picked = cues.filter((c) => c.end >= startSec && c.start <= endSec)
          return json({
            ok: true,
            anime: st.anime?.title ?? null,
            epNo: targetEp,
            mode: 'range',
            range: `${formatLoregateTime(startSec)} – ${formatLoregateTime(endSec)}`,
            cueCount: picked.length,
            transcript: picked.map(fmtLine).join('\n'),
          })
        }

        // Default: around_now
        const win = Math.max(20, Math.min(600, Number(args.window_seconds) || 120))
        const center = reqEp && reqEp !== st.playing?.epNo ? 0 : st.currentTime
        const startSec = Math.max(0, center - win / 2)
        const endSec = center + win / 2
        const picked = cues.filter((c) => c.end >= startSec && c.start <= endSec)
        return json({
          ok: true,
          anime: st.anime?.title ?? null,
          epNo: targetEp,
          mode: 'around_now',
          currentTime: Math.round(center * 10) / 10,
          currentTimeFormatted: formatLoregateTime(center),
          range: `${formatLoregateTime(startSec)} – ${formatLoregateTime(endSec)}`,
          cueCount: picked.length,
          transcript: picked.map(fmtLine).join('\n'),
        })
      },
    },
    {
      name: 'loregate_capture_frame',
      description:
        'Capture a clean frame screenshot directly from the Loregate Watch video player so you can visually inspect a character’s face, outfit, expression, lighting, or setting. Optionally seek to a specific timestamp first. Also saves the full-res frame to the workspace so you can upload it with creator_upload_image if requested.',
      input: {
        timestamp_seconds: {
          type: 'number',
          description: 'Optional timestamp in seconds to seek to before capturing (omit to capture the current live frame)',
        },
        save_to_workspace: {
          type: 'boolean',
          description: 'Save a PNG copy under <workspace>/loregate-frames/ (default true) so it can be reused or uploaded as an avatar/bio image',
        },
      },
      required: [],
      run: async (args) => {
        const res = await lh.sendPlayerCommand('capture_frame', {
          timestamp: typeof args.timestamp_seconds === 'number' && Number.isFinite(args.timestamp_seconds)
            ? Math.max(0, args.timestamp_seconds)
            : undefined,
        })
        if (!res?.ok || typeof res.dataUrl !== 'string') {
          return json({
            ok: false,
            error: typeof res?.error === 'string' ? res.error : 'Could not capture frame from Loregate Watch player.',
          })
        }

        const dataUrl = res.dataUrl
        const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
        if (!match) {
          return json({ ok: false, error: 'Invalid frame image payload returned by player.' })
        }
        const mime = match[1]
        const base64 = match[2]

        let savedPath: string | null = null
        if (args.save_to_workspace !== false && h.workspace) {
          try {
            const dir = join(h.workspace, 'loregate-frames')
            mkdirSync(dir, { recursive: true })
            const safeAnime = String(res.animeTitle || 'anime')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .slice(0, 48) || 'anime'
            const epPart = res.epNo ? `ep${String(res.epNo).replace(/[^0-9a-zA-Z_-]/g, '')}` : 'frame'
            const tsPart = String(res.formattedTime || '00-00').replace(/:/g, 'm') + 's'
            const ext = mime === 'image/png' ? 'png' : 'jpg'
            savedPath = join(dir, `${safeAnime}-${epPart}-${tsPart}.${ext}`)
            writeFileSync(savedPath, Buffer.from(base64, 'base64'))
          } catch {
            savedPath = null
          }
        }

        return {
          text: json({
            ok: true,
            anime: res.animeTitle ?? null,
            epNo: res.epNo ?? null,
            timestamp: res.timestamp ?? null,
            formattedTime: res.formattedTime ?? null,
            width: res.width ?? null,
            height: res.height ?? null,
            savedPath,
          }),
          images: [{ data: base64, mime }],
        }
      },
    },
    {
      name: 'loregate_control_player',
      description:
        'Control the live Loregate Watch player: search for an anime, load an anime & episode, switch episodes, seek to a timestamp, or play/pause. Use action="search" to find anime IDs, action="load_anime" to open an anime (and optionally start an episode), action="play_episode" to switch episodes on the current anime, or action="seek" / "play" / "pause" / "toggle_play".',
      input: {
        action: {
          type: 'string',
          enum: ['search', 'load_anime', 'play_episode', 'seek', 'play', 'pause', 'toggle_play'],
          description: 'Player action to perform',
        },
        query: {
          type: 'string',
          description: 'Anime title to search (for action="search" or action="load_anime" when anime_id is omitted)',
        },
        anime_id: {
          type: 'string',
          description: 'HiAnime ID from action="search" (for action="load_anime")',
        },
        ep_no: {
          type: 'string',
          description: 'Episode number to play (e.g. "1", "4") for action="load_anime" or action="play_episode"',
        },
        mode: {
          type: 'string',
          enum: ['sub', 'dub'],
          description: 'Optional audio mode override ("sub" or "dub")',
        },
        timestamp_seconds: {
          type: 'number',
          description: 'Timestamp in seconds for action="seek" (or optional seek target after loading an episode)',
        },
      },
      required: ['action'],
      run: async (args) => {
        const action = String(args.action || '').trim()
        if (action === 'search') {
          const q = typeof args.query === 'string' ? args.query.trim() : ''
          if (!q) return json({ ok: false, error: 'query is required for action="search".' })
          const results = await lh.searchAnime(q)
          return json({ ok: true, query: q, count: results.length, results: results.slice(0, 15) })
        }

        if (action === 'load_anime') {
          let anime: AniSearchResult | null = null
          const animeId = typeof args.anime_id === 'string' ? args.anime_id.trim() : ''
          const query = typeof args.query === 'string' ? args.query.trim() : ''
          if (query) {
            const results = await lh.searchAnime(query)
            anime = (animeId ? results.find((r) => r.id === animeId) : null) ?? results[0] ?? null
          }
          if (!anime && animeId) {
            anime = { id: animeId, title: query || animeId }
          }
          if (!anime) {
            return json({ ok: false, error: 'Provide query or anime_id to load an anime.' })
          }
          h.emitTab('loregate')
          const res = await lh.sendPlayerCommand('load_anime', {
            anime,
            epNo: typeof args.ep_no === 'string' && args.ep_no.trim() ? args.ep_no.trim() : '1',
            mode: args.mode === 'dub' ? 'dub' : args.mode === 'sub' ? 'sub' : undefined,
            timestamp: typeof args.timestamp_seconds === 'number' && Number.isFinite(args.timestamp_seconds)
              ? Math.max(0, args.timestamp_seconds)
              : undefined,
          })
          return json(res)
        }

        if (action === 'play_episode') {
          const epNo = typeof args.ep_no === 'string' ? args.ep_no.trim() : ''
          if (!epNo) return json({ ok: false, error: 'ep_no is required for action="play_episode".' })
          h.emitTab('loregate')
          const res = await lh.sendPlayerCommand('play_episode', {
            epNo,
            mode: args.mode === 'dub' ? 'dub' : args.mode === 'sub' ? 'sub' : undefined,
            timestamp: typeof args.timestamp_seconds === 'number' && Number.isFinite(args.timestamp_seconds)
              ? Math.max(0, args.timestamp_seconds)
              : undefined,
          })
          return json(res)
        }

        if (action === 'seek') {
          const ts = Number(args.timestamp_seconds)
          if (!Number.isFinite(ts) || ts < 0) {
            return json({ ok: false, error: 'timestamp_seconds (non-negative number) is required for action="seek".' })
          }
          const res = await lh.sendPlayerCommand('seek', { timestamp: ts })
          return json(res)
        }

        if (action === 'play' || action === 'pause' || action === 'toggle_play') {
          const res = await lh.sendPlayerCommand(action)
          return json(res)
        }

        return json({ ok: false, error: `Unknown action "${action}".` })
      },
    },
    {
      name: 'loregate_get_comments',
      description:
        'Read episode comments for the currently watched anime episode (or a specified anime_title + ep_no) to see fan reactions, favorite quotes, character impressions, and scene highlights.',
      input: {
        sort: {
          type: 'string',
          enum: ['top', 'newest', 'oldest'],
          description: 'Sort order (default "top")',
        },
        limit: {
          type: 'integer',
          description: 'Number of comments to fetch (default 15, max 45)',
        },
        ep_no: {
          type: 'string',
          description: 'Optional episode number (defaults to currently playing episode)',
        },
        anime_title: {
          type: 'string',
          description: 'Optional anime title (defaults to currently loaded anime)',
        },
      },
      required: [],
      run: async (args) => {
        const st = lh.getWatchState()
        const animeTitle =
          typeof args.anime_title === 'string' && args.anime_title.trim()
            ? args.anime_title.trim()
            : st.anime?.title || ''
        const epNo =
          typeof args.ep_no === 'string' && args.ep_no.trim()
            ? args.ep_no.trim()
            : st.playing?.epNo || '1'
        if (!animeTitle) {
          return json({ ok: false, error: 'No anime is loaded in Loregate Watch and no anime_title was provided.' })
        }
        const sort = args.sort === 'newest' || args.sort === 'oldest' ? args.sort : 'top'
        const limit = Math.max(5, Math.min(45, Number(args.limit) || 15))
        const pagesNeeded = Math.ceil(limit / 5)

        let slug = !args.anime_title ? st.commentsSlug : undefined
        const collected: ReanimeCommentsPage['comments'] = []
        let total = 0
        let hasMore = false

        for (let p = 1; p <= pagesNeeded; p++) {
          const res = await lh.fetchComments({ animeTitle, epNo, page: p, sort, slug })
          if (!res.ok) {
            if (p === 1) return json({ ok: false, error: res.error || 'Failed to load comments.' })
            break
          }
          if (res.slug) slug = res.slug
          total = res.total
          hasMore = res.hasMore
          collected.push(...res.comments)
          if (!res.hasMore || collected.length >= limit) break
        }

        const seen = new Set<string>()
        const deduped = collected
          .filter((c) => {
            if (seen.has(c.id)) return false
            seen.add(c.id)
            return true
          })
          .slice(0, limit)

        return json({
          ok: true,
          animeTitle,
          epNo,
          sort,
          total,
          hasMore,
          count: deduped.length,
          comments: deduped.map((c) => ({
            author: c.author,
            time: c.time,
            content: c.content,
            likes: c.likes,
            replyCount: c.replyCount,
            isSpoiler: Boolean(c.isSpoiler),
          })),
        })
      },
    },
    {
      name: 'loregate_list_vaults',
      description:
        'List all extracted Loregate Wiki & Canon Vaults on disk (each series folder with its Characters, Story-Arcs, Lore, Subtitles, and Manga counts).',
      input: {
        root_dir: {
          type: 'string',
          description: 'Optional custom root folder path (defaults to <workspace>/Loregate)',
        },
      },
      required: [],
      run: async (args) => {
        const rawRoot = typeof args.root_dir === 'string' && args.root_dir.trim() ? args.root_dir.trim() : ''
        const root = rawRoot
          ? resolveVaultPathInsideWorkspace(rawRoot, h.workspace)
          : join(h.workspace, 'Loregate')
        if (!root) return json({ ok: false, error: 'root_dir must be inside the active workspace.' })
        const vaults = listLoregateVaults(root)
        return json({ ok: true, root, count: vaults.length, vaults })
      },
    },
    {
      name: 'loregate_search_vault',
      description:
        'Full-text search across all extracted Wiki Markdown pages and episode Subtitle transcripts inside a Loregate Canon Vault. Use this to find exact canon facts, character quotes, abilities, or lore before writing character cards or lorebooks.',
      input: {
        vault: {
          type: 'string',
          description: 'Vault series name (e.g. "Jujutsu Kaisen") or path inside the workspace Loregate folder',
        },
        query: {
          type: 'string',
          description: 'Keyword or phrase to search for across the vault',
        },
        limit: {
          type: 'integer',
          description: 'Maximum matching files to return (default 20, max 40)',
        },
      },
      required: ['vault', 'query'],
      run: async (args) => {
        const ref = typeof args.vault === 'string' ? args.vault.trim() : ''
        const query = typeof args.query === 'string' ? args.query.trim() : ''
        if (!ref || !query) return json({ ok: false, error: 'vault and query are required.' })
        const vaultPath = resolveVaultPathInsideWorkspace(ref, h.workspace)
        if (!vaultPath) return json({ ok: false, error: 'vault path must be inside the active workspace.' })
        const limit = Math.max(1, Math.min(40, Number(args.limit) || 20))
        const hits = searchVaultFiles(vaultPath, query, limit)
        return json({ ok: true, vaultPath, query, count: hits.length, hits })
      },
    },
    {
      name: 'loregate_read_vault_page',
      description:
        'Read the full Markdown/text content of a specific Wiki page or Subtitle transcript inside an extracted Loregate Canon Vault (or list its files if rel_path is omitted).',
      input: {
        vault: {
          type: 'string',
          description: 'Vault series name (e.g. "Jujutsu Kaisen") or path inside the workspace Loregate folder',
        },
        rel_path: {
          type: 'string',
          description: 'Relative path inside the vault (e.g. "Wiki/Characters/Satoru Gojo.md" or "Subtitles/Ep 01.txt"). Omit to list available files.',
        },
      },
      required: ['vault'],
      run: async (args) => {
        const ref = typeof args.vault === 'string' ? args.vault.trim() : ''
        if (!ref) return json({ ok: false, error: 'vault is required.' })
        const vaultPath = resolveVaultPathInsideWorkspace(ref, h.workspace)
        if (!vaultPath) return json({ ok: false, error: 'vault path must be inside the active workspace.' })
        const rel = typeof args.rel_path === 'string' ? args.rel_path.trim() : ''
        if (!rel) {
          const sections = listVaultFiles(vaultPath)
          return json({
            ok: true,
            vaultPath,
            sections: sections.map((s) => ({
              section: s.section,
              count: s.files.length,
              files: s.files.slice(0, 60).map((f) => f.relPath),
            })),
          })
        }
        const read = readVaultFile(vaultPath, rel)
        if (!read.ok) return json(read)
        const content = read.content || ''
        const truncated = content.length > 28_000
        return json({
          ok: true,
          vaultPath,
          relPath: rel,
          truncated,
          content: truncated ? content.slice(0, 28_000) + '\n…(truncated)' : content,
        })
      },
    },
  ]
}
