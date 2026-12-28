# Sunless Architecture Guide

> **Last updated:** 2026-12-29 — reflects **Sunless** `0.1.7` (`app.sunless.desktop`) plus companion Cloudflare Workers (`covers/`, `relay/`).

## Table of Contents
1. [System Overview](#1-system-overview)
2. [High-Level Topology](#2-high-level-topology)
3. [Repository Anatomy](#3-repository-anatomy)
4. [Desktop Internals (`desktop/electron/`)](#4-desktop-internals-desktopelectron)
5. [Providers, Auth & Model Catalog](#5-providers-auth--model-catalog)
6. [OpenAI-Compatible Gateway (`:6969`) & Access Tunnels](#6-openai-compatible-gateway-6969--access-tunnels)
7. [Internal Tool Server (`electron/hands.ts`)](#7-internal-tool-server-electronhandsts)
8. [Orbit, Creator Hub, Bio Editor, Datacat & LoreGate](#8-orbit-creator-hub-bio-editor-datacat--loregate)
9. [Runtime Data & Storage Locations](#9-runtime-data--storage-locations)
10. [Build & Test Pipelines](#10-build--test-pipelines)

---

## 1. System Overview

Sunless is a local-first desktop app combining:
- **Multi-agent Rooms** (CLI agents + Kimi/Codex/API providers + shared memory + proof checks + rewind checkpoints + packs).
- **OpenAI-compatible proxy gateway** (`127.0.0.1:6969`, `sunless-gateway`) with optional **Tailscale Funnel** / **Cloudflare Tunnel** exposure (`electron/access.ts`).
- **Orbit & Creator Hub** for browsing, chatting with, creating, editing, importing/exporting, and scripting JanitorAI / SillyTavern V2 characters — including **Orbit Exclusive Covers**, **Datacat Archive**, **Blocks**, and **Media Library** (with async `{"queued": true}` upload polling).
- **Multiplayer Collab & Room chats** (`relay/` + `desktop/electron/collab/`) using client-side `AES-256-GCM` encryption over opaque WebSocket relays, live owner page jumps, and persistent chat history.
- **Orbit Exclusive Covers service** (`covers/`) — verified-creator custom cover Worker backed by Cloudflare KV (`COVERS_KV`), token rotation/revocation, JanitorAI ownership checks, and per-IP rate limiting.
- **Security & polish** — `DOMPurify` HTML sanitization for rendered bios/greetings, explicit `sandbox: true` on all Electron windows/views, optional **Living Koi Pond**, and a borderless `Sunless | Orbit | Creator` workspace slider.
- **Bio Editor** canvas studio for rich character bios and media assets (`bio-asset://`).
- **Datacat Leaderboard** (`electron/orbit/datacat.ts`) for creator rankings and rank lookup.
- **LoreGate** for anime streaming, subtitle/frame grounding, and Wiki & Canon Vault extraction/AI normalization. (LoreGate Music / Spotify / hidden YouTube player have been removed.)
- **Internal loopback tool server** (`electron/hands.ts`, ephemeral port) providing per-turn grants for in-app Room agents and Creator Hub Workers (60 tools). External MCP stdio bridge (`singularity-mcp.mjs`) has been removed.

---

## 2. High-Level Topology

```mermaid
flowchart LR
  subgraph Desktop["Sunless Desktop (Electron 45)"]
    UI["React 19 Renderer (desktop/src)"]
    IPC["IPC Bridge (preload.ts / 248 h() handlers)"]
    MAIN["Main Process (electron/main.ts)"]
    GW["OpenAIGateway (127.0.0.1:6969)"]
    ACCESS["AccessTunnel (Tailscale / Cloudflare)"]
    HANDS["Hands Tool Server (ephemeral loopback)"]
    ENG["Room Engine + Agents + Auth (Kimi / Codex)"]
    ORB["Orbit / Creator / Bio / Datacat / LoreGate"]
  end

  subgraph External["External Clients"]
    JAI["JanitorAI / OpenAI Clients"]
  end

  UI <--> IPC <--> MAIN
  MAIN --> ENG
  MAIN --> ORB
  MAIN --> GW
  MAIN --> ACCESS
  MAIN --> HANDS
  ACCESS --> GW
  JAI --> ACCESS
```

---

## 3. Repository Anatomy

Verified counts inside `Sunless/` as of `v0.1.7` (2026-12-29):

| Path | Contents |
| :--- | :--- |
| `desktop/electron/` | **51** `.ts` files (core, rooms, agents, auth, collab, orbit, loregate) |
| `desktop/shared/` | **17** `.ts` modules |
| `desktop/src/` | **100** `.ts`/`.tsx` files + **6** `.css` files (`look-neyra.css`, `mobile.css`, `orbit.css`, `pages.css`, `styles.css`, `ui/a2ui/a2ui.css`) |
| `desktop/scripts/` | **5** scripts (`build.mjs`, `dev.mjs`, `live.mjs`, `test-policy.mjs`, `test.mjs`) + bundled `cloudflared` fetch step |
| `desktop/test/` | **8** files (`engine.ts`, `fake-agent.mjs`, `live.ts`, `pages.mjs`, `perf.mjs`, `showcase.mjs`, `tour.mjs`, `unit.ts`) |
| `desktop/docs/` | **6** guides (`README.md`, `getting-started.md`, `features.md`, `architecture.md`, `development.md`, `packs.md`) |
| `covers/` | Cloudflare Worker (`sunless-covers`) serving verified-creator Orbit Exclusive Covers via KV |
| `relay/` | Cloudflare Worker (`sunless-relay`) forwarding opaque `AES-256-GCM` multiplayer collab & watch-party packets |
| Root docs | `README.md`, `CHANGELOG.md`, `ARCHITECTURE.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `devlog.json`, `LICENSE` |

---

## 4. Desktop Internals (`desktop/electron/`)

- **Core & Lifecycle (`electron/*.ts`)**
  - `main.ts` — `app.setName('Sunless')`, window lifecycle, `AUTH_PARTITION = 'persist:sunless-auth'`, `bio-asset://` privileged scheme, **248** `h(...)` IPC handlers, `buildCreatorWorkerTools` factory, `before-quit` (`orbitStore.flushAllSync()`).
  - `preload.ts` — `contextBridge.exposeInMainWorld('hs', ...)` with strict event allowlist.
  - `store.ts` — rooms (JSONL), settings, usage ledger, encrypted keys.
  - `cookies.ts` — multi-account credential stacking vault (`cookies.json`).
  - `access.ts`, `browser.ts`, `export.ts`, `gateway.ts`, `hands.ts`, `imageUtil.ts`, `macfeed.ts`, `macupdate.ts`, `packs.ts`, `policy.ts`, `report.ts`, `shell.ts`, `snap.ts`, `system.ts`, `tools.ts`, `updates.ts`, `webpConvert.ts`.
- **Room Engine (`electron/room/`)**
  - `engine.ts` — turn orchestration, lead/crewmate delegation, side-by-side comparison, failover, checkpoints.
  - `context.ts` — cache-friendly prompt ordering, briefings, creator-hub mode prompt.
  - `kit.ts` — inter-agent tools (`ask_crewmate`, `bring_in`, `remember`).
  - `proof.ts` — verifies claims against commands exiting `0` after the last edit.
  - `project.ts` — managed memory markers.
  - `worktools.ts` — workspace file/search/command/image tools.
- **Agent Runners (`electron/agents/`)**
  - `index.ts`, `http.ts`, `parse.ts`, `promptTools.ts` (CLI + HTTP/SSE + XML `<tool_call>` fallback).

---

## 5. Providers, Auth & Model Catalog

Defined across `desktop/shared/models.ts`, `desktop/shared/cookies.ts`, and `desktop/electron/auth/`:

- **`COOKIE_PROVIDERS`:** `['kimi', 'codex']`
- **`MODEL_PROVIDERS`:** `kimi` and `codex`
- **`electron/auth/`:** `codex.ts`, `kimi.ts`, `stream.ts`
- **Kimi (`auth/kimi.ts`):** Live models fetched dynamically from `ConfigService/GetAvailableModels` (no static `MODEL_CATALOG` entries). Uses `https://www.kimi.ai/` Google sign-in and Connect-RPC (`ChatService/Chat`).
- **Codex / ChatGPT (`auth/codex.ts`):** OAuth pool; `MODEL_CATALOG` carries **16** fallback entries (`5` `gpt-6-luna-*`, `6` `gpt-5.6-terra-*`, `5` `gpt-5.6-luna-*`).
- **Connections:** Custom OpenAI-compatible endpoints and API keys.

---

## 6. OpenAI-Compatible Gateway (`:6969`) & Access Tunnels

- **`desktop/electron/gateway.ts`** binds strictly to `127.0.0.1:6969` (`DEFAULT_GATEWAY_PORT = 6969`):
  - `GET /`, `GET /health`, `GET /v1` — `{ status: 'ok', service: 'sunless-gateway', port }`
  - `GET /v1/models`, `GET /models` — live connected model list
  - `POST /v1/chat/completions`, `POST /chat/completions` — streaming & non-streaming completions with routing, failover, and JanitorAI proxy intercept logging (`onProxyIntercept`).
- **`desktop/electron/access.ts`** manages **Tailscale Funnel** and **Cloudflare Tunnel** (`cloudflared`) binaries and public HTTPS URLs (default target port `6969`).

---

## 7. Internal Tool Server (`electron/hands.ts`)

- **`desktop/electron/hands.ts`** runs an internal loopback HTTP server on an ephemeral port (`hands.start()`) strictly for in-app agent turns:
  - Per-turn ephemeral grants (`grant()`) that are revoked when the turn ends.
  - Rejects non-loopback `Origin` headers (`403`).
  - No persistent grant, no `mcp.json`, and no external `singularity-mcp.mjs` bridge in Sunless.
- **60 total Creator Hub Worker tools** (`buildCreatorWorkerTools` in `electron/main.ts`):
  - **36** in `electron/orbit/workerTools.ts`: `14` `creator_*`, `14` `script_*`, `8` `loregate_*`.
  - **24** in `electron/orbit/bioWorkerTools.ts`: `bio_list_projects` through `bio_export_and_apply`.

---

## 8. Orbit, Creator Hub, Bio Editor, Datacat & LoreGate

- **Backend (`desktop/electron/orbit/`):**
  - `client.ts` — JanitorAI API client (characters, media uploads, chats/folders, persona groups, reviews, scripts).
  - `store.ts` — local JSON storage under `data/orbit/` (14 files listed below).
  - `datacat.ts` — Datacat creator leaderboard rankings, gender-majority filtering, cached rank chunks (`persist:datacat-guest` window).
  - `png.ts` — SillyTavern V2 PNG `chara` `tEXt` chunk reader/writer (single + bulk export).
  - `scriptRunner.ts` — local sandbox for testing Advanced JS scripts and lorebook entries.
  - `soundcloud.ts` — Create Character **Music Mania** SoundCloud search/stream resolution + Spotify URL-to-SoundCloud converter (kept intact; unrelated to the removed LoreGate Music tab).
  - `loregate.ts` — AniList discover/detail, AniZip episode metadata, HiAnime/HStream search/stream/subtitles, Reanime comments.
  - `loregateWiki.ts` & `loregateAi.ts` — Wiki & Canon Vault extraction and AI normalization.
  - `workerTools.ts` (`36` tools) & `bioWorkerTools.ts` (`24` tools).
- **Media utilities:** `webpConvert.ts` (`ffmpeg` animated WebP converter targeting `<10 MB`) and `src/views/orbit/stripMaker.ts`.
- **Frontend (`desktop/src/`):**
  - Top-level `View` union (`App.tsx`): `room`, `new`, `settings`, `orbit`, `creator`, `browser`, `models`, `cookies`, `access`, `waiting`.
  - `src/views/orbit/`: `OrbitBioEditorView.tsx` (+ `bio/` engine: `BioCanvasEngine.ts`, `BioColorPicker.tsx`, `BioIcons.tsx`, `bioFonts.ts`, `bioLayoutEngine.ts`, `bioTemplates.ts`, `svgImporter.ts`), `OrbitBotDetail.tsx`, `OrbitCardTile.tsx`, `OrbitChatView.tsx`, `OrbitChatsList.tsx`, `OrbitCreateCharacterView.tsx`, `OrbitCreatorView.tsx`, `OrbitLeaderboardView.tsx`, `OrbitLibraryView.tsx`, `OrbitMusicManiaModal.tsx`, `OrbitOptionsView.tsx`, `OrbitPagination.tsx`, `OrbitPersonasView.tsx`, `OrbitStripMakerModal.tsx`, `OrbitWebpConverterModal.tsx`, `OrbitAscii.tsx` (`OrbitFlock`, `JellyfishFlock`).
  - `src/views/`: `OrbitLoregateView.tsx` (`Home` / `Wiki` / watch mode — no `Music` tab), `OrbitLoregateWorkspace.tsx`, `OrbitLoregateWiki.tsx`, `OrbitScriptsView.tsx`, `OrbitScriptEditorView.tsx`, `OrbitScriptTestPanel.tsx`, `CreatorWorkersSidebar.tsx`.

**Removed modules:** `scripts/singularity-mcp.mjs` (external MCP bridge), `electron/orbit/spotify.ts`, `src/views/OrbitLoregateMusic.tsx`, `src/lib/koi/dragonflies.ts` (`DragonflyFlock`), `template-standards/`, `templateAi.ts`, `remote.ts`, `auth/aistudio*.ts`, `auth/antigravity.ts`, `phone/`.

---

## 9. Runtime Data & Storage Locations

| Data | Location |
| :--- | :--- |
| Desktop data dir (`app.setName('Sunless')`) | `~/.config/Sunless/data/` on Linux (`%APPDATA%\Sunless\data` on Win, `~/Library/Application Support/Sunless/data` on macOS) |
| Core files | `settings.json`, `rooms.json`, `rooms/`, `keys.json`, `cookies.json`, `access.json`, `reports.jsonl` |
| Orbit JSON files (`data/orbit/`) | `bio_projects.json`, `cards.json`, `character_draft.json`, `creators.json`, `edit_character_session.json`, `following.json`, `intercepts.json`, `library_folders.json`, `my_characters.json`, `personas.json`, `private_cards.json`, `saved.json`, `scripts.json`, `sessions.json` |
| Local diagnostics | `reports.jsonl` (never uploaded) |

---

## 10. Build & Test Pipelines

- **Build (`scripts/build.mjs`):** `esbuild` bundles `electron/main.ts` → `out/main.cjs` and `electron/preload.ts` → `out/preload.cjs`; `vite build` outputs `out/renderer/`.
- **Typecheck:** `cd desktop && npm run typecheck` (`tsc --noEmit && tsc --noEmit -p electron`).
- **Tests (`scripts/test.mjs`):** runs `scripts/test-policy.mjs` (`104/104` policy checks) plus bundled `test/unit.ts` (`83/83` unit tests) via Node's test runner.
