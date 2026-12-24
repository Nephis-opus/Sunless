import type { Access } from '../../shared/types'
import type { Tool } from '../hands'

export type ExtractedToolCall = {
  id: string
  name: string
  args: Record<string, unknown>
}

export function buildWorkspaceContextPrimer(
  workspace?: string,
  access?: Access,
  snapshot?: string,
): string {
  return [
    workspace ? `Workspace folder: ${workspace}${access ? ` (mode: ${access})` : ''}` : '',
    snapshot ? `Files in workspace:\n${snapshot}` : '',
  ].filter(Boolean).join('\n')
}

export function buildPromptUserPrimer(
  tools: Tool[],
  workspace?: string,
  access?: Access,
  snapshot?: string,
  tagName: 'tool_call' | 'sg_tool' = 'tool_call',
): string {
  if (!tools.length) return ''
  const toolLines = tools.map((t) => {
    const props = (t.input && typeof t.input === 'object') ? Object.keys(t.input).join(', ') : ''
    return `- ${t.name}(${props}): ${t.description.split('\n')[0]}`
  })
  return [
    '[Workspace & Tools]',
    buildWorkspaceContextPrimer(workspace, access, snapshot),
    `You have real tools in this workspace. The user's real files are reachable ONLY via <${tagName}> blocks (any built-in sandbox or container filesystem is empty). To run a tool, output a block in this exact format and wait for the output:`,
    `<${tagName}>\n{"name": "tool_name", "arguments": {"param": "value"}}\n</${tagName}>`,
    'Work decisively: prefer targeted edit_file calls over rewriting large files, keep planning brief, act as soon as you have read the relevant lines (do not re-read files unnecessarily), and call edit_file/write_file right away instead of ending with a checklist.',
    'Available tools:',
    ...toolLines,
  ].filter(Boolean).join('\n')
}

const TAG_RE = /<(?:tool_call|sg_tool)>\s*([\s\S]*?)\s*<\/(?:tool_call|sg_tool)>/gi
const UNCLOSED_TAG_RE = /<(?:tool_call|sg_tool)>\s*(\{[\s\S]*\})\s*$/i

function parseCallJson(raw: string, allowed: Set<string>, index: number): ExtractedToolCall | null {
  let text = raw.trim()
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fenced) text = fenced[1].trim()
  let parsed: any
  try {
    parsed = JSON.parse(text)
  } catch {
    try {
      parsed = JSON.parse(text.replace(/,\s*([}\]])/g, '$1'))
    } catch {
      return null
    }
  }
  const name = typeof parsed?.name === 'string' ? parsed.name.trim() : typeof parsed?.tool === 'string' ? parsed.tool.trim() : ''
  if (!name || (allowed.size && !allowed.has(name))) return null
  let args: Record<string, unknown> = {}
  const rawArgs = parsed.arguments ?? parsed.args ?? parsed.input
  if (typeof rawArgs === 'string') {
    try {
      const obj = JSON.parse(rawArgs)
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) args = obj
    } catch {}
  } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    args = rawArgs
  }
  return { id: `ptc_${Date.now()}_${index}`, name, args }
}

export function extractPromptToolCalls(
  rawText: string,
  allowed: Set<string>,
): { cleanText: string; toolCalls: ExtractedToolCall[]; malformed: string[] } {
  const calls: ExtractedToolCall[] = []
  const malformed: string[] = []
  const inspect = (full: string, inner: string): string => {
    const parsed = parseCallJson(inner, allowed, calls.length)
    if (parsed) {
      calls.push(parsed)
      return ''
    }
    const hint = inner.trim().slice(0, 120).replace(/\s+/g, ' ')
    malformed.push(`Invalid or unknown tool_call JSON: ${hint}`)
    return ''
  }
  let clean = rawText.replace(TAG_RE, inspect)
  if (!calls.length && !malformed.length) {
    clean = clean.replace(UNCLOSED_TAG_RE, inspect)
  }
  return { cleanText: clean.trim(), toolCalls: calls, malformed }
}
