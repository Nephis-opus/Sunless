// Downloads the official Cloudflare `cloudflared` binary for the current OS/arch into desktop/vendor/bin
// so electron-builder bundles it inside Resources/bin with zero runtime download prompt.

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = join(__dirname, '..', 'vendor', 'bin')
const CF_RELEASE_BASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download'

function resolveTarget(platform = process.platform, arch = process.arch) {
  if (platform === 'linux') {
    const suffix = arch === 'arm64' ? 'arm64' : 'amd64'
    return { url: `${CF_RELEASE_BASE}/cloudflared-linux-${suffix}`, format: 'bin', binName: 'cloudflared' }
  }
  if (platform === 'darwin') {
    const suffix = arch === 'arm64' ? 'arm64' : 'amd64'
    return { url: `${CF_RELEASE_BASE}/cloudflared-darwin-${suffix}.tgz`, format: 'tgz', binName: 'cloudflared' }
  }
  if (platform === 'win32') {
    const suffix = arch === 'arm64' ? 'arm64' : 'amd64'
    return { url: `${CF_RELEASE_BASE}/cloudflared-windows-${suffix}.exe`, format: 'bin', binName: 'cloudflared.exe' }
  }
  throw new Error(`Unsupported platform: ${platform} (${arch})`)
}

function isRunnable(binPath) {
  try {
    execFileSync(binPath, ['--version'], { stdio: 'pipe', timeout: 10_000, windowsHide: true })
    return true
  } catch {
    return false
  }
}

async function main() {
  const { url, format, binName } = resolveTarget()
  const destBin = join(OUT_DIR, binName)
  mkdirSync(OUT_DIR, { recursive: true })

  if (existsSync(destBin) && isRunnable(destBin)) {
    console.log(`[cloudflared] already ready at ${destBin}`)
    return
  }

  console.log(`[cloudflared] downloading ${url}`)
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) {
    throw new Error(`Download failed: HTTP ${res.status} ${res.statusText} (${url})`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 1_000_000) {
    throw new Error(`Downloaded file unexpectedly small (${buf.length} bytes)`)
  }

  if (format === 'tgz') {
    const archivePath = join(OUT_DIR, 'cloudflared-download.tgz')
    writeFileSync(archivePath, buf)
    try {
      execFileSync('tar', ['-xzf', archivePath, '-C', OUT_DIR], { stdio: 'inherit' })
    } finally {
      try { rmSync(archivePath, { force: true }) } catch {}
    }
  } else {
    const tmpPath = `${destBin}.tmp`
    writeFileSync(tmpPath, buf)
    renameSync(tmpPath, destBin)
  }

  if (process.platform !== 'win32') {
    chmodSync(destBin, 0o755)
  }

  if (!isRunnable(destBin)) {
    throw new Error(`Bundled cloudflared binary failed verification: ${destBin}`)
  }

  const ver = execFileSync(destBin, ['--version'], { encoding: 'utf8', timeout: 10_000, windowsHide: true }).trim()
  console.log(`[cloudflared] bundled OK (${Math.round(buf.length / 1024 / 1024)} MB): ${ver}`)
}

main().catch((err) => {
  console.error('[cloudflared] fetch failed:', err?.message || err)
  process.exit(1)
})
