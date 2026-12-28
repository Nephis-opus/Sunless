# Changelog

All notable changes to **Sunless** (`app.sunless.desktop`).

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
