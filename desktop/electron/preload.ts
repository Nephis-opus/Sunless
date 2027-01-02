import { contextBridge, ipcRenderer, webUtils } from 'electron'

const EVENTS = new Set([
  'agents',
  'rooms',
  'room:event',
  'room:live',
  'room:meta',
  'skills',
  'settings',
  'browser',
  'tools',
  'open-room',
  'update',
  'notices',
  'access',
  'zoom',
  'nav',
  'collab',
  'collab:open',
  'collab:event',
  'collab:chat',
  'orbit:watch-sync',
  'orbit:chat',
  'orbit:chat:summary',
  'orbit:intercept',
  'orbit:draft',
  'orbit:edit-draft',
  'orbit:edit-session',
  'orbit:bot-updated',
  'orbit:characters:exportProgress',
  'orbit:scripts:exportProgress',
  'orbit:create-section',
  'orbit:creator-tab',
  'orbit:scripts',
  'orbit:script-live',
  'orbit:script-open',
  'orbit:script-debug-results',
  'orbit:login:progress',
  'orbit:bio-live',
  'orbit:bio:worker-cmd',
  'orbit:webp:progress',
  'orbit:vn:cutout-progress',
  'proxy:updated',
  'loregate:term',
  'loregate:worker-cmd',
  'loregate:wiki-progress',
  'loregate:wiki-ai-progress',
  'loregate:comic:dl-progress',
])

contextBridge.exposeInMainWorld('hs', {
  call: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
  on: (channel: string, fn: (value: unknown) => void) => {
    if (!EVENTS.has(channel)) return () => {}
    const listener = (_e: unknown, value: unknown) => fn(value)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  pathOf: (file: File) => {
    try { return webUtils.getPathForFile(file) } catch { return '' }
  },
})
