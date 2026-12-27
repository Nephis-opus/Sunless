# Sunless Relay

Zero-dependency Cloudflare Worker + Durable Object relay for Sunless co-writing.
It only routes opaque encrypted packets and queues recent edits for 30 days so friends can catch up later. It never sees invite codes, encryption keys, or character text.

## Deploy (takes ~2 minutes)

```bash
cd Sunless/relay
npx wrangler login
npx wrangler deploy
```

Wrangler will print a URL like:

```
https://sunless-relay.<your-subdomain>.workers.dev
```

Convert `https://` to `wss://` (for example `wss://sunless-relay.<your-subdomain>.workers.dev`) and paste it into **Sunless → Settings → Sharing & Discord → Relay address** (or set it as the built-in default in `Sunless/desktop/shared/collab.ts` before shipping).

## Endpoints

- `GET /health` — returns `{ "ok": true, "service": "sunless-relay" }`
- `GET /ws?room=<hex-room-id>` — WebSocket upgrade for a single encrypted room
