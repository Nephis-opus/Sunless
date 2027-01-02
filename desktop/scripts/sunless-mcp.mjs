#!/usr/bin/env node
// Zero-dependency MCP stdio bridge for Sunless Desktop's loopback MCP server.
// Dynamically reads mcp.json on every request so Desktop restarts/fallback ports never require
// restarting Antigravity or other MCP clients.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const CALL_TIMEOUT_MS = 180_000
const PROBE_TIMEOUT_MS = 4_000

const FALLBACK_INSTRUCTIONS = [
  'Sunless Desktop MCP server — live control over Orbit (Create Character, My Characters, Library, Personas, Datacat Archive), Scripts & Lorebooks, Bio Studio, LoreGate Anime/Wiki, and Gateway/Access status.',
  '- Always read before editing: call creator_get_character before updating character fields, and script_get before editing a script or lorebook.',
  '- When writing lorebooks or JS scripts for a character, call creator_get_bot_card first to cross-reference the character’s real personality, scenario, greetings, and example dialogs.',
  '- Prefer surgical script_patch_code over script_set_code. Always run script_validate_and_test after editing any JS script or lorebook.',
  '- Only call script_live_test_chat when explicitly asked to test real LLM replies.',
  '- Confirm with the user before creator_publish_character, clearing an entire draft, or script_delete.',
  '- Never ask for or output raw cookies, API keys, or tokens. Use sunless_status for safe runtime diagnostics.',
].join('\n')

function dataDir() {
  if (process.env.SUNLESS_DATA_DIR) return process.env.SUNLESS_DATA_DIR
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Sunless', 'data')
  if (process.platform === 'win32') return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Sunless', 'data')
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Sunless', 'data')
}

const MCP_CONFIG_PATH = process.env.SUNLESS_MCP_CONFIG || join(dataDir(), 'mcp.json')
const TOOLS_CACHE_PATH = join(dirname(MCP_CONFIG_PATH), 'mcp-tools-cache.json')

function isLoopbackUrl(raw) {
  try {
    const u = new URL(raw)
    return (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1')
  } catch {
    return false
  }
}

function readEndpoint() {
  if (!existsSync(MCP_CONFIG_PATH)) return null
  try {
    const parsed = JSON.parse(readFileSync(MCP_CONFIG_PATH, 'utf8'))
    const url = typeof parsed?.url === 'string' ? parsed.url : ''
    const token = typeof parsed?.token === 'string' ? parsed.token : ''
    if (!url || !isLoopbackUrl(url)) return null
    return { url, token }
  } catch {
    return null
  }
}

function readCachedTools() {
  try {
    if (!existsSync(TOOLS_CACHE_PATH)) return []
    const parsed = JSON.parse(readFileSync(TOOLS_CACHE_PATH, 'utf8'))
    return Array.isArray(parsed?.tools) ? parsed.tools : []
  } catch {
    return []
  }
}

function writeCachedTools(tools) {
  try {
    mkdirSync(dirname(TOOLS_CACHE_PATH), { recursive: true })
    writeFileSync(TOOLS_CACHE_PATH, JSON.stringify({ tools, updatedAt: Date.now() }), { mode: 0o600 })
    chmodSync(TOOLS_CACHE_PATH, 0o600)
  } catch {}
}

async function rpcCall(endpoint, body, timeoutMs) {
  const headers = { 'content-type': 'application/json', accept: 'application/json' }
  if (endpoint.token) headers.authorization = `Bearer ${endpoint.token}`
  const res = await fetch(endpoint.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`)
  }
  return text ? JSON.parse(text) : null
}

function emit(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

function ok(id, result) {
  return { jsonrpc: '2.0', id, result }
}

function errReply(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

async function handleOne(msg) {
  if (!msg || typeof msg !== 'object') return null
  const { id, method, params } = msg
  if (id === undefined || id === null) return null

  if (method === 'ping') return ok(id, {})

  if (method === 'initialize') {
    const asked = params?.protocolVersion
    const protocolVersion = VERSIONS.includes(asked) ? asked : VERSIONS[0]
    let instructions = FALLBACK_INSTRUCTIONS
    const ep = readEndpoint()
    if (ep) {
      try {
        const remote = await rpcCall(ep, { jsonrpc: '2.0', id: 1, method: 'initialize', params }, PROBE_TIMEOUT_MS)
        if (typeof remote?.result?.instructions === 'string' && remote.result.instructions.trim()) {
          instructions = remote.result.instructions
        }
      } catch {
        // Sunless Desktop may be closed during client startup; keep fallback instructions cleanly.
      }
    }
    return ok(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'sunless', version: '1' },
      instructions,
    })
  }

  if (method === 'tools/list') {
    const ep = readEndpoint()
    if (ep) {
      try {
        const remote = await rpcCall(ep, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: params ?? {} }, PROBE_TIMEOUT_MS)
        const tools = remote?.result?.tools
        if (Array.isArray(tools)) {
          writeCachedTools(tools)
          return ok(id, { tools })
        }
      } catch (e) {
        process.stderr.write(`[sunless-mcp] tools/list offline fallback: ${e?.message || e}\n`)
      }
    }
    return ok(id, { tools: readCachedTools() })
  }

  if (method === 'tools/call') {
    const ep = readEndpoint()
    if (!ep) {
      return ok(id, {
        isError: true,
        content: [{
          type: 'text',
          text: `Sunless Desktop MCP config not found at ${MCP_CONFIG_PATH}. Open (or restart) Sunless Desktop to start the Sunless MCP server.`,
        }],
      })
    }
    try {
      const remote = await rpcCall(ep, { jsonrpc: '2.0', id: 1, method: 'tools/call', params }, CALL_TIMEOUT_MS)
      if (remote?.error) return errReply(id, remote.error.code ?? -32603, remote.error.message || 'MCP error')
      return ok(id, remote?.result ?? { content: [{ type: 'text', text: '' }] })
    } catch (e) {
      const msgText = e instanceof Error ? e.message : String(e)
      const isDown = /ECONNREFUSED|fetch failed|HTTP 404|This turn has ended/i.test(msgText)
      return ok(id, {
        isError: true,
        content: [{
          type: 'text',
          text: isDown
            ? 'Sunless Desktop is not running (or was restarted before MCP initialized). Open Sunless Desktop and retry this tool call.'
            : `Sunless MCP error: ${msgText}`,
        }],
      })
    }
  }

  return errReply(id, -32601, `Method not found: ${method}`)
}

let buffer = ''
let chain = Promise.resolve()

process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let nl
  while ((nl = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, nl).trim()
    buffer = buffer.slice(nl + 1)
    if (!line) continue
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      emit(errReply(null, -32700, 'Parse error'))
      continue
    }
    chain = chain.then(async () => {
      if (Array.isArray(parsed)) {
        const replies = (await Promise.all(parsed.map(handleOne))).filter(Boolean)
        if (replies.length) emit(replies)
      } else {
        const reply = await handleOne(parsed)
        if (reply) emit(reply)
      }
    }).catch((e) => {
      process.stderr.write(`[sunless-mcp] unhandled error: ${e?.message || e}\n`)
    })
  }
})

process.stdin.on('end', () => { chain.finally(() => process.exit(0)) })
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))
