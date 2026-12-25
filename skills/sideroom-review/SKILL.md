---
name: sideroom-review
description: "Read-only code review of a diff, branch, commit range, or PR against coding rules, module seams, contract compatibility, and tests. Use when asked to review changes for correctness, maintainability, or missing tests. Not for direct edits or planning open features (use sideroom-grill)."
license: MIT
metadata:
  author: RMRdeveloper
---

# Sideroom review

Review changed code from visible evidence only. Report defects that matter to
correctness, contracts, and maintainability; leave formatting and routine lint rules to
automated tools.

## Authority

Read-only review by default. Do not edit files, commit, or approve/merge a pull request
unless explicitly asked.

## Steps

1. **Establish the diff scope.** Inspect the target diff (`git diff`, commit range, or
   named files) and read the full bodies of changed files plus their immediate callers
   and sibling tests. Never judge a hunk in isolation when surrounding code is readable.
2. **Check contract compatibility.** Verify changed signatures, return shapes, error
   modes, config keys, and persisted/wire formats against every visible consumer.
3. **Apply Sideroom's rules selectively.** Check only what has concrete evidence in the
   changed lines:
   - Correctness and failure modes: fail fast, explicit error propagation, null/empty
     ambiguity, race/cancellation handling, resource cleanup.
   - Structure and seams: guard clauses, immutability, validate once at the boundary,
     dependency direction, decomposition by intent, unnecessary pass-through layers.
   - Test blind spots: changed behavior or explicit error branches lacking assertions
     that would fail if broken.
4. **Filter out noise.** Drop speculation about unseen code, personal style preferences
   already owned by the repo's formatter/linter, and refactor requests outside the
   change's scope.
5. **Check verification evidence.** Note which checks (`lint`, `types`, `test`, build)
   were run or observed, and state honestly when checks were not run.

## Severity bar

| Severity | Meaning |
| --- | --- |
| `Blocking` | Correctness bug, broken caller contract, swallowed error, security/data hazard, or violated hard project invariant |
| `Risk` | Structural fragility, missing test on a high-impact error/boundary branch, or design coupling that raises change cost |
| `Suggestion` | Concrete simplification or clarity improvement with clear payoff inside the changed scope |

## Output

Lead with the verdict (`Ready`, `Ready with minor notes`, or `Changes requested`).
List findings grouped by severity, each with:
- Exact file path and line range.
- What fails or breaks (concrete evidence, not a generic rule name).
- The smallest concrete fix or question needed to resolve it.

If no real issues exist, say so explicitly and state what was inspected and which checks
were or were not verified.
