# Contributing

Thanks for taking the time.

## Setup

```sh
cd Sunless/desktop
npm install
npm run dev
```

Tests and `npm run tour` use `test/fake-agent.mjs`, which prints the same stream formats as Claude Code, Codex and Grok so rooms can run without real agents.

## Before finishing a change

```sh
npm run typecheck
npm run build
npm test
```

Also check CSS brace balance across `src/*.css` and `src/ui/a2ui/a2ui.css` when editing stylesheets. Note: `scripts/test-policy.mjs` passes (`104/104`), while `test/unit.ts` and `test/engine.ts` still have stale assertions/timeouts from removed providers.

## Guidelines

- **Policy lives in the main process.** Agent permissions and command limits belong in `electron/policy.ts`, tested in `scripts/test-policy.mjs`.
- **Real data on screen.** Keep controls honest and backed by real upstream/local state.
- **Cross-platform helpers.** Paths, shells, and processes go through `electron/system.ts`.
- **Plain UI & copy.** Keep interface text concise and match Sunless's flat dark surface (`var(--sheet)`, hairline borders, shimmer skeletons, existing shared components).
- **Small commits** that state clearly what changed and why.

## Reporting a problem

Include what you did, what you expected, what happened, and screenshots when helpful. For anything that could expose secrets or bypass mode restrictions, see [SECURITY.md](SECURITY.md) instead.
