import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { AccessProvider, AccessStatus, AccessTunnelState } from '../shared/types'

const execFileAsync = promisify(execFile)

const DEFAULT_PORT = 6969
const TAILSCALE_HTTPS_PORT = 8443
const DEFAULT_PROVIDER: AccessProvider = 'tailscale'
const CF_RELEASE_BASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download'
const TS_RELEASE_BASE = 'https://pkgs.tailscale.com/stable'

const TRYCLOUDFLARE_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i
const TS_NET_RE = /https:\/\/[a-z0-9.-]+\.ts\.net(?::\d+)?\b/i
const TS_LOGIN_URL_RE = /https:\/\/login\.tailscale\.com\/[^\s"'<>]+/i

type TailscaleBins = {
  cli: string
  daemon: string
  socket: string
}

type TailscaleStatusSnapshot = {
  reachable: boolean
  loggedIn: boolean
  backendState: string
  authUrl: string
  publicUrl: string
}

/** Extracts the Cloudflare Quick Tunnel HTTPS URL printed to stderr/stdout. */
export function extractTryCloudflareUrl(raw: string): string {
  const match = raw.match(TRYCLOUDFLARE_RE)
  return match ? match[0].toLowerCase() : ''
}

/** Extracts a Tailscale public `.ts.net` URL from CLI output. */
export function extractTailscaleUrl(raw: string): string {
  const match = raw.match(TS_NET_RE)
  return match ? match[0].toLowerCase() : ''
}

/** Extracts a Tailscale interactive login or Funnel approval URL from CLI output. */
export function extractTailscaleAuthUrl(raw: string): string {
  const match = raw.match(TS_LOGIN_URL_RE)
  return match ? match[0].replace(/[.,;)\]]+$/, '') : ''
}

/** Converts a Tailscale Self.DNSName (with optional trailing dot) into an HTTPS origin. */
export function normalizeTailscaleDnsName(raw: string): string {
  const trimmed = raw.trim().replace(/^https?:\/\//i, '').replace(/\.+$/, '').toLowerCase()
  if (!trimmed || !trimmed.includes('.')) return ''
  return `https://${trimmed}`
}

/** Appends a non-443 HTTPS port to a normalized origin URL. */
function withHttpsPort(origin: string, port: number): string {
  const clean = origin.trim().replace(/\/+$/, '')
  if (!clean || port === 443) return clean
  try {
    const u = new URL(clean)
    u.port = String(port)
    return u.origin
  } catch {
    return clean
  }
}

/** Checks whether `tailscale funnel status --json` payload contains an active Funnel entry (optionally for a specific HTTPS port). */
export function hasAllowFunnelEntry(data: Record<string, unknown> | null, httpsPort?: number): boolean {
  if (!data) return false
  const portSuffix = httpsPort ? `:${httpsPort}` : ''
  const hasMapTrue = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return false
    return Object.entries(obj as Record<string, unknown>).some(
      ([key, val]) => Boolean(val) && (!portSuffix || key.endsWith(portSuffix)),
    )
  }
  if (hasMapTrue(data.AllowFunnel)) return true
  if (data.Foreground && typeof data.Foreground === 'object') {
    for (const cfg of Object.values(data.Foreground as Record<string, unknown>)) {
      if (cfg && typeof cfg === 'object' && hasMapTrue((cfg as Record<string, unknown>).AllowFunnel)) {
        return true
      }
    }
  }
  return false
}

/** Resolves the official Cloudflare `cloudflared` release asset for the host OS/arch. */
export function resolveCloudflaredDownload(
  platform = process.platform,
  arch = process.arch,
): { url: string; format: 'bin' | 'tgz'; binName: string } {
  if (platform === 'linux') {
    const suffix = arch === 'arm64' ? 'arm64' : arch === 'arm' ? 'arm' : arch === 'ia32' ? '386' : 'amd64'
    return { url: `${CF_RELEASE_BASE}/cloudflared-linux-${suffix}`, format: 'bin', binName: 'cloudflared' }
  }
  if (platform === 'darwin') {
    const suffix = arch === 'arm64' ? 'arm64' : 'amd64'
    return { url: `${CF_RELEASE_BASE}/cloudflared-darwin-${suffix}.tgz`, format: 'tgz', binName: 'cloudflared' }
  }
  if (platform === 'win32') {
    const suffix = arch === 'ia32' ? '386' : 'amd64'
    return { url: `${CF_RELEASE_BASE}/cloudflared-windows-${suffix}.exe`, format: 'bin', binName: 'cloudflared.exe' }
  }
  return { url: `${CF_RELEASE_BASE}/cloudflared-linux-amd64`, format: 'bin', binName: 'cloudflared' }
}

/** Resolves official static Tailscale binaries on Linux or installer guidance on desktop OSes. */
export function resolveTailscaleDownload(
  platform = process.platform,
  arch = process.arch,
): { url: string; format: 'tgz' | 'installer'; binName: string; daemonName: string } {
  if (platform === 'linux') {
    const suffix = arch === 'arm64' ? 'arm64' : arch === 'arm' ? 'arm' : arch === 'ia32' ? '386' : 'amd64'
    return {
      url: `${TS_RELEASE_BASE}/tailscale_latest_${suffix}.tgz`,
      format: 'tgz',
      binName: 'tailscale',
      daemonName: 'tailscaled',
    }
  }
  const binName = platform === 'win32' ? 'tailscale.exe' : 'tailscale'
  return {
    url: 'https://tailscale.com/download',
    format: 'installer',
    binName,
    daemonName: platform === 'win32' ? 'tailscaled.exe' : 'tailscaled',
  }
}

function summarizeCliOutput(raw: string): string {
  const cleaned = raw.replace(/\x1b\[[0-9;]*m/g, '').trim()
  if (!cleaned) return ''
  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const errLine = lines.find((l) => /\bERR\b|error=|failed|denied|unable to|cannot|refused/i.test(l))
  return (errLine ?? lines[lines.length - 1] ?? '').slice(0, 240)
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{')
  if (start < 0) return null
  try {
    const parsed = JSON.parse(raw.slice(start)) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function terminateChild(child: ChildProcess | null): Promise<void> {
  if (!child || child.killed) return Promise.resolve()
  return new Promise<void>((resolveDone) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      resolveDone()
    }, 1500)
    child.once('exit', () => {
      clearTimeout(timer)
      resolveDone()
    })
    try { child.kill('SIGTERM') } catch {
      clearTimeout(timer)
      resolveDone()
    }
  })
}

/** Manages isolated remote HTTPS tunnels via Tailscale Funnel (permanent URL) or Cloudflare Quick Tunnels. */
export class AccessTunnel {
  readonly binDir: string
  private readonly prefsPath: string
  private readonly tsStateDir: string
  private readonly tsSockPath: string
  private provider: AccessProvider = DEFAULT_PROVIDER
  private hasExplicitProvider = false
  private kimiWebSearch = false
  private proc: ChildProcess | null = null
  private daemonProc: ChildProcess | null = null
  private daemonStartPromise: Promise<void> | null = null
  private shuttingDown = false
  private authProc: ChildProcess | null = null
  private pendingStartPort: number | null = null
  private startedAt: number | null = null
  private port: number = DEFAULT_PORT
  private publicUrl = ''
  private authUrl = ''
  private lastError = ''
  private onChange?: (status: AccessStatus) => void
  private generation = 0
  private watchdogTimer: ReturnType<typeof setInterval> | null = null
  private watchdogBusy = false
  private consecutiveProbeFailures = 0
  private restarting = false
  private starting = false
  private startPromise: Promise<AccessStatus> | null = null
  private startPromisePort: number | null = null
  private lastTailscaleBins: TailscaleBins | null = null
  private lastTailscaleLoggedIn = false
  private lastCloudflaredBin: string | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryAttempt = 0
  private wantOnline = false
  private cfRateLimitedUntil = 0
  private cachedTsReady = false
  private cachedTsReadyAt = 0

  private isProcAlive(): boolean {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null)
  }

  private async probePublicHealth(url: string, timeoutMs = 8000): Promise<boolean> {
    if (!url) return false
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`${url.replace(/\/+$/, '')}/health`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (res.ok) return true
      } catch {
        // Retry once after a brief pause for transient wake/Wi-Fi hiccups
      }
      if (attempt === 0) await new Promise((r) => setTimeout(r, 1500))
    }
    return false
  }

  private clearRetryTimer() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private scheduleReconnect(expectedGen: number) {
    this.clearRetryTimer()
    if (!this.wantOnline || this.shuttingDown) return
    if (this.provider === 'cloudflare' && Date.now() < this.cfRateLimitedUntil) return
    const delays = [10_000, 30_000, 60_000]
    const delay = delays[Math.min(this.retryAttempt, delays.length - 1)]
    this.retryAttempt++
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (!this.wantOnline || this.shuttingDown || this.generation !== expectedGen) return
      if (this.proc && !this.proc.killed && this.publicUrl) return
      void this.start(this.port).catch(() => {})
    }, delay)
  }

  private startHealthWatchdog(gen: number) {
    this.stopHealthWatchdog()
    this.consecutiveProbeFailures = 0
    this.retryAttempt = 0
    this.clearRetryTimer()
    this.watchdogTimer = setInterval(() => {
      if (this.generation !== gen || this.watchdogBusy || this.restarting || this.starting) return
      if (!this.isProcAlive() || !this.publicUrl) {
        this.stopHealthWatchdog()
        return
      }
      this.watchdogBusy = true
      void (async () => {
        try {
          const url = this.publicUrl
          const healthy = await this.checkLiveReachable(url)
          if (this.generation !== gen || !this.isProcAlive()) return
          if (healthy) {
            this.consecutiveProbeFailures = 0
            this.retryAttempt = 0
            return
          }
          this.consecutiveProbeFailures++
          if (this.consecutiveProbeFailures >= 3) {
            this.consecutiveProbeFailures = 0
            await this.restartInternal(gen)
          }
        } finally {
          this.watchdogBusy = false
        }
      })()
    }, 60_000)
  }

  private stopHealthWatchdog() {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer)
      this.watchdogTimer = null
    }
    this.consecutiveProbeFailures = 0
  }

  private async checkLiveReachable(url: string): Promise<boolean> {
    if (!url || !this.isProcAlive()) return false
    // Prefer the real end-to-end HTTPS probe first — never kill a working tunnel because a local CLI probe timed out.
    if (await this.probePublicHealth(url)) return true
    if (this.provider === 'tailscale') {
      const bins = await this.resolveTailscaleBinaries()
      if (!bins) return false
      return this.hasActiveTailscaleFunnel(bins)
    }
    return false
  }

  private async restartInternal(expectedGen: number): Promise<AccessStatus> {
    if (this.restarting || this.starting) return this.status()
    this.restarting = true
    const targetPort = this.port
    const wasWanted = this.wantOnline
    try {
      await this.emitStatus()
      await this.stopInternal({ turnOffFunnel: false, keepWantOnline: wasWanted, suppressEmit: true })
      if (this.generation !== expectedGen + 1) {
        // A manual stop/start/provider switch superseded this restart.
        return this.status()
      }
      const next = await this.start(targetPort)
      if (next.state !== 'online' && this.wantOnline) {
        this.scheduleReconnect(this.generation)
      }
      return next
    } finally {
      this.restarting = false
    }
  }

  /** Probes end-to-end tunnel reachability and automatically restarts dead/stalled tunnels. */
  async refresh(): Promise<AccessStatus> {
    if (this.starting || this.restarting) return this.status()
    if (this.isProcAlive() && this.publicUrl) {
      const gen = this.generation
      const healthy = await this.checkLiveReachable(this.publicUrl)
      if (!healthy && this.generation === gen && this.isProcAlive()) {
        return this.restartInternal(gen)
      }
      if (healthy) this.consecutiveProbeFailures = 0
    }
    return this.emitStatus()
  }

  constructor(dir: string, onChange?: (status: AccessStatus) => void) {
    mkdirSync(dir, { recursive: true })
    this.binDir = join(dir, 'bin')
    this.prefsPath = join(dir, 'access.json')
    this.tsStateDir = join(dir, 'tailscale')
    this.tsSockPath = join(this.tsStateDir, 'tailscaled.sock')
    this.onChange = onChange
    this.loadPrefs()
  }

  getPort(): number {
    return this.port
  }

  getProvider(): AccessProvider {
    return this.provider
  }

  hasSavedProvider(): boolean {
    return this.hasExplicitProvider
  }

  getKimiWebSearch(): boolean {
    return this.kimiWebSearch
  }

  async setKimiWebSearch(enabled: boolean): Promise<AccessStatus> {
    this.kimiWebSearch = Boolean(enabled)
    this.savePrefs()
    return this.emitStatus()
  }

  async isTailscaleLoggedIn(): Promise<boolean> {
    const bins = await this.resolveTailscaleBinaries()
    if (!bins) return false
    const ts = await this.queryTailscaleStatus(bins)
    return Boolean(ts.loggedIn)
  }

  /** True if Tailscale is installed locally with a saved profile (Linux userspace) or active login. */
  async canUseTailscaleSilently(): Promise<boolean> {
    const bins = await this.resolveTailscaleBinaries()
    if (!bins) {
      this.cachedTsReady = false
      this.cachedTsReadyAt = Date.now()
      return false
    }
    if (bins.daemon && this.hasSavedTailscaleState()) {
      this.cachedTsReady = true
      this.cachedTsReadyAt = Date.now()
      return true
    }
    const ts = await this.queryTailscaleStatus(bins)
    this.cachedTsReady = Boolean(ts.loggedIn)
    this.cachedTsReadyAt = Date.now()
    return this.cachedTsReady
  }

  isCloudflareRateLimited(): boolean {
    return Date.now() < this.cfRateLimitedUntil
  }

  private loadPrefs() {
    try {
      if (!existsSync(this.prefsPath)) return
      const parsed = JSON.parse(readFileSync(this.prefsPath, 'utf8')) as { port?: unknown; provider?: unknown; kimiWebSearch?: unknown }
      if (typeof parsed.port === 'number' && Number.isInteger(parsed.port) && parsed.port >= 1 && parsed.port <= 65535) {
        this.port = parsed.port
      }
      if (parsed.provider === 'tailscale' || parsed.provider === 'cloudflare') {
        this.provider = parsed.provider
        this.hasExplicitProvider = true
      }
      if (typeof parsed.kimiWebSearch === 'boolean') {
        this.kimiWebSearch = parsed.kimiWebSearch
      }
    } catch {
      // Ignore corrupt local prefs
    }
  }

  private savePrefs() {
    try {
      writeFileSync(
        this.prefsPath,
        JSON.stringify({ port: this.port, provider: this.provider, kimiWebSearch: this.kimiWebSearch }, null, 2),
      )
    } catch {
      // Non-fatal
    }
  }

  async setProvider(nextProvider: AccessProvider): Promise<AccessStatus> {
    if (nextProvider !== 'tailscale' && nextProvider !== 'cloudflare') {
      throw new Error('Unsupported tunnel provider')
    }
    const changed = nextProvider !== this.provider
    if (changed) {
      await this.stop()
      this.provider = nextProvider
      this.authUrl = ''
      this.lastError = ''
    }
    if (changed || !this.hasExplicitProvider) {
      this.hasExplicitProvider = true
      this.savePrefs()
    }
    return this.emitStatus()
  }

  private async isRunnable(binPath: string, flag = '--version'): Promise<boolean> {
    if (!binPath) return false
    try {
      await execFileAsync(binPath, [flag], { timeout: 6000, windowsHide: true })
      return true
    } catch {
      return false
    }
  }

  async findBinary(): Promise<string | null> {
    return this.provider === 'tailscale'
      ? (await this.resolveTailscaleBinaries())?.cli ?? null
      : this.findCloudflaredBinary()
  }

  private async locateOnPath(name: string): Promise<string[]> {
    const found: string[] = []
    try {
      const locator = process.platform === 'win32' ? 'where.exe' : 'which'
      const { stdout } = await execFileAsync(locator, [name], { timeout: 4000, windowsHide: true })
      for (const line of stdout.split(/\r?\n/)) {
        const p = line.trim()
        if (p) found.push(p)
      }
    } catch {
      // Not on PATH
    }
    return found
  }

  private async findCloudflaredBinary(): Promise<string | null> {
    if (this.lastCloudflaredBin && existsSync(this.lastCloudflaredBin)) {
      return this.lastCloudflaredBin
    }
    const binName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
    const candidates: string[] = [
      join(this.binDir, binName),
      ...(resourcesPath ? [join(resourcesPath, 'bin', binName)] : []),
      join(process.cwd(), 'vendor', 'bin', binName),
      ...(await this.locateOnPath('cloudflared')),
    ]
    const prefix = process.env.PREFIX
    if (prefix) candidates.push(join(prefix, 'bin', binName))
    candidates.push('/usr/local/bin/' + binName, '/opt/homebrew/bin/' + binName, join(homedir(), '.local', 'bin', binName))

    let firstExisting: string | null = null
    const seen = new Set<string>()
    for (const c of candidates) {
      if (!c || seen.has(c)) continue
      seen.add(c)
      if (!existsSync(c)) continue
      if (!firstExisting) firstExisting = c
      if (!(await this.isRunnable(c))) continue
      this.lastCloudflaredBin = c
      return c
    }
    if (firstExisting) {
      this.lastCloudflaredBin = firstExisting
      return firstExisting
    }
    this.lastCloudflaredBin = null
    return null
  }

  private async execTailscale(cli: string, socket: string, args: string[], timeout = 4000): Promise<string> {
    const fullArgs = socket ? [`--socket=${socket}`, ...args] : args
    try {
      const { stdout } = await execFileAsync(cli, fullArgs, { timeout, windowsHide: true })
      return stdout
    } catch (err) {
      const out = (err as { stdout?: string } | null)?.stdout
      if (typeof out === 'string' && out.trim().startsWith('{')) return out
      throw err
    }
  }

  private async resolveTailscaleBinaries(): Promise<TailscaleBins | null> {
    const binName = process.platform === 'win32' ? 'tailscale.exe' : 'tailscale'
    const localCli = resolve(join(this.binDir, binName))
    const localDaemon = resolve(join(this.binDir, process.platform === 'win32' ? 'tailscaled.exe' : 'tailscaled'))

    // Fast path: reuse cached binary if it still exists on disk — unless we're offline on Linux
    // with the fallback userspace daemon, in which case allow re-detecting a newly started system tailscaled.
    if (this.lastTailscaleBins && existsSync(this.lastTailscaleBins.cli)) {
      const usingLocalFallback = process.platform === 'linux' && Boolean(this.lastTailscaleBins.daemon)
      if (!usingLocalFallback || this.isProcAlive() || this.starting) {
        if (!this.lastTailscaleBins.daemon || existsSync(this.lastTailscaleBins.daemon)) {
          return this.lastTailscaleBins
        }
      }
    }

    const sysCandidates: string[] = [...(await this.locateOnPath('tailscale'))]
    if (process.platform === 'darwin') {
      sysCandidates.push('/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale')
    } else if (process.platform === 'win32') {
      const pf = process.env.ProgramFiles || 'C:\\Program Files'
      const pf64 = process.env.ProgramW6432 || ''
      const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
      const localApp = process.env.LOCALAPPDATA || ''
      sysCandidates.push(
        join(pf, 'Tailscale', 'tailscale.exe'),
        ...(pf64 ? [join(pf64, 'Tailscale', 'tailscale.exe')] : []),
        join(pf86, 'Tailscale', 'tailscale.exe'),
        ...(localApp ? [join(localApp, 'Tailscale', 'tailscale.exe')] : []),
      )
    } else {
      sysCandidates.push('/usr/bin/tailscale', '/usr/local/bin/tailscale', join(homedir(), '.local', 'bin', 'tailscale'))
    }

    let firstExistingSystem: string | null = null
    const seen = new Set<string>()
    for (const c of sysCandidates) {
      if (!c || resolve(c) === localCli || seen.has(c)) continue
      seen.add(c)
      if (!existsSync(c)) continue
      if (!firstExistingSystem) firstExistingSystem = c
      if (!(await this.isRunnable(c, 'version'))) continue
      if (process.platform !== 'linux') {
        this.lastTailscaleBins = { cli: c, daemon: '', socket: '' }
        return this.lastTailscaleBins
      }
      // On Linux only prefer system tailscale if its system tailscaled daemon is actually running
      try {
        const out = await this.execTailscale(c, '', ['status', '--json'], 4000)
        if (parseJsonObject(out)) {
          this.lastTailscaleBins = { cli: c, daemon: '', socket: '' }
          return this.lastTailscaleBins
        }
      } catch {
        // Fall through to check app-isolated rootless tailscaled
      }
    }

    if (process.platform === 'linux' && existsSync(localCli) && existsSync(localDaemon)) {
      if (await this.isRunnable(localCli, 'version')) {
        this.lastTailscaleBins = { cli: localCli, daemon: localDaemon, socket: this.tsSockPath }
        return this.lastTailscaleBins
      }
    }
    // If a system binary clearly exists on disk but the version probe momentarily timed out
    // (e.g., busy CPU / antivirus scan / waking from sleep), don't falsely report not_installed.
    if (firstExistingSystem && process.platform !== 'linux') {
      this.lastTailscaleBins = { cli: firstExistingSystem, daemon: '', socket: '' }
      return this.lastTailscaleBins
    }
    this.lastTailscaleBins = null
    return null
  }

  private async queryTailscaleStatus(bins: TailscaleBins): Promise<TailscaleStatusSnapshot> {
    try {
      const out = await this.execTailscale(bins.cli, bins.socket, ['status', '--json'], 5000)
      const data = parseJsonObject(out)
      if (!data) return { reachable: false, loggedIn: false, backendState: '', authUrl: '', publicUrl: '' }
      const backendState = typeof data.BackendState === 'string' ? data.BackendState : ''
      const self = data.Self && typeof data.Self === 'object' ? (data.Self as Record<string, unknown>) : null
      const dnsName = self && typeof self.DNSName === 'string' ? normalizeTailscaleDnsName(self.DNSName) : ''
      const authUrl = typeof data.AuthURL === 'string' ? data.AuthURL : ''
      return {
        reachable: true,
        loggedIn: backendState === 'Running' && Boolean(dnsName),
        backendState,
        authUrl,
        publicUrl: withHttpsPort(dnsName, TAILSCALE_HTTPS_PORT),
      }
    } catch {
      return { reachable: false, loggedIn: false, backendState: '', authUrl: '', publicUrl: '' }
    }
  }

  private hasSavedTailscaleState(): boolean {
    try {
      const statePath = join(this.tsStateDir, 'tailscaled.state')
      if (!existsSync(statePath)) return false
      const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as Record<string, unknown>
      return Boolean(parsed && typeof parsed === 'object' && (parsed['_current-profile'] || parsed['_profiles']))
    } catch {
      return false
    }
  }

  private async ensureTailscaledRunning(bins: TailscaleBins): Promise<void> {
    if (!bins.daemon || this.shuttingDown) return
    if (this.daemonStartPromise) return this.daemonStartPromise
    const startTask = (async () => {
      if (await this.queryTailscaleStatus(bins).then((s) => s.reachable)) return

      await terminateChild(this.daemonProc)
      this.daemonProc = null
      mkdirSync(this.tsStateDir, { recursive: true })
      if (existsSync(bins.socket)) rmSync(bins.socket, { force: true })

      let daemonLog = ''
      const child = spawn(
        bins.daemon!,
        ['-tun=userspace-networking', `-socket=${bins.socket}`, `-statedir=${this.tsStateDir}`, '-port=0'],
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
      )
      this.daemonProc = child
      const appendLog = (chunk: Buffer) => {
        if (daemonLog.length < 8000) daemonLog += chunk.toString('utf8')
      }
      child.stdout?.on('data', appendLog)
      child.stderr?.on('data', appendLog)

      let exited = false
      child.once('exit', () => {
        exited = true
        if (this.daemonProc === child) this.daemonProc = null
        if (this.provider === 'tailscale' && this.proc) {
          this.proc = null
          this.startedAt = null
          this.publicUrl = ''
          this.lastError = summarizeCliOutput(daemonLog) || 'tailscaled stopped unexpectedly'
          void this.emitStatus()
        }
      })

      const deadline = Date.now() + 6000
      while (Date.now() < deadline && !exited && !this.shuttingDown) {
        if (await this.queryTailscaleStatus(bins).then((s) => s.reachable)) return
        await new Promise((r) => setTimeout(r, 150))
      }
      if (!this.shuttingDown) {
        throw new Error(summarizeCliOutput(daemonLog) || 'Could not start isolated Tailscale daemon')
      }
    })()
    this.daemonStartPromise = startTask.finally(() => {
      if (this.daemonStartPromise === startTask) this.daemonStartPromise = null
    })
    return this.daemonStartPromise
  }

  private snapshot(installed: boolean, loggedIn: boolean, publicUrl: string): AccessStatus {
    const online = Boolean(this.isProcAlive() && publicUrl && this.startedAt !== null)
    const needsLogin = this.provider === 'tailscale' && installed && Boolean(this.authUrl)
    const state: AccessTunnelState = !installed
      ? 'not_installed'
      : online
        ? 'online'
        : this.starting || this.restarting
          ? 'starting'
          : needsLogin
            ? 'needs_login'
            : this.lastError
              ? 'error'
              : 'offline'
    const startedAt = online ? this.startedAt : null
    const uptimeSeconds = startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0
    return {
      provider: this.provider,
      state,
      installed,
      loggedIn,
      authUrl: online ? '' : this.authUrl,
      port: this.port,
      publicUrl: online ? publicUrl : '',
      endpointUrl: online ? `${publicUrl}/v1/chat/completions` : '',
      startedAt,
      uptimeSeconds,
      error: online || state === 'starting' ? '' : this.lastError,
      kimiWebSearch: this.kimiWebSearch,
      ...(!online && this.provider === 'cloudflare' && this.cachedTsReady ? { fallbackProvider: 'tailscale' as const } : {}),
    }
  }

  private async emitStatus(): Promise<AccessStatus> {
    const s = await this.status()
    this.onChange?.(s)
    return s
  }

  async status(): Promise<AccessStatus> {
    if (this.provider === 'cloudflare') {
      const installed = Boolean(await this.findCloudflaredBinary())
      if (!this.isProcAlive()) {
        this.publicUrl = ''
        if (Date.now() - this.cachedTsReadyAt > 30_000) {
          await this.canUseTailscaleSilently().catch(() => false)
        }
      }
      return this.snapshot(installed, true, this.publicUrl)
    }

    const bins = await this.resolveTailscaleBinaries()
    if (!bins) {
      if (this.isProcAlive() && this.publicUrl) {
        return this.snapshot(true, true, this.publicUrl)
      }
      if (!this.starting && !this.restarting) this.publicUrl = ''
      return this.snapshot(false, false, '')
    }
    let ts = await this.queryTailscaleStatus(bins)
    if (!ts.reachable && bins.daemon && !this.shuttingDown && this.hasSavedTailscaleState()) {
      try {
        await this.ensureTailscaledRunning(bins)
        ts = await this.queryTailscaleStatus(bins)
        if (ts.reachable && !ts.loggedIn && (!ts.backendState || ts.backendState === 'NoState' || ts.backendState === 'Starting')) {
          const waitDeadline = Date.now() + 5000
          while (Date.now() < waitDeadline && !this.shuttingDown) {
            await new Promise((r) => setTimeout(r, 200))
            ts = await this.queryTailscaleStatus(bins)
            if (ts.loggedIn || (ts.backendState && ts.backendState !== 'NoState' && ts.backendState !== 'Starting')) break
          }
        }
      } catch {}
    }
    if (ts.reachable) {
      this.lastTailscaleLoggedIn = ts.loggedIn
    }
    // Avoid flipping loggedIn=false on a transient CLI timeout while the tunnel is already healthy.
    const loggedIn = ts.reachable ? ts.loggedIn : (this.isProcAlive() || this.starting || this.restarting ? true : this.lastTailscaleLoggedIn)
    if (!this.isProcAlive()) {
      this.publicUrl = ''
      if (loggedIn && this.authProc) this.authUrl = ''
      return this.snapshot(true, loggedIn, '')
    }
    return this.snapshot(true, loggedIn, this.publicUrl)
  }

  async install(): Promise<AccessStatus> {
    if (this.provider === 'tailscale') return this.installTailscale()
    return this.installCloudflared()
  }

  private async installCloudflared(): Promise<AccessStatus> {
    if (await this.findCloudflaredBinary()) {
      this.lastError = ''
      return this.emitStatus()
    }
    mkdirSync(this.binDir, { recursive: true })
    const { url, format, binName } = resolveCloudflaredDownload()
    const archivePath = join(this.binDir, `cloudflared-download.${format}`)
    const destBin = join(this.binDir, binName)

    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Sunless-Access/1.0' }, signal: AbortSignal.timeout(60000) })
      if (!res.ok) throw new Error(`Download failed (${res.status})`)
      const bytes = Buffer.from(await res.arrayBuffer())
      if (format === 'tgz') {
        writeFileSync(archivePath, bytes)
        await execFileAsync('tar', ['-xzf', archivePath, '-C', this.binDir], { timeout: 20000, windowsHide: true })
      } else {
        writeFileSync(destBin, bytes)
      }
      if (process.platform !== 'win32' && existsSync(destBin)) chmodSync(destBin, 0o755)
      if (!(await this.isRunnable(destBin))) throw new Error('Downloaded cloudflared binary failed verification')
      this.lastError = ''
      return this.emitStatus()
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e)
      return this.emitStatus()
    } finally {
      try { if (existsSync(archivePath)) rmSync(archivePath, { force: true }) } catch {}
    }
  }

  private async installTailscale(): Promise<AccessStatus> {
    if (await this.resolveTailscaleBinaries()) {
      this.lastError = ''
      this.authUrl = ''
      return this.emitStatus()
    }
    const dl = resolveTailscaleDownload()
    if (dl.format === 'installer') {
      this.authUrl = dl.url
      this.lastError = 'Install the Tailscale desktop app, sign in once, then click Refresh.'
      return this.emitStatus()
    }

    mkdirSync(this.binDir, { recursive: true })
    const archivePath = join(this.binDir, 'tailscale-download.tgz')
    const extractDir = mkdtempSync(join(this.binDir, 'ts-extract-'))
    const destCli = join(this.binDir, dl.binName)
    const destDaemon = join(this.binDir, dl.daemonName)

    try {
      const res = await fetch(dl.url, { headers: { 'User-Agent': 'Sunless-Access/1.0' }, signal: AbortSignal.timeout(90000) })
      if (!res.ok) throw new Error(`Download failed (${res.status})`)
      writeFileSync(archivePath, Buffer.from(await res.arrayBuffer()))
      await execFileAsync('tar', ['-xzf', archivePath, '-C', extractDir, '--strip-components=1'], { timeout: 25000, windowsHide: true })
      copyFileSync(join(extractDir, 'tailscale'), destCli)
      copyFileSync(join(extractDir, 'tailscaled'), destDaemon)
      chmodSync(destCli, 0o755)
      chmodSync(destDaemon, 0o755)
      if (!(await this.isRunnable(destCli, 'version'))) throw new Error('Downloaded tailscale binary failed verification')
      this.lastError = ''
      this.authUrl = ''
      return this.emitStatus()
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e)
      return this.emitStatus()
    } finally {
      try { if (existsSync(archivePath)) rmSync(archivePath, { force: true }) } catch {}
      try { rmSync(extractDir, { recursive: true, force: true }) } catch {}
    }
  }

  /** Initiates Tailscale browser login when signed out, emitting AuthURL cleanly without blocking UI. */
  async login(): Promise<AccessStatus> {
    if (this.provider !== 'tailscale') return this.emitStatus()
    const bins = await this.resolveTailscaleBinaries()
    if (!bins) {
      this.lastError = 'Tailscale is not installed yet'
      return this.emitStatus()
    }
    try {
      await this.ensureTailscaledRunning(bins)
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e)
      return this.emitStatus()
    }

    const current = await this.queryTailscaleStatus(bins)
    if (current.loggedIn) {
      this.authUrl = ''
      this.lastError = ''
      return this.emitStatus()
    }
    if (this.authProc && !this.authProc.killed && this.authUrl) {
      return this.emitStatus()
    }

    await terminateChild(this.authProc)
    this.authProc = null
    this.lastError = ''

    const args = bins.socket ? [`--socket=${bins.socket}`, 'up', '--json'] : ['up', '--json']
    const child = spawn(bins.cli, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.authProc = child

    let output = ''
    let seenUrl = ''
    const appendOutput = (chunk: Buffer) => {
      output += chunk.toString('utf8')
      const obj = parseJsonObject(output)
      const jsonUrl = obj && typeof obj.AuthURL === 'string' ? obj.AuthURL : ''
      const nextUrl = jsonUrl || extractTailscaleAuthUrl(output)
      if (nextUrl && nextUrl !== seenUrl) {
        seenUrl = nextUrl
        this.authUrl = nextUrl
      }
    }
    child.stdout?.on('data', appendOutput)
    child.stderr?.on('data', appendOutput)

    child.once('exit', (code) => {
      if (this.authProc === child) this.authProc = null
      void (async () => {
        const after = await this.queryTailscaleStatus(bins)
        if (after.loggedIn) {
          this.authUrl = ''
          this.lastError = ''
          const resumePort = this.pendingStartPort
          this.pendingStartPort = null
          if (resumePort !== null && this.provider === 'tailscale') {
            await this.start(resumePort)
            return
          }
        } else if (code && code !== 0 && !this.authUrl) {
          this.lastError = summarizeCliOutput(output) || `Tailscale login exited (${code})`
        }
        await this.emitStatus()
      })()
    })

    const deadline = Date.now() + 5000
    while (Date.now() < deadline && !seenUrl && this.authProc === child) {
      await new Promise((r) => setTimeout(r, 150))
    }
    if (!seenUrl) {
      const ts = await this.queryTailscaleStatus(bins)
      if (ts.authUrl) this.authUrl = ts.authUrl
    }
    return this.emitStatus()
  }

  async start(requestedPort?: number): Promise<AccessStatus> {
    const nextPort = requestedPort ?? this.port
    if (!Number.isInteger(nextPort) || nextPort < 1 || nextPort > 65535) {
      throw new Error('Port must be between 1 and 65535')
    }
    this.wantOnline = true
    this.clearRetryTimer()
    // Reuse an already in-flight start for the same port instead of killing it mid-connect.
    if (this.startPromise && this.startPromisePort === nextPort) {
      return this.startPromise
    }
    if (nextPort !== this.port) {
      if (this.isProcAlive()) await this.stopInternal({ turnOffFunnel: true, keepWantOnline: true, suppressEmit: true })
      this.port = nextPort
      this.savePrefs()
    }
    if (this.isProcAlive() && this.publicUrl) {
      return this.emitStatus()
    }

    let task!: Promise<AccessStatus>
    task = (async () => {
      this.starting = true
      this.lastError = ''
      await this.emitStatus()
      try {
        return this.provider === 'cloudflare' ? await this.startCloudflare() : await this.startTailscale()
      } finally {
        this.starting = false
        if (this.startPromise === task) {
          this.startPromise = null
          this.startPromisePort = null
        }
      }
    })()
    this.startPromise = task
    this.startPromisePort = nextPort
    return task
  }

  private async startCloudflare(): Promise<AccessStatus> {
    const bin = await this.findCloudflaredBinary()
    if (!bin) {
      this.lastError = 'cloudflared is not installed yet'
      this.starting = false
      return this.emitStatus()
    }
    if (this.isProcAlive() && this.publicUrl) return this.emitStatus()
    const remainMs = this.cfRateLimitedUntil - Date.now()
    if (remainMs > 0) {
      const mins = Math.floor(remainMs / 60_000)
      const secs = Math.ceil((remainMs % 60_000) / 1000)
      this.lastError = `Cloudflare rate-limited (429). Retry in ${mins > 0 ? `${mins}m ${secs}s` : `${secs}s`}.`
      this.starting = false
      return this.emitStatus()
    }
    if (this.isProcAlive()) await this.stopInternal({ turnOffFunnel: false, keepWantOnline: true, suppressEmit: true })

    const myGen = ++this.generation
    this.lastError = ''
    this.publicUrl = ''
    this.authUrl = ''

    const child = spawn(
      bin,
      ['tunnel', '--no-autoupdate', '--metrics', '127.0.0.1:0', '--url', `http://127.0.0.1:${this.port}`],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    )
    this.proc = child

    let output = ''
    let discoveredUrl = ''
    const appendOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      if (output.length < 16000) output += text
      if (!discoveredUrl) discoveredUrl = extractTryCloudflareUrl(output)
    }
    child.stdout?.on('data', appendOutput)
    child.stderr?.on('data', appendOutput)

    let exitedEarly = false
    let exitError = ''
    const onEarlyExit = (code: number | null) => {
      exitedEarly = true
      if (code !== 0) exitError = summarizeCliOutput(output) || `cloudflared exited with status ${code}`
    }
    const onSpawnError = (err: Error) => {
      exitedEarly = true
      exitError = err.message
    }
    child.once('exit', onEarlyExit)
    child.once('error', onSpawnError)

    const deadline = Date.now() + 20000
    while (Date.now() < deadline && !exitedEarly && !discoveredUrl && this.generation === myGen) {
      await new Promise((r) => setTimeout(r, 150))
    }
    child.removeListener('exit', onEarlyExit)
    child.removeListener('error', onSpawnError)

    if (this.generation !== myGen || this.proc !== child) {
      try { child.kill('SIGTERM') } catch {}
      return this.status()
    }

    if (exitedEarly || !discoveredUrl) {
      try { child.kill('SIGTERM') } catch {}
      if (this.proc === child) this.proc = null
      this.startedAt = null
      this.publicUrl = ''
      this.starting = false
      const errText = exitError || summarizeCliOutput(output) || 'Cloudflare tunnel did not report a public URL within 20s'
      if (/\b429\b|rate[- ]?limit|too many requests/i.test(errText)) {
        this.cfRateLimitedUntil = Date.now() + 5 * 60_000
      }
      this.lastError = errText
      return this.emitStatus()
    }

    this.cfRateLimitedUntil = 0

    this.publicUrl = discoveredUrl
    this.startedAt = Date.now()
    this.lastError = ''
    this.starting = false
    const runGen = myGen
    this.startHealthWatchdog(runGen)

    child.once('exit', (code) => {
      if (this.proc !== child) return
      this.stopHealthWatchdog()
      this.proc = null
      this.startedAt = null
      this.publicUrl = ''
      if (code && code !== 0) {
        this.lastError = summarizeCliOutput(output) || `cloudflared disconnected (exit ${code})`
      }
      void this.emitStatus()
      if (this.wantOnline && !this.shuttingDown && !this.restarting) {
        this.scheduleReconnect(this.generation)
      }
    })
    return this.emitStatus()
  }

  private async hasActiveTailscaleFunnel(bins: TailscaleBins): Promise<boolean> {
    try {
      const out = await this.execTailscale(bins.cli, bins.socket, ['funnel', 'status', '--json'], 5000)
      return hasAllowFunnelEntry(parseJsonObject(out), TAILSCALE_HTTPS_PORT)
    } catch {
      return false
    }
  }

  private async startTailscale(): Promise<AccessStatus> {
    const bins = await this.resolveTailscaleBinaries()
    if (!bins) {
      this.lastError = 'Tailscale is not installed yet'
      return this.emitStatus()
    }
    if (this.isProcAlive() && this.publicUrl) return this.emitStatus()

    try {
      await this.ensureTailscaledRunning(bins)
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e)
      return this.emitStatus()
    }

    let ts = await this.queryTailscaleStatus(bins)
    const hasSaved = this.hasSavedTailscaleState()
    const isTransientTsState = (s: TailscaleStatusSnapshot) =>
      !s.reachable || !s.backendState || s.backendState === 'NoState' || s.backendState === 'Starting'
    if (!ts.loggedIn && isTransientTsState(ts)) {
      const waitDeadline = Date.now() + 20_000
      while (Date.now() < waitDeadline && !this.shuttingDown) {
        await new Promise((r) => setTimeout(r, 300))
        ts = await this.queryTailscaleStatus(bins)
        if (ts.loggedIn || !isTransientTsState(ts)) break
      }
    }
    if (!ts.loggedIn) {
      if (hasSaved && ts.backendState !== 'NeedsLogin') {
        this.starting = false
        this.lastError = ts.reachable
          ? `Tailscale is ${ts.backendState || 'not ready'}. Try again in a few seconds.`
          : 'Tailscale daemon did not respond yet. Try again in a few seconds.'
        return this.emitStatus()
      }
      this.starting = false
      this.pendingStartPort = this.port
      return this.login()
    }

    if (this.isProcAlive()) await this.stopInternal({ turnOffFunnel: false, keepWantOnline: true, suppressEmit: true })

    const myGen = ++this.generation
    this.pendingStartPort = null
    this.lastError = ''
    this.publicUrl = ''
    this.authUrl = ''

    const socketArgs = bins.socket ? [`--socket=${bins.socket}`] : []
    const child = spawn(bins.cli, [...socketArgs, 'funnel', '--yes', `--https=${TAILSCALE_HTTPS_PORT}`, `http://127.0.0.1:${this.port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.proc = child

    let output = ''
    let discoveredUrl = ''
    let approvalUrl = ''
    let approvalPoll: ReturnType<typeof setInterval> | null = null
    let starting = true
    let exitedEarly = false
    let exitError = ''

    const markOnline = (url: string) => {
      if (this.proc !== child || this.publicUrl || this.generation !== myGen) return
      if (approvalPoll) { clearInterval(approvalPoll); approvalPoll = null }
      this.authUrl = ''
      this.startedAt = Date.now()
      this.publicUrl = withHttpsPort(url, TAILSCALE_HTTPS_PORT)
      this.lastError = ''
      this.starting = false
      this.startHealthWatchdog(myGen)
      void this.emitStatus()
    }

    const appendOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      if (output.length < 16000) output += text
      if (!discoveredUrl) discoveredUrl = extractTailscaleUrl(output)
      const consent = extractTailscaleAuthUrl(output)
      if (consent && consent !== approvalUrl) {
        approvalUrl = consent
        if (!discoveredUrl && this.proc === child) {
          this.authUrl = consent
          void this.emitStatus()
        }
      }
      if (discoveredUrl) markOnline(discoveredUrl)
    }
    child.stdout?.on('data', appendOutput)
    child.stderr?.on('data', appendOutput)

    child.once('error', (err: Error) => {
      if (starting) {
        exitedEarly = true
        exitError = err.message
      }
    })

    child.once('exit', (code) => {
      if (approvalPoll) { clearInterval(approvalPoll); approvalPoll = null }
      if (starting) {
        exitedEarly = true
        if (code !== 0) {
          const msg = summarizeCliOutput(output)
          exitError = /access denied|serve config denied/i.test(msg) && process.platform === 'linux' && !bins.socket
            ? 'Tailscale permission denied. Run: sudo tailscale set --operator=$USER'
            : msg || `tailscale funnel exited with status ${code}`
        }
      }
      if (this.proc !== child) return
      this.stopHealthWatchdog()
      this.proc = null
      this.startedAt = null
      this.publicUrl = ''
      this.authUrl = ''
      if (!starting && code && code !== 0) {
        this.lastError = summarizeCliOutput(output) || `Tailscale Funnel disconnected (exit ${code})`
      }
      if (!starting) {
        void this.emitStatus()
        if (this.wantOnline && !this.shuttingDown && !this.restarting) {
          this.scheduleReconnect(this.generation)
        }
      }
    })

    const deadline = Date.now() + 25000
    while (Date.now() < deadline && !exitedEarly && !discoveredUrl && !approvalUrl && this.generation === myGen) {
      if (await this.hasActiveTailscaleFunnel(bins)) {
        discoveredUrl = ts.publicUrl
        break
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    starting = false

    if (this.generation !== myGen || this.proc !== child) {
      if (approvalPoll) { clearInterval(approvalPoll); approvalPoll = null }
      await terminateChild(child)
      return this.status()
    }

    if (exitedEarly) {
      if (approvalPoll) { clearInterval(approvalPoll); approvalPoll = null }
      if (this.proc === child) this.proc = null
      this.startedAt = null
      this.publicUrl = ''
      this.authUrl = ''
      this.lastError = exitError || summarizeCliOutput(output) || 'Tailscale Funnel failed to start'
      return this.emitStatus()
    }

    if (approvalUrl && !discoveredUrl) {
      this.authUrl = approvalUrl
      // Poll until the user clicks the one-time Tailscale Funnel approval link in browser
      approvalPoll = setInterval(() => {
        if (this.proc !== child || this.publicUrl) {
          if (approvalPoll) { clearInterval(approvalPoll); approvalPoll = null }
          return
        }
        void this.hasActiveTailscaleFunnel(bins).then((ok) => {
          if (ok && ts.publicUrl) markOnline(ts.publicUrl)
        })
      }, 1500)
      return this.emitStatus()
    }

    if (!discoveredUrl) {
      await terminateChild(child)
      if (this.proc === child) this.proc = null
      this.startedAt = null
      this.publicUrl = ''
      this.authUrl = ''
      this.lastError = summarizeCliOutput(output) || 'Tailscale Funnel did not report an active route within 25s'
      return this.emitStatus()
    }

    if (!this.publicUrl) {
      markOnline(discoveredUrl)
    }
    return this.status()
  }

  private async stopInternal(opts: { turnOffFunnel: boolean; keepWantOnline: boolean; suppressEmit?: boolean }): Promise<AccessStatus> {
    this.generation++
    this.stopHealthWatchdog()
    this.clearRetryTimer()
    if (!opts.keepWantOnline) {
      this.wantOnline = false
      this.retryAttempt = 0
    }
    this.pendingStartPort = null
    this.authUrl = ''
    this.lastError = ''
    this.startedAt = null
    this.publicUrl = ''
    const funnelChild = this.proc
    const authChild = this.authProc
    this.proc = null
    this.authProc = null
    await Promise.all([terminateChild(funnelChild), terminateChild(authChild)])

    if (opts.turnOffFunnel && this.provider === 'tailscale') {
      const bins = await this.resolveTailscaleBinaries()
      if (bins) {
        await this.execTailscale(bins.cli, bins.socket, ['funnel', `--https=${TAILSCALE_HTTPS_PORT}`, 'off'], 2500).catch(() => '')
      }
    }
    return opts.suppressEmit ? this.status() : this.emitStatus()
  }

  async stop(): Promise<AccessStatus> {
    return this.stopInternal({ turnOffFunnel: true, keepWantOnline: false })
  }

  /** Stops the active tunnel and any app-owned userspace tailscaled daemon on app exit. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true
    await this.stop()
    const daemon = this.daemonProc
    this.daemonProc = null
    await terminateChild(daemon)
    if (existsSync(this.tsSockPath)) rmSync(this.tsSockPath, { force: true })
  }
}
