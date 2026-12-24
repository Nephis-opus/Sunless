import type { Connector } from './types'

export type ConnectorLogo = { id: string; label: string }

export const CONNECTOR_LOGOS: ConnectorLogo[] = [
  { id: 'openai', label: 'ChatGPT' },
  { id: 'claude', label: 'Claude' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'grok', label: 'Grok' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'kimi', label: 'Kimi' },
  { id: 'qwen', label: 'Qwen' },
  { id: 'mistral', label: 'Mistral' },
  { id: 'perplexity', label: 'Perplexity' },
  { id: 'groq', label: 'Groq' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'nvidia', label: 'NVIDIA' },
  { id: 'together', label: 'Together' },
  { id: 'fireworks', label: 'Fireworks' },
  { id: 'cerebras', label: 'Cerebras' },
  { id: 'deepinfra', label: 'DeepInfra' },
  { id: 'ollama', label: 'Ollama' },
  { id: 'lmstudio', label: 'LM Studio' },
  { id: 'llamacpp', label: 'llama.cpp' },
  { id: 'codex', label: 'Codex' },
  { id: 'github', label: 'GitHub' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'aider', label: 'Aider' },
  { id: 'goose', label: 'Goose' },
  { id: 'qoder', label: 'Qoder' },
  { id: 'amp', label: 'Amp' },
  { id: 'crush', label: 'Crush' },
  { id: 'server', label: 'Server' },
  { id: 'terminal', label: 'Terminal' },
]

// A connector wears its chosen icon, or its product's logo when the address or command says
// which product it is, and a terminal or a server when it is something of the person's own.
const LOGOS: [RegExp, string][] = [
  [/openrouter\.ai/, 'openrouter'], [/antigravity|cloudcode-pa/, 'antigravity'], [/generativelanguage\.googleapis|aistudio/, 'gemini'], [/models\.github|github\.ai/, 'github'], [/nvidia\.com/, 'nvidia'],
  [/deepseek/, 'deepseek'], [/groq\.com/, 'groq'], [/mistral\.ai/, 'mistral'], [/together\.(xyz|ai)/, 'together'], [/fireworks\.ai/, 'fireworks'],
  [/cerebras/, 'cerebras'], [/moonshot|kimi/, 'kimi'], [/deepinfra/, 'deepinfra'], [/perplexity/, 'perplexity'], [/anthropic|claude/, 'claude'],
  [/openai\.com/, 'openai'], [/x\.ai\b/, 'grok'], [/:11434|ollama/, 'ollama'], [/:1234\b|lmstudio/, 'lmstudio'], [/llama|:8080\b/, 'llamacpp'],
  [/^opencode\b/, 'opencode'], [/^qodercli\b|^qoder\b/, 'qoder'], [/^crush\b/, 'crush'], [/^aider\b/, 'aider'], [/^goose\b/, 'goose'],
  [/^cursor-agent\b|^cursor\b/, 'cursor'], [/^qwen\b/, 'qwen'], [/^amp\b/, 'amp'], [/^claude\b/, 'claude'], [/^codex\b/, 'codex'], [/^gemini\b/, 'gemini'], [/^grok\b/, 'grok'],
]
export function logoOf(c: Partial<Pick<Connector, 'kind' | 'base' | 'command' | 'mark'>>) {
  if (c.mark) return c.mark
  const where = c.kind === 'cli' ? (c.command ?? '').trim().replace(/^.*[\\/]/, '').toLowerCase() : (c.base ?? '').toLowerCase()
  return LOGOS.find(([re]) => re.test(where))?.[1] ?? (c.kind === 'cli' ? 'terminal' : c.kind === 'anthropic' ? 'claude' : 'server')
}
