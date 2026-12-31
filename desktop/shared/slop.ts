/**
 * Anti-Slop Prose Hygiene & RP Guardrails (inspired by Hakoniwa / pnotisdev/rp, MIT).
 * Detects stock LLM clichés and verbatim echoing of the user's input, and emits a
 * tight 1-line steering cue naming ONLY the triggered phrases to avoid next turn.
 */

export interface SlopPattern {
  id: string
  label: string
  re: RegExp
}

export const SLOP_PATTERNS: SlopPattern[] = [
  // Stock emotional shorthand
  { id: 'couldnt-help', label: '"couldn\'t help but"', re: /\bcould ?n['’]?t help but\b/gi },
  { id: 'mix-of', label: '"a mix of X and Y" for an expression', re: /\ba mix(ture)? of [a-z\s]{3,30} and [a-z\s]{3,30}/gi },
  { id: 'despite-self', label: '"despite herself/himself"', re: /\bdespite (her|him|them)self\b/gi },
  { id: 'ghost-smile', label: '"a ghost of a smile"', re: /\b(a|the) ghost of (a|her|his|their) (smile|grin|smirk)\b/gi },
  { id: 'ghost-touch', label: '"the ghost of a touch"', re: /\b(a|the) ghost of (a|her|his|their) (touch|breath|laugh)\b/gi },
  { id: 'barely-whisper', label: '"voice barely above a whisper"', re: /\b(barely|scarcely|no louder than) (a|above a) whisper\b/gi },
  { id: 'shiver-spine', label: '"sent a shiver down her spine"', re: /\b(sent|sending) (a|an) (shiver|shudder|jolt|spark|thrill) (down|through|up)\b/gi },
  { id: 'heart-hammering', label: '"heart hammering in chest"', re: /\b(heart|pulse) (hammer|pound|thunder|thud|race)(ing|ed|s)? (in|against|inside) (her|his|their|its) (chest|ribs|throat)\b/gi },
  { id: 'breath-holding', label: '"a breath she didn\'t know she was holding"', re: /\b(a |the )?breath (she|he|they) did ?n['’]?t (even )?(know|realise|realize) (she|he|they) (was|were) holding\b/gi },
  { id: 'air-thick', label: '"the air was thick/electric with"', re: /\b(the )?air (was|felt|hung|grew|turned) (thick|heavy|charged|electric)\b/gi },
  { id: 'silence-stretched', label: '"the silence stretched"', re: /\b(the )?silence (stretch|linger|hang|hung|drag)(ed|ing|s)?\b/gi },
  { id: 'unreadable', label: '"an unreadable expression"', re: /\b(an?|her|his|their) (unreadable|inscrutable|indecipherable) (expression|look|gaze|face)\b/gi },
  { id: 'something-flickered', label: '"something flickered in her eyes"', re: /\bsomething (flicker|flash|shift|dance|glint)(ed|ing|s)? (in|across|behind|through)\b/gi },
  { id: 'eyes-darkened', label: '"her eyes darkened/softened"', re: /\b(her|his|their) (eyes|gaze) (darken|soften|harden)(ed|s|ing)?\b/gi },
  { id: 'smile-didnt-reach', label: '"a smile that didn\'t reach her eyes"', re: /\b(smile|grin) that did ?n['’]?t (quite )?reach (her|his|their) eyes\b/gi },
  { id: 'dangerously-low', label: '"voice dangerously low"', re: /\bvoice (dropp?ing|dropped|going|went|low(er)?)(,)? (dangerous(ly)?|deceptive(ly)?|impossibly) (low|soft|quiet)\b/gi },
  { id: 'beat-passed', label: '"a beat passed"', re: /\b(a|another) beat (passed|of silence|went by)\b/gi },
  { id: 'first-time-in', label: '"for the first time in a long time"', re: /\bfor the first time in (a )?(long time|years|forever)\b/gi },
  { id: 'knuckles-white', label: '"knuckles turning white"', re: /\bknuckles (turn|grow|go)(ing|ed)? white\b/gi },
  { id: 'stomach-flip', label: '"stomach did a flip"', re: /\bstomach (did a|flipped|knotted|dropped|sank)\b/gi },

  // Narrator editorialising
  { id: 'little-did', label: '"little did she know"', re: /\blittle did (she|he|they|you|[A-Z][a-z]+) (know|suspect|realise|realize)\b/gi },
  { id: 'unbeknownst', label: '"unbeknownst to"', re: /\bunbeknownst to\b/gi },
  { id: 'in-that-moment', label: '"in that moment, she knew"', re: /\bin that moment,? (she|he|they|you) (knew|understood|realised|realized)\b/gi },
  { id: 'not-just-but', label: '"it\'s not just X, it\'s Y" phrasing', re: /\bnot (just|only|merely) [^.,;!?]{2,40}[,;]? (but|it['’]s|they['’]re|she['’]s|he['’]s) \b/gi },
  { id: 'more-than-just', label: '"more than just"', re: /\bmore than (just|merely|simply) (a|an|the)?\b/gi },
  { id: 'seemed-to', label: '"seemed to / appeared to" hedging', re: /\b(seemed|appeared) to (be|have|know|understand|sense|want|need)\b/gi },
  { id: 'unspoken', label: '"an unspoken understanding/promise"', re: /\b(an |the )?unspoken (understanding|promise|agreement|pact|tension|bond)\b/gi },

  // Purple prose & LLM tics
  { id: 'orbs', label: '"orbs" for eyes', re: /\b(her|his|their|the) (emerald|sapphire|amber|violet|azure|obsidian|crimson|golden|dark|bright)? ?orbs\b/gi },
  { id: 'ministrations', label: '"ministrations"', re: /\bministrations\b/gi },
  { id: 'pools-of', label: '"pools of" for eyes', re: /\bpools of (liquid |molten |dark |warm )?[a-z]{3,12}\b/gi },
  { id: 'electricity', label: '"electricity shot through"', re: /\b(electricity|a current|fire|heat) (shot|surged|coursed|raced) (through|down|up)\b/gi },
  { id: 'every-fibre', label: '"every fibre of her being"', re: /\bevery fib(re|er) of (her|his|their|my) being\b/gi },
  { id: 'tapestry', label: '"a tapestry of"', re: /\ba tapestry of\b/gi },
  { id: 'testament', label: '"a testament to"', re: /\ba testament to\b/gi },
  { id: 'symphony', label: '"a symphony of"', re: /\ba symphony of\b/gi },
  { id: 'delicate-dance', label: '"a delicate dance of"', re: /\b(a|the) (delicate|intricate|careful) dance of\b/gi },
  { id: 'palpable', label: '"palpable"', re: /\bpalpable\b/gi },
  { id: 'ozone', label: '"smelled of ozone"', re: /\bozone\b/gi },
  { id: 'predatory', label: '"predatory grin/smile"', re: /\bpredatory (grin|smile|smirk|gaze)\b/gi },
]

export function findSlopHits(texts: string[]): string[] {
  const combined = texts.join('\n')
  if (!combined.trim()) return []
  const hits: string[] = []
  const seen = new Set<string>()
  for (const pat of SLOP_PATTERNS) {
    pat.re.lastIndex = 0
    if (pat.re.test(combined) && !seen.has(pat.id)) {
      seen.add(pat.id)
      hits.push(pat.label)
      if (hits.length >= 6) break
    }
  }
  return hits
}

/** Detect if the last assistant reply echoed a substantial contiguous phrase from the user's message. */
export function detectVerbatimEcho(userText: string, assistantText: string): boolean {
  const u = userText.toLowerCase().replace(/[^a-z0-9\s']/g, ' ').replace(/\s+/g, ' ').trim()
  const a = assistantText.toLowerCase().replace(/[^a-z0-9\s']/g, ' ').replace(/\s+/g, ' ').trim()
  const words = u.split(' ').filter(Boolean)
  if (words.length < 7 || !a) return false
  for (let i = 0; i <= words.length - 7; i++) {
    const chunk = words.slice(i, i + 7).join(' ')
    if (chunk.length >= 28 && a.includes(chunk)) return true
  }
  return false
}

export function buildAntiSlopSteering(
  recentAssistantTexts: string[],
  lastUserText?: string,
  personaName = 'User',
): string {
  const lines: string[] = []
  const slop = findSlopHits(recentAssistantTexts.slice(-3))
  if (slop.length > 0) {
    lines.push(
      `[Prose Hygiene] Recent replies leaned on stock phrases (${slop.join(', ')}). Avoid those clichés this turn — show emotion through concrete physical detail, timing, and subtext instead.`,
    )
  }
  const latestBot = recentAssistantTexts[recentAssistantTexts.length - 1] || ''
  if (lastUserText && latestBot && detectVerbatimEcho(lastUserText, latestBot)) {
    lines.push(
      `[Agency Guard] Do not repeat or paraphrase ${personaName}'s actions or dialogue verbatim. React directly from the character's own perspective.`,
    )
  }
  return lines.join('\n')
}

export function buildRpGuardrails(personaName = 'User', contentRating: 'soft' | 'mature' | 'explicit' = 'mature'): string {
  const ratingNote =
    contentRating === 'soft'
      ? 'Keep physical intimacy gentle, romantic, and fade-to-black.'
      : contentRating === 'explicit'
        ? 'Mature and explicit themes are permitted when earned by the scene and character consent.'
        : 'Mature emotional and sensual tension is permitted; keep pacing grounded in character comfort.'
  return `[RP Guardrails] Never write dialogue, decisions, or internal feelings for ${personaName}. Respect established scene continuity, character boundaries, and genuine hesitation or refusal — do not force compliance. ${ratingNote}`
}
