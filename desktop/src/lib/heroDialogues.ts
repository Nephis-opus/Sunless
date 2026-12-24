/** Rotating hero lines displayed above the new-room composer every 10 seconds. */
export const HERO_DIALOGUES: readonly string[] = [
  // JJK & Shonen Anime
  "Nah, I'd win",
  "Stand proud, you're strong",
  'With this treasure I summon...',
  'Domain Expansion: Infinite Yap',
  'Domain Expansion: Malevolent Kitchen',
  'You are my specialz',

  // Anime Classics & Romcoms
  'Aura, kill yourself',
  "Himmel the Hero would've fixed this bug",
  'Frieren sleeping through 80 years of updates',
  'Get in the fucking robot, Shinji',
  'Shinji, crank that Soulja Boy',
  'All according to keikaku (keikaku means plan)',
  'El Psy Kongroo',
  'Steins;Gate was a documentary',
  'I reject my humanity, JoJo!',
  'KONO DIO DA!',
  'Is that a motherfucking JoJo reference?!',
  'Zasshu (Mongrel)',
  'Yorokobe Shounen',
  'I yearn for true gender equality',
  'EXPLOSION! 💥',
  'Watch Konosuba, Trust.',
  'Giga Drill Break!',
  'Row row fight the power!',
  'Bocchi just like me fr fr',
  'Omae wa mou shindeiru',
  'Ara ara, what do we have here?',
  'Tomboys for the win!',
  'Ore wa Ochinchin ga Daisuki Nandayo',

  // Gaming & Soulsborne
  "Hey you, you're finally awake",
  'Praise the Sun! \\[T]/',
  'Git gud, scrub',
  'You died. Again.',
  'Put these foolish ambitions to rest',
  'I am Malenia, Blade of Miquella',
  'Maidenless behavior detected',
  'Touch grace immediately',
  'Kept you waiting, huh?',
  'Nanomachines, son!',
  'Memes, the DNA of the soul',
  'The cake is a lie',
  'Protocol 3: Protect the Pilot',
  'Ah shit, here we go again',
  'Would you kindly?',
  'War. War never changes.',
  'Snake? Snake?! SNAAAAKE!',
  "Rush B, don't stop cyka",
  'Report jg diff, ff at 15',
  'Mid or feed, uninstall trash',
  'A corpse should be left well alone',
  'Cheeki Breeki I v Damke',
  'Clutch or kick',

  // TV Shows & Pop Culture
  'Say my name. (Heisenberg)',
  'Waltuh, put your dick away Waltuh',
  'Jesse, we need to cook',
  'Better Call Saul!',
  'I am the one who knocks!',
  'Lisan al-Gaib! As written!',
  'May thy knife chip and shatter',
  'Winter is coming',
  'Shut up and take my money!',
  'Good news, everyone!',

  // Internet & Dev Brainrot
  'Am I cooking, Chat?',
  'Who let bro cook in production?',
  'Bro think he the main character',
  'Bro is definitely not him',
  'Touch grass? In this economy?',
  'Certified yapper in the building',
  'Works on my machine, ship it',
  'Submitting PR and fleeing the country',
  'Sir, a second PR has hit production',
  'Zero bitches? Fascinating.',
  'Bait used to be believable',
  'Absolute cinema ✋😔🤚',
  'We ball regardless',
  'Trust the process (I have no plan)',
  'The voices told me to refactor',
  'Terminal open, brain disconnected',
]

export const HERO_ROTATE_MS = 10_000
export const ASCII_DECODE_MS = 620
export const ASCII_SCRAMBLE_GLYPHS = '.:;+=*%#@!/\\|~'
const SCRAMBLE_TAIL_LEN = 4

export interface AsciiDecodeFrame {
  settled: string
  tail: string[]
  done: boolean
}

/** Pick a random hero line index, avoiding repeating `previousIndex` when possible. */
export function pickHeroDialogueIndex(previousIndex = -1, rand = Math.random): number {
  const total = HERO_DIALOGUES.length
  if (total <= 1) return 0
  let idx = Math.floor(rand() * total)
  if (idx < 0 || idx >= total) idx = 0
  if (idx === previousIndex) idx = (idx + 1) % total
  return idx
}

/** Use a slightly smaller headline size for longer lines (> 8 words) so they fit cleanly. */
export function isCompactHeroDialogue(line: string): boolean {
  return line.trim().split(/\s+/).filter(Boolean).length > 8
}

/** Compute a single left-to-right ASCII decode frame using Unicode codepoints so emojis never split. */
export function computeAsciiDecodeFrame(target: string, progress: number, step: number): AsciiDecodeFrame {
  const chars = Array.from(target)
  const total = chars.length
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 1
  if (total === 0 || p >= 1) {
    return { settled: target, tail: [], done: true }
  }

  const cursor = Math.min(total, Math.floor(p * total))
  const settled = chars.slice(0, cursor).join('')
  const previewEnd = Math.min(total, cursor + SCRAMBLE_TAIL_LEN)
  const glyphs = ASCII_SCRAMBLE_GLYPHS
  const tail: string[] = []
  for (let i = cursor; i < previewEnd; i++) {
    const ch = chars[i]
    if (/\s/.test(ch)) {
      tail.push(' ')
    } else {
      const hash = ((step * 131 + (i + 1) * 37) >>> 0) % glyphs.length
      tail.push(glyphs[hash])
    }
  }
  return { settled, tail, done: false }
}
