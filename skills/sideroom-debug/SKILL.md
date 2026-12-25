---
name: sideroom-debug
description: "Diagnose and fix bugs from observed evidence: reproduce, isolate root cause, add a regression test, then fix. Use when debugging a bug, failing test, unexpected runtime behavior, or flaky check before editing code. Not for PR review (use sideroom-review) or codebase audits (user-invoked @sideroom-improve-architecture)."
license: MIT
metadata:
  author: RMRdeveloper
---

# Sideroom debug

Find the actual cause before touching production code. A patch written before the failure
is reproduced is a guess.

## Rules

- **Reproduce before editing.** Run the failing test, command, or minimal scenario and
  observe the exact failure output. If reproduction is impossible in this environment,
  say what is missing and stop before changing behavior.
- **One falsifiable hypothesis at a time.** State what you expect to observe if the
  hypothesis is right and what would disprove it. Read the code along the failing path
  instead of guessing from stack frames alone.
- **Fix the cause, not the symptom.** Never add a silent fallback, swallow an error,
  loosen an assertion, or add a retry/sleep to mask a root cause.
- **Load `sideroom_guidelines` before any edit.** Debugging fixes follow the same
  coding contract and project checks as feature work.

## Steps

1. **Capture the failure.** Record the exact command, inputs, error message, and exit
   status. Separate observed facts from assumptions.
2. **Trace the boundary.** Follow the data and control flow from the entry point to the
   point of divergence. Read both the failing unit and its immediate callers.
3. **Narrow the cause.** State one root-cause hypothesis and confirm it with a targeted
   check (focused test, narrow input, or inspecting the exact state transition).
4. **Lock in a regression test.** Whenever the behavior is testable, write or tighten a
   test at the module's interface that fails for the right reason before the fix.
5. **Apply the minimal fix.** Change only what resolves the confirmed cause. Remove any
   temporary probes or debug artifacts.
6. **Verify end to end.** Re-run the regression test and the project's full check
   command (`npm run check`, `pytest`, `go test ./...`, etc.). Confirm green output
   after the last edit.

## Anti-patterns

| Avoid | Do instead |
| --- | --- |
| Editing three files at once to see what sticks | Confirm one cause first, then make one focused fix |
| Catching the exception or returning a default value | Fix the invariant violation or propagate a clear error |
| Relaxing a failing test assertion to match broken output | Verify the contract first; update a test only when the contract changed |
| Claiming a fix works from reading the diff alone | Run the reproduction and project checks after the final edit |

## Output

State the confirmed root cause with file/line evidence, the minimal change made, the
regression test added (or why none was feasible), and the exact verification commands
and results observed after the last edit.
