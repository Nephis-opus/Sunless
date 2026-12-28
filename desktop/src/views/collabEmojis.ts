export type EmojiEntry = {
  emoji: string
  name: string
  aliases?: string[]
  group: 'Quick' | 'Faces' | 'Hands & Vibes' | 'Creator'
}

export const EMOJI_CATALOG: EmojiEntry[] = [
  // Quick
  { emoji: '😭', name: 'sob', aliases: ['cry_loud', 'crying', 'bawling'], group: 'Quick' },
  { emoji: '✅', name: 'white_check_mark', aliases: ['check', 'done', 'yes'], group: 'Quick' },
  { emoji: '🔥', name: 'fire', aliases: ['lit', 'flame', 'hot'], group: 'Quick' },
  { emoji: '😂', name: 'joy', aliases: ['lol', 'laugh', 'haha'], group: 'Quick' },
  { emoji: '💀', name: 'skull', aliases: ['dead', 'rip', 'ded'], group: 'Quick' },
  { emoji: '❤️', name: 'heart', aliases: ['red_heart', 'love'], group: 'Quick' },
  { emoji: '👍', name: 'thumbsup', aliases: ['+1', 'like', 'ok'], group: 'Quick' },
  { emoji: '👎', name: 'thumbsdown', aliases: ['-1', 'dislike', 'no'], group: 'Quick' },
  { emoji: '👀', name: 'eyes', aliases: ['look', 'sus', 'peek'], group: 'Quick' },
  { emoji: '🙏', name: 'pray', aliases: ['please', 'thanks', 'dorime'], group: 'Quick' },
  { emoji: '✨', name: 'sparkles', aliases: ['sparkle', 'magic', 'shine'], group: 'Quick' },
  { emoji: '🎉', name: 'tada', aliases: ['party', 'congrats', 'yay'], group: 'Quick' },
  { emoji: '😤', name: 'triumph', aliases: ['huff', 'proud', 'mad'], group: 'Quick' },
  { emoji: '🤝', name: 'handshake', aliases: ['deal', 'agree', 'dap'], group: 'Quick' },
  { emoji: '🫡', name: 'saluting_face', aliases: ['salute', 'respect', 'o7'], group: 'Quick' },
  { emoji: '💯', name: '100', aliases: ['hundred', 'facts', 'real'], group: 'Quick' },

  // Faces
  { emoji: '😀', name: 'grinning', aliases: ['happy'], group: 'Faces' },
  { emoji: '😄', name: 'smile', aliases: ['grin_smile'], group: 'Faces' },
  { emoji: '😁', name: 'grin', aliases: ['beaming'], group: 'Faces' },
  { emoji: '😅', name: 'sweat_smile', aliases: ['nervous_smile', 'whew'], group: 'Faces' },
  { emoji: '🤣', name: 'rofl', aliases: ['lmao', 'lmfao'], group: 'Faces' },
  { emoji: '😊', name: 'blush', aliases: ['shy_smile'], group: 'Faces' },
  { emoji: '🙂', name: 'slight_smile', aliases: ['fine'], group: 'Faces' },
  { emoji: '😉', name: 'wink', group: 'Faces' },
  { emoji: '😍', name: 'heart_eyes', aliases: ['crush', 'adore'], group: 'Faces' },
  { emoji: '🥰', name: 'smiling_face_with_hearts', aliases: ['wholesome', 'uwu'], group: 'Faces' },
  { emoji: '😘', name: 'kissing_heart', aliases: ['kiss', 'mwah'], group: 'Faces' },
  { emoji: '😏', name: 'smirk', aliases: ['smug'], group: 'Faces' },
  { emoji: '😒', name: 'unamused', aliases: ['side_eye', 'bruh'], group: 'Faces' },
  { emoji: '🙄', name: 'roll_eyes', aliases: ['eyeroll'], group: 'Faces' },
  { emoji: '😬', name: 'grimacing', aliases: ['awkward', 'yikes', 'oof'], group: 'Faces' },
  { emoji: '🤔', name: 'thinking', aliases: ['think', 'hmm', 'thonk'], group: 'Faces' },
  { emoji: '🤨', name: 'raised_eyebrow', aliases: ['sus_face', 'rock'], group: 'Faces' },
  { emoji: '😐', name: 'neutral_face', aliases: ['blank', 'stare'], group: 'Faces' },
  { emoji: '😑', name: 'expressionless', aliases: ['done_with_this'], group: 'Faces' },
  { emoji: '😔', name: 'pensive', aliases: ['sad', 'sigh'], group: 'Faces' },
  { emoji: '😪', name: 'sleepy', aliases: ['tired'], group: 'Faces' },
  { emoji: '😴', name: 'sleeping', aliases: ['zzz_face', 'nap'], group: 'Faces' },
  { emoji: '🤯', name: 'exploding_head', aliases: ['mindblown', 'boom_head'], group: 'Faces' },
  { emoji: '😳', name: 'flushed', aliases: ['blushed', 'shook'], group: 'Faces' },
  { emoji: '🥺', name: 'pleading_face', aliases: ['pleading', 'puppy'], group: 'Faces' },
  { emoji: '😢', name: 'cry', aliases: ['tear'], group: 'Faces' },
  { emoji: '😡', name: 'rage', aliases: ['furious', 'red_mad'], group: 'Faces' },
  { emoji: '🤬', name: 'cursing_face', aliases: ['swear', 'angry_curse'], group: 'Faces' },
  { emoji: '😈', name: 'smiling_imp', aliases: ['devil', 'evil', 'devious'], group: 'Faces' },
  { emoji: '🤡', name: 'clown', aliases: ['clown_face', 'bozo'], group: 'Faces' },
  { emoji: '👻', name: 'ghost', aliases: ['spooky', 'boo'], group: 'Faces' },
  { emoji: '🫠', name: 'melting_face', aliases: ['melt', 'cringe'], group: 'Faces' },
  { emoji: '🥹', name: 'holding_back_tears', aliases: ['touched', 'soft'], group: 'Faces' },
  { emoji: '😎', name: 'sunglasses', aliases: ['cool'], group: 'Faces' },
  { emoji: '🤓', name: 'nerd', aliases: ['actually', 'glasses'], group: 'Faces' },
  { emoji: '🧐', name: 'monocle', aliases: ['inspect'], group: 'Faces' },
  { emoji: '😱', name: 'scream', aliases: ['shock', 'omg'], group: 'Faces' },
  { emoji: '🤭', name: 'hand_over_mouth', aliases: ['oops', 'giggle'], group: 'Faces' },
  { emoji: '🤫', name: 'shushing_face', aliases: ['shh', 'secret'], group: 'Faces' },
  { emoji: '🥵', name: 'hot_face', aliases: ['sweating', 'spicy'], group: 'Faces' },
  { emoji: '🥶', name: 'cold_face', aliases: ['freezing', 'ice'], group: 'Faces' },
  { emoji: '🥴', name: 'woozy_face', aliases: ['drunk', 'dizzy'], group: 'Faces' },
  { emoji: '😵', name: 'dizzy_face', aliases: ['knocked'], group: 'Faces' },
  { emoji: '😩', name: 'weary', aliases: ['exhausted'], group: 'Faces' },
  { emoji: '😫', name: 'tired_face', aliases: ['whine'], group: 'Faces' },
  { emoji: '🙃', name: 'upside_down', aliases: ['sarcasm'], group: 'Faces' },
  { emoji: '😌', name: 'relieved', aliases: ['peace'], group: 'Faces' },
  { emoji: '🤩', name: 'star_struck', aliases: ['amazed'], group: 'Faces' },
  { emoji: '🥳', name: 'partying_face', aliases: ['bday'], group: 'Faces' },

  // Hands & Vibes
  { emoji: '👏', name: 'clap', aliases: ['applause'], group: 'Hands & Vibes' },
  { emoji: '🙌', name: 'raised_hands', aliases: ['hooray', 'praise'], group: 'Hands & Vibes' },
  { emoji: '🫶', name: 'heart_hands', aliases: ['love_hands'], group: 'Hands & Vibes' },
  { emoji: '💪', name: 'muscle', aliases: ['strong', 'flex', 'gym'], group: 'Hands & Vibes' },
  { emoji: '🤞', name: 'crossed_fingers', aliases: ['luck', 'hope'], group: 'Hands & Vibes' },
  { emoji: '✌️', name: 'peace_hand', aliases: ['v', 'victory'], group: 'Hands & Vibes' },
  { emoji: '👌', name: 'ok_hand', aliases: ['nice', 'chef'], group: 'Hands & Vibes' },
  { emoji: '🤌', name: 'pinched_fingers', aliases: ['italian', 'chefs_kiss'], group: 'Hands & Vibes' },
  { emoji: '👉', name: 'point_right', group: 'Hands & Vibes' },
  { emoji: '👈', name: 'point_left', group: 'Hands & Vibes' },
  { emoji: '☝️', name: 'point_up', aliases: ['um_actually'], group: 'Hands & Vibes' },
  { emoji: '👋', name: 'wave', aliases: ['hi', 'hey', 'bye'], group: 'Hands & Vibes' },
  { emoji: '💅', name: 'nail_care', aliases: ['slay', 'unbothered'], group: 'Hands & Vibes' },
  { emoji: '🧠', name: 'brain', aliases: ['smart', 'big_brain', 'iq'], group: 'Hands & Vibes' },
  { emoji: '⚡', name: 'zap', aliases: ['lightning', 'fast'], group: 'Hands & Vibes' },
  { emoji: '⭐', name: 'star', group: 'Hands & Vibes' },
  { emoji: '🌟', name: 'glowing_star', aliases: ['star2'], group: 'Hands & Vibes' },
  { emoji: '💥', name: 'boom', aliases: ['explosion', 'bang'], group: 'Hands & Vibes' },
  { emoji: '💢', name: 'anger', aliases: ['vein', 'annoyed'], group: 'Hands & Vibes' },
  { emoji: '💫', name: 'dizzy', aliases: ['spark'], group: 'Hands & Vibes' },
  { emoji: '🖤', name: 'black_heart', group: 'Hands & Vibes' },
  { emoji: '🤍', name: 'white_heart', group: 'Hands & Vibes' },
  { emoji: '💜', name: 'purple_heart', group: 'Hands & Vibes' },
  { emoji: '💙', name: 'blue_heart', group: 'Hands & Vibes' },
  { emoji: '💚', name: 'green_heart', group: 'Hands & Vibes' },
  { emoji: '💛', name: 'yellow_heart', group: 'Hands & Vibes' },
  { emoji: '🧡', name: 'orange_heart', group: 'Hands & Vibes' },
  { emoji: '🩷', name: 'pink_heart', group: 'Hands & Vibes' },
  { emoji: '💔', name: 'broken_heart', aliases: ['heartbreak'], group: 'Hands & Vibes' },
  { emoji: '❤️‍🔥', name: 'heart_on_fire', aliases: ['passion'], group: 'Hands & Vibes' },
  { emoji: '❌', name: 'x', aliases: ['cross', 'wrong', 'no_check'], group: 'Hands & Vibes' },
  { emoji: '⚠️', name: 'warning', aliases: ['warn', 'alert'], group: 'Hands & Vibes' },
  { emoji: '❗', name: 'exclamation', aliases: ['important'], group: 'Hands & Vibes' },
  { emoji: '❓', name: 'question', aliases: ['what'], group: 'Hands & Vibes' },
  { emoji: '💤', name: 'zzz', aliases: ['sleep'], group: 'Hands & Vibes' },

  // Creator & World
  { emoji: '📝', name: 'memo', aliases: ['note', 'draft', 'write'], group: 'Creator' },
  { emoji: '📖', name: 'open_book', aliases: ['read', 'lore'], group: 'Creator' },
  { emoji: '📚', name: 'books', aliases: ['library', 'lorebook'], group: 'Creator' },
  { emoji: '🎨', name: 'art', aliases: ['palette', 'design', 'bio'], group: 'Creator' },
  { emoji: '🎬', name: 'clapper', aliases: ['movie', 'anime', 'scene'], group: 'Creator' },
  { emoji: '🎧', name: 'headphones', aliases: ['music', 'listen'], group: 'Creator' },
  { emoji: '🎵', name: 'musical_note', aliases: ['song', 'note_music'], group: 'Creator' },
  { emoji: '🎭', name: 'performing_arts', aliases: ['drama', 'rp', 'roleplay'], group: 'Creator' },
  { emoji: '🗡️', name: 'dagger', aliases: ['sword', 'blade', 'knife'], group: 'Creator' },
  { emoji: '🛡️', name: 'shield', aliases: ['guard', 'tank'], group: 'Creator' },
  { emoji: '👑', name: 'crown', aliases: ['king', 'queen', 'owner', 'peak'], group: 'Creator' },
  { emoji: '🔮', name: 'crystal_ball', aliases: ['magic_ball', 'orb'], group: 'Creator' },
  { emoji: '🌙', name: 'crescent_moon', aliases: ['moon', 'night'], group: 'Creator' },
  { emoji: '☀️', name: 'sunny', aliases: ['sun', 'day'], group: 'Creator' },
  { emoji: '🌸', name: 'cherry_blossom', aliases: ['sakura', 'flower'], group: 'Creator' },
  { emoji: '🌹', name: 'rose', group: 'Creator' },
  { emoji: '🗼', name: 'tokyo_tower', aliases: ['tokyo', 'japan'], group: 'Creator' },
  { emoji: '☕', name: 'coffee', aliases: ['cafe', 'espresso'], group: 'Creator' },
  { emoji: '🍵', name: 'tea', aliases: ['matcha'], group: 'Creator' },
  { emoji: '🍿', name: 'popcorn', aliases: ['tea_drama', 'watch'], group: 'Creator' },
  { emoji: '🚀', name: 'rocket', aliases: ['ship', 'launch'], group: 'Creator' },
  { emoji: '💻', name: 'computer', aliases: ['laptop', 'code', 'dev'], group: 'Creator' },
  { emoji: '🔧', name: 'wrench', aliases: ['fix', 'tool'], group: 'Creator' },
  { emoji: '📌', name: 'pushpin', aliases: ['pin'], group: 'Creator' },
  { emoji: '🏷️', name: 'label', aliases: ['tag'], group: 'Creator' },
  { emoji: '🔒', name: 'lock', aliases: ['private', 'locked'], group: 'Creator' },
  { emoji: '🏆', name: 'trophy', aliases: ['win', 'goat', 'w'], group: 'Creator' },
  { emoji: '💎', name: 'gem', aliases: ['diamond', 'rare'], group: 'Creator' },
  { emoji: '🐱', name: 'cat', aliases: ['kitty', 'neko'], group: 'Creator' },
  { emoji: '🐺', name: 'wolf', group: 'Creator' },
  { emoji: '🦊', name: 'fox', aliases: ['kitsune'], group: 'Creator' },
  { emoji: '🐉', name: 'dragon', group: 'Creator' },
  { emoji: '🦋', name: 'butterfly', group: 'Creator' },
  { emoji: '🍕', name: 'pizza', group: 'Creator' },
  { emoji: '🍜', name: 'ramen', aliases: ['noodles'], group: 'Creator' },
  { emoji: '🍪', name: 'cookie', group: 'Creator' },
]

export const EMOJI_GROUPS: { label: EmojiEntry['group']; entries: EmojiEntry[] }[] = (
  ['Quick', 'Faces', 'Hands & Vibes', 'Creator'] as const
).map((label) => ({
  label,
  entries: EMOJI_CATALOG.filter((e) => e.group === label),
}))

const BY_NAME = new Map<string, string>()
const BY_EMOJI = new Map<string, string>()

for (const entry of EMOJI_CATALOG) {
  BY_NAME.set(entry.name.toLowerCase(), entry.emoji)
  if (!BY_EMOJI.has(entry.emoji)) {
    BY_EMOJI.set(entry.emoji, entry.name)
  }
  if (entry.aliases) {
    for (const a of entry.aliases) {
      const k = a.toLowerCase()
      if (!BY_NAME.has(k)) BY_NAME.set(k, entry.emoji)
    }
  }
}

export function emojiShortcode(emoji: string): string {
  const clean = (emoji || '').trim()
  const name = BY_EMOJI.get(clean) || BY_EMOJI.get(clean.replace(/\uFE0F/g, ''))
  if (name) return `:${name}:`
  return clean
}

export function searchEmojis(query: string, limit = 8): EmojiEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return EMOJI_CATALOG.slice(0, limit)
  const starts: EmojiEntry[] = []
  const includes: EmojiEntry[] = []
  for (const e of EMOJI_CATALOG) {
    const names = [e.name, ...(e.aliases ?? [])].map((n) => n.toLowerCase())
    if (names.some((n) => n.startsWith(q))) starts.push(e)
    else if (names.some((n) => n.includes(q))) includes.push(e)
  }
  return [...starts, ...includes].slice(0, limit)
}

export function replaceShortcodes(text: string): string {
  return text.replace(/:([a-z0-9_+-]{1,36}):/gi, (full, rawName: string) => {
    const hit = BY_NAME.get(rawName.toLowerCase())
    return hit ?? full
  })
}

const EMOJI_TOKEN_RE = /(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3)/gu

/** Returns true when a message contains only emojis (1–27) and whitespace, matching Discord jumbo emoji behavior. */
export function isEmojiOnly(text: string): boolean {
  const trimmed = String(text || '').trim()
  if (!trimmed) return false
  const matches = trimmed.match(EMOJI_TOKEN_RE)
  if (!matches || matches.length === 0 || matches.length > 27) return false
  const remainder = trimmed.replace(EMOJI_TOKEN_RE, '').replace(/\s+/g, '')
  return remainder.length === 0
}
