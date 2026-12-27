import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const out = mkdtempSync(join(tmpdir(), 'sunless-test-'))
const files = ['test/unit.ts', 'test/engine.ts']
await build({
  entryPoints: files,
  outdir: out,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { electron: resolve('test/electron-mock.ts') },
  logLevel: 'warning',
})

const policy = spawnSync(process.execPath, ['scripts/test-policy.mjs'], { stdio: 'inherit' })
const unit = spawnSync(
  process.execPath,
  ['--test', '--test-timeout=10000', '--test-force-exit', '--test-reporter=spec', ...files.map((f) => join(out, f.replace(/^test\//, '').replace(/\.ts$/, '.js')))],
  { stdio: 'inherit' },
)
process.exit(policy.status || unit.status || 0)
