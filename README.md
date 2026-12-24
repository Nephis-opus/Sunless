# Sunless

Desktop-only multi-agent AI workspace, OpenAI-compatible proxy gateway, and JanitorAI / Orbit creator studio built with Electron 45, React 19, TypeScript 7, and Vite 8.

Active code lives in [`desktop/`](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/desktop). There is no Android app (`phone/`), legacy Python server, `templates/` folder, or `BOT-MAKER.md` in this repo.

---

## App & Ports

| Component | Path / Address | Details |
| :--- | :--- | :--- |
| **Desktop app** | `desktop/` | `sunless` `0.1.0` (`app.sunless.desktop`), Electron 45, React 19, TypeScript 7, Vite 8, esbuild, `hls.js` |
| **OpenAI-compatible gateway** | `127.0.0.1:6969` | `electron/gateway.ts` (`sunless-gateway`) — `/health`, `/v1/models`, `/v1/chat/completions` + Tailscale Funnel / Cloudflare Tunnel via `electron/access.ts` |
| **Internal tool server** | `127.0.0.1:<ephemeral>` | `electron/hands.ts` — per-turn ephemeral grants for in-app Room agents & Creator Hub Workers only (external MCP bridge removed) |

---

## Key Capabilities

- **Multi-Agent Rooms:** Run CLI agents (Claude Code, Codex, Gemini CLI, Grok Build), local models (Ollama, LM Studio, `llama-server`), and connected OAuth/cookie/API providers side by side with shared memory, proof checks, side-by-side comparison, checkpoints/rewind, and packs.
- **Cookie & OAuth Stacker (`COOKIE_PROVIDERS = ['kimi', 'codex']`):**
  - **Kimi** (`electron/auth/kimi.ts`): live models fetched from `ConfigService/GetAvailableModels`, Connect-RPC streaming via `kimi.ai`.
  - **Codex / ChatGPT** (`electron/auth/codex.ts`): OAuth pool with 16 fallback entries in `shared/models.ts` (`gpt-6-luna-*`, `gpt-5.6-terra-*`, `gpt-5.6-luna-*`).
  - **Connections:** custom OpenAI-compatible endpoints and API keys.
  - AI Studio, Antigravity, Gemini, Claude, DeepSeek, GLM, Qwen, and MiMo cookie/catalog providers have been removed from Sunless.
- **Orbit (JanitorAI Hub):** Discover (Trending synced to JanitorAI `/hampter/characters` params), Chats (right rail + live JanitorAI folders), Library (right rail + local per-account folders), Personas (right rail + modal + live JanitorAI persona group sync), Creator profiles, Options (Switch Account modal using `OrbitPersonaCardTile`), and shimmer skeletons.
- **Creator Hub:**
  - **My Characters** (including bulk SillyTavern V2 PNG export and non-destructive private-def store guard)
  - **Create / Edit Character** (with **Music Mania** SoundCloud + Spotify-URL-to-SoundCloud converter, **Strip Maker**, and **WebP Converter**)
  - **Scripts & Lorebooks** (right rail + live JS/lorebook sandbox `scriptRunner.ts`)
  - **Bio Editor** (canvas studio under `src/views/orbit/bio/` with 24 dedicated `bio_*` tools)
  - **Leaderboard** (`electron/orbit/datacat.ts` — Datacat creator rankings & rank lookup)
  - **LoreGate:** Anime streaming (AniList + HiAnime/HStream + AniSkip + Reanime comments) and **Wiki & Canon Vault** extraction/AI normalization. **LoreGate Music / Spotify / hidden YouTube player have been removed.**
- **Creator Hub Worker Tools:** **60** tools exposed internally via `buildCreatorWorkerTools` (`36` in `workerTools.ts` + `24` in `bioWorkerTools.ts`).

---

## Development

```bash
cd desktop
npm install
npm run dev         # Vite + Electron with hot reload
npm run web         # Renderer only via Vite on :4420
npm run typecheck   # tsc --noEmit && tsc --noEmit -p electron
npm run build       # esbuild main.cjs + preload.cjs, then vite build -> out/
npm run start       # Build and launch Electron
npm run test        # Policy + unit + engine tests (node scripts/test.mjs)
npm run live        # Live integration runner (node scripts/live.mjs)
npm run tour        # Playwright app screenshots (node test/tour.mjs)
npm run dist:linux  # Package Linux AppImage & .deb into desktop/release/
npm run dist:win    # Package Windows NSIS installer into desktop/release/
npm run dist:mac    # Package macOS build into desktop/release/
```

---

## Repository Layout

```text
Sunless/
├── .github/                # CI/release workflows, issue/PR templates, and brand assets
├── desktop/                # Electron 45 + React 19 app (45 electron .ts + 1 .py, 16 shared .ts, 85 src .ts/.tsx, 6 .css)
│   ├── electron/           # main.ts (248 IPC handlers), gateway.ts (:6969), hands.ts (ephemeral loopback), access.ts, auth/, agents/, orbit/, room/
│   ├── shared/             # Cross-process types, models (Kimi + Codex), cookies, prices, routing, Orbit types
│   ├── src/                # React 19 renderer, Orbit, Creator Hub, Bio Editor, Scripts, LoreGate (Home + Wiki)
│   ├── scripts/            # build.mjs, dev.mjs, live.mjs, test-policy.mjs, test.mjs
│   ├── docs/               # Public docs hub (getting-started, features, architecture, development, packs)
│   └── test/               # unit.ts, engine.ts, live.ts, fake-agent.mjs, pages.mjs, perf.mjs, showcase.mjs, tour.mjs
├── AGENTS.md               # Workspace rules, doctrines, commands, and active gotchas
├── ARCHITECTURE.md         # Full Sunless Desktop architecture blueprint
├── LICENSE                 # Source-available license (All Rights Reserved)
└── logo.svg                # Brand logo
```

---

## License

Copyright © 2026 InsomniacZero (Nephis-opus). All rights reserved. See [`LICENSE`](LICENSE) — publicly viewable for transparency, security review, personal use, and PRs. Redistribution, unofficial forks, and modified builds are not permitted without written permission.

---

## Documentation Index

- [ARCHITECTURE.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/ARCHITECTURE.md) — full architecture, ports, IPC, data paths, and active modules
- [AGENTS.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/AGENTS.md) — agent instructions, workflow rules, commands, and gotchas
- [desktop/README.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/desktop/README.md) — desktop app overview and quick start
- [desktop/docs/architecture.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/desktop/docs/architecture.md) — quick internals reference
- [desktop/docs/packs.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/desktop/docs/packs.md) — room pack JSON format
- [desktop/CONTRIBUTING.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/desktop/CONTRIBUTING.md) & [desktop/SECURITY.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/desktop/SECURITY.md) — contribution & security notes
