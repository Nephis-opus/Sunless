# Getting Started

## 1. Launch Sunless

Run a packaged build (`AppImage`, `.deb`, Windows NSIS installer, or macOS `.dmg`) or launch from source:

```sh
cd Sunless/desktop
npm install
npm run start
```

> **macOS / Windows notice:** Builds are currently unsigned (`identity: null` on macOS). On macOS you may need to remove quarantine (`xattr -cr /Applications/Sunless.app`) or right-click → Open. On Windows SmartScreen, click **More info → Run anyway**.

## 2. Connect a Model Provider

Open **Settings / Accounts** inside Sunless:
- **Kimi:** Sign in with Google inside Sunless's isolated auth window (`kimi.ai`).
- **Codex:** Sign in via device auth or import local Codex auth.
- **Custom API keys / Local models:** Add OpenAI-compatible endpoints or point at Ollama / LM Studio / `llama-server`.

## 3. Set Up Orbit (JanitorAI)

Open **Orbit** from the sidebar and complete the two-step gate:
1. **JanitorAI Account:** Sign in via the isolated browser window (auto-refresh stays enabled), or use the **Import session from browser** toggle if using email/password.
2. **Access Tunnel (`:6969`):** Connect **Tailscale Funnel** or **Cloudflare Tunnel** so external clients (such as JanitorAI) can reach Sunless's local OpenAI-compatible gateway.

## 4. Local Data Locations

Sunless keeps all state strictly on your computer:

| OS | Data directory |
| --- | --- |
| Linux | `~/.config/Sunless/data/` |
| macOS | `~/Library/Application Support/Sunless/data/` |
| Windows | `%APPDATA%\Sunless\data\` |

Key files: `settings.json`, `rooms.json`, `rooms/`, `keys.json` (sealed with OS keychain via Electron `safeStorage`), `cookies.json`, `access.json`, `reports.jsonl`, and `orbit/`.

## 5. Troubleshooting

- **Gateway unreachable from JanitorAI:** Check **Access** status and confirm Tailscale Funnel or Cloudflare Tunnel is running and forwarding port `6969`.
- **Datacat Leaderboard rank shows `—`:** Rank lookups are cache-only to avoid Datacat HTTP `429` rate limits. Browse leaderboard pages for a tag/sort to index creators' ranks.
- **Animated WebP conversion:** Requires `ffmpeg` available on `PATH`.
