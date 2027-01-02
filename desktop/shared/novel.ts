export type NovelSourceId = 'novelbuddy' | 'novelfull' | 'novgo'
export type NovelFontFamily = 'serif' | 'sans' | 'mono'
export type NovelTheme = 'obsidian' | 'sepia' | 'paper'
export type NovelWidth = 'narrow' | 'medium' | 'wide'

export interface NovelDiscoverItem {
  id: string // "al:<anilistId>" or "nb:<novelbuddyId>"
  anilistId?: number
  sourceHint?: NovelSourceId
  sourceSeriesId?: string
  title: string
  romaji?: string
  altTitles: string[]
  cover?: string
  banner?: string
  score?: number
  status?: string
  country?: string
  chapters?: number
  volumes?: number
  year?: number
  genres: string[]
  description?: string
  isAdult?: boolean
}

export interface NovelDiscoverPayload {
  ok: boolean
  trending: NovelDiscoverItem[]
  popular: NovelDiscoverItem[]
  topRated: NovelDiscoverItem[]
  updatedAt: number
  error?: string
}

export interface NovelDetail extends NovelDiscoverItem {
  authors: string[]
  characters: Array<{
    id: number
    name: string
    role: string
    image?: string
  }>
}

export interface NovelSourceMatch {
  source: NovelSourceId
  sourceSeriesId: string
  title: string
  cover?: string
  chaptersLabel?: string
  url?: string
  score: number
}

export interface NovelChapter {
  id: string
  source: NovelSourceId
  chapter: string
  title: string
  publishedAt?: string
}

export type NovelBlock =
  | { type: 'p'; text: string }
  | { type: 'h'; text: string }
  | { type: 'hr' }

export interface NovelChapterContent {
  ok: boolean
  source: NovelSourceId
  chapterId: string
  title?: string
  wordCount?: number
  readingMinutes?: number
  blocks: NovelBlock[]
  error?: string
}

export interface NovelProgressEntry {
  id: string
  anilistId?: number
  title: string
  cover?: string
  source: NovelSourceId
  sourceSeriesId: string
  sourceTitle?: string
  chapterId: string
  chapter: string
  chapterTitle?: string
  scrollRatio: number
  readChapterIds: string[]
  updatedAt: number
}

export interface NovelLibraryState {
  progress: Record<string, NovelProgressEntry>
  bookmarks: Record<string, {
    id: string
    anilistId?: number
    sourceHint?: NovelSourceId
    sourceSeriesId?: string
    title: string
    cover?: string
    score?: number
    addedAt: number
  }>
}

export interface NovelReaderPrefs {
  theme: NovelTheme
  font: NovelFontFamily
  fontSize: number
  lineHeight: number
  width: NovelWidth
}
