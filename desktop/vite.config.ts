import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' bio-asset:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http: bio-asset:",
  "media-src 'self' data: blob: https: http:",
  "connect-src 'self' https: http: ws: wss: blob: data: bio-asset:",
  "worker-src 'self' blob: bio-asset:",
  "font-src 'self' data:",
].join('; ')

// Only the packaged app gets a strict policy; the dev server needs inline scripts for hot reload.
const csp: Plugin = {
  name: 'csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP_POLICY}" />`),
}

export default defineConfig({
  plugins: [react(), csp],
  base: './',
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { outDir: 'out/renderer', emptyOutDir: true },
})
