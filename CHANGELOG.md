# Changelog

All notable changes to **Sunless** (`app.sunless.desktop`).

## [0.1.13] - 2027-01-03

### Added
- **Lounge tab (Anime, Manga, Light Novels, Comics)**: moved Anime out of Creator Hub into a new 4th top-level **Lounge** tab (Wiki stays in Creator Hub) and added:
  - **Manga** (`WeebCentral` + `MangaKatana`, opt-in `18+` with `Manhwa18` + `Toonily`, Normal/Uncensored toggle, unboxed reader, custom searchable dropdowns, trackpad pinch-zoom / pan / horizontal swipe flip).
  - **Light Novels** (`NovelBuddy` + `NovelFull` + `NovGo`, sequential chapter ordering, safe editorial reader with `Aa` typography popover and reading progress).
  - **Comics** (`GetComics` feeds & search with crisp covers, `Download & Read` streaming with progress/cancel, auto-extract for `.cbz`/`.zip` via `unzipper` and `.cbr`/`.rar` via system `7z`/`7zz`/`unrar`, plus local `Open file` / `Folder` reader).
- **Orbit Script v2 UI & chat upgrades**: interactive script headers/stats/choices widgets, **Resend** button on user messages, editable **Standard / Ultimate** prompts, Markdown rendering on sent messages, `2M` context preset, and one-time **What’s new in 0.1.13** popup.
- **Access Proxy URL & custom API key**: renamed Endpoint to **Proxy URL** and added an optional inline **API Key** input (show/hide, generate, copy, clear).
- **Accessibility & Creator Hub**: `Alt+1–4` tab switching toggle, movable/hideable home prompt bar (`Top / Center / Bottom / Hidden`), real Janitor creator badges, and Media Library delete.

### Fixed
- **Chat reliability & cleanup**: regen swipe deduplication, persona sync fixes, Share deep-link handling, clean app exit cleanup, and koi feed math fixes.

## [0.1.12] - 2027-01-01

### Fixed
- **Custom proxy fallback routing in Orbit chats**: stopped turning empty `session.settings.model` into literal `'default'`, auto-routes unset chats to the first enabled custom proxy preset when neither Kimi nor Codex is connected, reports `'No model provider connected...'` instead of falsely blaming Kimi cookies when no provider is configured, and falls back to `models[0]?.id` on Send and Regenerate.

## [0.1.11] - 2027-01-01

### Added
- **Downloaded bots in Library**: added a `Downloaded` view in the Library right rail (`All saved | Downloaded | Unfoldered`) showing locally pulled Datacat archive cards even without bookmarking or starting a chat. Reuses `OrbitLibraryView` with accurate saved states and search.
- **Mid-chat persona switcher**: added a compact persona picker next to the model selector in the Orbit composer bar (`OrbitPersonaPicker`), persisting `personaId` / `personaName` / `personaAvatar` onto the active session immediately.
- **Click-to-zoom avatars in chat**: clicking any message avatar (bot, persona, or live streaming turn) opens the full-size lightbox (`Esc` or click to close).
- **External Kimi web search toggle**: added a persisted `Kimi web search` toggle on the Access page (off by default) that automatically enables `-search` on external `/v1/chat/completions` Kimi requests (also honors per-request `web_search` / `enable_search` booleans and manual `-search` model suffixes).
- **Interactive Access globe**: drag horizontally or vertically to spin and tilt the Access ASCII globe with throw momentum.

### Fixed
- **Duplicate opening message on new chats**: `hydrateSessionUpstream()` no longer appends an un-uploaded local placeholder greeting (`idx === 0`, assistant, `!syncPending`) when upstream already returns the real opening message, and `createChatUpstream()` replaces `*<botName> greets you.*` immediately when `POST /chats` includes the real greeting text.

## [0.1.10] - 2027-01-01

### Added
- **Download all Scripts & Lorebooks**: added `Download all` in the Scripts & Lorebooks left rail (matching `My Characters`), exporting lorebooks to `lorebooks/<name>.worldinfo.json` (SillyTavern World Info) and scripts to `scripts/<name>.json` with hydration, `120ms` pacing, collision-safe Windows filenames, account-switch guards, and live progress (`orbit:scripts:exportProgress`).

### Removed
- **LoreGate 18+ / HStream section**: removed the hero `Anime | 18+` toggle, `adultMode` state, HStream search/episode/stream handlers, unused `/loregate/mp4` proxy route, adult discover mode (`fetchLoregateDiscover` now always queries `isAdult: false`), and dead `.lg-hero-mode-switch` CSS rules.

## [0.1.9] - 2026-12-31

### Fixed
- **Orbit typing lag**: isolated Log mode (`OrbitComposerTextarea`) and VN Stage (`OrbitVnComposerInput`) typing state so keystrokes no longer re-render `OrbitChatView`, the message list, `OrbitRpgDrawer`, or `OrbitVnStage`. Memoized `OrbitRpProse` and `OrbitReasoningBlock`, stabilized `renderVnMessageProse`, and switched inline image checks in `parseOrbitRpInline` to sticky regexes without `text.slice(i)` allocations.
- **Koi ripple snap**: removed instant `f.heading` / `f.vx` / `f.vy` mutation in `scatterKoiFrom()` so ripples no longer whip a fish's articulated spine in one frame. Koi now bank smoothly toward `fleeAngle` with eased speed.
- **Living Koi Pond hunger decay**: tuned `GRACE_HOURS` (`12` → `1`), `DECAY_SPAN_HOURS` (`156` → `28`, ~3.1%/hr), and `DIGEST_HOURS` (`18` → `4`, 25%/hr) so hunger and bloat visibly move across normal sessions.

## [0.1.8] - 2026-12-31

### Added
- **Datacat Archive overhaul**: split Discover tabs into `Characters | Creators | Archived Characters | Archived Creators`, added archived creator search with former-name snapshot matching, creator archive tabs showing live vs archived bots with chat/message counts, `Most Chats` default sorting, and always-on degraded filtering.
- **Visual Novel Stage, Dating Sim & RPG Mode *(WIP)***: early local-only foundation with 60 vendored MIT anime backgrounds, 25 expression slots, local `isnet-anime` background cutout via `onnxruntime-web`, Bond/Warmth ladder, World Clock, d20 checks, and modular RPG state. Includes a one-time `0.1.8` launch notice flagging these modes as under heavy work while regular JanitorAI-synced Orbit chats remain unaffected.
- **Living Koi Pond updates**: overfeeding stages (`Stuffed` to `Critical`), belly-up death state, separate left-click ripple scatter / right-click feed / double-click splash controls, and optional bottom-right hunger pill in Settings (off by default).
- **Layout-matched Orbit skeletons & empty states**: Discover, Chats, Following, Library, and Personas loading skeletons now match real layouts, and Discover empty states use unboxed `AsciiWaves`.

### Fixed
- **Windows `EINVAL` crash**: sanitized `datacat:` session filenames on disk so starting archived character chats works on Windows.
- **Cloudflare & Tailscale tunnel reliability**: added single-flight startup (`starting` state), 5-minute Cloudflare `429` cooldown with automatic silent Tailscale failover, fixed Tailscale cold-start `NoState` handling and premature login calls, and replaced the oversized offline banner with a slim status strip.
- **Living Koi Pond z-order**: moved lily pads above koi so fish swim underneath them.
- **LoreGate Anime**: added multi-mirror fallback and retries, readable missing-dub/ffmpeg error messages, and idle resume after tab switch.
- **Sidebar Support button**: matched height and radius to neighboring icon buttons.

## [0.1.7] - 2026-12-29

### Added
- **Media Library (Creator Hub)** — JanitorAI folders, multi-file & drag-and-drop uploads with live in-grid upload/processing cards (handles async `{"queued": true}` responses cleanly), rename, move, delete, URL copy, and pagination.
- **Blocks (Orbit → Settings)** — manage blocked Creators, Characters, and Tags & Keywords directly with partial-safe `PATCH /profiles/mine` updates.
- **Workspace slider** — borderless `Sunless | Orbit | Creator` switcher with logos at the top of the sidebar, replacing redundant back/jump buttons.
- **Living Koi Pond** *(optional, off by default in Settings → Appearance)* — hunger & growth, persistent pond state, per-fish personalities, cursor curiosity, right-click food arcs, double-click splashes, lily pads & lotus blooms, rain ripples, and drifting petals.
- **Models page** — inline Copy ID button on every model card (connected or not) and tightened default-zoom spacing with no unnecessary scrollbar.

### Fixed & Security
- Fixed Kimi icon contrast on active white segmented tab pills.
- Added **DOMPurify** HTML sanitization for rendered bios and greeting previews (`OrbitBotDetail.tsx`, `OrbitCreateCharacterView.tsx`).
- Added explicit `sandbox: true` on the Datacat download popup window (`desktop/electron/orbit/datacat.ts`).
- Hardened `sunless-covers` (per-IP rate limits, token revocation, JanitorAI ownership check) and `sunless-relay` (per-IP rate limits).
- Fixed Tailscale `AccessTunnel` stability (longer probe timeouts, bounded auto-reconnect backoff, no false offline drops).

## [0.1.6] - 2026-12-28

### Added
- **Orbit Exclusive Covers** *(verified creators only)* — custom static or animated WebP/PNG/JPEG/GIF covers up to 6 MB without touching JanitorAI. Flip any card on hover or toggle globally in Orbit → Settings.
- Compact Create/Edit Character avatar dock: Strip Maker & WebP Converter squircles plus a sliding `Janitor | Orbit` toggle.
- **Datacat Archive** tab in Orbit Discover — search & pull archived bots under isolated `datacat:` IDs using Discover's real card grid and detail view.
- **My Chats** horizontal strip at the top of Discover (loads 8, auto-loads up to 16 on scroll).
- Room chats auto-open with live peer activity events and click-to-jump buttons.
- Bundled `cloudflared` directly in installers so users no longer get prompted to install it separately.

### Fixed
- Fixed Orbit Settings vertical scrolling and re-added the Discord status toggle (on by default).

## [0.1.5] - 2026-12-28

### Added
- Floating, draggable, 8-way resizable **Room chats** window accessible from the sidebar across every section.
- Real profile pictures, replies with curved spines, hover reaction bar, searchable emoji picker, reaction tooltips, `:shortcode:` autocomplete, jumbo emoji-only messages, typing indicators, pinned threads, and persistent local + E2EE relay history.
- Live owner page presence pill with one-click jump to follow the host.
- Redesigned Settings to match Orbit's unboxed editorial layout and fixed sidebar state when opening Settings.

## [0.1.4] - 2026-12-28

### Added
- Expanded RP Studio sampling & proxy sliders with persistent multi-preset saving.
- Redesigned thinking trace with ASCII framing, bottom gradient fade, and capped scroll height.
- General Orbit cleanup and README refresh with real screenshots.

## [0.1.3] - 2026-12-28

### Added
- Smoother shared editing sync with publish/update notifications so collaborators immediately see when a bot goes live.
- Restored and stabilized Discord Rich Presence sharing.
- Interactive animated walkthrough tour covering Rooms, Cookies, Access, Orbit, Creator Hub, and LoreGate.
- Matched top headers across Sunless, Orbit, and Discover for seamless switching.

## [0.1.2] - 2026-12-28

### Added
- Moved Sunless to a single public repository with automated GitHub Actions builds.
- One installer per platform: Linux AppImage & `.deb`, macOS `arm64` `.dmg`, and Windows `x64` `.exe`.
- Live E2EE multiplayer collaboration relay, Bio Studio updates, HTML bio export/copy, and Orbit card fixes.

## [0.1.0] - 2026-12-25

### Added
- Initial public-ready Sunless build: Kimi & Codex rooms, local OpenAI-compatible gateway (`127.0.0.1:6969`), Orbit (Discover, Chats, Following, Library, Personas), Creator Hub (My Characters, Scripts & Lorebooks, Bio Studio, LoreGate Anime & Wiki), auto-updates via GitHub Releases, and Settings Profile section.
