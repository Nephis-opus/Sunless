import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build as esbuild } from 'esbuild'
import { build as vite } from 'vite'

const node = { bundle: true, platform: 'node', format: 'cjs', external: ['electron', '@aws-sdk/client-s3'], logLevel: 'warning' }

export function copyOrtWasm() {
  const srcDir = join(process.cwd(), 'node_modules', 'onnxruntime-web', 'dist')
  const outDir = join(process.cwd(), 'public', 'ort')
  if (!existsSync(srcDir)) return
  mkdirSync(outDir, { recursive: true })
  const files = [
    'ort-wasm-simd-threaded.jsep.mjs',
    'ort-wasm-simd-threaded.jsep.wasm',
    'ort-wasm-simd-threaded.mjs',
    'ort-wasm-simd-threaded.wasm',
  ]
  for (const f of files) {
    const src = join(srcDir, f)
    if (existsSync(src)) copyFileSync(src, join(outDir, f))
  }
}

export async function electron() {
  copyOrtWasm()
  await esbuild({ ...node, entryPoints: ['electron/main.ts'], outfile: 'out/main.cjs' })
  await esbuild({ ...node, entryPoints: ['electron/preload.ts'], outfile: 'out/preload.cjs' })
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await electron()
  await vite({ configFile: 'vite.config.ts', logLevel: 'warn' })
}
