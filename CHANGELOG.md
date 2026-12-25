# @rmrdeveloper/sideroom-opencode

## 2.0.4

### Patch Changes

- f8e4801: Optimize packaged skill descriptions and skill validation checks for the OpenCode v2 harness (explicit `Use ... when` triggers for the `skill` tool, single-line TUI leads, XML safety, and user-invoked `@skill-id` references for `autoinvoke: false` skills).

## 2.0.3

### Patch Changes

- 9e9dcf5: Align turn lifecycle, rule breaker resets, `apply_patch` gating, revert/delete cleanup, and Jev review tracking with `sideroom-pi` and `sideroom-dsh`.

## 2.0.2

### Patch Changes

- dc0d9f8: Replace the machine-specific local path in the README install example with the published package name.

## 2.0.1

### Patch Changes

- b757f52: Harden edge-case coverage across rule guards, Jev review context and imports, review state, and RPC handling.

## 2.0.0

### Major Changes

- 5c93504: - Remove Visual Context entirely: browser companion, `sideroom_visual_setup`, `F7` menu, visual RPC methods/events, assets, skill, and unused dependencies.
  - Fix session lifecycle: per-session TUI interactivity for `sideroom_ask`/`sideroom_todo`, subagent review limits (`review.subagents`), restores on fork/revert, and resets only after completed compaction or new idle user turns.
  - Harden guidelines and rules: verify delivered guide content, report all missing guides or rule violations in multi-file patches, and support OpenCode's fuzzy `edit` matching.
  - Improve Jev: interruption and key-rotation handling, dependency-aware note invalidation, plan review (`reviewPlans`), `/jev status` and `/jev help` commands, and ask notes delivered through the review bus.
  - Add strict configuration validation with warnings, `rules` severities/thresholds, `guidelines.gateUnrecognized`, and `opencode.jsonc` plugin option overrides.
  - Improve the skill loader (multiline YAML, body-only content, folder ids), add `check:pack`, and add Stryker mutation testing.
