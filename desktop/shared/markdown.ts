// Code, links, URLs, bold+italic, bold (** or __), strikethrough, and italic (* or _).
const INLINE_PATTERN = [
  '`[^`\\n]+`',
  '\\[[^\\]\\n]+\\]\\(https?:\\/\\/[^\\s)]+\\)',
  '\\[[^\\]\\n]+\\]\\((?!https?:)[^)\\n]+\\)',
  'https?:\\/\\/[^\\s)<>]+[^\\s).,;:!?<>\'"]',
  '\\*\\*\\*(?=\\S)(?:(?!\\*\\*\\*|\\n).)+?(?<=\\S)\\*\\*\\*',
  '\\*\\*(?:(?!\\*\\*|\\n).)+?\\*\\*',
  '__(?=\\S)(?:(?!__|\\n).)+?(?<=\\S)__',
  '~~(?=\\S)(?:(?!~~|\\n).)+?(?<=\\S)~~',
  '\\*(?=\\S)[^*\\n]+?(?<=\\S)\\*',
  '(?<![\\w])_(?=\\S)[^_\\n]+?(?<=\\S)_(?![\\w])',
].join('|')

export type InlineToken =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'file'; label: string; path: string }
  | { t: 'link'; label: InlineToken[]; href: string }
  | { t: 'bold'; children: InlineToken[] }
  | { t: 'italic'; children: InlineToken[] }
  | { t: 'bolditalic'; children: InlineToken[] }
  | { t: 'strike'; children: InlineToken[] }

export function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  const re = new RegExp(INLINE_PATTERN, 'g')
  let last = 0
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0
    if (idx > last) tokens.push({ t: 'text', text: text.slice(last, idx) })
    const part = m[0]
    if (part.startsWith('`')) {
      tokens.push({ t: 'code', text: part.slice(1, -1) })
    } else if (part.startsWith('***') && part.endsWith('***') && part.length > 6) {
      tokens.push({ t: 'bolditalic', children: tokenizeInline(part.slice(3, -3)) })
    } else if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) {
      tokens.push({ t: 'bold', children: tokenizeInline(part.slice(2, -2)) })
    } else if (part.startsWith('~~') && part.endsWith('~~')) {
      tokens.push({ t: 'strike', children: tokenizeInline(part.slice(2, -2)) })
    } else if ((part.startsWith('*') && part.endsWith('*')) || (part.startsWith('_') && part.endsWith('_'))) {
      tokens.push({ t: 'italic', children: tokenizeInline(part.slice(1, -1)) })
    } else {
      const link = part.match(/^\[([^\]]+)\]\((.+)\)$/)
      if (link && !/^https?:/.test(link[2])) {
        tokens.push({ t: 'file', label: link[1], path: link[2] })
      } else {
        const href = link ? link[2] : part
        const label = link ? tokenizeInline(link[1]) : [{ t: 'text' as const, text: part.replace(/^https?:\/\//, '') }]
        tokens.push({ t: 'link', label, href })
      }
    }
    last = idx + part.length
  }
  if (last < text.length) tokens.push({ t: 'text', text: text.slice(last) })
  return tokens
}
