# Packs

A pack configures a room for one kind of work by adding a brief to agent instructions, starter ideas, and optional `/` checks. Sunless ships **9** built-in packs in `electron/packs.ts`: `software`, `research`, `seo`, `writing`, `data`, `design`, `growth`, `security`, and `learn`.

A pack is a JSON file:

```json
{
  "id": "landing-pages",
  "name": "Landing pages",
  "line": "Pages that convert",
  "brief": "This room builds landing pages. Mobile first, one call to action, measure with Lighthouse.",
  "ideas": ["Build a landing page for the product in this folder"],
  "checks": [{ "label": "Lighthouse", "command": "npx --yes @lhci/cli autorun" }]
}
```

| Field | What it does |
| --- | --- |
| `id` | Unique, lowercase identifier |
| `name`, `line` | Display title and subtitle |
| `brief` | Added to the instructions of each agent in a room using the pack |
| `ideas` | Starting prompts |
| `checks` | Commands you can run from `/`; passing checks count as proof |

Main-process IPC handlers (`electron/main.ts`) expose `packs`, `packs:import`, `packs:link`, `packs:remove`, and `packs:export` backed by `<dataDir>/packs/` (currently there is no dedicated Library → Packs screen wired in the renderer).
