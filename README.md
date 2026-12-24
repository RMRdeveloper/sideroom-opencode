# Sideroom OpenCode: make "done" mean done

**The open-source quality layer for OpenCode v2.** Your agent asks before it
guesses, follows your code rules on the lines it writes, and reviews its
changes before finishing.

Built natively on the **OpenCode v2 Plugin API** (`@opencode/plugin` server +
`@opencode/plugin/tui` OpenTUI/SolidJS + typed `./rpc` bridge). Visual Context
and the browser companion are intentionally not included in the OpenCode
package.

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
| **11 Packaged Skills** | `ctx.skill.transform` | Auto-registers all 11 Sideroom skills (`sideroom-grill`, `sideroom-architecture`, `sideroom-codebase-design`, `sideroom-debug`, `sideroom-review`, `sideroom-test-design`, `sideroom-domain-modeling`, `sideroom-domain-scaffold`, `sideroom-user-stories`, plus `autoinvoke: false` for `sideroom-guidelines` and `sideroom-improve-architecture`). Never shadows user/project skills. |
| **Guidelines** | `sideroom_guidelines` + `execute.before/after` + `experimental.idle` | Pre-edit gate on `write`, `edit`, and `patch` until the general contract and matching language guide are loaded (supports `.opencode/sideroom/` and `.pi/sideroom/` project overlays; `guidelines.gateUnrecognized` also gates Markdown, JSON, YAML, and text). Verifies the tool result actually delivered the loaded guides, resets after a successful compaction, fork, or revert, and fires a bounded end-of-run review steer on `experimental.idle` (with subagent passes controlled by `review.subagents`). |
| **Rules** | `execute.before/after` | Mechanical checks on added lines only across `write`, `edit`, and `patch`. Defaults block braceless conditionals, explicit `any`, and swallowed errors (3-block degrade / 5-clean reset circuit breaker); notes cover stale `TODO`s, commented-out code, debug output, suppressed type errors, and focused tests; vague names are advisory hints. Severities, thresholds, and disabled rules are configurable under `rules`. |
| **Ask** | `sideroom_ask` + RPC + TUI dialog | 1–4 question batches with single/multiple selection, mandatory recommendations, automatic *Out of scope* and custom answer rows, submit review + optional free note. Fails fast in headless runs. |
| **Todo** | `sideroom_todo` + `sidebar.content` + `F9` | Live work board in the sidebar with native-style checklist glyphs (`[ ]`, `[•]`, `[✓]`, `[-]`), wrapped task text, collapsible header with remaining count, active task first, a 5-row cap, and `…+N more` overflow. Enforces the single-active-step invariant, persists in OpenCode storage outside the repo, restores from session history on fork and revert, injects hidden context on `experimental.step`, and reminds once per turn after edits. |
| **Modified Files** | `execute.after` + `session.composer.top` + `F8` | Tracks successful `write`, `edit`, and `patch` calls per session in recency order, restoring from history on fork and revert. Compact 5-file list above the composer with Ctrl+Click file links; `F8` opens full history and `R` clears it. |
| **Jev** | `execute.before/after` + `prompt.footer.status` + `F10` + `/jev` | Optional TypeSafe semantic review on changed code, questionnaires, task completions, and plan-mode replies. Waits cleanly on `experimental.idle`, cancels on interruption or key rotation, feeds findings into the review steer, and exposes masked key management & call counters on `F10` or from any client with `/jev status` and `/jev help`. |
| **Monorepo Skills** | `ctx.skill.transform` + `session.hook("context")` | Ignore-aware downward scan (up to 3 child levels) for `.opencode/skills`, `.agents/skills`, and `.pi/skills`. |
| **Persona** | `session.hook("context")` | Stable, prompt-cache-safe Sideroom voice appended once to system context. |
| **Explain** | `session.hook("context")` | Fixed walkthrough-invitation reminder after meaningful completed work. |

## Keyboard shortcuts (TUI)

| Key | Action |
| --- | --- |
| `F8` | Toggle full Edited Files overlay (`R` clears session history) |
| `F9` | Toggle full read-only Work Board overlay |
| `F10` | Open Jev status and API key menu |

## Commands

OpenCode skills and commands are available from any client:

- `/jev status` (or `/jev`) shows Jev status, key source, model, call counters, thresholds, and muted rules.
- `/jev help` lists the command usage.

## Optional configuration (`sideroom.json`)

Zero-config out of the box. Override defaults in `~/.config/opencode/sideroom/sideroom.json` (or `$SIDEROOM_CONFIG_DIR/sideroom.json`):

```json
{
  "guidelines": { "ttlTurns": 0, "gateUnrecognized": false },
  "review": { "maxPasses": 2, "skipWhenVerified": true, "subagents": "once" },
  "rules": {
    "blocking": ["braced-conditionals", "explicit-any", "explicit-error-handling"],
    "notes": ["comments", "debug-artifacts", "suppressed-type-errors", "focused-tests"],
    "hints": ["clear-names"],
    "degradeAfter": 3,
    "resetAfter": 5
  },
  "jev": {
    "cutoff": 0.8,
    "gate": 0.6,
    "maxNotes": 3,
    "timeoutMs": 3000,
    "reviewQuestions": false,
    "reviewWorkflows": true,
    "reviewPlans": true
  }
}
```

`review.subagents` accepts `off`, `once` (default, one review pass for child sessions), or `inherit`. `jev.reviewWorkflows` turns off board completion review while keeping code review; `jev.reviewPlans` controls plan-mode review. Each rule id can appear in at most one of `rules.blocking`, `rules.notes`, or `rules.hints`, and a rule omitted from all three is disabled. Unknown keys and invalid values fall back to defaults with a warning, shown as a TUI toast and available through the plugin RPC.

You can also pass options through the `opencode.jsonc` plugin entry; they override `sideroom.json` per section:

```jsonc
{
  "plugins": [
    {
      "package": "@rmrdeveloper/sideroom-opencode",
      "options": { "review": { "maxPasses": 1 } }
    }
  ]
}
```

## Development

```bash
npm run types          # tsc --noEmit
npm run check:if-blocks # braced multiline conditionals check
npm run lint           # ESLint (zero comments, stylistic rules)
npm test               # Node native test runner
npm run check:skills   # Validate all 11 skills & 7 language guides
npm run check:pack     # Pack tarball, verify contents, load entries from it
npm run check          # Run all checks
npm run mutation:dry   # Stryker mutation dry run
npm run mutation       # Stryker mutation testing
```

## License

MIT.
