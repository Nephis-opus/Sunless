// Minimal Electron stub so unit tests that transitively import `electron`
// (e.g. loregate.ts -> loregateWiki.ts / workerTools.ts) run cleanly in plain Node.
export const net = {
  fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
}

export const app = {
  getVersion: () => '0.1.0',
  getPath: () => '/tmp',
  isPackaged: false,
  on: () => {},
  whenReady: () => Promise.resolve(),
}

export const nativeTheme = {
  themeSource: 'dark',
  shouldUseDarkColors: true,
  on: () => {},
}

export const shell = {
  openExternal: async () => {},
  openPath: async () => '',
  showItemInFolder: () => {},
}

export const safeStorage = {
  isEncryptionAvailable: () => false,
  isAsyncEncryptionAvailable: () => false,
  encryptString: (s: string) => Buffer.from(s, 'utf8'),
  decryptString: (b: Buffer) => b.toString('utf8'),
}

export class BrowserWindow {}
export class WebContentsView {}
export const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
}
