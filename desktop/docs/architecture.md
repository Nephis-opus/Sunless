# Architecture

Sunless Desktop (`0.1.0`, `app.sunless.desktop`) is an Electron 45 app. The main process runs agents, Kimi/Codex auth pools, the OpenAI-compatible gateway (`:6969`), Orbit/Creator/Bio/Datacat/LoreGate backends, and the ephemeral loopback tool server (`hands.ts`); the React 19 renderer communicates over IPC.

## Layout

```text
electron/           45 TypeScript modules
  main.ts           app.setName('Sunless'), window lifecycle, 248 h() IPC handlers, bio-asset://, buildCreatorWorkerTools
  preload.ts        contextBridge (`window.hs`) with strict event allowlist
  store.ts          rooms (JSONL), settings, usage ledger, encrypted keys
  cookies.ts        multi-account credential stacking vault (`cookies.json`)
  gateway.ts        OpenAI-compatible proxy (`127.0.0.1:6969`, `sunless-gateway`: /health, /v1/models, /v1/chat/completions)
  access.ts         Tailscale Funnel & Cloudflare Tunnel binary/URL lifecycle (default port 6969)
  hands.ts          internal loopback tool server (ephemeral port, per-turn grants only)
  policy.ts         per-mode command safety policy
  shell.ts          `!` commands and proof checks
  snap.ts           git checkpoint/rewind snapshots
  browser.ts        embedded browser automation
  webpConvert.ts    ffmpeg animated WebP converter (<10 MB target for JanitorAI avatars)
  auth/             codex.ts, kimi.ts, stream.ts
  agents/           index.ts, http.ts, parse.ts, promptTools.ts (CLI + HTTP + XML tool fallback)
  orbit/            client.ts, store.ts, datacat.ts, png.ts, scriptRunner.ts, soundcloud.ts,
                    loregate.ts, loregateWiki.ts, loregateAi.ts,
                    workerTools.ts (36 tools), bioWorkerTools.ts (24 tools)
  room/             engine.ts, context.ts, kit.ts, proof.ts, project.ts, worktools.ts
shared/             16 cross-process modules (types, models, cookies, prices, route, orbit, a2ui, etc.)
scripts/            build.mjs, dev.mjs, live.mjs, test-policy.mjs, test.mjs
src/                React 19 renderer (85 TS/TSX files, 6 CSS files incl. ui/a2ui/a2ui.css)
test/               unit.ts, engine.ts, live.ts, fake-agent.mjs, pages.mjs, perf.mjs, showcase.mjs, tour.mjs
build/              icon-1024.png, icon.svg, Orbit.svg, icons/ (16..512px)
licenses/           lobe-icons.txt, phosphor-icons.txt
```

## Key Flows

- **Room turn:** `room/context.ts` builds cache-friendly prompts → `agents/` runs CLI or HTTP/auth provider (`kimi`, `codex`, API keys) → `room/proof.ts` verifies claims against commands exiting `0` after the last edit → `store.ts` persists events & usage.
- **Gateway (`:6969`):** External clients (e.g. JanitorAI) hit `/v1/chat/completions` locally or via `access.ts` (Tailscale Funnel / Cloudflare Tunnel).
- **Internal tool server (`hands.ts`):** Binds an ephemeral loopback port (`hands.start()`) strictly for in-app agent/Creator Hub Worker turns (`60` tools: `36` core/script/loregate + `24` bio). No persistent grant and no external MCP bridge.
- **Orbit / Creator Hub / LoreGate:**
  - Discover (10-page Trending sort by messages + tag filtering), Chats (right rail + live JanitorAI folders), Library (right rail + local folders), Personas (right rail + modal + live group sync), Datacat Leaderboard (`datacat.ts`, cache-only rank lookup), Options (Switch Account modal).
  - Create / Edit Character includes Music Mania (`soundcloud.ts` + Spotify URL-to-SoundCloud converter), Strip Maker, and WebP Converter.
  - LoreGate provides **Home (Anime)** and **Wiki** only.

## Data

Desktop state lives locally under `~/.config/Sunless/data/` (macOS: `~/Library/Application Support/Sunless/data/`, Windows: `%APPDATA%\Sunless\data\`).
