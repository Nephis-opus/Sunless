<p align="center">
  <img src="../.github/assets/icon.png" width="112" height="112" alt="Sunless">
</p>

<h1 align="center">Sunless</h1>

<p align="center">
  Desktop-only multi-agent AI workspace, OpenAI-compatible gateway, and JanitorAI / Orbit creator studio.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0-F2F0EA?style=flat-square&labelColor=121110" alt="Version 0.1.0">
  <img src="https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-F2F0EA?style=flat-square&labelColor=121110&label=runs%20on" alt="Runs on macOS, Windows and Linux">
  <img src="https://img.shields.io/badge/Electron-45-F2F0EA?style=flat-square&labelColor=121110&logo=electron&logoColor=F2F0EA" alt="Electron 45">
  <img src="https://img.shields.io/badge/license-all%20rights%20reserved-F2F0EA?style=flat-square&labelColor=121110" alt="All rights reserved">
</p>

## What it is

Sunless (`app.sunless.desktop`, `v0.1.0`) combines:
- **Multi-agent Rooms** for Claude Code, Codex, Gemini CLI, Grok Build, local models (Ollama, LM Studio, `llama-server`), and connected providers (`kimi`, `codex`, custom OpenAI-compatible API keys).
- **OpenAI-compatible Gateway (`127.0.0.1:6969`)** (`sunless-gateway`) with optional **Tailscale Funnel** / **Cloudflare Tunnel** exposure (`Access`).
- **Orbit & Creator Hub** for JanitorAI: Discover, Chats (right rail + live folders), Library (right rail + local folders), Personas (right rail + modal + live group sync), Creator profiles, Options (Switch Account modal), My Characters (bulk SillyTavern V2 PNG export), Create / Edit Character (Music Mania SoundCloud + Spotify-URL converter, Strip Maker, WebP Converter), Scripts & Lorebooks (sandboxed runner), Bio Editor (canvas studio), and Datacat Leaderboard.
- **LoreGate** for anime streaming (AniList + HiAnime/HStream + AniSkip + Reanime comments) and Wiki & Canon Vault extraction/AI normalization. (LoreGate Music / Spotify / hidden YouTube player have been removed.)
- **Internal loopback tool server (`electron/hands.ts`, ephemeral port)** serving **60** Creator Hub Worker tools (`36` core/script/loregate + `24` Bio Editor) to in-app Room/Creator agents (external MCP bridge removed).

## Access Modes

| Mode | Agents can | Commands run with `!` |
| --- | --- | --- |
| Plan | Read only | Reads run, Sunless refuses the rest |
| Ask | Read anything, edits wait for you | Anything that writes asks first |
| Auto | Edit and run inside the folder | Free inside the folder, outside asks |
| Full access | Anything on the computer, without asking | Free, except blocked destructive patterns |

Rules live in [`electron/policy.ts`](electron/policy.ts) and are tested by `scripts/test-policy.mjs`.

## Your data

Sunless keeps all state locally under:
- **Linux:** `~/.config/Sunless/data/`
- **macOS:** `~/Library/Application Support/Sunless/data/`
- **Windows:** `%APPDATA%\Sunless\data\`

Core files: `settings.json`, `rooms.json`, `rooms/`, `keys.json` (sealed via Electron `safeStorage`), `cookies.json`, `access.json`, `reports.jsonl` (local only, never uploaded), and `orbit/` (14 JSON state files).

## Development

```sh
cd Sunless/desktop
npm install
npm run dev         # Vite + Electron with hot reload
npm run web         # Vite renderer only (:4420)
npm run typecheck   # tsc --noEmit && tsc --noEmit -p electron
npm run build       # esbuild main.cjs + preload.cjs, then vite build -> out/
npm test            # policy + unit + engine tests (node scripts/test.mjs)
npm run tour        # Playwright app screenshots
npm run dist:linux  # AppImage & .deb into release/
npm run dist:win    # Windows NSIS installer into release/
npm run dist:mac    # macOS build into release/
```

See [docs/README.md](docs/README.md) for the full documentation index ([Getting Started](docs/getting-started.md), [Features](docs/features.md), [Architecture](docs/architecture.md), [Development](docs/development.md), [Packs](docs/packs.md)), plus [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

Copyright © 2026 InsomniacZero (Nephis-opus). All rights reserved. See [`../LICENSE`](../LICENSE) — source-available for transparency, personal use, and contributions; redistribution, unofficial forks, and derivative distributions are not permitted without written permission.

Agent marks come from [Lobe Icons](https://github.com/lobehub/lobe-icons) under MIT (`licenses/lobe-icons.txt`), terminal/server icons from [Phosphor](https://phosphoricons.com) under MIT (`licenses/phosphor-icons.txt`). Product names and logos belong to their owners.
