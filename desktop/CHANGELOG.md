# Changelog

All notable changes to **Sunless Desktop** (`app.sunless.desktop`).

## [0.1.0] - Unreleased

### Added
- **Multi-agent Rooms** for Claude Code, Codex, Gemini CLI, Grok Build, local models (Ollama, LM Studio, `llama-server`), and connected providers (`kimi`, `codex`, custom OpenAI-compatible API keys).
- **OpenAI-compatible Access Gateway (`127.0.0.1:6969`)** with optional Tailscale Funnel and Cloudflare Tunnel management.
- **Orbit (JanitorAI Hub):** Discover (10-page global Trending sort by messages), Chats (right rail + live folders), Library (right rail + local per-account folders), Personas (right rail + group sync + modal picker), Creator profiles, and Options (Switch Account modal).
- **Creator Hub:** My Characters (bulk SillyTavern V2 PNG export), Create / Edit Character (Music Mania, Strip Maker, `ffmpeg` WebP Converter), Scripts & Lorebooks (sandboxed runner), Bio Editor canvas studio, and Datacat Leaderboard (cache-only rank lookup, clickable column sort headers).
- **LoreGate:** Anime streaming and Wiki & Canon Vault extraction/AI normalization.
- **Internal loopback tool server (`electron/hands.ts`)** serving 60 Creator Hub Worker tools (`36` core/script/loregate + `24` bio) on an ephemeral port with per-turn grants.
- **Documentation hub** under `docs/` (`README.md`, `getting-started.md`, `features.md`, `architecture.md`, `development.md`, `packs.md`).
