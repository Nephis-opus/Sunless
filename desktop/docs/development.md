# Development & Packaging

## Prerequisites

- **Node.js 22+** and `npm`
- **Electron 45** (installed via `devDependencies`)
- Optional: `ffmpeg` on `PATH` for animated WebP avatar conversion
- Optional: `tailscale` or `cloudflared` for exposing the `:6969` gateway

## Commands

Run inside `Sunless/desktop/`:

```sh
npm install         # Install dependencies
npm run dev         # Vite + Electron hot reload
npm run web         # Vite renderer only (:4420)
npm run typecheck   # tsc --noEmit && tsc --noEmit -p electron
npm run build       # esbuild main.cjs + preload.cjs, then vite build -> out/
npm run start       # Build and launch Electron
npm test            # Run test runner (scripts/test.mjs)
npm run tour        # Playwright screenshot tour
```

## Verification Checklist

Before committing or cutting a build:
1. Run `npm run typecheck && npm run build` (must exit `0`).
2. Check CSS brace balance across `src/*.css` and `src/ui/a2ui/a2ui.css`.
3. Run policy checks: `node scripts/test-policy.mjs`.

> **Current test suite note:** `scripts/test-policy.mjs` passes (`104/104`). `test/unit.ts` and `test/engine.ts` contain stale assertions from removed legacy providers/modules and need cleanup before gating CI on `npm test`.

## Packaging Installers

```sh
npm run dist:linux  # AppImage & .deb -> release/
npm run dist:win    # NSIS installer -> release/
npm run dist:mac    # .dmg & .zip (unsigned: identity: null) -> release/
```

See `package.json` (`build` section) for `appId`, icons, artifact names, and GitHub publish config.
