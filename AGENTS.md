# AI Agent Instructions for Sunless Workspace

## Repository Identity & Current Architecture
- **Sunless (`sunless` `0.1.0`, `app.sunless.desktop`)** — desktop-only Electron fork/variant inside `Singularity/Sunless/`.
- **Work strictly inside `Sunless/desktop/`** unless explicitly asked to edit root docs (`README.md`, `ARCHITECTURE.md`, `AGENTS.md`). **Do not touch `Singularity/desktop/`.**
- Active architecture:
  1. **`desktop/`** — Electron 45 + React 19 + TypeScript 7 + Vite 8 + esbuild (`46` electron `.ts` + `1` `.py`, `16` shared `.ts`, `85` src `.ts/.tsx`, `6` `.css`, `250` IPC handlers).
  2. **OpenAI-compatible gateway (`127.0.0.1:6969`, `sunless-gateway`)** + Tailscale Funnel / Cloudflare Tunnel (`electron/access.ts`).
  3. **Cookie/OAuth providers (`COOKIE_PROVIDERS = ['kimi', 'codex']`)** — Kimi fetches live models; Codex has `16` fallback entries in `shared/models.ts`.
  4. **Orbit, Creator Hub, Bio Editor, Datacat Leaderboard & LoreGate (Home/Anime + Wiki)** — LoreGate Music / Spotify / hidden YouTube player have been **removed**. Create Character's **Music Mania** (SoundCloud + Spotify URL-to-SoundCloud converter) stays.
  5. **Internal loopback tool server (`electron/hands.ts`, ephemeral port)** serving per-turn grants for in-app Room agents & Creator Hub Workers (**60** tools: `36` in `workerTools.ts` + `24` in `bioWorkerTools.ts`). External MCP bridge (`singularity-mcp.mjs` / `mcp.json`) has been removed.
- Removed / absent in Sunless: `singularity-mcp.mjs` / `mcp.json`, `phone/`, `templates/`, `BOT-MAKER.md`, `template-standards/`, `templateAi.ts`, `spotify.ts`, `OrbitLoregateMusic.tsx`, `dragonflies.ts`, `remote.ts`, `auth/aistudio*.ts`, `auth/antigravity.ts`, Flows, Savings, Pool.

Consult [ARCHITECTURE.md](file:///home/insomniac/Desktop/ActualShit/Singularity/Sunless/ARCHITECTURE.md) for the full system blueprint.

---

## Essential Project Rules
1. **NO `git push`**: Never push code, tags, or tokens unless explicitly instructed.
2. **NO unrequested browser/Chrome automation**: Do not launch Chrome or browser subagents unless explicitly asked.
3. **Stay inside `Sunless/desktop/`**: Never edit `Singularity/desktop/`.
4. **SINGLE SHARED TOOL FACTORY**: Keep in-app Creator Hub Workers and the loopback MCP endpoint wired through `buildCreatorWorkerTools` in `desktop/electron/main.ts` so they never drift.
5. **UI conventions**: Blend into Sunless's flat dark surface (`var(--sheet)` for opaque popups, hairline borders, shimmer skeletons, right-side rails matching Scripts & Lorebooks / Chats / Library / Personas). Reuse `OrbitPersonaCardTile`, `ChoiceSelect`, and `.orbit-chats-shell` instead of duplicating styles.
6. **SECRETS STAY OUT OF GIT & LOGS**: Never commit, print, or log cookies, API keys, OAuth tokens, or credentials from `.git/config`.
7. **Always verify before claiming done**: Run `npm run typecheck && npm run build`, verify CSS brace balance across `src/*.css`, and state explicitly whether the change needs a **full restart** (`electron/`/`preload`/`shared/`) or **reload only** (renderer/CSS).

---

## Common Commands

```bash
cd desktop
npm run dev         # Vite + Electron hot reload
npm run web         # Vite renderer only (:4420)
npm run typecheck   # tsc --noEmit && tsc --noEmit -p electron
npm run build       # esbuild main.cjs + preload.cjs, then vite build -> out/
npm run test        # Policy + unit + engine tests (node scripts/test.mjs)
npm run dist:linux  # Package Linux AppImage & .deb into desktop/release/
npm run dist:win    # Package Windows NSIS installer into desktop/release/
```

---

## Key Runtime Data Locations (Outside Repo)
- **Desktop data:** `~/.config/Sunless/data/` (`app.setName('Sunless')`): `cookies.json`, `keys.json`, `settings.json`, `rooms.json`, `rooms/`, `access.json`, `reports.jsonl`, `orbit/`.
- **Orbit JSON files (`data/orbit/`):** `bio_projects.json`, `cards.json`, `character_draft.json`, `creators.json`, `edit_character_session.json`, `following.json`, `intercepts.json`, `library_folders.json`, `my_characters.json`, `personas.json`, `private_cards.json`, `saved.json`, `scripts.json`, `sessions.json`.

## Active Gotchas
- **Kimi sign-in & Connect-RPC (`electron/auth/kimi.ts`, `electron/main.ts`):** Use `https://www.kimi.ai/` (Google sign-in, not `kimi.com` phone gate) on `persist:sunless-auth`, and clear only Kimi origins/cookies — never wipe the partition globally. `ChatService/Chat` rejects `options.system_prompt`, uses camelCase protojson, and fetches live models from `ConfigService/GetAvailableModels`.
- **Datacat rate limits (`electron/orbit/datacat.ts`):** Leaderboard rank lookup is cache-only (`rankChunkCache`) to avoid HTTP `429` bursts.
- **Mobile CSS (`src/mobile.css`):** Keep Android rules strictly scoped to `html[data-platform="android"]` so PC layout is never affected.
- **Desktop `npm run test`:** `scripts/test-policy.mjs` passes (`104/104`); `test/unit.ts` and `test/engine.ts` have stale assertions/timeouts from removed providers.
- **Parked features (outside active build):** Inkworks/Tensor is in `Sunless/_saved_inkworks/`; unreferenced scratch files and `electron/stealth/` are in `Sunless/_archive/`.
