---
name: sideroom-test-design
description: "Design behavior-focused, mutation-resilient tests at module seams covering happy paths, error branches, and boundaries. Use when writing new tests, hardening weak suites, closing error-branch blind spots, or raising mutation score. Not for diagnosing a failing bug first (use sideroom-debug) or auditing a PR (use sideroom-review)."
license: MIT
metadata:
  author: RMRdeveloper
---

# Sideroom test design

Write tests that fail when observable behavior breaks and stay green when internal
implementation improves.

## Rules

- **Test at the seam.** Cross the module's public interface, not private helpers or
  internal state. If a behavior cannot be observed through the interface, reconsider
  the seam using `sideroom-codebase-design`.
- **Every assertion must kill a real defect.** Avoid tautological assertions (`toBeDefined`,
  checking only `length > 0` when exact elements matter, or asserting a mock was called
  without verifying the observable outcome).
- **Cover changed error and boundary branches.** Every explicit guard clause, rejection
  path, empty input, off-by-one boundary, and cancellation/timeout path touched by a
  change needs a test that distinguishes it from the happy path.
- **Prefer real or local stand-ins over brittle mocks.** Use real in-process code and
  local substitutes (temp dirs, in-memory ports, stub transports) before introducing
  interaction mocks. Mock only true external boundaries.
- **Deterministic inputs.** Inject clocks, IDs, random sources, and abort signals so
  tests never depend on wall-clock timing or external networks.

## Steps

1. **Map the contract.** List the observable outcomes of the module under test: normal
   results, state transitions, error conditions, and edge boundaries.
2. **Audit existing tests first.** Read the sibling test file to reuse fixtures, match
   local conventions, and find concrete blind spots rather than duplicating existing
   cases.
3. **Design one clear scenario per test.** Name each test after the behavioral rule it
   proves, not the function name or line number.
4. **Apply the mutation test mentally.** For each branch you test, ask: *if this
   condition flipped (`<` to `<=`, `&&` to `||`, early return deleted, error swallowed),
   would a test fail?* Add the missing case where the answer is no.
5. **Run the suite and verify failure sensitivity.** Run the project test command (and
   mutation runner when configured) and report the exact command and result.

## Anti-patterns

| Weak test | Stronger test |
| --- | --- |
| Asserts `result !== undefined` | Asserts the exact returned value, error type/message, or state change |
| Mirrors internal call sequence with mocks | Injects an in-memory adapter and asserts the resulting state or output |
| Tests only the happy path | Adds explicit cases for invalid input, boundary values, and failure propagation |
| Re-tests unchanged unrelated modules | Focuses tests on behavior introduced or modified by the change |
| Sleeps for a fixed duration to wait for async work | Synchronizes on promises, events, or explicit deterministic hooks |

## Output

Summarize the behavioral contracts covered, the specific error or boundary blind spots
closed, any dependencies kept as local stand-ins, and the exact test commands run.
