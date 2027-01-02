export type OrbitTab = 'discover' | 'chats' | 'following' | 'library' | 'characters' | 'scripts' | 'loregate' | 'leaderboard' | 'media' | 'bio-editor' | 'create' | 'edit' | 'personas' | 'options'

export interface OrbitMediaFolder {
  id: string
  name: string
  parentId: string | null
}

export interface OrbitMediaFile {
  id: string
  name: string
  url: string
  folderId: string | null
  createdAt?: string
}

export interface OrbitBlockList {
  bots: string[]
  creators: string[]
  keywords: string[]
  tags: (string | number)[]
}

export type DatacatSortBy =
  | 'total_chats'
  | 'total_messages'
  | 'followers'
  | 'char_count'
  | 'avg_messages_per_chat'

export interface DatacatCreatorRow {
  creatorId: string
  userName: string
  avatar: string
  charCount: number
  followersCount: number
  totalChats: number
  totalMessages: number
  avgMessagesPerChat: number
  profileUrl: string
  profileCreatedAt: string
  extractedUpdateAt: string
  topTags: Array<{ name: string; slug: string; count: number }>
  formerName?: string
}

export interface DatacatTagOption {
  slug: string
  name: string
  creatorCount: number
  characterCount: number
}

export interface DatacatRankingParams {
  limit?: number
  offset?: number
  sortBy?: DatacatSortBy
  sortDir?: 'asc' | 'desc'
  tag?: string
  search?: string
  forceRefresh?: boolean
}

export interface DatacatRankingResult {
  ok: boolean
  error?: string
  status?: number
  list: DatacatCreatorRow[]
  total: number
  limit: number
  offset: number
  sortBy: DatacatSortBy
  sortDir: 'asc' | 'desc'
  lastUpdatedAt: string
  tags: DatacatTagOption[]
  sourceTotals?: { janitor?: number; saucepan?: number }
}

export interface DatacatCreatorRankResult {
  ok: boolean
  rank: number | null
  total: number
  typecasted?: boolean
  error?: string
}

export type DatacatArchiveSort = 'fresh' | 'popular' | 'rating' | 'chats'

export interface DatacatArchiveItem {
  id: string        // namespaced: `datacat:<rawId>` so it never collides with JanitorAI UUIDs
  rawId: string     // original UUID used for Datacat pull/download
  name: string
  chatName?: string
  avatar: string
  creatorId: string
  creatorName: string
  description: string
  isNsfw: boolean
  totalTokens: number
  permanentTokens: number
  chats: number
  messages: number
  score?: number
  hasJannyRecovery?: boolean
  ultraRecovered?: boolean
  createdAt?: string
  extractedAt?: string
}

export interface DatacatArchiveParams {
  limit?: number
  offset?: number
  sort?: DatacatArchiveSort
  sortBy?: 'chat_count' | 'creation_date'
  search?: string
  tag?: string
  creatorId?: string
  byCreator?: boolean
  availability?: 'all' | 'unavailable'
  hideDegraded?: boolean
  forceRefresh?: boolean
}

export interface DatacatCreatorInfoResult {
  ok: boolean
  creatorId: string
  userName?: string
  avatar?: string
  followersCount: number
  charCount: number
  totalChats: number
  totalMessages: number
  error?: string
  status?: number
}

export interface DatacatArchiveResult {
  ok: boolean
  items: DatacatArchiveItem[]
  count: number
  hasMore: boolean
  offset: number
  limit: number
  unavailableTotal?: number
  resolvedCreator?: { creatorId: string; userName: string }
  error?: string
  status?: number
}

export type BioNodeType =
  | 'frame'
  | 'group'
  | 'section'
  | 'slice'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'polygon'
  | 'star'
  | 'path'
  | 'text'
  | 'image'
  | 'comment'

export interface BioGradientStop {
  offset: number // 0..1
  color: string
  opacity?: number // 0..100
}

export interface BioFillLayer {
  id: string
  enabled: boolean
  type: 'solid' | 'linear' | 'radial' | 'angular' | 'image'
  color: string
  opacity: number // 0..100
  angle?: number // degrees for linear/angular
  stops?: BioGradientStop[]
  imageSrc?: string
  imageFit?: 'cover' | 'contain' | 'fill' | 'tile'
}

export interface BioStrokeLayer {
  id: string
  enabled: boolean
  color: string
  width: number
  opacity: number // 0..100
  align?: 'center' | 'inside' | 'outside'
  dashed?: boolean
  dashPattern?: number[]
}

export interface BioDropShadow {
  id?: string
  enabled: boolean
  type?: 'drop-shadow' | 'inner-shadow' | 'layer-blur' | 'background-blur'
  color: string
  x: number
  y: number
  blur: number
  spread?: number
}

export interface BioPathPoint {
  x: number
  y: number
  inX?: number
  inY?: number
  outX?: number
  outY?: number
}

export interface BioRichSpan {
  start: number
  end: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string
}

export interface BioAutoLayout {
  enabled: boolean
  direction: 'horizontal' | 'vertical'
  gap: number
  padTop: number
  padRight: number
  padBottom: number
  padLeft: number
  alignX: 'start' | 'center' | 'end'
  alignY: 'start' | 'center' | 'end'
}

export type BioConstraintH = 'left' | 'right' | 'left-right' | 'center' | 'scale'
export type BioConstraintV = 'top' | 'bottom' | 'top-bottom' | 'center' | 'scale'

export type BioBlendMode =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'

export interface BioGuide {
  id: string
  axis: 'h' | 'v'
  pos: number
}

export interface BioNode {
  id: string
  type: BioNodeType
  name: string
  parentId: string | null
  x: number
  y: number
  w: number
  h: number
  rotation?: number
  flipX?: boolean
  flipY?: boolean
  aspectLocked?: boolean
  opacity: number
  blendMode?: BioBlendMode
  radius: number
  cornerRadii?: [number, number, number, number]
  visible: boolean
  locked?: boolean
  clipContent?: boolean
  showGrid?: boolean
  gridSize?: number
  fill: string
  fillEnabled: boolean
  fillOpacity: number
  fills?: BioFillLayer[]
  stroke: string
  strokeEnabled: boolean
  strokeWidth: number
  strokes?: BioStrokeLayer[]
  shadow?: BioDropShadow
  effects?: BioDropShadow[]
  // Constraints & Auto Layout
  constraintH?: BioConstraintH
  constraintV?: BioConstraintV
  autoLayout?: BioAutoLayout
  layoutSizingH?: 'fixed' | 'hug' | 'fill'
  layoutSizingV?: 'fixed' | 'hug' | 'fill'
  // Vector path (Pen / Pencil or imported SVG <path d="..."> or Boolean op)
  points?: BioPathPoint[]
  closedPath?: boolean
  svgPath?: string
  svgPathBounds?: { x: number; y: number; w: number; h: number }
  fillRule?: 'nonzero' | 'evenodd'
  booleanOp?: 'union' | 'subtract' | 'intersect' | 'exclude'
  // Text-specific
  text?: string
  fontFamily?: string
  fontSize?: number
  fontWeight?: number
  fontStyle?: 'normal' | 'italic'
  lineHeight?: number
  letterSpacing?: number
  paragraphSpacing?: number
  textAlign?: 'left' | 'center' | 'right' | 'justify'
  textAlignVertical?: 'top' | 'middle' | 'bottom'
  textAutoResize?: 'auto-width' | 'auto-height' | 'fixed'
  textCase?: 'none' | 'upper' | 'lower' | 'title'
  textDecoration?: 'none' | 'underline' | 'line-through'
  richSpans?: BioRichSpan[]
  // Image-specific
  imageSrc?: string
  imageFit?: 'cover' | 'contain' | 'fill' | 'tile'
  // Comment-specific
  commentText?: string
}

export interface BioPage {
  id: string
  name: string
  bg: string
  bgOpacity: number
  nodes: BioNode[]
  guides?: BioGuide[]
}

export interface BioVariable {
  id: string
  name: string
  kind: 'color' | 'number' | 'string'
  value: string
}

export interface OrbitBioProject {
  id: string
  name: string
  category?: string
  pages: BioPage[]
  activePageId: string
  variables: BioVariable[]
  createdAt: number
  updatedAt: number
}

export interface OrbitSidebarCounts {
  chats: number
  following: number
  library: number
  characters: number
  scripts: number
  personas: number
}

export interface OrbitCreatorSearchHit {
  id: string
  username: string
  displayName: string
  avatar: string
  followers?: number
  totalBots?: number
  isFollowing?: boolean
  isSelf?: boolean
}

export interface OrbitGreeting {
  title: string
  text: string
}

export interface OrbitCard {
  id: string
  name: string
  chatName?: string
  avatar: string
  creatorId: string
  creatorName: string
  creatorAvatar: string
  category: string
  tags: string[]
  tokens: number
  permanentTokens?: number
  chats: number
  messages: number
  description: string
  personality: string
  scenario: string
  firstMessage: string
  greetings: OrbitGreeting[]
  exampleDialogs?: string
  isUnmasked: boolean
  definitionPrivate: boolean
  isNsfw: boolean
  isPublic?: boolean
  showDefinition?: boolean
  allowProxy?: boolean
  allowPublishedChats?: boolean
  tagIds?: number[]
  customTags?: string[]
  soundcloudTrackId?: string
  source: string
  createdAt: string
  upstreamUpdatedAt?: string
  updatedAt: number
}

export interface OrbitOfficialTag {
  id: number
  name: string
  slug: string
  description?: string
  eventId?: number | null
}

export interface OrbitCharacterTokenCounts {
  personality_tokens: number
  scenario_tokens: number
  example_dialog_tokens: number
  first_message_tokens: number
  first_messages_tokens: number[]
  total_tokens: number
  permanent_tokens: number
}

export interface OrbitCharacterDraft {
  avatar: string
  avatarUrl?: string
  name: string
  chat_name: string
  description: string
  personality: string
  scenario: string
  first_messages: string[]
  example_dialogs: string
  is_nsfw: boolean
  tag_ids: number[]
  custom_tags: string[]
  soundcloud_track_id?: string
  updatedAt: number
}

export interface OrbitEditCharacterSession {
  botId: string
  botName: string
  isPublic: boolean
  draft: OrbitCharacterDraft
  initialScriptIds: string[]
  updatedAt: number
}

export interface OrbitCharacterSettingsPatch {
  isPublic?: boolean
  showDefinition?: boolean
  allowProxy?: boolean
  allowPublishedChats?: boolean
}

export interface OrbitSoundCloudTrack {
  trackId: string
  url: string
  title: string
  artist: string
  artworkUrl: string
  durationMs: number
  isPreview?: boolean
  streamUrl?: string
  streamProtocol?: string
  streamMimeType?: string
  trackAuthorization?: string
}

export interface OrbitSpotifyTrackMeta {
  title: string
  artist: string
  artworkUrl: string
  durationMs: number
  url: string
}

export interface OrbitSoundCloudResolveResult {
  ok: boolean
  track?: OrbitSoundCloudTrack
  candidates?: OrbitSoundCloudTrack[]
  spotifyMeta?: OrbitSpotifyTrackMeta
  error?: string
}

export interface OrbitMusicSearchItem {
  id: string
  source: 'studio' | 'soundcloud'
  title: string
  artist: string
  artworkUrl: string
  durationMs: number
  album?: string
  soundcloudTrack?: OrbitSoundCloudTrack
}

export interface OrbitMusicSearchResult {
  ok: boolean
  items: OrbitMusicSearchItem[]
  error?: string
}

export interface OrbitCreatorBadge {
  name?: string
  description?: string
  image?: string
}

export interface OrbitCreator {
  id: string
  username: string
  displayName: string
  avatar: string
  banner?: string
  bio: string
  followers: number
  totalBots: number
  badges: Array<string | OrbitCreatorBadge>
  style?: Record<string, unknown>
  allPagesScraped?: boolean
  updatedAt: number
}

export interface OrbitCreatorPreviewBot {
  id: string
  name: string
  avatar: string
  chatCount?: number
}

export interface OrbitCreatorCardHit {
  id: string
  username: string
  avatar: string
  followers: number
  totalBots: number
  isVerified: boolean
  plusBadge: boolean
  previews: OrbitCreatorPreviewBot[]
}

export interface OrbitCreatorSearchParams {
  q?: string
  page?: number
  mode?: 'foryou' | 'all'
}

export interface OrbitCreatorSearchResult {
  items: OrbitCreatorCardHit[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  offline?: boolean
}

export interface OrbitNotification {
  id: string
  subject: string
  body: string
  workflow: string
  createdAt: string
  isRead: boolean
  isArchived: boolean
  redirectUrl: string
  characterId?: string
  characterName?: string
  creatorId?: string
  image?: string
  count?: number
}

export interface OrbitNotificationsResult {
  ok: boolean
  items: OrbitNotification[]
  unreadCount: number
  hasMore: boolean
  offset: number
  limit: number
  error?: string
}

export interface OrbitReviewUser {
  id: string
  name: string
  avatar: string
  plusBadge: boolean
  isVerified: boolean
}

export interface OrbitReview {
  id: string
  characterId: string
  content: string
  likeCount: number
  dislikeCount: number
  commentCount: number
  isPinned: boolean
  pinnedAt: string
  createdAt: string
  isLike: boolean
  isLikedByUser?: boolean
  user: OrbitReviewUser
}

export interface OrbitReviewReply {
  id: string
  reviewId: string
  content: string
  likeCount: number
  dislikeCount: number
  createdAt: string
  isLikedByUser?: boolean
  user: OrbitReviewUser
}

export interface OrbitReviewGifItem {
  slug: string
  contentType: string
  title: string
  animatedUrl: string
  previewUrl: string
  stillUrl: string
  width: number
  height: number
  previewWidth: number
  previewHeight: number
}

export interface OrbitPersonaGroup {
  id: string
  name: string
  color?: string
  order?: number
}

export interface OrbitPersona {
  id: string
  name: string
  avatar: string
  pronouns: string
  description: string
  groupId?: string | null
  groupName?: string
  order?: number
  isDefault?: boolean
  updatedAt: number
}

export type OrbitGlobalPromptPreset = 'Standard' | 'Ultimate' | 'Custom'

export interface OrbitChatSettings {
  model: string
  thinkingBudget: number
  globalPromptPreset: OrbitGlobalPromptPreset
  customSystemPrompt?: string
  prefill: string
  forbiddenWords: string[]
  temperature: number
  maxTokens: number
  contextSize: number
  topK: number
  topP: number
  minP: number
  repPenalty: number
  freqPenalty: number
  presPenalty: number
  memorySummary: string
  lastSummarizedMsgId?: string
  lastSummarizedHash?: string
  summaryPreset?: 'fast' | 'balanced' | 'best'
  webSearch?: boolean
  enableAutoscroll: boolean
  textStreaming: boolean
  customBg: string
  bgOpacity: number
  bgBlur: number
}

export type OrbitRpgModuleId =
  | 'episodes'
  | 'scene_psyche'
  | 'memories'
  | 'dice_stats'
  | 'gear_status'
  | 'phone_sim'

export type OrbitRpgGenrePreset = 'romance' | 'fantasy' | 'mystery' | 'custom'
export type OrbitRpgDiceMode = 'prompt' | 'auto' | 'manual'
export type OrbitRpgArcPace = 'slow' | 'medium' | 'fast'
export type OrbitRpgWeather = 'clear' | 'rain' | 'storm' | 'petals' | 'night' | 'fog'
export type OrbitRpgBodyZone = 'head' | 'torso' | 'l_arm' | 'r_arm' | 'l_leg' | 'r_leg'
export type OrbitRpgInjurySeverity = 'healthy' | 'scratched' | 'injured' | 'critical'
export type OrbitRpgCheckBand = 'crit_fail' | 'fail' | 'partial' | 'success' | 'crit_success'

export interface OrbitRpgInnerThought {
  speaker: string
  text: string
}

export interface OrbitRpgEmotionLogEntry {
  surface: string
  trueEmotion: string
  intensity: number
  trigger?: string
  clock: string
}

export interface OrbitRpgRelationshipEntry {
  delta: number
  dimension?: string
  reason: string
  clock: string
}

export interface OrbitRpgBondStats {
  affection: number
  trust: number
  chemistry: number
  comfort: number
  respect: number
  curiosity: number
  tension: number
}

export type OrbitRpgCommitmentStage = 'none' | 'dating' | 'exclusive' | 'living_together' | 'married'
export type OrbitRpgIntentId = 'flirt' | 'tease' | 'open_up' | 'reassure' | 'apologize'
export type OrbitVnAccentId = 'alabaster' | 'bone' | 'crimson' | 'amber' | 'slate' | 'jade'
export type OrbitVnMoodId = 'calm' | 'warm' | 'tense' | 'melancholy' | 'romantic' | 'combat' | 'night'
export type OrbitVnPresentationMode = 'stage' | 'log'
export type OrbitVnCharacterDisplay = 'auto' | 'portrait' | 'cinema'
export type OrbitRpgScoringMode = 'judge' | 'single_pass'
export type OrbitRpgContentRating = 'soft' | 'mature' | 'explicit'

export type OrbitVnExpressionId =
  | 'neutral'
  | 'happy'
  | 'smirk'
  | 'laughing'
  | 'sad'
  | 'crying'
  | 'angry'
  | 'annoyed'
  | 'surprised'
  | 'scared'
  | 'blush'
  | 'loving'
  | 'flirty'
  | 'smitten'
  | 'yearning'
  | 'sultry'
  | 'aroused'
  | 'embarrassed'
  | 'thinking'
  | 'determined'
  | 'sleepy'
  | 'teasing'
  | 'shy'
  | 'guilty'
  | 'relieved'

export interface OrbitVnSpriteSlot {
  url: string
  minWarmth?: number
}

export interface OrbitVnOutfitSet {
  id: string
  label: string
  minWarmth?: number
  requiredFlag?: string
  modelSelectable?: boolean
  intimateDefault?: boolean
  slots: Partial<Record<OrbitVnExpressionId, OrbitVnSpriteSlot>>
}

export interface OrbitVnSpriteMap {
  activeOutfitId: string
  outfits: Record<string, OrbitVnOutfitSet>
}

export interface OrbitVnSceneCatalogEntry {
  id: string
  label: string
  outdoor: boolean
  hasDay: boolean
  hasNight: boolean
  defaultWarmth: number
  keywords: string[]
}

export interface OrbitVnCustomScene {
  id: string
  label: string
  dayUrl: string
  nightUrl?: string
  outdoor?: boolean
  minWarmth?: number
}

export interface OrbitVnBgResolution {
  id: string
  label: string
  url: string
  isNight: boolean
  applyNightGrade: boolean
  outdoor: boolean
  source: 'tag' | 'location' | 'text' | 'world-default'
}

export interface OrbitVnSceneTag {
  expression?: string
  background?: string
  mood?: OrbitVnMoodId
  outfit?: string
  speaker?: string
}

export interface OrbitVnCgEntry {
  id: string
  title: string
  url: string
  minWarmth?: number
  requiredFlag?: string
  unlocked?: boolean
}

export interface OrbitRpgWorldClock {
  day: number
  weekdayIdx: number
  season: 'Spring' | 'Summer' | 'Autumn' | 'Winter'
  phase: 'morning' | 'afternoon' | 'evening' | 'night'
  energy: number
  maxEnergy: number
}

export interface OrbitRpgRememberedFact {
  id: string
  text: string
  clock: string
  pinned?: boolean
}

export interface OrbitRpgDateState {
  active: boolean
  title: string
  stakes: boolean
  agenda?: string
  rapport: number
  turns: number
  verdict?: 'great' | 'good' | 'awkward' | 'walkout'
}

export interface OrbitRpgAftercareState {
  active: boolean
  turnsLeft: number
  verdict?: 'tender' | 'awkward' | 'cold'
}

export interface OrbitRpgRule {
  id: string
  name: string
  enabled: boolean
  repeatable?: boolean
  fired?: boolean
  condition: {
    type: 'warmth_gte' | 'stat_gte' | 'flag_set' | 'phase_is' | 'episode_gte' | 'has_item'
    stat?: keyof OrbitRpgBondStats
    value: string | number
  }
  action: {
    type: 'set_flag' | 'remember_fact' | 'unlock_cg' | 'notify' | 'send_text'
    value: string
  }
}

export interface OrbitRpgMemoryEntry {
  id: string
  fact: string
  voice: string
  emotion?: string
  clock: string
  pinned?: boolean
}

export interface OrbitRpgBodyPartState {
  severity: OrbitRpgInjurySeverity
  note: string
}

export interface OrbitRpgActorState {
  name: string
  isUser?: boolean
  surfaceEmotion: string
  trueEmotion: string
  intensity: number
  trigger?: string
  passingMood?: string
  unmetNeed?: string
  privateIntention?: string
  bond?: OrbitRpgBondStats
  commitment?: OrbitRpgCommitmentStage
  tensionWarning?: number
  breakupScar?: boolean
  likes?: string[]
  dislikes?: string[]
  loveLanguage?: string
  expression?: OrbitVnExpressionId
  outfitId?: string
  sprites?: OrbitVnSpriteMap
  emotionLog: OrbitRpgEmotionLogEntry[]
  relationshipLabel: string
  trust: number
  relationshipLog: OrbitRpgRelationshipEntry[]
  hp: number
  maxHp: number
  energy: number
  maxEnergy: number
  stats: Record<string, number>
  body: Record<OrbitRpgBodyZone, OrbitRpgBodyPartState>
  needs: {
    hunger: number
    fatigue: number
  }
  memories: OrbitRpgMemoryEntry[]
}

export interface OrbitRpgEpisode {
  number: number
  title: string
  plan: string
  events: string[]
  summary?: string
  closedAt?: number
  messageCount: number
}

export interface OrbitRpgArc {
  id: string
  title: string
  type: string
  goals: string[]
  pace: OrbitRpgArcPace
  episodeNumbers: number[]
}

export interface OrbitRpgItem {
  id: string
  name: string
  category: string
  equipped: boolean
  keyItem: boolean
  qty: number
  note?: string
  pinned?: boolean
}

export interface OrbitRpgAbility {
  id: string
  name: string
  description: string
  cost: string
  cooldown?: string
  pinned?: boolean
}

export interface OrbitRpgPendingCheck {
  id: string
  stat: string
  dc: number
  reason: string
  actor?: string
  rolled?: boolean
  die?: number
  modifier?: number
  total?: number
  band?: OrbitRpgCheckBand
}

export interface OrbitRpgPhoneContact {
  name: string
  number: string
  unknown?: boolean
  muted?: boolean
}

export interface OrbitRpgPhoneMessage {
  id: string
  from: string
  to: string
  text: string
  clock: string
  read: boolean
  anonymous?: boolean
}

export interface OrbitRpgPhonePostReply {
  author: string
  text: string
  clock: string
}

export interface OrbitRpgPhonePost {
  id: string
  author: string
  handle: string
  text: string
  clock: string
  likes: number
  liked?: boolean
  replies: OrbitRpgPhonePostReply[]
}

export interface OrbitRpgState {
  scene: {
    location: string
    clock: string
    weather: OrbitRpgWeather
    mood: string
    bgId?: string
    vnMood?: OrbitVnMoodId
    activeSpeaker?: string
  }
  worldClock?: OrbitRpgWorldClock
  actors: Record<string, OrbitRpgActorState>
  episodes: OrbitRpgEpisode[]
  currentEpisode: number
  episodeThreshold: number
  arcs: OrbitRpgArc[]
  inventory: OrbitRpgItem[]
  currency: {
    name: string
    amount: number
  }
  abilities: OrbitRpgAbility[]
  pendingCheck?: OrbitRpgPendingCheck | null
  choices: string[]
  rememberedFacts?: OrbitRpgRememberedFact[]
  storyFlags?: string[]
  activeDate?: OrbitRpgDateState | null
  aftercare?: OrbitRpgAftercareState | null
  rules?: OrbitRpgRule[]
  customScenes?: OrbitVnCustomScene[]
  sceneWarmthLocks?: Record<string, number>
  cgGallery?: OrbitVnCgEntry[]
  bgmTracks?: Partial<Record<OrbitVnMoodId, { title: string; url: string }>>
  phone: {
    contacts: OrbitRpgPhoneContact[]
    messages: OrbitRpgPhoneMessage[]
    posts: OrbitRpgPhonePost[]
    unreadCount: number
  }
}

export interface OrbitRpgConfig {
  enabled: boolean
  preset: OrbitRpgGenrePreset
  presentation?: OrbitVnPresentationMode
  characterDisplay?: OrbitVnCharacterDisplay
  vnCharacterImage?: string
  vnPersonaImage?: string
  autoCutout?: boolean
  vnCutoutBypass?: Record<string, boolean>
  accent?: OrbitVnAccentId
  scoringMode?: OrbitRpgScoringMode
  judgeModel?: string
  contentRating?: OrbitRpgContentRating
  antiSlop?: boolean
  enableBgm?: boolean
  attachedLorebookIds?: string[]
  modules: Record<OrbitRpgModuleId, boolean>
  diceMode: OrbitRpgDiceMode
  showInnerThoughts: boolean
  showActionChips: boolean
  enableSfx: boolean
  syncWeatherToPond: boolean
}

export interface OrbitScriptV2Title {
  name: string
  title: string
  subtitle?: string
  ending?: boolean
}

export interface OrbitScriptV2Tracker {
  name: string
  label: string
  value: boolean | number | string
  max?: number
  prev?: boolean | number | string
}

export interface OrbitScriptV2Roll {
  name: string
  label: string
  sides: number
  rolls: number[]
  bonus?: number
  target?: number
}

export interface OrbitScriptV2Choice {
  name: string
  text: string
  hint?: string
  locked?: string | null
}

export interface OrbitScriptV2Game {
  name: string
  title?: string
  engine?: string
  html?: string
  css?: string
  js?: string
  data?: Record<string, unknown>
}

export interface OrbitScriptV2Snapshot {
  mood?: string
  waiting?: string
  title?: OrbitScriptV2Title
  trackers?: OrbitScriptV2Tracker[]
  rolls?: OrbitScriptV2Roll[]
  choices?: OrbitScriptV2Choice[]
  games?: OrbitScriptV2Game[]
}

export interface OrbitChatSwipe {
  id: string
  upstreamMessageId?: number
  content: string
  reasoning?: string
  timestamp: number
  rpgSnapshot?: OrbitRpgState
  rpgDelta?: string[]
  innerThoughts?: OrbitRpgInnerThought[]
  rpgCheck?: OrbitRpgPendingCheck | null
  rpgEpisodeStart?: number
  vnTag?: OrbitVnSceneTag | null
  scriptV2?: OrbitScriptV2Snapshot | null
}

export interface OrbitChatMessage {
  id: string
  upstreamMessageId?: number
  syncPending?: boolean
  role: 'user' | 'assistant'
  author: string
  avatar?: string
  content: string
  reasoning?: string
  timestamp: number
  swipes?: OrbitChatSwipe[]
  swipeIdx?: number
  rpgSnapshot?: OrbitRpgState
  rpgDelta?: string[]
  innerThoughts?: OrbitRpgInnerThought[]
  rpgCheck?: OrbitRpgPendingCheck | null
  rpgEpisodeStart?: number
  vnTag?: OrbitVnSceneTag | null
  intent?: OrbitRpgIntentId | null
  pickedChoice?: string | null
  scriptV2?: OrbitScriptV2Snapshot | null
}

export interface OrbitChatBookmark {
  id: string
  msgId: string
  label: string
  createdAt: number
}

export interface OrbitChatSession {
  id: string
  upstreamChatId?: number
  localOnly?: boolean
  parentSessionId?: string
  branchPointMsgId?: string
  branchName?: string
  bookmarks?: OrbitChatBookmark[]
  rpg?: OrbitRpgConfig
  rpgState?: OrbitRpgState
  /** Persisted JanitorAI Scripts v2 per-chat state (`context.state`, keyed by script ID). */
  scriptStates?: Record<string, Record<string, unknown>>
  /** Persisted JanitorAI Scripts v2 shared scene record (`context.scene.record`). */
  scriptSceneRecord?: Record<string, boolean | number | string>
  /** Tombstones for upstream message IDs deleted locally (prevents resurrection on hydrate & retries DELETE). */
  deletedUpstreamIds?: number[]
  botId: string
  botName: string
  botAvatar: string
  botDescription: string
  createdAt: number
  updatedAt: number
  summary: string
  lastMessagePreview?: string
  messageCount: number
  greetingIdx: number
  personaId: string
  personaName: string
  personaAvatar: string
  isPublished?: boolean
  isUnpublishedBot?: boolean
  creatorId?: string
  creatorName?: string
  messagesHydrated?: boolean
  settings: OrbitChatSettings
}

export interface OrbitChatFolder {
  id: string
  name: string
  chatCount: number
  createdAt?: string
  updatedAt?: string
}

export interface OrbitChatFolderListResult {
  ok: boolean
  folderId: string
  chatIds: number[]
  sessions: OrbitChatSession[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  error?: string
}

export interface OrbitLibraryFolder {
  id: string
  name: string
  botIds: string[]
  createdAt: number
  updatedAt: number
}

export interface OrbitIntercept {
  id: string
  botId: string
  botName: string
  model: string
  systemPrompt: string
  userPrompt: string
  detectedPersona: string
  interceptedAt: number
}

export interface OrbitAccountStatus {
  connected: boolean
  userId?: string
  username?: string
  email?: string
  avatar?: string
  expiresAt?: number
  expired?: boolean
  canRefresh?: boolean
  source?: string
}

export interface OrbitSavedAccountSummary {
  userId: string
  username: string
  email?: string
  avatar?: string
  expiresAt?: number
  expired: boolean
  canRefresh: boolean
  source: string
  active: boolean
  addedAt: number
  lastUsedAt: number
}

export interface OrbitSearchParams {
  q?: string
  sort?: 'trending24' | 'trending' | 'popular' | 'latest'
  tag?: string
  page?: number
  limit?: number
  unmaskedOnly?: boolean
  forceRefresh?: boolean
}

export interface OrbitSearchResult {
  items: OrbitCard[]
  total: number
  page: number
  pageSize?: number
  hasMore: boolean
  source: string
  offline?: boolean
}

export interface OrbitCreatorProfileResult {
  creator: OrbitCreator
  bots: OrbitCard[]
  totalBots: number
}

export interface OrbitReviewsResult {
  ok: boolean
  botId: string
  page: number
  size: number
  sortBy: 'likes' | 'latest' | 'oldest'
  counts: { likes: number; dislikes: number; total: number }
  total: number
  hasMore: boolean
  reviews: OrbitReview[]
  error?: string
}

export interface OrbitUnmaskResult {
  ok: boolean
  isUnmasked: boolean
  progress: number
  status: string
  data?: OrbitCard
  error?: string
}

export const JANITOR_CDN_URL = 'https://ella.janitorai.com'
export const JANI_WEB_URL = 'https://jani.com'
export const JANITOR_WEB_URL = 'https://janitorai.com'
export const JANITOR_SUPABASE_URL = 'https://mcmzxtzommpnxkynddbo.supabase.co'
export const JANITOR_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1jbXp4dHpvbW1wbnhreW5kZGJvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MjgzNzA3NDAsImV4cCI6MjA0Mzk0Njc0MH0.UfRPni4ga9Lmin8j0JjV5ouuK9bXp8tsqPJ8pMTDDAI'

export const ORBIT_PROXY_MODELS = ['orbit-proxy', 's-connect-proxy', 'cards-unmask-proxy'] as const

/** Optional list of creator handles/IDs hidden across Discover, Search, Following, Library, and Leaderboard. */
export const PREBANNED_CREATORS: readonly string[] = []

const PREBANNED_CREATOR_SET = new Set(
  PREBANNED_CREATORS.map((h) => h.replace(/^@+/, '').trim().toLowerCase()).filter(Boolean),
)

export function isPrebannedCreator(nameOrId?: string | null): boolean {
  const clean = String(nameOrId ?? '').replace(/^@+/, '').trim().toLowerCase()
  return clean.length > 0 && PREBANNED_CREATOR_SET.has(clean)
}

export function isCardFromPrebannedCreator(card?: Pick<OrbitCard, 'creatorId' | 'creatorName'> | null): boolean {
  if (!card) return false
  return isPrebannedCreator(card.creatorName) || isPrebannedCreator(card.creatorId)
}

export const DEFAULT_ORBIT_CHAT_SETTINGS: OrbitChatSettings = {
  model: '',
  thinkingBudget: 0,
  globalPromptPreset: 'Ultimate',
  customSystemPrompt: '',
  prefill: '',
  forbiddenWords: [],
  temperature: 1.0,
  maxTokens: 0,
  contextSize: 128000,
  topK: 0,
  topP: 0,
  minP: 0,
  repPenalty: 0,
  freqPenalty: 0,
  presPenalty: 0,
  memorySummary: '',
  enableAutoscroll: true,
  textStreaming: true,
  customBg: '',
  bgOpacity: 100,
  bgBlur: 0,
}

export interface OrbitSamplingParams {
  temperature?: number
  maxTokens?: number
  topP?: number
  topK?: number
  minP?: number
  repPenalty?: number
  freqPenalty?: number
  presPenalty?: number
}

export const ORBIT_SAMPLING_DEFAULTS_KEY = 'orbit:rp-sampling-defaults:v1'
export const ORBIT_RP_DEFAULTS_KEY = 'orbit:rp-prompt-defaults:v1'

export type OrbitPromptDefaultsPatch = Partial<
  Pick<OrbitChatSettings, 'globalPromptPreset' | 'customSystemPrompt' | 'prefill' | 'forbiddenWords' | 'webSearch'>
>

export function sanitizeOrbitPromptDefaultsPatch(raw: unknown): OrbitPromptDefaultsPatch {
  if (!raw || typeof raw !== 'object') return {}
  const src = raw as Record<string, unknown>
  const out: OrbitPromptDefaultsPatch = {}
  if (src.globalPromptPreset === 'Standard' || src.globalPromptPreset === 'Ultimate' || src.globalPromptPreset === 'Custom') {
    out.globalPromptPreset = src.globalPromptPreset
  }
  if (typeof src.customSystemPrompt === 'string') {
    out.customSystemPrompt = src.customSystemPrompt.slice(0, 24_000)
  }
  if (typeof src.prefill === 'string') {
    out.prefill = src.prefill.slice(0, 2_000)
  }
  if (Array.isArray(src.forbiddenWords)) {
    out.forbiddenWords = src.forbiddenWords
      .map((w) => String(w ?? '').trim())
      .filter(Boolean)
      .slice(0, 200)
  }
  if (typeof src.webSearch === 'boolean') {
    out.webSearch = src.webSearch
  }
  return out
}

export function isKimiModelId(modelId?: string | null): boolean {
  const clean = String(modelId ?? '').trim().toLowerCase()
  return clean.startsWith('kimi/') || clean.startsWith('kimi-') || clean === 'kimi'
}

export function applyKimiWebSearchModelId(modelId: string, webSearch?: boolean): string {
  const clean = String(modelId ?? '').trim()
  if (!clean || !isKimiModelId(clean)) return clean
  const hasSuffix = /-search$/i.test(clean)
  if (webSearch === true) return hasSuffix ? clean : `${clean}-search`
  if (webSearch === false && hasSuffix) return clean.replace(/-search$/i, '')
  return clean
}

export const ORBIT_GENERATION_KEYS = [
  'contextSize',
  'maxTokens',
  'temperature',
  'topP',
  'topK',
  'minP',
  'repPenalty',
  'freqPenalty',
  'presPenalty',
] as const

export type OrbitGenerationKey = (typeof ORBIT_GENERATION_KEYS)[number]

export function sanitizeOrbitGenerationPatch(raw: unknown): Partial<Pick<OrbitChatSettings, OrbitGenerationKey>> {
  if (!raw || typeof raw !== 'object') return {}
  const src = raw as Record<string, unknown>
  const out: Partial<Pick<OrbitChatSettings, OrbitGenerationKey>> = {}
  const clamp = (v: unknown, min: number, max: number): number | undefined => {
    const n = Number(v)
    if (!Number.isFinite(n)) return undefined
    return Math.min(max, Math.max(min, n))
  }
  const c = clamp(src.contextSize, 4096, 2_000_000)
  if (c !== undefined) out.contextSize = Math.round(c)
  const mt = clamp(src.maxTokens, 0, 8192)
  if (mt !== undefined) out.maxTokens = Math.round(mt)
  const temp = clamp(src.temperature, 0, 2)
  if (temp !== undefined) out.temperature = Math.round(temp * 100) / 100
  const tp = clamp(src.topP, 0, 1)
  if (tp !== undefined) out.topP = Math.round(tp * 100) / 100
  const tk = clamp(src.topK, 0, 200)
  if (tk !== undefined) out.topK = Math.round(tk)
  const mp = clamp(src.minP, 0, 1)
  if (mp !== undefined) out.minP = Math.round(mp * 100) / 100
  const rp = clamp(src.repPenalty, 0, 2)
  if (rp !== undefined) out.repPenalty = Math.round(rp * 100) / 100
  const fp = clamp(src.freqPenalty, -2, 2)
  if (fp !== undefined) out.freqPenalty = Math.round(fp * 100) / 100
  const pp = clamp(src.presPenalty, -2, 2)
  if (pp !== undefined) out.presPenalty = Math.round(pp * 100) / 100
  return out
}

export function extractOrbitSampling(settings: Partial<OrbitChatSettings> | undefined): OrbitSamplingParams {
  if (!settings) return {}
  const clean = sanitizeOrbitGenerationPatch(settings)
  const out: OrbitSamplingParams = {}
  if (clean.temperature !== undefined) out.temperature = clean.temperature
  if (clean.maxTokens !== undefined && clean.maxTokens > 0) out.maxTokens = clean.maxTokens
  if (clean.topP !== undefined && clean.topP > 0) out.topP = clean.topP
  if (clean.topK !== undefined && clean.topK > 0) out.topK = clean.topK
  if (clean.minP !== undefined && clean.minP > 0) out.minP = clean.minP
  if (clean.repPenalty !== undefined && clean.repPenalty > 0) out.repPenalty = clean.repPenalty
  if (clean.freqPenalty !== undefined && clean.freqPenalty !== 0) out.freqPenalty = clean.freqPenalty
  if (clean.presPenalty !== undefined && clean.presPenalty !== 0) out.presPenalty = clean.presPenalty
  return out
}

export const ORBIT_INPAGE_SESSION_PROBE =
  "(() => { try { const scan = (st) => { if (!st) return null; for (let i = 0; i < st.length; i++) { const k = st.key(i); const v = st.getItem(k); if (!v || !v.includes('access_token')) continue; try { const j = JSON.parse(v); const s = j?.access_token ? j : (j?.currentSession?.access_token ? j.currentSession : (j?.session?.access_token ? j.session : null)); if (s?.access_token) return JSON.stringify({ access_token: s.access_token, refresh_token: s.refresh_token || '', user: s.user || j?.user || null }); } catch {} } return null; }; const hit = scan(localStorage) || scan(sessionStorage); if (hit) return hit; if (document.cookie) { const pairs = document.cookie.split(';').map((s) => s.trim().split('=')); const chunks = pairs.filter(([k]) => /auth-token/i.test(k) && !/verifier|flow/i.test(k)).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })); if (chunks.length) { let raw = decodeURIComponent(chunks.map(([, ...r]) => r.join('=')).join('')); if (raw.startsWith('base64-')) raw = atob(raw.slice(7).replace(/-/g, '+').replace(/_/g, '/')); return raw; } } } catch {} return null; })()"

export const ORBIT_EXTRACTION_SCRIPT =
  "(() => { try { let out = null; const scan = (st) => { if (!st) return null; for (let i = 0; i < st.length; i++) { const k = st.key(i); const v = st.getItem(k); if (!v || !v.includes('access_token')) continue; try { const j = JSON.parse(v); const s = j?.access_token ? j : (j?.currentSession?.access_token ? j.currentSession : (j?.session?.access_token ? j.session : null)); if (s?.access_token) return JSON.stringify({ access_token: s.access_token, refresh_token: s.refresh_token || '', user: s.user || j?.user || null }); } catch {} } return null; }; out = scan(localStorage) || scan(sessionStorage); if (!out && document.cookie) { const pairs = document.cookie.split(';').map((s) => s.trim().split('=')); const chunks = pairs.filter(([k]) => /auth-token/i.test(k) && !/verifier|flow/i.test(k)).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })); if (chunks.length) { let raw = decodeURIComponent(chunks.map(([, ...r]) => r.join('=')).join('')); if (raw.startsWith('base64-')) raw = atob(raw.slice(7).replace(/-/g, '+').replace(/_/g, '/')); out = raw; } } if (!out) { alert('No active JanitorAI session found. Please sign in first.'); return; } if (typeof copy === 'function') copy(out); else if (navigator.clipboard) navigator.clipboard.writeText(out); console.log('[Orbit] Session extracted and copied.'); alert('Orbit: Session copied to clipboard. Paste it into Sunless.'); } catch (e) { alert('Extraction failed: ' + e.message); } })()"

export function extractBotId(query: string): string | null {
  const q = String(query ?? '').trim()
  if (!q) return null
  const uuidMatch = q.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
  if (uuidMatch) return uuidMatch[0].toLowerCase()
  const pathMatch = q.match(/\/(?:characters|bot)\/([0-9a-f-]{36})/i)
  return pathMatch ? pathMatch[1].toLowerCase() : null
}

const IMAGE_EXT_RE = /\.(?:webp|jpg|jpeg|png|gif)(?:\?.*)?$/i

export function resolveMediaUrl(rawUrl?: string | null): string {
  const u = String(rawUrl ?? '').trim()
  if (!u || u === 'null' || u === 'none' || u === 'undefined') return ''
  if (u.startsWith('data:image/')) return u
  if (u.startsWith('https://ella.janitorai.com') || u.startsWith('http://ella.janitorai.com')) {
    return u.replace(/^http:\/\//i, 'https://')
  }
  const folders = ['media-approved/', 'bot-avatars/', 'user-avatars/', 'avatars/', 'profile-avatar-approved/']
  for (const folder of folders) {
    const marker = `janitorai.com/${folder}`
    const altMarker = `jani.com/${folder}`
    if (u.includes(marker)) return `${JANITOR_CDN_URL}/${folder}${u.split(marker).pop()}`
    if (u.includes(altMarker)) return `${JANITOR_CDN_URL}/${folder}${u.split(altMarker).pop()}`
  }
  for (const folder of folders) {
    if (u.startsWith(`/${folder}`)) return `${JANITOR_CDN_URL}${u}`
    if (u.startsWith(folder)) return `${JANITOR_CDN_URL}/${u}`
  }
  if (!u.includes('/') && IMAGE_EXT_RE.test(u)) return `${JANITOR_CDN_URL}/bot-avatars/${u}`
  if (u.startsWith('http://') || u.startsWith('https://')) return u
  return `${JANITOR_CDN_URL}/${u.replace(/^\/+/, '')}`
}

export function resolveCreatorAvatarUrl(rawUrl?: string | null): string {
  let u = String(rawUrl ?? '').trim()
  if (!u || u === 'null' || u === 'none' || u === 'undefined') return ''
  if (u.startsWith('data:image/')) return u
  if (u.includes('/bot-avatars/')) u = u.replace('/bot-avatars/', '/avatars/')
  if (u.startsWith('https://ella.janitorai.com') || u.startsWith('http://ella.janitorai.com')) {
    return u.replace(/^http:\/\//i, 'https://')
  }
  const folders = ['avatars/', 'user-avatars/', 'profile-avatar-approved/']
  for (const folder of folders) {
    for (const host of ['janitorai.com/', 'jani.com/']) {
      if (u.includes(host + folder)) return `${JANITOR_CDN_URL}/${folder}${u.split(host + folder).pop()}`
    }
    if (u.startsWith(`/${folder}`)) return `${JANITOR_CDN_URL}${u}`
    if (u.startsWith(folder)) return `${JANITOR_CDN_URL}/${u}`
  }
  if (!u.includes('/') && IMAGE_EXT_RE.test(u)) return `${JANITOR_CDN_URL}/avatars/${u}`
  if (u.startsWith('http://') || u.startsWith('https://')) return u
  return `${JANITOR_CDN_URL}/avatars/${u.replace(/^\/+/, '')}`
}

export function sanitizeBannerUrl(rawUrl?: string | null): string {
  const u = String(rawUrl ?? '').trim()
  if (!u) return ''
  if (u.includes('images.unsplash.com') || u.includes('photo-1618005182384-a83a8bd57fbe')) return ''
  return resolveMediaUrl(u)
}

export interface OrbitPronounSet {
  sub: string
  obj: string
  poss: string
  poss_p: string
  ref: string
}

const KNOWN_PRONOUN_SETS: Record<string, OrbitPronounSet> = {
  he: { sub: 'he', obj: 'him', poss: 'his', poss_p: 'his', ref: 'himself' },
  she: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  they: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' },
  it: { sub: 'it', obj: 'it', poss: 'its', poss_p: 'its', ref: 'itself' },
}

export function resolvePronounSet(pronouns?: string | null): OrbitPronounSet {
  const raw = String(pronouns ?? '').trim().toLowerCase()
  if (!raw) return KNOWN_PRONOUN_SETS.they
  const parts = raw.split(/[/,;\s]+/).map((p) => p.trim()).filter(Boolean)
  const first = parts[0] || ''
  if (KNOWN_PRONOUN_SETS[first]) return KNOWN_PRONOUN_SETS[first]
  if (parts.length >= 2) {
    const sub = parts[0]
    const obj = parts[1]
    const poss = parts[2] || obj
    const poss_p = parts[3] || (poss.endsWith('s') ? poss : `${poss}s`)
    const ref = parts[4] || `${obj}self`
    return { sub, obj, poss, poss_p, ref }
  }
  return KNOWN_PRONOUN_SETS.they
}

function matchMacroCase(macroName: string, replacement: string): string {
  const first = macroName.charAt(0)
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1)
  }
  return replacement
}

export function replaceMacros(text: string, charName: string, userName: string, pronouns?: string | null): string {
  if (!text) return ''
  const c = charName || 'Character'
  const u = userName || 'User'
  const p = resolvePronounSet(pronouns)
  return text.replace(/\{\{\s*(char|user|subj|sub|obj|poss_p|poss|ref)\s*\}\}/gi, (_full, key: string) => {
    const lower = key.toLowerCase()
    if (lower === 'char') return c
    if (lower === 'user') return u
    const val = (lower === 'subj' ? p.sub : p[lower as keyof OrbitPronounSet]) ?? ''
    return matchMacroCase(key, val)
  })
}

/** Deterministic token estimator (~3.6 chars/token + whitespace adjustments) matching JanitorAI order of magnitude. */
export function estimateCharacterTokens(text?: string | null): number {
  const s = String(text ?? '').trim()
  if (!s) return 0
  const words = s.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(Math.max(s.length / 3.8, words * 1.32)))
}

export function computeCharacterTokenCounts(input: {
  personality?: string
  scenario?: string
  example_dialogs?: string
  first_messages?: string[]
}): OrbitCharacterTokenCounts {
  const personality_tokens = estimateCharacterTokens(input.personality)
  const scenario_tokens = estimateCharacterTokens(input.scenario)
  const example_dialog_tokens = estimateCharacterTokens(input.example_dialogs)
  const msgs = Array.isArray(input.first_messages) ? input.first_messages : []
  const first_messages_tokens = msgs.map((m) => estimateCharacterTokens(m))
  const first_message_tokens = first_messages_tokens.length > 0 ? Math.max(...first_messages_tokens) : 0
  const permanent_tokens = personality_tokens + scenario_tokens + example_dialog_tokens
  const total_tokens = permanent_tokens + first_message_tokens
  return {
    personality_tokens,
    scenario_tokens,
    example_dialog_tokens,
    first_message_tokens,
    first_messages_tokens,
    total_tokens,
    permanent_tokens,
  }
}

export function parseSillyTavernCardJson(raw: unknown): {
  name: string
  chat_name: string
  description: string
  personality: string
  scenario: string
  first_message: string
  alternate_greetings: string[]
  example_dialogs: string
  tags: string[]
} | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, any>
  const d =
    (obj.spec === 'chara_card_v2' || obj.spec === 'chara_card_v3') && obj.data && typeof obj.data === 'object'
      ? (obj.data as Record<string, any>)
      : obj

  const ext = d.extensions && typeof d.extensions === 'object' ? (d.extensions as Record<string, any>) : {}
  const extSunless = ext.sunless && typeof ext.sunless === 'object' ? (ext.sunless as Record<string, any>) : {}
  const extJanitor = ext.janitorai && typeof ext.janitorai === 'object' ? (ext.janitorai as Record<string, any>) : {}

  const rawTitle = String(extSunless.title ?? d.title ?? '').trim()
  const rawName = String(d.name ?? d.char_name ?? '').trim()
  const rawChatName = String(
    extSunless.chat_name ?? extJanitor.chat_name ?? d.chat_name ?? d.chatName ?? d.nickname ?? '',
  ).trim()

  const name = rawTitle || rawName
  const chat_name =
    rawChatName && rawChatName !== name
      ? rawChatName
      : rawTitle && rawName && rawName !== rawTitle
        ? rawName
        : ''

  const description = String(d.description ?? d.creator_notes ?? '').trim()
  const personality = String(d.personality ?? d.char_persona ?? '').trim()
  const scenario = String(d.scenario ?? d.world_scenario ?? '').trim()
  const first_message = String(d.first_mes ?? d.char_greeting ?? d.first_message ?? '').trim()
  const example_dialogs = String(d.mes_example ?? d.example_dialogue ?? d.example_dialogs ?? '').trim()
  const altSource = Array.isArray(d.alternate_greetings) ? d.alternate_greetings : []
  const alternate_greetings = altSource.map((g) => String(g ?? '').trim()).filter(Boolean)
  const tags = Array.isArray(d.tags) ? d.tags.map((t) => String(t ?? '').trim()).filter(Boolean) : []

  if (!name && !description && !personality && !scenario && !first_message && !example_dialogs) {
    return null
  }
  return { name, chat_name, description, personality, scenario, first_message, alternate_greetings, example_dialogs, tags }
}

export type OrbitEventTheme = 'xmas' | 'ny2025' | 'kinktober' | 'valentine' | 'passport' | 'spring'

const EVENT_TAG_MAP: Record<string, OrbitEventTheme> = {
  xmas: 'xmas',
  christmas: 'xmas',
  holidays2025: 'xmas',
  santa: 'xmas',
  '2025': 'ny2025',
  kinktober: 'kinktober',
  spooktober: 'kinktober',
  thevalentine: 'valentine',
  valentine2025: 'valentine',
  passporttopages: 'passport',
  springfever: 'spring',
}

function normalizeTagSlug(raw: string): string {
  return String(raw ?? '').trim().replace(/^#+/, '').toLowerCase()
}

export function resolveOrbitEventTheme(tags?: string[] | null): OrbitEventTheme | null {
  if (!Array.isArray(tags) || tags.length === 0) return null
  for (const tag of tags) {
    const slug = normalizeTagSlug(tag)
    if (slug && EVENT_TAG_MAP[slug]) return EVENT_TAG_MAP[slug]
  }
  return null
}

export function hasMusicManiaTag(tags?: string[] | null): boolean {
  if (!Array.isArray(tags) || tags.length === 0) return false
  return tags.some((t) => normalizeTagSlug(t) === 'musicmania2')
}

function extractTagNames(source: unknown): string[] {
  if (typeof source === 'string') {
    try {
      const parsed = JSON.parse(source)
      if (Array.isArray(parsed)) return parsed.map((t) => String(t ?? '').trim()).filter(Boolean)
    } catch {
      return source.split(',').map((t) => t.trim()).filter(Boolean)
    }
  } else if (Array.isArray(source)) {
    return source
      .map((t) => (typeof t === 'object' && t ? String(t.name ?? t.slug ?? '').trim() : String(t ?? '').trim()))
      .filter(Boolean)
  }
  return []
}

export function normalizeCardPayload(raw: Record<string, any>, fallbackSource = 'jani.com'): OrbitCard {
  const botId = String(raw.id ?? raw.bot_id ?? raw.botId ?? '').trim().toLowerCase()
  const name = String(raw.name ?? 'Unnamed Character').trim()
  const chatName = String(raw.chat_name ?? raw.chatName ?? '').trim() || undefined
  const avatar = resolveMediaUrl(raw.avatar ?? raw.avatar_url ?? '')

  const creatorId = String(raw.creator_id ?? raw.creatorId ?? '').trim()
  const creatorName = String(raw.creator_name ?? raw.creatorName ?? raw.creator ?? 'Creator').trim()
  const creatorAvatar = resolveCreatorAvatarUrl(raw.creator_avatar ?? raw.creatorAvatar ?? '')

  const tags: string[] = []
  const seenTagSlugs = new Set<string>()
  for (const t of [...extractTagNames(raw.tags), ...extractTagNames(raw.custom_tags)]) {
    const slug = normalizeTagSlug(t)
    if (!slug || seenTagSlugs.has(slug)) continue
    seenTagSlugs.add(slug)
    tags.push(t)
  }

  const category = String(raw.category ?? tags[0] ?? 'General').trim()
  let firstMessage = String(raw.first_message ?? raw.firstMessage ?? '').trim()

  const greetings: OrbitGreeting[] = []
  const seen = new Set<string>()
  const pushGreeting = (title: string, text: string) => {
    const clean = text.trim()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    greetings.push({ title, text: clean })
  }

  if (Array.isArray(raw.greetings)) {
    raw.greetings.forEach((g: any, idx: number) => {
      if (typeof g === 'object' && g) {
        pushGreeting(String(g.title ?? `Greeting ${idx + 1}`), String(g.text ?? g.content ?? ''))
      } else if (typeof g === 'string') {
        pushGreeting(`Greeting ${idx + 1}`, g)
      }
    })
  }

  if (firstMessage) {
    if (!greetings.length) pushGreeting('Greeting 1 (Default)', firstMessage)
  }

  const altSources = [raw.first_messages, raw.alternate_greetings, raw.alternateGreetings, raw.data?.alternate_greetings]
  for (const list of altSources) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const text = typeof item === 'object' && item ? String(item.text ?? item.content ?? '') : String(item ?? '')
      pushGreeting(`Greeting ${greetings.length + 1}`, text)
    }
  }
  if (!firstMessage && greetings.length > 0) firstMessage = greetings[0].text

  const personality = String(raw.personality ?? '').trim()
  const scenario = String(raw.scenario ?? '').trim()
  const description = String(raw.description ?? '').trim()
  const exampleDialogs = String(raw.example_dialogs ?? raw.exampleDialogs ?? raw.mes_example ?? '').trim() || undefined

  const explicitPrivate = Boolean(raw.definition_private ?? raw.definitionPrivate ?? (raw.showdefinition === false))
  const explicitUnmasked = Boolean(raw.is_unmasked ?? raw.isUnmasked)
  const isUnmasked = explicitUnmasked || (personality.length > 0 && !explicitPrivate)
  const definitionPrivate = !isUnmasked && explicitPrivate

  const stats = typeof raw.stats === 'object' && raw.stats ? raw.stats : {}
  const chats = Number(stats.chat ?? raw.chats ?? raw.chat ?? raw.total_chat ?? raw.chat_count ?? 0) || 0
  const messages = Number(stats.message ?? raw.messages ?? raw.message ?? raw.total_message ?? raw.message_count ?? 0) || 0
  const tokenCounts = typeof raw.token_counts === 'object' && raw.token_counts ? raw.token_counts : {}
  const tcPermSum =
    (Number(tokenCounts.personality_tokens ?? 0) || 0) +
    (Number(tokenCounts.scenario_tokens ?? 0) || 0) +
    (Number(tokenCounts.example_dialog_tokens ?? 0) || 0)
  const permanentTokens =
    Number(tokenCounts.permanent_tokens ?? tokenCounts.permanent ?? raw.permanent_tokens ?? raw.permanentTokens ?? 0) ||
    tcPermSum ||
    (personality || scenario || exampleDialogs
      ? estimateCharacterTokens(personality) +
        estimateCharacterTokens(scenario) +
        estimateCharacterTokens(exampleDialogs)
      : 0)
  const tokens =
    Number(tokenCounts.total_tokens ?? tokenCounts.total ?? raw.total_tokens ?? raw.tokens ?? 0) ||
    (permanentTokens > 0
      ? permanentTokens + (Number(tokenCounts.first_message_tokens ?? 0) || estimateCharacterTokens(firstMessage))
      : personality
        ? Math.floor(personality.length / 4)
        : 0)

  return {
    id: botId,
    name,
    ...(chatName ? { chatName } : {}),
    avatar,
    creatorId,
    creatorName,
    creatorAvatar,
    category,
    tags,
    tokens,
    ...(permanentTokens > 0 ? { permanentTokens } : {}),
    chats,
    messages,
    description,
    personality,
    scenario,
    firstMessage,
    greetings,
    ...(exampleDialogs ? { exampleDialogs } : {}),
    isUnmasked,
    definitionPrivate,
    isNsfw: Boolean(raw.is_nsfw ?? raw.isNsfw ?? true),
    ...(raw.is_public !== undefined || raw.isPublic !== undefined
      ? { isPublic: Boolean(raw.is_public ?? raw.isPublic) }
      : {}),
    ...(raw.showdefinition !== undefined || raw.showDefinition !== undefined
      ? { showDefinition: Boolean(raw.showdefinition ?? raw.showDefinition) }
      : {}),
    ...(raw.allow_proxy !== undefined || raw.allowProxy !== undefined
      ? { allowProxy: Boolean(raw.allow_proxy ?? raw.allowProxy) }
      : {}),
    ...(raw.allow_published_chats !== undefined || raw.allowPublishedChats !== undefined
      ? { allowPublishedChats: Boolean(raw.allow_published_chats ?? raw.allowPublishedChats) }
      : {}),
    ...(raw.soundcloud_track_id || raw.soundcloudTrackId
      ? { soundcloudTrackId: String(raw.soundcloud_track_id ?? raw.soundcloudTrackId) }
      : {}),
    source: String(raw.source ?? fallbackSource),
    createdAt: String(raw.created_at ?? raw.createdAt ?? ''),
    ...(typeof raw.updated_at === 'string' && raw.updated_at.trim()
      ? { upstreamUpdatedAt: raw.updated_at.trim() }
      : typeof raw.upstreamUpdatedAt === 'string' && raw.upstreamUpdatedAt.trim()
        ? { upstreamUpdatedAt: raw.upstreamUpdatedAt.trim() }
        : {}),
    updatedAt: Number(raw.updated_at ?? raw.updatedAt ?? Date.now()) || Date.now(),
  }
}

export function buildSillyTavernV2Payload(card: OrbitCard): Record<string, unknown> {
  const firstMes = card.firstMessage || card.greetings[0]?.text || ''
  const altGreetings: string[] = []
  const seen = new Set<string>()
  const fmKey = firstMes.trim()
  if (fmKey) seen.add(fmKey)
  for (const g of card.greetings || []) {
    const text = String(g?.text ?? '')
    const key = text.trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    altGreetings.push(text)
  }
  const title = (card.name || '').trim() || (card.chatName || '').trim() || 'Character'
  const chatName = (card.chatName || '').trim()
  const distinctChatName = chatName && chatName !== title ? chatName : ''
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: title,
      ...(distinctChatName ? { nickname: distinctChatName, chat_name: distinctChatName } : {}),
      description: card.description || '',
      personality: card.personality || '',
      scenario: card.scenario || '',
      first_mes: firstMes,
      mes_example: card.exampleDialogs || '',
      creator_notes: `Imported via Sunless Orbit\nCreator: ${card.creatorName}\nBot ID: ${card.id}`,
      system_prompt: '',
      post_history_instructions: '',
      alternate_greetings: altGreetings,
      tags: card.tags || [],
      creator: card.creatorName || 'Creator',
      character_version: '1.0',
      extensions: {
        singularity_orbit: true,
        janitor_bot_id: card.id,
        tokens: card.tokens,
        exported_at: Math.floor(Date.now() / 1000),
        sunless: {
          title,
          chat_name: distinctChatName,
          bot_id: card.id,
        },
        ...(distinctChatName ? { janitorai: { chat_name: distinctChatName } } : {}),
      },
    },
  }
}

export function decodeJwtPayload(token: string): Record<string, any> | null {
  const parts = String(token ?? '').trim().split('.')
  if (parts.length < 2) return null
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    const bin = atob(pad)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const json = new TextDecoder().decode(bytes)
    return JSON.parse(json) as Record<string, any>
  } catch {
    return null
  }
}

export function parseJanitorSessionInput(raw: string): {
  accessToken: string
  refreshToken?: string
  userId?: string
  email?: string
  username?: string
  expiresAt?: number
} | null {
  let clean = String(raw ?? '').trim()
  if (!clean) return null
  clean = clean.replace(/^Bearer\s+/i, '').trim()

  if (clean.startsWith('base64-')) {
    try {
      const b64 = clean.slice(7).replace(/-/g, '+').replace(/_/g, '/')
      const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
      const bin = atob(pad)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      clean = new TextDecoder().decode(bytes).trim()
    } catch {}
  }

  let accessToken = ''
  let refreshToken = ''
  let userObj: Record<string, any> | null = null

  if (clean.startsWith('{') || clean.startsWith('[')) {
    try {
      const parsed = JSON.parse(clean)
      if (Array.isArray(parsed)) {
        accessToken = String(parsed[0] ?? '').trim()
        refreshToken = String(parsed[1] ?? '').trim()
      } else {
        accessToken = String(
          parsed?.access_token ?? parsed?.currentSession?.access_token ?? parsed?.session?.access_token ?? parsed?.token ?? '',
        ).trim()
        refreshToken = String(parsed?.refresh_token ?? parsed?.currentSession?.refresh_token ?? parsed?.session?.refresh_token ?? '').trim()
        userObj = parsed?.user ?? parsed?.currentSession?.user ?? parsed?.session?.user ?? null
      }
    } catch {
      return null
    }
  } else if (clean.split('.').length === 3) {
    accessToken = clean
  } else {
    const jwtMatch = clean.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)
    if (jwtMatch) accessToken = jwtMatch[0]
  }

  if (!accessToken) return null
  const claims = decodeJwtPayload(accessToken)
  const exp = typeof claims?.exp === 'number' ? claims.exp * 1000 : undefined
  const userId = String(userObj?.id ?? claims?.sub ?? '').trim() || undefined
  const email = String(userObj?.email ?? claims?.email ?? '').trim() || undefined
  const username =
    String(
      userObj?.user_metadata?.user_name ??
      userObj?.user_metadata?.name ??
      claims?.user_metadata?.user_name ??
      claims?.user_metadata?.name ??
      '',
    ).trim() || undefined

  return {
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    ...(userId ? { userId } : {}),
    ...(email ? { email } : {}),
    ...(username ? { username } : {}),
    ...(exp ? { expiresAt: exp } : {}),
  }
}

function stripHtmlForPrompt(raw?: string | null): string {
  if (!raw) return ''
  return String(raw)
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function getOrbitPresetPrompt(preset: OrbitGlobalPromptPreset, charName = '{{char}}'): string {
  const target = charName.trim() || '{{char}}'
  const standard = `[Roleplay Instruction: You are roleplaying as ${target}. Stay strictly in-character. Depict ${target}'s actions, thoughts, and spoken dialogue using rich, vivid 3rd-person descriptive prose. Put spoken dialogue inside quotation marks ("..."). Put actions, thoughts, and narration inside asterisks (*...*). Never speak, decide, or act on behalf of {{user}}. Maintain scene continuity.]`
  if (preset === 'Ultimate') {
    return (
      `[System Directive - Ultimate RP Protocol: Write in a rich, literary multi-paragraph prose style for an immersive roleplay experience. Describe sensory details, ambient environment, emotional subtleties, body language, facial micro-expressions, pacing, and authentic spoken dialogue. Stay strictly in character as {{char}}. Use quotes ("...") for speech, italics (*...*) for narration and actions. Avoid repetitive phrases, maintain high narrative momentum, and never impersonate, decide for, or speak as {{user}}.]\n\n` +
      standard
    )
  }
  return standard
}

export function buildOrbitSystemPrompt(card: OrbitCard, persona: OrbitPersona, settings: OrbitChatSettings): string {
  const charName = card.chatName || card.name || 'Character'
  let sys =
    settings.globalPromptPreset === 'Custom' && settings.customSystemPrompt?.trim()
      ? settings.customSystemPrompt.trim()
      : getOrbitPresetPrompt(settings.globalPromptPreset === 'Ultimate' ? 'Ultimate' : 'Standard', charName)

  if (settings.memorySummary?.trim()) {
    sys += `\n\n<chat_summary>\n${settings.memorySummary.trim()}\n</chat_summary>`
  }

  if (Array.isArray(settings.forbiddenWords) && settings.forbiddenWords.length > 0) {
    sys += `\n\n[Avoid using or mentioning these words or phrases: ${settings.forbiddenWords.join(', ')}]`
  }

  const cleanDesc = stripHtmlForPrompt(card.description)
  sys += `\n\n<character_definition>\nName: ${charName}\nDescription: ${cleanDesc}\nPersonality: ${card.personality || ''}\nScenario: ${card.scenario || ''}${card.exampleDialogs ? `\nExample Dialogs:\n${card.exampleDialogs}` : ''}\n</character_definition>`
  sys += `\n\n<user_persona>\nName: ${persona.name || 'User'}\n${persona.pronouns ? `Pronouns: ${persona.pronouns}\n` : ''}Details: ${persona.description || ''}\n</user_persona>`

  return replaceMacros(sys, charName, persona.name || 'User', persona.pronouns)
}

export function buildOrbitChatTurns(
  card: OrbitCard,
  persona: OrbitPersona,
  history: OrbitChatMessage[],
  settings: OrbitChatSettings,
): { system: string; turns: { role: 'user' | 'assistant'; content: string }[] } {
  const system = buildOrbitSystemPrompt(card, persona, settings)
  const charName = card.chatName || card.name
  const userName = persona.name || 'User'
  const maxContextTokens = Math.max(2048, Number(settings.contextSize) || 128000)
  const est = (text: string) => Math.ceil((text || '').length / 3.5)

  const prefill = settings.prefill && settings.prefill !== 'Off' && settings.prefill.trim()
    ? settings.prefill.trim()
    : ''
  let used = est(system) + (prefill ? est(prefill) : 0)

  const firstTurn = history[0]
  const rest = history.slice(1)
  const latestTurn = rest.length > 0 ? rest[rest.length - 1] : null
  const older = rest.length > 1 ? rest.slice(0, -1) : []

  // Always reserve the newest turn first so a tight context budget never drops the latest prompt.
  if (latestTurn) used += est(latestTurn.content)

  let keepFirst = false
  if (firstTurn) {
    const firstTokens = est(firstTurn.content)
    if (!latestTurn || used + firstTokens < maxContextTokens) {
      keepFirst = true
      used += firstTokens
    }
  }

  const kept: OrbitChatMessage[] = []
  for (let i = older.length - 1; i >= 0; i--) {
    const t = est(older[i].content)
    if (used + t < maxContextTokens) {
      used += t
      kept.unshift(older[i])
    } else {
      break
    }
  }

  const turns: { role: 'user' | 'assistant'; content: string }[] = []
  if (firstTurn && keepFirst) {
    turns.push({ role: firstTurn.role, content: replaceMacros(firstTurn.content, charName, userName, persona.pronouns) })
  }
  for (const m of kept) {
    turns.push({ role: m.role, content: replaceMacros(m.content, charName, userName, persona.pronouns) })
  }
  if (latestTurn) {
    turns.push({ role: latestTurn.role, content: replaceMacros(latestTurn.content, charName, userName, persona.pronouns) })
  }
  if (prefill) {
    turns.push({ role: 'assistant', content: replaceMacros(prefill, charName, userName, persona.pronouns) })
  }

  return { system, turns }
}

/**
 * Community-tested structured RP chat memory archivist prompt (synthesized from r/SillyTavernAI
 * and r/JanitorAI_Official best practices): behavioral/relational shifts over raw timelines,
 * current scene anchor, compact bullets, conflict overwrite on updates, zero OOC fluff.
 */
export const ORBIT_AUTO_SUMMARY_SYSTEM_PROMPT = `You are an objective roleplay continuity archivist. Summarize the conversation between {{char}} and {{user}} into a compact, high-density memory block so the roleplay can resume seamlessly with zero lost details.

Rules:
- Stay strictly factual and grounded in the chat. Never invent events, feelings, or details that did not happen.
- Write concise bullet points, not prose paragraphs. Preserve exact names, promises, numbers, items, and physical details.
- Prioritize lasting consequences and relationship or behavioral shifts over play-by-play event logs.
- If an existing summary is provided, merge new developments cleanly and overwrite outdated facts (location, outfit, mood, relationship stance) instead of contradicting them.
- Output ONLY the summary sections below — no preamble, no OOC notes, no markdown code fences.

Format:
Scene & Status: [Location | Time/Atmosphere | Immediate ongoing action]
Relationship Dynamic: [Current bond, emotional tone, trust/tension, hard boundaries or unspoken feelings]
{{char}} State: [Current mood, physical state/injuries, outfit, items held, evolved stances toward {{user}}]
{{user}} State: [Current mood, physical state/injuries, outfit, items held, concrete facts {{char}} has learned]
Key Milestones:
- [Major event -> lasting consequence]
Active Threads & Secrets:
- [Unresolved plot points, promises, debts, goals, hidden motives, or foreshadowing]`

export function hashOrbitMessages(messages: OrbitChatMessage[]): string {
  let h = 0x811c9dc5
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
  }
  for (const m of messages) {
    feed(String(m.id || ''))
    feed('\x1f')
    feed(String(m.role || ''))
    feed('\x1f')
    const c = String(m.content || '')
    feed(String(c.length))
    feed('\x1f')
    feed(c)
    feed('\x1e')
  }
  return `${messages.length}:${(h >>> 0).toString(16).padStart(8, '0')}`
}

export function buildOrbitSummaryTurns(
  charNameRaw: string,
  persona: OrbitPersona,
  history: OrbitChatMessage[],
  existingSummary?: string,
  lastSummarizedMsgId?: string,
  lastSummarizedHash?: string,
): {
  system: string
  turns: { role: 'user' | 'assistant'; content: string }[]
  incremental: boolean
  invalidated: boolean
  upToDate: boolean
  msgCount: number
  remainingCount: number
  inputChars: number
  lastMsgId: string
  lastMsgHash: string
} {
  const charName = charNameRaw || 'Character'
  const userName = persona.name || 'User'
  const system = replaceMacros(ORBIT_AUTO_SUMMARY_SYSTEM_PROMPT, charName, userName, persona.pronouns)
  const prev = String(existingSummary || '').trim()

  // Verify the saved marker and prefix hash so edits/swipes/deletions invalidate incremental mode.
  let markerIdx = -1
  let invalidated = false
  if (prev && lastSummarizedMsgId) {
    const idx = history.findIndex((m) => m.id === lastSummarizedMsgId)
    if (idx < 0) {
      invalidated = true
    } else if (lastSummarizedHash) {
      const currentHash = hashOrbitMessages(history.slice(0, idx + 1))
      if (currentHash === lastSummarizedHash) {
        markerIdx = idx
      } else {
        invalidated = true
      }
    } else {
      markerIdx = idx
    }
  }

  let sourceStart = 0
  let incremental = false
  if (markerIdx >= 0) {
    const newerCount = history.length - (markerIdx + 1)
    if (newerCount === 0) {
      const covered = history.slice(0, markerIdx + 1)
      return {
        system,
        turns: [],
        incremental: true,
        invalidated: false,
        upToDate: true,
        msgCount: 0,
        remainingCount: 0,
        inputChars: 0,
        lastMsgId: String(history[markerIdx].id || ''),
        lastMsgHash: hashOrbitMessages(covered),
      }
    }
    sourceStart = markerIdx + 1
    incremental = true
  }

  // Batch chronologically from the oldest uncovered message so nothing is ever skipped silently.
  const MAX_BATCH_MSGS = 120
  const MAX_CHARS = incremental ? 18_000 : 36_000
  const lines: string[] = []
  let totalChars = 0
  let lastIncludedIdx = sourceStart - 1
  for (let i = sourceStart; i < history.length; i++) {
    if (lines.length >= MAX_BATCH_MSGS) break
    const m = history[i]
    const speaker = m.role === 'user' ? userName : charName
    const content = String(m.content || '').trim()
    if (!content) {
      lastIncludedIdx = i
      continue
    }
    const block = `${speaker}: ${content}`
    if (totalChars + block.length > MAX_CHARS && lines.length > 0) break
    lines.push(block)
    totalChars += block.length + 2
    lastIncludedIdx = i
  }

  const endIdx = Math.max(sourceStart, lastIncludedIdx)
  const remainingCount = Math.max(0, history.length - (endIdx + 1))
  const covered = history.length > 0 ? history.slice(0, endIdx + 1) : []
  const lastMsgId = covered.length > 0 ? String(covered[covered.length - 1].id || '') : ''
  const lastMsgHash = covered.length > 0 ? hashOrbitMessages(covered) : ''

  const parts: string[] = []
  if (prev) {
    parts.push(`<existing_summary>\n${prev}\n</existing_summary>`)
  }
  parts.push(
    incremental
      ? `<new_messages>\n${lines.join('\n\n')}\n</new_messages>`
      : `<transcript>\n${lines.join('\n\n')}\n</transcript>`,
  )
  parts.push(
    invalidated
      ? 'An earlier message changed since the previous summary. Rebuild the summary faithfully from the transcript above and discard any contradicted facts from the existing summary. Output ONLY the required sections.'
      : incremental
        ? 'Merge the new messages into the existing summary, overwriting outdated facts. Output ONLY the updated required sections.'
        : 'Write the updated memory summary now using the exact required sections.',
  )
  const content = parts.join('\n\n')

  return {
    system,
    turns: [{ role: 'user', content }],
    incremental,
    invalidated,
    upToDate: false,
    msgCount: lines.length,
    remainingCount,
    inputChars: content.length,
    lastMsgId,
    lastMsgHash,
  }
}

export type OrbitRpSegment =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; children: OrbitRpSegment[] }
  | { kind: 'italic'; children: OrbitRpSegment[] }
  | { kind: 'dialogue'; children: OrbitRpSegment[] }
  | { kind: 'spaced'; children: OrbitRpSegment[] }
  | { kind: 'image'; alt: string; url: string }

function isSafeEmbeddedImgUrl(raw: string): boolean {
  const clean = String(raw || '').trim()
  if (!clean) return false
  if (!/^(?:https?:\/\/|bio-asset:\/\/|data:image\/)/i.test(clean)) return false
  if (/[\r\n"'<>\\]/.test(clean)) return false
  return true
}

const MD_IMG_RE = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g
const HTML_IMG_RE = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi
const MD_IMG_STICKY_RE = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/y
const HTML_IMG_STICKY_RE = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/iy
const HTML_IMG_PREFIX_RE = /<img\b/iy

/** Extracts all safe embedded Markdown `![alt](url)` and HTML `<img src="url">` images from a greeting/message. */
export function extractOrbitEmbeddedImages(text: string): Array<{ url: string; alt: string }> {
  const raw = String(text || '')
  if (!raw) return []
  const found: Array<{ url: string; alt: string }> = []
  const seen = new Set<string>()
  const push = (url: string, alt: string) => {
    const clean = url.trim()
    if (!isSafeEmbeddedImgUrl(clean) || seen.has(clean)) return
    seen.add(clean)
    found.push({ url: clean, alt: alt.trim() })
  }
  let m: RegExpExecArray | null
  MD_IMG_RE.lastIndex = 0
  while ((m = MD_IMG_RE.exec(raw)) !== null) {
    push(m[2] || '', m[1] || '')
  }
  HTML_IMG_RE.lastIndex = 0
  while ((m = HTML_IMG_RE.exec(raw)) !== null) {
    const url = m[1] || m[2] || m[3] || ''
    const altMatch = m[0].match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    push(url, altMatch?.[1] || altMatch?.[2] || '')
  }
  return found
}

/** Strips embedded Markdown/HTML images cleanly (used in VN Stage dialogue prose where art is shown on stage). */
/** Strips Kimi/OpenAI inline web-search citation tokens (`\uE3A0cite🛠web_search:...\uE3A8` and `\uE200...\uE201`). */
export function stripWebSearchCitations(text: string): string {
  if (!text) return ''
  const src = String(text)
  if (!/[\uE000-\uF8FF]/.test(src)) return src
  return src
    .replace(
      /[ \t]*\uE3A0[\s\S]*?\uE3A8|[ \t]*\uE200[\s\S]*?\uE201|[ \t]*[\uE000-\uF8FF]cite(?:[\uE000-\uF8FF]|\u{1F6E0})[\s\S]*?[\uE000-\uF8FF]/giu,
      '',
    )
    .replace(/[ \t]+([.,!?;:])/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
}

export function stripOrbitEmbeddedImages(text: string): string {
  const raw = String(text || '')
  if (!raw) return ''
  return raw
    .replace(MD_IMG_RE, '')
    .replace(HTML_IMG_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Recursive inline markdown parser for Orbit RP prose.
 * Preserves enclosing styles (italics, dialogue quotes, spaced notes) around **bold** spans,
 * parses Markdown/HTML images (`![alt](url)`, `<img src="...">`),
 * and renders `...` / ```...``` spans as clean slightly-smaller spaced text without code boxes.
 */
export function parseOrbitRpInline(text: string, depth = 0): OrbitRpSegment[] {
  if (!text) return []
  if (depth >= 6) return [{ kind: 'text', text }]

  const out: OrbitRpSegment[] = []
  let buf = ''
  let i = 0

  const flush = () => {
    if (buf) {
      out.push({ kind: 'text', text: buf })
      buf = ''
    }
  }

  while (i < text.length) {
    // 0. Embedded Markdown image: ![alt](url)
    if (text[i] === '!' && text[i + 1] === '[') {
      MD_IMG_STICKY_RE.lastIndex = i
      const mdMatch = MD_IMG_STICKY_RE.exec(text)
      if (mdMatch && isSafeEmbeddedImgUrl(mdMatch[2])) {
        flush()
        out.push({ kind: 'image', alt: mdMatch[1].trim(), url: mdMatch[2].trim() })
        i += mdMatch[0].length
        continue
      }
    }

    // 0b. Embedded HTML <img src="...">
    if (text[i] === '<') {
      HTML_IMG_PREFIX_RE.lastIndex = i
      if (HTML_IMG_PREFIX_RE.test(text)) {
        HTML_IMG_STICKY_RE.lastIndex = i
        const htmlMatch = HTML_IMG_STICKY_RE.exec(text)
        const url = htmlMatch ? (htmlMatch[1] || htmlMatch[2] || htmlMatch[3] || '').trim() : ''
        if (htmlMatch && isSafeEmbeddedImgUrl(url)) {
          const altMatch = htmlMatch[0].match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
          flush()
          out.push({ kind: 'image', alt: (altMatch?.[1] || altMatch?.[2] || '').trim(), url })
          i += htmlMatch[0].length
          continue
        }
      }
    }

    // 1. Triple-backtick fenced blocks -> clean spaced text (strip optional language tag)
    if (text.startsWith('```', i)) {
      const end = text.indexOf('```', i + 3)
      if (end > i + 3) {
        let inner = text.slice(i + 3, end)
        inner = inner.replace(/^[a-z0-9_-]{1,16}\r?\n/i, '').replace(/^\r?\n|\r?\n$/g, '')
        flush()
        out.push({ kind: 'spaced', children: parseOrbitRpInline(inner, depth + 1) })
        i = end + 3
        continue
      }
    }

    // 2. Single-backtick inline / note spans -> spaced, slightly smaller text
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ kind: 'spaced', children: parseOrbitRpInline(text.slice(i + 1, end), depth + 1) })
        i = end + 1
        continue
      }
    }

    // 3. ***Bold + Italic***
    if (text.startsWith('***', i) && i + 3 < text.length && !/\s/.test(text[i + 3])) {
      const end = text.indexOf('***', i + 3)
      if (end > i + 3 && !/\s/.test(text[end - 1])) {
        flush()
        out.push({
          kind: 'bold',
          children: [{ kind: 'italic', children: parseOrbitRpInline(text.slice(i + 3, end), depth + 1) }],
        })
        i = end + 3
        continue
      }
    }

    // 4. **Bold** or __Bold__
    if (
      (text.startsWith('**', i) || text.startsWith('__', i)) &&
      i + 2 < text.length &&
      !/\s/.test(text[i + 2])
    ) {
      const delim = text.slice(i, i + 2)
      const end = text.indexOf(delim, i + 2)
      if (end > i + 2 && !/\s/.test(text[end - 1])) {
        flush()
        out.push({ kind: 'bold', children: parseOrbitRpInline(text.slice(i + 2, end), depth + 1) })
        i = end + 2
        continue
      }
    }

    // 5. *Italic narration* (handles nested **bold** inside *...*)
    if (text[i] === '*' && i + 1 < text.length && !/\s/.test(text[i + 1])) {
      let j = i + 1
      let matchEnd = -1
      while (j < text.length) {
        if (text.startsWith('***', j)) {
          const close3 = text.indexOf('***', j + 3)
          if (close3 !== -1) {
            j = close3 + 3
            continue
          }
        }
        if (text.startsWith('**', j)) {
          const close2 = text.indexOf('**', j + 2)
          if (close2 !== -1) {
            j = close2 + 2
            continue
          }
          j += 2
          continue
        }
        if (text[j] === '*' && j > i + 1 && !/\s/.test(text[j - 1])) {
          matchEnd = j
          break
        }
        j++
      }
      if (matchEnd !== -1) {
        flush()
        out.push({ kind: 'italic', children: parseOrbitRpInline(text.slice(i + 1, matchEnd), depth + 1) })
        i = matchEnd + 1
        continue
      }
    }

    // 6. Quoted dialogue "..." or “...” (preserving bold/italic inside)
    if (text[i] === '"' || text[i] === '“') {
      const openCh = text[i]
      const closeCh = openCh === '“' ? '”' : '"'
      const end = text.indexOf(closeCh, i + 1)
      if (end > i + 1) {
        flush()
        out.push({
          kind: 'dialogue',
          children: [
            { kind: 'text', text: openCh },
            ...parseOrbitRpInline(text.slice(i + 1, end), depth + 1),
            { kind: 'text', text: closeCh },
          ],
        })
        i = end + 1
        continue
      }
    }

    buf += text[i]
    i++
  }

  flush()
  return out
}

export interface ParsedUnmaskedDefinition {
  personality: string
  scenario: string
  exampleDialogs?: string
}

const JLLM_REFUSAL_RE =
  /\b(?:i cannot|i can't|i am unable to|i'm unable to|i will not|cannot share|can't share|cannot reveal|can't reveal|against my guidelines|as an ai)\b/i

function extractXmlTag(text: string, tagPattern: string): { value: string; stripped: string } {
  const re = new RegExp(`<(${tagPattern})>([\\s\\S]*?)<\\/\\1>`, 'i')
  const match = text.match(re)
  if (!match) return { value: '', stripped: text }
  return {
    value: match[2].trim(),
    stripped: `${text.slice(0, match.index)}${text.slice((match.index ?? 0) + match[0].length)}`.trim(),
  }
}

/** Extracts structured character fields from a JanitorAI assembled OpenAI system prompt. */
export function parseUnmaskedSystemPrompt(systemPrompt: string): ParsedUnmaskedDefinition {
  let working = String(systemPrompt ?? '').trim()
  if (!working) return { personality: '', scenario: '' }

  // Strip non-character wrapper blocks before inspecting fallback prose
  working = working
    .replace(/<user_persona>[\s\S]*?<\/user_persona>/gi, '')
    .replace(/<System(?:\s+Note)?>[\s\S]*?<\/System(?:\s+Note)?>/gi, '')
    .replace(/<system_prompt>[\s\S]*?<\/system_prompt>/gi, '')
    .trim()

  const personaTag =
    working.match(/<([^>\n]+?'s Persona)>([\s\S]*?)<\/\1>/i) ||
    working.match(/<(character_definition|personality)>([\s\S]*?)<\/\1>/i)

  let personality = ''
  if (personaTag) {
    personality = personaTag[2].trim()
    working = `${working.slice(0, personaTag.index)}${working.slice((personaTag.index ?? 0) + personaTag[0].length)}`.trim()
  }

  const scen = extractXmlTag(working, 'Scenario')
  const scenario = scen.value
  working = scen.stripped

  const ex = extractXmlTag(working, 'Example Dialogs|example_dialogs|mes_example')
  const exampleDialogs = ex.value || undefined
  working = ex.stripped

  if (!personality && working) {
    personality = working.trim()
  }

  return {
    personality,
    scenario,
    ...(exampleDialogs ? { exampleDialogs } : {}),
  }
}

/** Parses JLLM's extraction reply into structured definition fields, rejecting empty refusals. */
export function parseJllmUnmaskResponse(rawText: string): ParsedUnmaskedDefinition | null {
  const cleaned = String(rawText ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
  if (!cleaned) return null

  const pTag = extractXmlTag(cleaned, 'PERSONALITY|character_definition|[^>\n]+?\'s Persona')
  const sTag = extractXmlTag(pTag.stripped, 'SCENARIO|Scenario')
  const eTag = extractXmlTag(sTag.stripped, 'EXAMPLE_DIALOGS|Example Dialogs|example_dialogs')

  if (pTag.value || sTag.value) {
    return {
      personality: pTag.value || sTag.stripped.trim(),
      scenario: sTag.value,
      ...(eTag.value ? { exampleDialogs: eTag.value } : {}),
    }
  }

  // Try Markdown section headings (e.g. "## Personality" / "**Scenario:**")
  const secMatch = cleaned.match(
    /(?:^|\n)\s*(?:#{1,3}\s*|\*\*)?Personality(?:\s*\/\s*Definition)?\*?\*?\s*:?\s*\n?([\s\S]*?)(?=(?:\n\s*(?:#{1,3}\s*|\*\*)?(?:Scenario|Example Dialogs?)\b)|$)/i,
  )
  const scenMatch = cleaned.match(
    /(?:^|\n)\s*(?:#{1,3}\s*|\*\*)?Scenario\*?\*?\s*:?\s*\n?([\s\S]*?)(?=(?:\n\s*(?:#{1,3}\s*|\*\*)?(?:Example Dialogs?)\b)|$)/i,
  )
  const exMatch = cleaned.match(
    /(?:^|\n)\s*(?:#{1,3}\s*|\*\*)?Example Dialogs?\*?\*?\s*:?\s*\n?([\s\S]*)$/i,
  )
  if (secMatch || scenMatch) {
    const p = (secMatch?.[1] ?? '').trim()
    const s = (scenMatch?.[1] ?? '').trim()
    const e = (exMatch?.[1] ?? '').trim()
    if (p || s) {
      return {
        personality: p,
        scenario: s,
        ...(e ? { exampleDialogs: e } : {}),
      }
    }
  }

  if (cleaned.length < 360 && JLLM_REFUSAL_RE.test(cleaned)) {
    return null
  }
  if (cleaned.length < 40) return null

  return { personality: cleaned, scenario: '' }
}

/** Returns normalized swipe list for a message (synthesizing a single-item list from flat fields). */
export function ensureMessageSwipes(msg: OrbitChatMessage): OrbitChatSwipe[] {
  if (Array.isArray(msg.swipes) && msg.swipes.length > 0) return msg.swipes
  return [
    {
      id: msg.id,
      ...(msg.upstreamMessageId ? { upstreamMessageId: msg.upstreamMessageId } : {}),
      content: msg.content,
      ...(msg.reasoning ? { reasoning: msg.reasoning } : {}),
      timestamp: msg.timestamp,
      ...(msg.rpgSnapshot ? { rpgSnapshot: msg.rpgSnapshot } : {}),
      ...(msg.rpgDelta ? { rpgDelta: msg.rpgDelta } : {}),
      ...(msg.innerThoughts ? { innerThoughts: msg.innerThoughts } : {}),
      ...(msg.rpgCheck !== undefined ? { rpgCheck: msg.rpgCheck } : {}),
      ...(msg.rpgEpisodeStart !== undefined ? { rpgEpisodeStart: msg.rpgEpisodeStart } : {}),
      ...(msg.vnTag !== undefined ? { vnTag: msg.vnTag } : {}),
    },
  ]
}

/** Resolves the clamped active swipe index for a message. */
export function resolveActiveSwipeIdx(msg: OrbitChatMessage): number {
  const swipes = ensureMessageSwipes(msg)
  const raw = typeof msg.swipeIdx === 'number' ? msg.swipeIdx : swipes.length - 1
  return Math.max(0, Math.min(swipes.length - 1, raw))
}

/** Appends a regenerated alternate swipe onto an assistant turn and activates it. */
export function appendMessageSwipe(msg: OrbitChatMessage, nextSwipe: OrbitChatSwipe): OrbitChatMessage {
  const swipes = [...ensureMessageSwipes(msg), nextSwipe]
  const swipeIdx = swipes.length - 1
  return {
    ...msg,
    content: nextSwipe.content,
    ...(nextSwipe.reasoning ? { reasoning: nextSwipe.reasoning } : { reasoning: undefined }),
    timestamp: nextSwipe.timestamp,
    ...(nextSwipe.upstreamMessageId ? { upstreamMessageId: nextSwipe.upstreamMessageId } : {}),
    rpgSnapshot: nextSwipe.rpgSnapshot,
    rpgDelta: nextSwipe.rpgDelta,
    innerThoughts: nextSwipe.innerThoughts,
    rpgCheck: nextSwipe.rpgCheck,
    rpgEpisodeStart: nextSwipe.rpgEpisodeStart,
    vnTag: nextSwipe.vnTag,
    swipes,
    swipeIdx,
  }
}

/** Switches an assistant turn to another saved swipe index and syncs top-level content/ids. */
export function switchMessageSwipe(msg: OrbitChatMessage, targetIdx: number): OrbitChatMessage {
  const swipes = ensureMessageSwipes(msg)
  const swipeIdx = Math.max(0, Math.min(swipes.length - 1, targetIdx))
  const active = swipes[swipeIdx]
  return {
    ...msg,
    content: active.content,
    ...(active.reasoning ? { reasoning: active.reasoning } : { reasoning: undefined }),
    timestamp: active.timestamp,
    upstreamMessageId: active.upstreamMessageId,
    rpgSnapshot: active.rpgSnapshot,
    rpgDelta: active.rpgDelta,
    innerThoughts: active.innerThoughts,
    rpgCheck: active.rpgCheck,
    rpgEpisodeStart: active.rpgEpisodeStart,
    vnTag: active.vnTag,
    swipes,
    swipeIdx,
  }
}

/** Updates both top-level content and the currently active swipe after manual editing. */
export function editActiveMessageSwipe(msg: OrbitChatMessage, nextContent: string): OrbitChatMessage {
  const swipes = ensureMessageSwipes(msg)
  const swipeIdx = resolveActiveSwipeIdx(msg)
  const updatedSwipes = swipes.map((s, idx) => (idx === swipeIdx ? { ...s, content: nextContent } : s))
  return {
    ...msg,
    content: nextContent,
    swipes: updatedSwipes,
    swipeIdx,
  }
}

/** Cascade-deletes a message and every message after it (matching JanitorAI branch pruning). */
export function deleteMessagesFrom(
  messages: OrbitChatMessage[],
  msgId: string,
): { next: OrbitChatMessage[]; removed: OrbitChatMessage[] } {
  const idx = messages.findIndex((m) => m.id === msgId)
  if (idx <= 0) return { next: messages, removed: [] }
  return {
    next: messages.slice(0, idx),
    removed: messages.slice(idx),
  }
}

function deepCloneJson<T>(val: T): T {
  if (val === undefined || val === null) return val
  return JSON.parse(JSON.stringify(val)) as T
}

/**
 * Forks a local-only alternate RP timeline from `branchAtMsgId` (inclusive).
 * Deep-clones messages, swipes, and RPG snapshots so the parent timeline is never mutated.
 */
export function buildOrbitBranchSession(
  sourceSession: OrbitChatSession,
  sourceMessages: OrbitChatMessage[],
  branchAtMsgId: string,
  opts?: { branchName?: string; now?: number; rand?: string },
): { session: OrbitChatSession; messages: OrbitChatMessage[] } | null {
  const idx = sourceMessages.findIndex((m) => m.id === branchAtMsgId)
  if (idx < 0) return null

  const now = opts?.now ?? Date.now()
  const rand = (opts?.rand ?? Math.random().toString(36).slice(2, 6)).replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'br'
  const id = `${sourceSession.rpg?.enabled ? 'rpg_' : ''}br_${now.toString(36)}_${rand}`
  const branchedMessages = deepCloneJson(sourceMessages.slice(0, idx + 1))

  // Resolve the head RPG snapshot strictly at the fork point.
  let headRpgState: OrbitRpgState | undefined
  if (sourceSession.rpg?.enabled) {
    for (let i = branchedMessages.length - 1; i >= 0; i--) {
      if (branchedMessages[i].rpgSnapshot) {
        headRpgState = deepCloneJson(branchedMessages[i].rpgSnapshot)
        break
      }
    }
    if (!headRpgState && sourceSession.rpgState) {
      headRpgState = deepCloneJson(sourceSession.rpgState)
    }
  }

  const nextSettings = deepCloneJson(sourceSession.settings)
  // Keep summary marker only if it still falls inside the branched prefix and matches its hash.
  if (nextSettings.lastSummarizedMsgId) {
    const markerIdx = branchedMessages.findIndex((m) => m.id === nextSettings.lastSummarizedMsgId)
    if (markerIdx < 0) {
      nextSettings.lastSummarizedMsgId = ''
      nextSettings.lastSummarizedHash = ''
    } else if (
      nextSettings.lastSummarizedHash &&
      hashOrbitMessages(branchedMessages.slice(0, markerIdx + 1)) !== nextSettings.lastSummarizedHash
    ) {
      nextSettings.lastSummarizedMsgId = ''
      nextSettings.lastSummarizedHash = ''
    }
  }

  const lastMsg = branchedMessages[branchedMessages.length - 1]
  const rawName = String(opts?.branchName ?? '').trim()
  const branchName = (rawName || `Branch · Turn ${idx + 1}`).slice(0, 80)
  const keptMsgIds = new Set(branchedMessages.map((m) => m.id))
  const keptBookmarks = Array.isArray(sourceSession.bookmarks)
    ? deepCloneJson(sourceSession.bookmarks.filter((b) => keptMsgIds.has(b.msgId)))
    : undefined

  const session: OrbitChatSession = {
    ...deepCloneJson(sourceSession),
    id,
    upstreamChatId: undefined,
    localOnly: true,
    parentSessionId: sourceSession.id,
    branchPointMsgId: branchAtMsgId,
    branchName,
    ...(keptBookmarks && keptBookmarks.length > 0 ? { bookmarks: keptBookmarks } : { bookmarks: undefined }),
    createdAt: now,
    updatedAt: now,
    messageCount: branchedMessages.length,
    lastMessagePreview: String(lastMsg?.content || '').trim().slice(0, 140),
    messagesHydrated: true,
    settings: nextSettings,
    ...(headRpgState ? { rpgState: headRpgState } : { rpgState: undefined }),
  }

  return { session, messages: branchedMessages }
}

/** Returns the root session and all descendant timelines sharing the same lineage tree. */
export function resolveOrbitTimelineFamily(
  current: OrbitChatSession,
  allSessions: OrbitChatSession[],
): { root: OrbitChatSession; timelines: OrbitChatSession[] } {
  const byId = new Map<string, OrbitChatSession>()
  for (const s of allSessions) byId.set(s.id, s)
  if (!byId.has(current.id)) byId.set(current.id, current)

  let root = byId.get(current.id) ?? current
  const seen = new Set<string>([root.id])
  while (root.parentSessionId && byId.has(root.parentSessionId) && !seen.has(root.parentSessionId)) {
    root = byId.get(root.parentSessionId)!
    seen.add(root.id)
  }

  const childrenByParent = new Map<string, OrbitChatSession[]>()
  for (const s of byId.values()) {
    if (!s.parentSessionId) continue
    const list = childrenByParent.get(s.parentSessionId)
    if (list) list.push(s)
    else childrenByParent.set(s.parentSessionId, [s])
  }

  const timelines: OrbitChatSession[] = []
  const visited = new Set<string>()
  const queue: OrbitChatSession[] = [root]
  while (queue.length > 0) {
    const node = queue.shift()!
    if (visited.has(node.id)) continue
    visited.add(node.id)
    timelines.push(node)
    const kids = (childrenByParent.get(node.id) ?? []).slice().sort((a, b) => a.createdAt - b.createdAt)
    for (const k of kids) queue.push(k)
  }

  return { root, timelines }
}

export type OrbitScriptKind = 'lorebook' | 'script'
export type OrbitScriptEditorSection = 'entries' | 'json' | 'characters' | 'test' | 'configure' | 'history'

export type OrbitLorebookEntry = {
  id: string
  name: string
  comment?: string
  category?: string
  tags?: string[]
  content: string
  keys: string[]
  keysRaw?: string
  secondaryKeys: string[]
  enabled: boolean
  constant: boolean
  selective: boolean
  selectiveLogic?: number
  priority: number
  probability: number
  minMessages: number
  insertionOrder: number
  caseSensitive: boolean
  matchWholeWords?: boolean
  placement?: string
  placementPosition?: string
  depth?: number | null
  activationMode?: 'standard' | 'advanced'
  conditionScript?: string
  groupLabels?: string[]
  groupWeight?: number
  useOrderInsteadOfWeight?: boolean
  prioritizeInclusion?: boolean
}

export type OrbitScriptAttachedBot = {
  id: string
  name?: string
  avatar?: string
}

export type OrbitScriptRunMode = 'new' | 'regenerate' | 'continue' | 'summary' | 'suggestion' | 'opening' | 'arrive'

export type OrbitScriptDirectorConfig = {
  tools: ('dice' | 'choices')[]
  guide?: string
}

export type OrbitScriptMoment = {
  id?: string
  when: { away_hours: number }
  do: string
}

export type OrbitScriptV2Telemetry = {
  mode?: OrbitScriptRunMode
  luck?: number[]
  state?: Record<string, unknown>
  save?: Record<string, unknown>
  board?: { top: number[]; players: number; best: number | null; rank: number | null; score?: number }
  scene?: {
    record: Record<string, boolean | number | string>
    set?: Record<string, boolean | number | string | null>
    on?: unknown[]
  }
  games?: unknown[]
  media?: unknown[]
  pushedEntries?: (string | { name: string; on?: boolean })[]
  warnings?: string[]
}

export type OrbitScript = {
  id: string
  name: string
  kind: OrbitScriptKind
  description: string
  color?: string
  depth?: number
  /** Scripts v2 behavior settings (persisted in `settings` JSON on JanitorAI). */
  stateEnabled?: boolean
  saveEnabled?: boolean
  boardEnabled?: boolean
  arriveEnabled?: boolean
  director?: OrbitScriptDirectorConfig
  moments?: OrbitScriptMoment[]
  image?: string
  isPublic: boolean
  isCodePublic?: boolean
  isCommentAllowed?: boolean
  messageCount: number
  characterCount: number
  attachedCharacters: OrbitScriptAttachedBot[]
  /** Populated for Lorebooks and unified Scripts v2 scripts that carry entries beside code. */
  entries?: OrbitLorebookEntry[]
  /** Populated when detailed payload is fetched for an Advanced JS Script */
  code?: string
  createdAt: string
  updatedAt: string
  syncedAt: number
}

export type OrbitScriptsSyncResult = {
  ok: boolean
  scripts: OrbitScript[]
  total: number
  syncedAt: number
  source?: string
  error?: string
}

export type OrbitCreateScriptInput = {
  title: string
  type: OrbitScriptKind
  theme: string
  description?: string
  depth?: number
  image?: string
}

export type OrbitUpdateScriptInput = {
  title?: string
  theme?: string
  description?: string
  depth?: number
  stateEnabled?: boolean
  saveEnabled?: boolean
  boardEnabled?: boolean
  arriveEnabled?: boolean
  director?: OrbitScriptDirectorConfig
  moments?: OrbitScriptMoment[]
  image?: string
  isPublic?: boolean
  isCodePublic?: boolean
  isCommentAllowed?: boolean
  entries?: OrbitLorebookEntry[]
  code?: string
}

export type OrbitScriptDiffLine = {
  kind: 'same' | 'add' | 'remove' | 'modify'
  text: string
}

export type OrbitScriptFieldDiff = {
  field: string
  lines: OrbitScriptDiffLine[]
  added: number
  removed: number
  modified: number
}

export type OrbitLorebookDebugHit = {
  entryId: string
  entryName: string
  keywords: string[]
  tokens: number
  content: string
  reason: 'constant' | 'keyword'
}

export type OrbitScriptConsoleEntry = {
  level: 'log' | 'warn' | 'info' | 'error'
  text: string
  at: number
}

export type OrbitScriptDebugResult = {
  scriptId: string
  scriptName: string
  kind: OrbitScriptKind
  at: number
  entries: OrbitLorebookDebugHit[]
  changes: OrbitScriptFieldDiff[]
  consoleLogs: OrbitScriptConsoleEntry[]
  errors: string[]
  totalTokens: number
  /** Scripts v2 runtime output & lint warnings when executed with v2 context. */
  v2?: OrbitScriptV2Telemetry
}

function normalizeStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v ?? '').trim()).filter(Boolean)
  }
  if (typeof raw === 'string') {
    return raw.split(',').map((v) => v.trim()).filter(Boolean)
  }
  return []
}

export function normalizeLorebookEntry(raw: Record<string, any>, idx = 0): OrbitLorebookEntry {
  const keys = normalizeStringList(raw.keys ?? raw.key ?? raw.keywords ?? raw.triggers ?? raw.keysRaw)
  const secondaryKeys = normalizeStringList(raw.secondary_keys ?? raw.secondaryKeys ?? raw.keysecondary)
  const tags = normalizeStringList(raw.tags)
  const groupLabels = normalizeStringList(raw.groupLabels ?? raw.group_labels ?? raw.group)
  const rawDepth = raw.depth
  const depth = typeof rawDepth === 'number' && Number.isFinite(rawDepth) ? rawDepth : null
  return {
    id: String(raw.id ?? raw.uid ?? raw.entry_id ?? `entry-${idx}`).trim() || `entry-${idx}`,
    name: String(raw.name ?? raw.title ?? raw.comment ?? `Entry ${idx + 1}`).trim() || `Entry ${idx + 1}`,
    comment: typeof raw.comment === 'string' ? raw.comment.trim() : '',
    category: typeof raw.category === 'string' ? raw.category.trim() : '',
    tags,
    content: String(raw.content ?? raw.text ?? raw.entry ?? raw.value ?? raw.personality ?? raw.scenario ?? '').trim(),
    keys,
    keysRaw: typeof raw.keysRaw === 'string' ? raw.keysRaw : keys.join(', '),
    secondaryKeys,
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : raw.disable !== undefined ? !raw.disable : true,
    constant: Boolean(raw.constant ?? raw.always_active ?? raw.alwaysActive),
    selective: Boolean(raw.selective),
    selectiveLogic: Number(raw.selectiveLogic ?? raw.selective_logic ?? 0) || 0,
    priority: Number(raw.priority ?? 0) || 0,
    probability: raw.probability !== undefined ? Number(raw.probability) : 100,
    minMessages: Number(raw.min_messages ?? raw.minMessages ?? 0) || 0,
    insertionOrder: Number(raw.insertion_order ?? raw.insertionOrder ?? raw.order ?? 100) || 100,
    caseSensitive: Boolean(raw.case_sensitive ?? raw.caseSensitive),
    matchWholeWords: raw.matchWholeWords !== undefined ? Boolean(raw.matchWholeWords) : raw.match_whole_words !== undefined ? Boolean(raw.match_whole_words) : true,
    placement: String(raw.placement ?? 'default').trim() || 'default',
    placementPosition: String(raw.placementPosition ?? raw.placement_position ?? 'after').trim() || 'after',
    depth,
    activationMode: raw.activationMode === 'advanced' || raw.conditionScript ? 'advanced' : 'standard',
    conditionScript: typeof raw.conditionScript === 'string' ? raw.conditionScript : '',
    groupLabels,
    groupWeight: raw.groupWeight !== undefined ? Number(raw.groupWeight) : raw.group_weight !== undefined ? Number(raw.group_weight) : 100,
    useOrderInsteadOfWeight: Boolean(raw.useOrderInsteadOfWeight ?? raw.use_order_instead_of_weight),
    prioritizeInclusion: Boolean(raw.prioritizeInclusion ?? raw.prioritize_inclusion),
  }
}

export function serializeLorebookEntriesForJanitor(entries: OrbitLorebookEntry[]): Record<string, unknown>[] {
  return entries.map((e, idx) => ({
    id: e.id || `entry-${idx}`,
    name: e.name,
    ...(e.comment ? { comment: e.comment } : {}),
    ...(e.category ? { category: e.category } : {}),
    enabled: e.enabled,
    constant: e.constant,
    priority: e.priority,
    insertion_order: e.insertionOrder,
    groupWeight: e.groupWeight ?? 100,
    probability: e.probability,
    selective: e.selective || e.secondaryKeys.length > 0,
    selectiveLogic: e.selectiveLogic ?? 0,
    case_sensitive: e.caseSensitive,
    matchWholeWords: e.matchWholeWords ?? true,
    minMessages: e.minMessages,
    placement: e.placement ?? 'default',
    placementPosition: e.placementPosition ?? 'after',
    prioritizeInclusion: Boolean(e.prioritizeInclusion),
    ...(e.useOrderInsteadOfWeight ? { useOrderInsteadOfWeight: true } : {}),
    ...(e.depth != null ? { depth: e.depth } : {}),
    ...(e.groupLabels?.length ? { groupLabels: e.groupLabels } : {}),
    ...(e.tags?.length ? { tags: e.tags } : {}),
    keysRaw: e.keysRaw ?? e.keys.join(', '),
    key: e.keys,
    ...(e.secondaryKeys.length ? { secondary_keys: e.secondaryKeys } : {}),
    ...(e.activationMode === 'advanced' && e.conditionScript ? { activationMode: 'advanced', conditionScript: e.conditionScript } : {}),
    content: e.content,
  }))
}

export type LorebookTriggerMatch = {
  entry: OrbitLorebookEntry
  reason: 'constant' | 'keyword'
  matchedKeys: string[]
  tokens: number
}

function matchSingleKey(key: string, haystack: string, caseSensitive: boolean, matchWholeWords: boolean): boolean {
  const trimmed = key.trim()
  if (!trimmed) return false
  const regexMatch = trimmed.match(/^\/(.+)\/([gimsuy]*)$/)
  if (regexMatch) {
    try {
      const re = new RegExp(regexMatch[1], regexMatch[2])
      return re.test(haystack)
    } catch {
      return false
    }
  }
  const source = caseSensitive ? haystack : haystack.toLowerCase()
  const needle = caseSensitive ? trimmed : trimmed.toLowerCase()
  if (!matchWholeWords) return source.includes(needle)
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'u').test(source)
}

export function evaluateLorebookTriggers(
  entries: OrbitLorebookEntry[],
  messages: string[],
  defaultDepth = 3,
  simulatedMessageCount?: number,
  opts?: {
    rng?: () => number
    conditionEvaluator?: (entry: OrbitLorebookEntry) => boolean
  },
): LorebookTriggerMatch[] {
  const msgCount = simulatedMessageCount ?? messages.length
  const candidates: LorebookTriggerMatch[] = []
  const rng = opts?.rng ?? Math.random

  const passesProbability = (entry: OrbitLorebookEntry): boolean => {
    const raw = entry.probability
    const prob = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 100
    if (prob <= 0) return false
    if (prob >= 100) return true
    return rng() * 100 < prob
  }

  const passesCondition = (entry: OrbitLorebookEntry): boolean => {
    if (entry.activationMode !== 'advanced') return true
    const src = String(entry.conditionScript ?? '').trim()
    if (!src) return true
    if (opts?.conditionEvaluator) return Boolean(opts.conditionEvaluator(entry))
    // Pure fallback when no VM evaluator is supplied (e.g. renderer preview)
    if (/^(?:return\s+)?false\s*;?$/i.test(src)) return false
    return true
  }

  for (const entry of entries) {
    if (!entry.enabled) continue
    if (entry.minMessages > 0 && msgCount < entry.minMessages) continue

    const depth = Math.max(1, Math.min(20, entry.depth ?? defaultDepth ?? 3))
    const windowText = messages.slice(-depth).join('\n')
    const tokens = entry.content.trim() ? Math.ceil(entry.content.trim().length / 4) : 0

    if (entry.constant) {
      if (!passesProbability(entry) || !passesCondition(entry)) continue
      candidates.push({ entry, reason: 'constant', matchedKeys: ['[Constant]'], tokens })
      continue
    }

    const matchedPrimary = entry.keys.filter((k) =>
      matchSingleKey(k, windowText, entry.caseSensitive, entry.matchWholeWords ?? true),
    )
    if (!matchedPrimary.length) continue

    if (entry.secondaryKeys.length > 0) {
      const matchedSec = entry.secondaryKeys.filter((k) =>
        matchSingleKey(k, windowText, entry.caseSensitive, entry.matchWholeWords ?? true),
      )
      const logic = entry.selectiveLogic ?? 0
      // 0 = AND ANY, 1 = NOT ALL, 2 = NOT ANY, 3 = AND ALL
      if (logic === 0 && matchedSec.length === 0) continue
      if (logic === 1 && matchedSec.length === entry.secondaryKeys.length) continue
      if (logic === 2 && matchedSec.length > 0) continue
      if (logic === 3 && matchedSec.length < entry.secondaryKeys.length) continue
    }

    if (!passesProbability(entry) || !passesCondition(entry)) continue
    candidates.push({ entry, reason: 'keyword', matchedKeys: matchedPrimary, tokens })
  }

  // Resolve inclusion groups deterministically (highest priority / insertionOrder / weight)
  const usedGroups = new Set<string>()
  candidates.sort((a, b) => {
    if (a.entry.prioritizeInclusion || b.entry.prioritizeInclusion) {
      if (b.matchedKeys.length !== a.matchedKeys.length) return b.matchedKeys.length - a.matchedKeys.length
    }
    if (a.entry.priority !== b.entry.priority) return b.entry.priority - a.entry.priority
    return a.entry.insertionOrder - b.entry.insertionOrder
  })

  const active: LorebookTriggerMatch[] = []
  for (const c of candidates) {
    const groups = (c.entry.groupLabels ?? []).map((g) => g.toLowerCase()).filter(Boolean)
    if (groups.some((g) => usedGroups.has(g))) continue
    for (const g of groups) usedGroups.add(g)
    active.push(c)
  }
  return active
}

function isLorebookEntryLike(v: unknown): v is Record<string, any> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return (
    'content' in o ||
    'text' in o ||
    'keywords' in o ||
    'keys' in o ||
    'key' in o ||
    'comment' in o ||
    'entry' in o
  )
}

function extractLorebookEntries(raw: Record<string, any>): OrbitLorebookEntry[] | undefined {
  const WRAPPED_KEYS = ['entries', 'lorebook_entries', 'lorebook', 'worldinfo', 'world_info', 'items', 'data', 'list']
  const SOURCE_KEYS = ['entries', 'lorebook_entries', 'lorebook', 'worldinfo', 'world_info', 'script', 'content', 'data', 'body']
  const found: Record<string, any>[] = []
  const seenObjs = new WeakSet<object>()
  let sawExplicitEmpty = false

  const visit = (val: unknown, depth: number) => {
    if (val == null || depth > 6) return
    if (typeof val === 'string') {
      const s = val.trim()
      if (!s || !/^[\[{"]/.test(s)) return
      try {
        visit(JSON.parse(s), depth + 1)
      } catch {}
      return
    }
    if (typeof val !== 'object') return
    if (seenObjs.has(val as object)) return
    seenObjs.add(val as object)

    if (Array.isArray(val)) {
      if (val.length === 0) {
        sawExplicitEmpty = true
        return
      }
      for (const item of val) {
        if (isLorebookEntryLike(item)) found.push(item)
        else visit(item, depth + 1)
      }
      return
    }

    const obj = val as Record<string, unknown>
    if (isLorebookEntryLike(obj) && !WRAPPED_KEYS.some((k) => k in obj)) {
      found.push(obj)
      return
    }
    for (const k of WRAPPED_KEYS) {
      if (k in obj) visit(obj[k], depth + 1)
    }
    const vals = Object.values(obj)
    if (vals.length > 0 && vals.every((v) => isLorebookEntryLike(v))) {
      for (const v of vals) found.push(v as Record<string, any>)
    }
  }

  for (const k of SOURCE_KEYS) {
    if (k in raw) visit(raw[k], 0)
  }

  if (found.length > 0) {
    return found.map((e, i) => normalizeLorebookEntry(e, i))
  }
  return sawExplicitEmpty ? [] : undefined
}

export function buildSillyTavernWorldInfo(script: OrbitScript): Record<string, unknown> {
  const entriesObj: Record<string, Record<string, unknown>> = {}
  const list = script.entries ?? []
  list.forEach((entry, idx) => {
    entriesObj[String(idx)] = {
      uid: idx,
      key: entry.keys,
      keysecondary: entry.secondaryKeys,
      comment: entry.name,
      content: entry.content,
      constant: entry.constant,
      selective: entry.selective,
      selectiveLogic: 0,
      addMemo: true,
      order: entry.insertionOrder || entry.priority || idx,
      position: 0,
      disable: !entry.enabled,
      probability: entry.probability,
      useProbability: entry.probability < 100,
      caseSensitive: entry.caseSensitive,
      depth: script.depth ?? 3,
      minMessages: entry.minMessages,
    }
  })
  return {
    name: script.name,
    description: script.description,
    entries: entriesObj,
  }
}

export function normalizeScriptPayload(raw: Record<string, any>): OrbitScript {
  const id = String(raw.id ?? raw.script_id ?? raw.scriptId ?? raw.lorebook_id ?? raw.lorebookId ?? raw.uuid ?? '').trim()
  const name = String(raw.name ?? raw.title ?? 'Untitled Script').trim() || 'Untitled Script'
  const rawType = String(raw.type ?? raw.kind ?? raw.script_type ?? '').trim().toLowerCase()
  const isLorebook =
    raw.is_lorebook === true ||
    raw.isLorebook === true ||
    rawType === 'lorebook' ||
    rawType === 'world_info' ||
    rawType === 'character_book' ||
    (Array.isArray(raw.entries) && raw.entries.length > 0 && !raw.script && !raw.code)
  const kind: OrbitScriptKind = isLorebook ? 'lorebook' : 'script'

  const rawAttached = Array.isArray(raw.characters)
    ? raw.characters
    : Array.isArray(raw.attached_characters)
      ? raw.attached_characters
      : Array.isArray(raw.bots)
        ? raw.bots
        : Array.isArray(raw.character_ids)
          ? raw.character_ids
          : Array.isArray(raw.characterIds)
            ? raw.characterIds
            : []

  const attachedCharacters: OrbitScriptAttachedBot[] = []
  const seenBot = new Set<string>()
  for (const item of rawAttached) {
    if (typeof item === 'string' && item.trim()) {
      const bid = item.trim().toLowerCase()
      if (!seenBot.has(bid)) {
        seenBot.add(bid)
        attachedCharacters.push({ id: bid })
      }
    } else if (item && typeof item === 'object') {
      const bid = String(item.id ?? item.character_id ?? item.bot_id ?? '').trim().toLowerCase()
      if (bid && !seenBot.has(bid)) {
        seenBot.add(bid)
        attachedCharacters.push({
          id: bid,
          name: String(item.name ?? '').trim() || undefined,
          avatar: item.avatar ? resolveMediaUrl(item.avatar) : undefined,
        })
      }
    }
  }

  const characterCount = Math.max(
    attachedCharacters.length,
    Number(raw.character_count ?? raw.characters_count ?? raw.bot_count ?? raw.bots_count ?? raw.attached_count ?? 0) || 0,
  )
  const messageCount =
    Number(raw.message_count ?? raw.messages_count ?? raw.total_messages ?? raw.usage_count ?? raw.messages ?? 0) || 0

  const entries = isLorebook || Array.isArray(raw.entries) ? extractLorebookEntries(raw) : undefined

  const rawCode =
    !isLorebook && typeof raw.script === 'string'
      ? raw.script
      : typeof raw.code === 'string'
        ? raw.code
        : typeof raw.source === 'string'
          ? raw.source
          : typeof raw.content === 'string' && !isLorebook
            ? raw.content
            : undefined

  let depth: number | undefined
  let stateEnabled: boolean | undefined
  let saveEnabled: boolean | undefined
  let boardEnabled: boolean | undefined
  let arriveEnabled: boolean | undefined
  let director: OrbitScriptDirectorConfig | undefined
  let moments: OrbitScriptMoment[] | undefined
  if (typeof raw.depth === 'number' && Number.isFinite(raw.depth)) {
    depth = raw.depth
  }
  const settingsObj: Record<string, unknown> | null =
    raw.settings && typeof raw.settings === 'object'
      ? (raw.settings as Record<string, unknown>)
      : typeof raw.settings === 'string' && raw.settings.trim().startsWith('{')
        ? (() => {
            try {
              return JSON.parse(raw.settings) as Record<string, unknown>
            } catch {
              return null
            }
          })()
        : null
  if (settingsObj) {
    if (depth === undefined && typeof settingsObj.depth === 'number' && Number.isFinite(settingsObj.depth)) {
      depth = settingsObj.depth
    }
    if (settingsObj.state === true) stateEnabled = true
    if (settingsObj.save === true) saveEnabled = true
    if (settingsObj.board === true) boardEnabled = true
    if (settingsObj.arrive === true) arriveEnabled = true
    if (settingsObj.director && typeof settingsObj.director === 'object') {
      const d = settingsObj.director as Record<string, unknown>
      const tools = Array.isArray(d.tools)
        ? d.tools.filter((t): t is 'dice' | 'choices' => t === 'dice' || t === 'choices')
        : []
      const guide = typeof d.guide === 'string' ? d.guide.slice(0, 600) : undefined
      director = { tools, ...(guide !== undefined ? { guide } : {}) }
    }
    if (Array.isArray(settingsObj.moments)) {
      moments = settingsObj.moments
        .filter((m): m is OrbitScriptMoment =>
          Boolean(m && typeof m === 'object' && typeof (m as any).when?.away_hours === 'number' && typeof (m as any).do === 'string'),
        )
        .slice(0, 8)
        .map((m) => ({
          ...(typeof m.id === 'string' && m.id.trim() ? { id: m.id.trim().slice(0, 64) } : {}),
          when: { away_hours: Math.max(1, Math.min(720, Math.round(m.when.away_hours))) },
          do: m.do.slice(0, 600),
        }))
    }
  }

  const createdAt = String(raw.created_at ?? raw.createdAt ?? '').trim() || new Date().toISOString()
  const updatedAt = String(raw.updated_at ?? raw.updatedAt ?? createdAt).trim() || createdAt

  return {
    id,
    name,
    kind,
    description: String(raw.description ?? raw.summary ?? '').trim(),
    color:
      typeof raw.color === 'string' && raw.color.trim()
        ? raw.color.trim()
        : typeof raw.theme === 'string' && raw.theme.trim()
          ? raw.theme.trim()
          : undefined,
    ...(depth !== undefined ? { depth } : {}),
    ...(stateEnabled !== undefined ? { stateEnabled } : {}),
    ...(saveEnabled !== undefined ? { saveEnabled } : {}),
    ...(boardEnabled !== undefined ? { boardEnabled } : {}),
    ...(arriveEnabled !== undefined ? { arriveEnabled } : {}),
    ...(director !== undefined ? { director } : {}),
    ...(moments !== undefined ? { moments } : {}),
    isPublic: Boolean(raw.is_public ?? raw.isPublic ?? raw.public),
    isCodePublic: Boolean(raw.is_code_public ?? raw.isCodePublic),
    isCommentAllowed: Boolean(raw.is_comment_allowed ?? raw.isCommentAllowed),
    messageCount,
    characterCount,
    attachedCharacters,
    ...(entries !== undefined ? { entries } : {}),
    ...(rawCode !== undefined ? { code: rawCode } : {}),
    createdAt,
    updatedAt,
    syncedAt: Date.now(),
  }
}

/** Checks whether raw image bytes begin with a GIF87a/GIF89a header. */
export function isGifBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
}

/**
 * Checks whether raw WebP bytes represent an animated WebP by validating the
 * `RIFF....WEBP` container and scanning chunks for the `VP8X` animation flag
 * (`0x02`) or an `ANIM` chunk.
 */
export function isAnimatedWebpBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false
  if (
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x45 ||
    bytes[10] !== 0x42 ||
    bytes[11] !== 0x50
  ) {
    return false
  }
  let pos = 12
  while (pos + 8 <= bytes.length) {
    const c0 = bytes[pos]
    const c1 = bytes[pos + 1]
    const c2 = bytes[pos + 2]
    const c3 = bytes[pos + 3]
    const size =
      (bytes[pos + 4] | (bytes[pos + 5] << 8) | (bytes[pos + 6] << 16) | (bytes[pos + 7] << 24)) >>> 0
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58) {
      if (pos + 8 < bytes.length && (bytes[pos + 8] & 0x02) !== 0) return true
    }
    if (c0 === 0x41 && c1 === 0x4e && c2 === 0x49 && c3 === 0x4d) {
      return true
    }
    const next = pos + 8 + size + (size & 1)
    if (next <= pos + 8) break
    pos = next
  }
  return false
}

export const DEFAULT_COVERS_API_URL = 'https://sunless-covers.insomniaczero.workers.dev'
export const MAX_EXCLUSIVE_COVER_BYTES = 6 * 1024 * 1024

export interface OrbitExclusiveCover {
  botId: string
  creatorId: string
  handle: string
  hash: string
  mimeType: string
  size: number
  updatedAt: number
  url: string
}

export interface OrbitCoverCreatorInfo {
  ok: boolean
  configured?: boolean
  creatorId?: string
  handle?: string
  error?: string
}
