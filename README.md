# Sideroom OpenCode: make "done" mean done

**The open-source quality layer for OpenCode v2.** Your agent asks before it
guesses, follows your code rules on the lines it writes, and reviews its
changes before finishing.

Full functional parity with `@rmrdeveloper/sideroom-pi`, built natively on the
**OpenCode v2 Plugin API** (`@opencode/plugin` server + `@opencode/plugin/tui`
OpenTUI/SolidJS + typed `./rpc` bridge).

## Requirements

- OpenCode `v2.6+` (`@opencode/plugin` v2)
- Node.js `>=22.19.0`

## Installation

Add `@rmrdeveloper/sideroom-opencode` (or the local path) to your OpenCode v2
configuration (`~/.config/opencode/opencode.jsonc` or project `opencode.jsonc`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/home/ronaldm/projects/sideroom-opencode"
  ]
}
```

Or install as an npm package once published:

```bash
opencode plugin add @rmrdeveloper/sideroom-opencode
```

## What's inside

| Module | Surface | Parity behavior |
| --- | --- | --- |
| **12 Packaged Skills** | `ctx.skill.transform` | Auto-registers all 12 Sideroom skills (`sideroom-grill`, `sideroom-architecture`, `sideroom-codebase-design`, `sideroom-debug`, `sideroom-review`, `sideroom-test-design`, `sideroom-domain-modeling`, `sideroom-domain-scaffold`, `sideroom-user-stories`, `sideroom-visual-setup`, plus `autoinvoke: false` for `sideroom-guidelines` and `sideroom-improve-architecture`). Never shadows user/project skills. |
| **Guidelines** | `sideroom_guidelines` + `execute.before/after` + `experimental.idle` | Pre-edit gate on `write`, `edit`, and `patch` until the general contract and matching language guide are loaded (supports `.opencode/sideroom/` and `.pi/sideroom/` project overlays). Resets on compaction and fork. Fires bounded end-of-run review steer on `experimental.idle`. |
| **Rules** | `execute.before/after` | Mechanical checks on added lines only across `write`, `edit`, and `patch`. Blocks braceless conditionals and swallowed errors (with 3-block degrade / 5-clean reset circuit breaker); appends notes for vague names, stale `TODO`s, commented-out code, and debug output. |
| **Ask** | `sideroom_ask` + RPC + TUI dialog | 1–4 question batches with single/multiple selection, mandatory recommendations, automatic *Out of scope* and custom answer rows, submit review + optional free note. Fails fast in headless runs. |
| **Todo** | `sideroom_todo` + `sidebar.content` + `F9` | Live work board in the sidebar with native-style checklist glyphs (`[ ]`, `[•]`, `[✓]`, `[-]`), wrapped task text, collapsible header with remaining count, active task first, a 5-row cap, and `…+N more` overflow. Enforces the single-active-step invariant, persists in OpenCode storage outside the repo, injects hidden context on `experimental.step`, and reminds once per turn after edits. |
| **Modified Files** | `execute.after` + `session.composer.top` + `F8` | Tracks successful `write`, `edit`, and `patch` calls per session in recency order. Compact 5-file list above the composer with Ctrl+Click file links; `F8` opens full history and `R` clears it. |
| **Visual Context** | `sideroom_visual_setup` + `session.hook("prompt")` + `F7` | Authenticated loopback WebSocket broker + bundled browser companion (`assets/visual-context/browser`) + AST source matching (JSX/TSX/Vue/Svelte/Astro/HTML). Queued selections attach as bounded untrusted context to the next user prompt. |
| **Jev** | `execute.before/after` + `prompt.footer.status` + `F10` | Optional TypeSafe semantic review on changed code, questionnaires, and task completions. Waits cleanly on `experimental.idle`, feeds findings into the review steer, and exposes masked key management & call counters on `F10`. |
| **Monorepo Skills** | `ctx.skill.transform` + `session.hook("context")` | Ignore-aware downward scan (up to 3 child levels) for `.opencode/skills`, `.agents/skills`, and `.pi/skills`. |
| **Persona** | `session.hook("context")` | Stable, prompt-cache-safe Sideroom voice appended once to system context. |
| **Explain** | `session.hook("context")` | Fixed walkthrough-invitation reminder after meaningful completed work. |

## Keyboard shortcuts (TUI)

| Key | Action |
| --- | --- |
| `F7` | Open Browser Context menu (pair companion, review candidates, associate child project, clear) |
| `F8` | Toggle full Edited Files overlay (`R` clears session history) |
| `F9` | Toggle full read-only Work Board overlay |
| `F10` | Open Jev status and API key menu |

## Optional configuration (`sideroom.json`)

Zero-config out of the box. Override defaults in `~/.config/opencode/sideroom/sideroom.json` (or `$SIDEROOM_CONFIG_DIR/sideroom.json`):

```json
{
  "guidelines": { "ttlTurns": 0 },
  "review": { "maxPasses": 2, "skipWhenVerified": true },
  "jev": { "cutoff": 0.8, "gate": 0.6, "maxNotes": 3, "timeoutMs": 3000 }
}
```

## Development

```bash
npm run types          # tsc --noEmit
npm run check:if-blocks # braced multiline conditionals check
npm run lint           # ESLint (zero comments, stylistic rules)
npm test               # Node native test runner
npm run check:skills   # Validate all 12 skills & 7 language guides
npm run check          # Run all checks
```

## License

MIT.
