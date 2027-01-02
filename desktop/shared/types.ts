// Shapes shared by the main process and the renderer. Rooms are stored as these events, one JSON
// object per line, so anything added here has to stay readable by older builds.

import type { Category, Ratings } from './route'

export type { Category, Ratings }
export type Access = 'plan' | 'ask' | 'workspace' | 'full'
export type Kind = 'read' | 'write' | 'network' | 'outside' | 'danger' | 'blocked'
export type Verdict = { kind: Kind; decision: 'allow' | 'ask' | 'deny'; reason: string }

export type Via = 'cli' | 'api' | 'oauth'

export type QuotaWindow = {
  label: string
  pct: number
  resetAt?: number
}

export type AntigravityPlanTier = 'free' | 'plus' | 'jio-pro' | 'ai-pro' | 'ultra'

export type SubscriptionAccount = {
  id: string
  account: string
  tier?: string
  plan?: AntigravityPlanTier
  planOverride?: AntigravityPlanTier
  modelCount?: number
  quotaPct?: number
  geminiPct?: number
  thirdPartyPct?: number
  windows?: QuotaWindow[]
  quotaDetail?: string
  cooldownUntil?: number
  active?: boolean
  ready: boolean
  note?: string
}

export type SubscriptionInfo = {
  account?: string
  tier?: string
  plan?: AntigravityPlanTier
  quotaPct?: number
  quotaDetail?: string
  resetAt?: number
  accounts?: SubscriptionAccount[]
}

export type AgentInfo = {
  id: string
  name: string
  short: string
  maker: string
  via: Via
  bin?: string
  version?: string
  found: boolean
  ready: boolean
  tools: boolean
  model?: string
  models?: string[]
  note?: string
  subscription?: SubscriptionInfo
  good: string
  alphabet: string
  mark: string
}

// cached: input tokens served from a provider's prompt cache. written: tokens stored into it.
// saved: dollars the cache saved where the price is known. kept: shared memory tokens Singularity
// did not need to send again because the agent already had them.
// saved is net of the premium paid to write the cache; gross is what the cached reads alone saved.
export type Usage = { input: number; output: number; cached: number; cost: number; written?: number; saved?: number; gross?: number; kept?: number }

export type Act =
  | { t: 'cmd'; command: string; exit: number | null; out?: string }
  | { t: 'edit'; path: string; change: string }
  | { t: 'tool'; name: string; detail: string; ok?: boolean }
  | { t: 'thought'; text: string; ms?: number }
  // A subagent the agent started for part of its work: what it was asked, which kind and model,
  // how many tools it has used and the last one, and how it ended.
  | { t: 'agent'; id: string; task: string; kind?: string; model?: string; state: 'running' | 'done' | 'failed'; tools: number; last?: string; started: number; ms?: number; note?: string }

export type Proof = { claim: string; ok: boolean; text: string; command?: string }

export type DecideAction =
  | { type: 'run'; command: string; claim: string }
  | { type: 'ask'; who: string; text: string }
  | { type: 'retry'; who: string; tools: string[] }
  | { type: 'accept' }

export type QuoteRef = {
  text: string
  from?: 'assistant' | 'user'
  who?: string
}

export type TurnPart =
  | { t: 'acts'; acts: Act[] }
  | { t: 'text'; text: string }

export type Event = { id: string; at: number } & (
  | { kind: 'you'; text: string; to?: string[]; arena?: boolean; cat?: Category; lead?: string; files?: string[]; quotes?: QuoteRef[] }
  | { kind: 'say'; who: string; text: string; acts: Act[]; parts?: TurnPart[]; usage?: Usage; proof?: Proof[]; arena?: string; reply?: string; error?: string; ms?: number }
  | { kind: 'hands'; from: string; to: string; ask: string; answer: string; acts: Act[]; parts?: TurnPart[]; usage?: Usage; error?: string; ms?: number; via?: 'tool' }
  | { kind: 'image'; by: string; for: string; prompt: string; path: string; size?: string; usage?: Usage }
  | { kind: 'wall'; from: string; to: string; until?: number; reason: string; arena?: string }
  | { kind: 'decide'; text: string; options: { label: string; action: DecideAction }[] }
  | { kind: 'chose'; ref: string; label: string }
  | { kind: 'run'; who: string; command: string; cwd: string; verdict: Verdict; code: number | null; ms: number; out: string; how: string }
  | { kind: 'pick'; arena: string; who: string }
  | { kind: 'note'; text: string; tone?: 'bad' | 'warn'; undo?: string }
  | { kind: 'crew'; crew: string[] }
  // A crewmate the main agent brought in for one piece of work, and the moment it stepped out.
  | { kind: 'joined'; who: string; by: string; task: string }
  | { kind: 'left'; who: string }
)

export type Block = { id: string; title: string; text: string; v: number; at: number; by?: string }

export type RoomMeta = {
  id: string
  name: string
  created: number
  updated: number
  crew: string[]
  workspace: string
  pack?: string
  sessions: Record<string, string>
  seen: Record<string, Record<string, number>>
  heard: Record<string, number>
  blocks: Block[]
  saved: { full: number; sent: number }
  forkedFrom?: { room: string; event: string }
  checkpoints?: Checkpoint[]
  project?: boolean
  pinned?: boolean
  archived?: boolean
}

// The folder as it was just before a message was handled, kept in a shadow git repository.
export type Checkpoint = { ref: string; event: string; at: number; files?: number }

export type RoomSummary = Pick<RoomMeta, 'id' | 'name' | 'created' | 'updated' | 'crew' | 'workspace' | 'pack' | 'pinned' | 'archived'> & { busy: boolean; waiting: boolean }

// Everything across the rooms that is waiting for a person: decisions and commands to approve.
export type Waiting = { room: string; name: string; items: ({ kind: 'decide'; ref: string; text: string; options: string[] } | { kind: 'run'; id: string; command: string; reason: string })[] }

export type LiveTurn = {
  id: string
  who: string
  kind: 'say' | 'hands'
  from?: string
  ask?: string
  arena?: string
  text: string
  acts: Act[]
  parts?: TurnPart[]
  started: number
  // What the agent is doing this moment, such as a command it is running.
  now?: string
  // Set when the turn is drawing an image for a crewmate; label is the image's description.
  image?: boolean
  label?: string
  size?: string
}

export type LiveRun = {
  id: string
  who: string
  command: string
  cwd: string
  state: 'checking' | 'asking' | 'running'
  verdict?: Verdict
  out: string
  started: number
}

export type Live = {
  turns: LiveTurn[]
  runs: LiveRun[]
  doing: string
  active: string | null
  waiting: boolean
  cable?: { from: string; to: string; at: number }
}

export type Spent = { until: number; reason: string }

export type Pack = {
  id: string
  name: string
  line: string
  brief: string
  ideas: string[]
  crew?: string[]
  checks?: { label: string; command: string }[]
  source?: 'builtin' | 'user'
}

export type Skill = {
  id: string
  name: string
  brief: string
  steps: string[]
  crew: string[]
  pack?: string
  from: string
  created: number
}

export type Settings = {
  models: Record<string, string>
  disabled: string[]
  notify: boolean
  defaultCrew: string[]
  profile?: { name?: string; avatar?: string }
  imageModel?: string
  route?: 'best' | 'order'
  snapshots?: boolean
  a2ui?: boolean
  tools?: Record<string, { on: boolean; input?: string }>
  browser?: boolean
  connectors?: Connector[]
  habits?: string[]
  dismissed?: string[]
  autoUpdate?: boolean
  feedIssued?: number
  zoom?: number
  discordActivity?: boolean
  discordAppId?: string
  collabRelayUrl?: string
  altTabShortcuts?: boolean
  homeComposerPosition?: 'top' | 'center' | 'bottom' | 'hidden'
}

// Anything not built in: an API that speaks the OpenAI or Anthropic format, or a command-line
// agent run with a prompt. Keys live in the keychain under `conn:<id>`, never in settings.
export type Connector = {
  id: string
  name: string
  kind: 'openai' | 'anthropic' | 'cli'
  mark?: string
  base?: string
  model?: string
  command?: string
  args?: string
  output?: 'text' | 'stream-json'
  good?: string
  enabled?: boolean
}

export type CustomProxySummary = {
  id: string
  name: string
  baseUrl: string
  model: string
  hasKey: boolean
  enabled: boolean
}

export type Hit = { room: string; roomName: string; event?: string; text: string }

export type Env = { home: string; platform: string; version: string; cwd: string; data: string }

// A message pushed to every copy of the app from the signed feed, no update needed. A toast sits in
// the corner, a card is a designed pop-up for big news, a banner runs across the top of the page.
export type Notice = {
  id: string
  kind: 'toast' | 'card' | 'banner'
  title: string
  body?: string
  image?: string
  action?: { label: string; url: string }
  // Who sees it: versions from and to (inclusive), platforms, and a window in time.
  from?: string
  to?: string
  platforms?: ('darwin' | 'win32' | 'linux')[]
  after?: string
  until?: string
}

export type UpdateState =
  | { state: 'idle' | 'checking' | 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; progress: number }
  | { state: 'ready'; version: string }
  | { state: 'manual'; version: string; url: string }
  | { state: 'error'; error: string }

export type Report = { kind: 'bug' | 'idea' | 'question'; text: string; contact?: string; context?: string; diagnostics?: string }

export type CookieProvider = 'kimi' | 'codex'

export type StackedAccount = {
  id: string
  provider: CookieProvider
  identifier: string
  name: string
  masked: string
  plan: string
  active?: boolean
  status: 'active' | 'warning'
  warning?: string
  meta: Record<string, string | number | boolean>
  addedAt: number
  updatedAt: number
}

export type CookieStackResult = {
  added: number
  updated: number
  failed: number
  total: number
  warnings: string[]
  accounts: StackedAccount[]
}

export type AccessProvider = 'tailscale' | 'cloudflare'
export type AccessTunnelState = 'not_installed' | 'needs_login' | 'starting' | 'offline' | 'online' | 'error'

export type AccessStatus = {
  provider: AccessProvider
  state: AccessTunnelState
  installed: boolean
  loggedIn: boolean
  authUrl: string
  port: number
  publicUrl: string
  endpointUrl: string
  startedAt: number | null
  uptimeSeconds: number
  error: string
  kimiWebSearch?: boolean
  fallbackProvider?: AccessProvider
}
