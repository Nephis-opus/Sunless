export type ComicFeed = 'latest' | 'dc' | 'marvel' | 'indie' | 'downloaded'
export type ComicReadingMode = 'paged' | 'vertical'
export type ComicFitMode = 'height' | 'width'

export interface ComicDiscoverItem {
  id: string // "gc:<slug>"
  url: string
  title: string
  cover?: string
  year?: string
  size?: string
  excerpt?: string
  category?: string
}

export interface ComicDiscoverPayload {
  ok: boolean
  feed: ComicFeed
  page: number
  hasMore: boolean
  items: ComicDiscoverItem[]
  updatedAt: number
  error?: string
}

export interface ComicSearchPayload {
  items: ComicDiscoverItem[]
  page: number
  hasMore: boolean
}

export interface ComicDownloadLink {
  label: string
  url: string
  direct: boolean
}

export interface ComicDetail extends ComicDiscoverItem {
  description?: string
  downloads: ComicDownloadLink[]
}

export interface ComicDownloadProgress {
  id: string
  status: 'downloading' | 'extracting' | 'done' | 'error' | 'canceled'
  receivedBytes: number
  totalBytes: number
  percent: number
  error?: string
}

export interface DownloadedComicEntry {
  id: string
  title: string
  cover?: string
  year?: string
  size?: string
  archivePath?: string
  extractDir: string
  pageCount: number
  token: string
  downloadedAt: number
}

export interface ComicProgressEntry {
  id: string
  title: string
  cover?: string
  pageIndex: number
  pageCount: number
  readingMode?: ComicReadingMode
  updatedAt: number
}

export interface ComicLibraryState {
  progress: Record<string, ComicProgressEntry>
  downloaded: Record<string, DownloadedComicEntry>
  bookmarks: Record<string, ComicDiscoverItem & { addedAt: number }>
}
