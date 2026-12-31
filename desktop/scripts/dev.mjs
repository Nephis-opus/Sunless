import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import { copyOrtWasm, electron } from './build.mjs'

copyOrtWasm()
const server = await createServer({ configFile: 'vite.config.ts', server: { port: 4420 } })
await server.listen()
await electron()

const addr = server.httpServer?.address()
const actualPort = typeof addr === 'object' && addr ? addr.port : 4420
const baseUrl = server.resolvedUrls?.local?.[0] ?? `http://localhost:${actualPort}/`
const query = process.env.HS_QUERY ?? process.env.LB_QUERY ?? ''

const bin = createRequire(import.meta.url)('electron')
const app = spawn(bin, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_URL: baseUrl + query } })
app.on('close', () => { server.close(); process.exit(0) })
