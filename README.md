<div align="center">

<h1><img src="./.github/assets/readme/banner.webp" alt="Sunless: multi-agent rooms, Orbit and RP studio, Creator Hub, LoreGate and a local gateway in one desktop app" width="100%" /></h1>

**Free to use. No ads, no tracking, no Sunless server reading your chats.**

<p>
  <a href="https://github.com/Nephis-opus/Sunless/releases/download/v0.1.12/Sunless-Setup-0.1.12.exe"><img src="./.github/assets/readme/badge-windows.svg" alt="Download for Windows" height="40" /></a>
  <a href="https://github.com/Nephis-opus/Sunless/releases/download/v0.1.12/Sunless-0.1.12-mac-arm64.dmg"><img src="./.github/assets/readme/badge-macos.svg" alt="Download for macOS" height="40" /></a>
  <a href="#download"><img src="./.github/assets/readme/badge-linux.svg" alt="Download for Linux" height="40" /></a>
  <a href="https://github.com/Nephis-opus/Sunless/releases/latest"><img src="./.github/assets/readme/badge-news.svg" alt="What's new in the latest release" height="40" /></a>
</p>

**[Download](#download)** · **[What it does](#what-it-does)** · **[Get started](#get-started)** · **[Your data](#your-data)** · **[Problems?](#problems)** · **[Development](#development)**

</div>

---

Making characters, running proxies, reading bios, testing lorebooks, and roleplaying usually means ten browser tabs and three half-broken scripts. **Sunless puts all of it in one desktop window** — multi-agent rooms, a local OpenAI-compatible gateway, Orbit, Creator Hub, Bio Studio, and LoreGate.

## Download

| Your device | File |
|---|---|
| **Windows**<br /><sub>10 or 11, 64-bit installer</sub> | [Sunless-Setup-0.1.12.exe](https://github.com/Nephis-opus/Sunless/releases/download/v0.1.12/Sunless-Setup-0.1.12.exe) |
| **macOS**<br /><sub>Apple Silicon (M1 or newer)</sub> | [Sunless-0.1.12-mac-arm64.dmg](https://github.com/Nephis-opus/Sunless/releases/download/v0.1.12/Sunless-0.1.12-mac-arm64.dmg) |
| **Debian, Ubuntu, Mint**<br /><sub>64-bit `.deb` package</sub> | [Sunless-0.1.12-linux-amd64.deb](https://github.com/Nephis-opus/Sunless/releases/download/v0.1.12/Sunless-0.1.12-linux-amd64.deb) |
| **Other Linux** (Fedora, Arch…)<br /><sub>64-bit AppImage</sub> | [Sunless-0.1.12-linux-x86_64.AppImage](https://github.com/Nephis-opus/Sunless/releases/download/v0.1.12/Sunless-0.1.12-linux-x86_64.AppImage) |

<sub>Want release notes or older versions? Check [all releases](https://github.com/Nephis-opus/Sunless/releases).</sub>

---

## What it does

### Multi-agent rooms, right on your desktop

Run **Kimi**, **ChatGPT / Codex**, **Claude Code**, **Gemini CLI**, **Grok Build**, local models (Ollama, LM Studio, `llama-server`), and custom API endpoints in the same room. Agents share memory, run checks, compare replies side by side, and snapshot your folder before every turn so you can rewind anytime.

<img src="./.github/assets/readme/rooms.webp" alt="Sunless home workspace with the animated ASCII koi pond" width="100%" />

### One-click OpenAI-compatible gateway (`:6969`)

Stack multiple **Kimi** and **ChatGPT / Codex** accounts in Cookies, then expose them over `http://127.0.0.1:6969/v1` — or go live with **Tailscale Funnel** (permanent HTTPS URL) or **Cloudflare Tunnel** (instant URL) for JanitorAI, SillyTavern, or any OpenAI-compatible client.

<img src="./.github/assets/readme/access.webp" alt="Sunless Access gateway with the ASCII globe and tunnel setup guide" width="100%" />

### Orbit — JanitorAI Hub, Archive & RP Studio

A fast, full desktop home for browsing, organizing, and roleplaying without tab clutter.

- **Discover & My Chats Strip:** Browse with synced Trending, Popular, Latest, and tag filters — plus a collapsible horizontal **My Chats** strip right at the top (loads 8, auto-loads up to 16 on scroll).
- **Orbit Exclusive Covers:** Verified creators can upload custom static or animated WebP/PNG/JPEG/GIF covers (up to 6 MB) without touching JanitorAI. Flip any card on hover to compare with the original, or toggle globally in **Orbit → Settings**.
- **Datacat Archive Tab:** Search archived characters and creators (including former-name snapshot matching) and pull cards under isolated `datacat:` IDs — find pulled bots anytime under **Library → Downloaded**.
- **Library, Following & Personas:** Per-account library folders, synced JanitorAI chat folders, creator profiles with custom bio rendering, multi-account switching, persona group sync, **mid-chat persona switching**, **DOMPurify-sanitized** rich HTML bios, click-to-zoom avatars, and bulk **SillyTavern V2 PNG** export.
- **RP Studio:** Streaming chat, swipes, inline edits, boxless ASCII thinking trace with bottom fade and locked scroll height, auto memory summaries, custom backgrounds, and persistent **Generation & Sampling** sliders (`Context Window`, `Max Output`, `Temperature`, `Top P`, `Top K`, `Min P`, `Repetition / Frequency / Presence Penalty`). *(Experimental VN Stage / Dating Sim / RPG modes are included as a work-in-progress preview.)*
- **Custom OpenAI Proxy Presets:** Save multiple presets for **OpenRouter**, **DeepSeek**, **Ollama**, **LM Studio**, or any OpenAI-compatible host with encrypted keychain storage, live **`Fetch models`**, latency **`Test`**, and **`Duplicate`**.

### Creator Hub — Build, Script, Collab & Publish

Everything you need to build and ship JanitorAI bots from one workspace.

- **Create & Edit Character:** Live card preview, token counter, auto-saved drafts, official + custom tags, PNG import/export, and the compact avatar dock (**Strip Maker** & **WebP Converter** squircles + sliding **`Janitor | Orbit`** cover toggle).
- **Scripts & Lorebooks:** Create, edit, attach/detach, bulk-export (`Download all`), and test JavaScript scripts & lorebooks inside a sandboxed runner (`scriptRunner.ts`) before publishing.
- **Media & Utility Tools:** Built-in **WebP Converter** (MP4/video → animated WebP), **Strip Maker** (multi-image stacks & split squares), and **Music Mania** (SoundCloud + Spotify URL lookup).
- **Datacat Leaderboard:** Browse top creator rankings, stats, and filters right inside the hub.
- **60 Built-in Worker Tools:** AI writing & design helpers wired directly into Creator Hub (`36` creator + `24` bio).
- **E2EE Multiplayer Co-writing & Room Chats:** End-to-end encrypted (`AES-256-GCM`) rooms with live per-field sync, automatic *"Before sharing"* safety snapshots with 1-click **Revert**, publish/update notifications, a floating draggable **Room chats** window (PFPs, replies, emoji reactions, `:shortcode:` autocomplete, typing indicators, pinned threads), clickable HTTPS `/join/<CODE>` links, live peer activity jumps, and **Discord Rich Presence** with DM **`+`** invites.

### Design JanitorAI bios on a real canvas

**Bio Studio** gives you layers, fonts, borders, shadows, accordions, live HTML compilation (zero `position: absolute`, JanitorAI-safe output), `.bio.json` export/import, and **24 built-in Bio Worker tools**. Start from ready-made templates or drag in your own SVG and images.

<img src="./.github/assets/readme/bio-studio.webp" alt="Bio Studio visual canvas editor and template picker" width="100%" />

### Stream anime and pull canon inside LoreGate

Browse airing and trending shows with **AniList**, **HiAnime**, **AniSkip**, and **Reanime** comments — or invite friends to a synced **Watch Party**. Switch to **Wiki** to build canon vaults that your Creator Hub Workers can search and reference while writing characters.

<img src="./.github/assets/readme/loregate.webp" alt="LoreGate anime discovery hub showing airing and trending shows" width="100%" />

### Guided tour that walks the real app

Never set up a proxy app before? On first launch, an interactive 10-step tour moves through **Cookies → Access → Orbit / RP**, highlighting each button with animated sketch arrows. Replay it anytime from **Settings → Take tour**.

<img src="./.github/assets/readme/tour.webp" alt="Sunless welcome screen and interactive quick tour" width="100%" />

### Unboxed editorial settings

No cluttered card boxes. Manage your profile, theme, unified room crew & lead agent selector, checkpoints, auto-updates, Discord status toggle, and local data folder in one clean reading view.

<img src="./.github/assets/readme/settings.webp" alt="Sunless unboxed editorial Settings view" width="100%" />

<sub>Screenshots were captured from the real Sunless desktop app in a clean, isolated profile.</sub>

---

## Get started

1. **Install it.**
   - **Windows:** run `Sunless-Setup-0.1.12.exe`.
   - **macOS (Apple Silicon):** open `Sunless-0.1.12-mac-arm64.dmg` and drag **Sunless** to Applications.
   - **Debian, Ubuntu, Mint:** `sudo apt install ./Sunless-0.1.12-linux-amd64.deb`
   - **Other Linux:** `chmod +x Sunless-0.1.12-linux-x86_64.AppImage`, then launch it.
2. **Follow the 60-second tour** (or open **Cookies** directly) to sign in to Kimi or ChatGPT / Codex — or add a custom OpenAI-compatible proxy inside RP Studio.
3. **Turn on Access** if you want a live HTTPS URL for JanitorAI, or open **Orbit** to sign in with your JanitorAI account and jump straight in.

## Your data

- **Everything stays on your device.** Sunless has no user accounts and no central backend storing your chats or characters.
- **Credentials stay encrypted.** Cookies, OAuth tokens, and custom proxy API keys are sealed in your OS keychain (`safeStorage` on desktop).
- **End-to-end encrypted sharing.** Multiplayer co-writing and watch parties route opaque `AES-256-GCM` packets through the relay — the relay never sees your keys or plaintext.
- **No captcha bypassing.** Whenever JanitorAI asks for verification, you complete it directly.
- **Discord Rich Presence** is on by default so friends can see what you're editing or watching and invite/join through Discord's DM **`+`** menu.

Local data lives at `~/.config/Sunless/data/` on Linux, `%APPDATA%\Sunless\data\` on Windows, and `~/Library/Application Support/Sunless/data/` on macOS.

## Updates

Sunless checks [GitHub Releases](https://github.com/Nephis-opus/Sunless/releases) automatically and downloads updates in the background when **Auto-updates** is enabled in **Settings** (installed on restart).

## Problems?

<details>
<summary><b>Windows says "Windows protected your PC"</b></summary>

Builds are not signed with a paid EV certificate. Click **More info → Run anyway** once to launch.
</details>

<details>
<summary><b>macOS says the app is damaged or from an unidentified developer</b></summary>

Right-click **Sunless** in Applications and choose **Open**, or run:
```bash
xattr -cr /Applications/Sunless.app
```
</details>

<details>
<summary><b>Discord DM <code>+</code> invite shows "Game has ended"</b></summary>

Both users need Sunless open with **Discord live** connected so Discord can deliver `ACTIVITY_JOIN` to their app. If your friend's Sunless is closed, click **Copy** in the Sunless **Share** popover and paste the HTTPS `/join/` link in chat instead.
</details>

<details>
<summary><b>Linux AppImage won't launch</b></summary>

Make sure it's executable (`chmod +x Sunless-*.AppImage`). On newer Ubuntu/Debian systems without FUSE 2, install `libfuse2` (or use the `.deb` package instead).
</details>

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
npm run dist:linux  # Package Linux AppImage & .deb into desktop/release/
npm run dist:win    # Package Windows NSIS installer into desktop/release/
npm run dist:mac    # Package macOS arm64 .dmg into desktop/release/
```

## Repository Layout

```text
Sunless/
├── .github/                # CI/release workflows, issue/PR templates, and brand/README assets
├── desktop/                # Electron 45 + React 19 + TypeScript 7 + Vite 8 app
│   ├── electron/           # main.ts, gateway.ts (:6969), hands.ts, access.ts, auth/, agents/, orbit/, collab/, room/
│   ├── shared/             # Cross-process types, models, cookies, routing, collab, Orbit helpers
│   ├── src/                # React 19 renderer, Orbit, RP Studio, Creator Hub, Bio Studio, Scripts, LoreGate
│   ├── scripts/            # build.mjs, dev.mjs, live.mjs, test-policy.mjs, test.mjs
│   └── test/               # unit.ts, engine.ts, live.ts, tour.mjs
├── covers/                 # Cloudflare Worker + KV hosting Orbit Exclusive Covers (verified creators)
├── relay/                  # Zero-knowledge Cloudflare Worker WebSocket relay & /join/<code> redirect
├── AGENTS.md               # Workspace rules, doctrines, commands, and active gotchas
├── ARCHITECTURE.md         # Full Sunless Desktop architecture blueprint
└── LICENSE                 # Source-available license (All Rights Reserved)
```

## Disclaimer

Sunless is an **unofficial, independent third-party client** and is **not affiliated with, endorsed by, or sponsored by JanitorAI, Datacat, AniList, or any external streaming/media source**. Third-party sites and APIs (including JanitorAI, Datacat, and `hianime.fm`) are operated externally and may change or become unavailable independently of Sunless.

## License

Copyright © 2026 InsomniacZero (Nephis-opus). All rights reserved. See [`LICENSE`](LICENSE) — publicly viewable for transparency, security review, personal use, and PRs. Redistribution, unofficial forks, and modified builds are not permitted without written permission.

## Documentation Index

- [CHANGELOG.md](./CHANGELOG.md) — release notes from `v0.1.0` through `v0.1.12`
- [ARCHITECTURE.md](./ARCHITECTURE.md) — full architecture, ports, IPC, Workers, data paths, and active modules
- [AGENTS.md](./AGENTS.md) — agent instructions, workflow rules, commands, and gotchas
- [CONTRIBUTING.md](./CONTRIBUTING.md) & [SECURITY.md](./SECURITY.md) — contribution & security policies
- [desktop/docs/README.md](./desktop/docs/README.md) — desktop guides (getting started, features, development, packs)
