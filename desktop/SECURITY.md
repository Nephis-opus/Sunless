# Security

Sunless runs agents that can read files and run commands, plus local loopback services (gateway on `127.0.0.1:6969`, ephemeral per-turn tool server in `electron/hands.ts`). Please report any way around the rules that limit them.

## Reporting

Report vulnerabilities privately through GitHub Security Advisories instead of a public issue.

Examples worth reporting:

- A command that runs in a mode that should refuse it
- A way for an agent to reach outside its folder in Plan, Ask or Auto
- API keys, cookies, or OAuth tokens leaving the computer (other than to the provider that issued them)
- Non-loopback origin access to the local tool server (`electron/hands.ts`)

## How Sunless handles secrets

- API keys are sealed with the system keychain through Electron's `safeStorage`.
- `hands.ts` binds an ephemeral loopback port, issues per-turn tokens revoked when each turn ends, and rejects non-loopback `Origin` headers (`403`).
- Gateway (`127.0.0.1:6969`) binds to loopback only; external exposure happens only when you explicitly start Tailscale Funnel or Cloudflare Tunnel in Access.
- Rooms, settings, Orbit caches, and diagnostics (`reports.jsonl`) stay strictly local on your computer with zero outbound bug upload.
