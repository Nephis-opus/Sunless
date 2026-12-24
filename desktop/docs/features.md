# Features

## Multi-Agent Rooms
- Run rooms with Claude Code, Codex, Gemini CLI, Grok Build, local models (Ollama, LM Studio, `llama-server`), and connected providers (`kimi`, `codex`, custom OpenAI-compatible API keys).
- Four command access modes (`Plan`, `Ask`, `Auto`, `Full access`) enforced by `electron/policy.ts`.
- Git checkpoint/rewind snapshots (`electron/snap.ts`) and proof-checked shell commands (`electron/shell.ts`).

## OpenAI-Compatible Access Gateway (`127.0.0.1:6969`)
- Exposes `/health`, `/v1/models`, and `/v1/chat/completions` on loopback.
- Optional public exposure via **Tailscale Funnel** or **Cloudflare Tunnel** managed directly in **Access**.

## Orbit (JanitorAI Hub)
- **Discover:** Character search, tag filters, Trending (10-page global sort by messages), and direct character URL/UUID jump.
- **Chats:** Live-synced JanitorAI conversations with right-side rail and live JanitorAI folders.
- **Following:** Feed from creators you follow.
- **Library:** Saved/favorited cards with right-side rail and local per-account folders.
- **Personas:** Right-side rail, group sync, and modal picker for new chats.
- **Options:** Account management and **Switch Account** modal.

## Creator Hub
- **My Characters:** Public/private character management plus bulk SillyTavern V2 PNG export.
- **Create / Edit Character:** Full editor with **Music Mania** (SoundCloud + Spotify URL-to-SoundCloud converter), **Strip Maker**, and **WebP Converter** (`ffmpeg` animated WebP targeting `<10 MB`).
- **Scripts & Lorebooks:** Sandboxed script/lorebook editor and runner (`electron/orbit/scriptRunner.ts`).
- **Leaderboard:** Datacat creator rankings (`Chats`, `Messages`, `Followers`, `Msg/Chat`), clickable column sort headers, tag filters, and cache-only search rank lookup.
- **Bio Editor:** GPU-smooth canvas studio for JanitorAI bios, banners, and series headers (`bio-asset://`).
- **LoreGate:** Canon workspace with **Anime** streaming (AniList + HiAnime/HStream + AniSkip + Reanime comments) and **Wiki** canon vault extraction/AI normalization.
- **Creator Hub Workers:** In-app sidebar agents backed by **60** internal loopback tools (`electron/hands.ts`: `36` core/script/loregate + `24` bio).
