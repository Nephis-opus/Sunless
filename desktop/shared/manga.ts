export type MangaCategory = 'all' | 'manga' | 'manhwa' | 'manhua'
export type MangaSourceId = 'weebcentral' | 'mangakatana' | 'manhwa18' | 'toonily'
export type MangaReadingMode = 'vertical' | 'paged'
export type MangaReadDirection = 'rtl' | 'ltr'
export type MangaFitMode = 'width' | 'height'

export interface MangaDiscoverItem {
  anilistId: number
  title: string
  romaji?: string
  nativeTitle?: string
  altTitles: string[]
  cover?: string
  banner?: string
  color?: string
  score?: number
  status?: string
  format?: string
  country?: string
  chapters?: number
  volumes?: number
  year?: number
  genres: string[]
  description?: string
  isAdult?: boolean
}

export interface MangaDiscoverPayload {
  ok: boolean
  category: MangaCategory
  trending: MangaDiscoverItem[]
  popular: MangaDiscoverItem[]
  topRated: MangaDiscoverItem[]
  updatedAt: number
  error?: string
}

export interface MangaCharacter {
  id: number
  name: string
  nativeName?: string
  role: string
  image?: string
}

export interface MangaDetail extends MangaDiscoverItem {
  staff: Array<{ name: string; role?: string }>
  characters: MangaCharacter[]
  tags: string[]
}

export interface MangaSourceMatch {
  source: MangaSourceId
  sourceSeriesId: string
  title: string
  cover?: string
  url?: string
  year?: number
  score: number
  isUncensored?: boolean
}

export interface MangaEditionPair {
  normal: MangaSourceMatch | null
  uncensored: MangaSourceMatch | null
}

export interface MangaChapter {
  id: string
  source: MangaSourceId
  chapter: string
  volume?: string
  title?: string
  lang: string
  group?: string
  publishedAt?: string
  pageCount?: number
  externalUrl?: string
}

export interface MangaChapterPages {
  ok: boolean
  source: MangaSourceId
  chapterId: string
  pages: string[]
  dataSaver: boolean
  error?: string
}

export interface MangaProgressEntry {
  anilistId: number
  title: string
  cover?: string
  country?: string
  format?: string
  source: MangaSourceId
  sourceSeriesId: string
  sourceTitle?: string
  chapterId: string
  chapter: string
  chapterTitle?: string
  pageIndex: number
  pageCount: number
  scrollRatio?: number
  readingMode?: MangaReadingMode
  readDirection?: MangaReadDirection
  readChapterIds: string[]
  bookmarked?: boolean
  updatedAt: number
}

export interface MangaLibraryState {
  progress: Record<string, MangaProgressEntry>
  bookmarks: Record<string, {
    anilistId: number
    title: string
    cover?: string
    country?: string
    format?: string
    score?: number
    addedAt: number
  }>
}
