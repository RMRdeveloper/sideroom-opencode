---
name: sideroom-guidelines
description: "Sideroom coding contract (20 rules) and language guides for Java, PHP/Laravel, JavaScript, TypeScript, Python, Go, and Rust. Reference for @sideroom-guidelines; agents load it automatically via sideroom_guidelines before edits."
disable-model-invocation: true
license: MIT
metadata:
  author: RMRdeveloper
---

# Sideroom guidelines

Load this contract before the first `write` or `edit` of a gated source file. It is what unlocks the
mutation tools.

Call `sideroom_guidelines` with the target file's `path` (or `paths` for several files):
it returns this contract, the matching language guide, and any project-local extension
under `.opencode/sideroom/` (or `.pi/sideroom/`). A full `read` of the packaged files
also unlocks mutations in OpenCode. Load each additional target language before editing it;
loaded guides stay active for the session and only need reloading after compaction,
a fork, or a new session.

## Operating rules

- Apply the loaded guide to the code you change, under the full requirement and the
  project's contracts. A KISS, DRY or YAGNI argument never removes requested behavior,
  required error handling, compatibility or meaningful tests.
- Architectural rules need demonstrated evidence; never refactor unrelated code.
- No bypass through Bash or another mutation tool.
- When in doubt: fail fast, keep control flow flat, validate once at the boundary.

## Language guides

| Path | Guide |
| --- | --- |
| `.java` | `references/languages/java.md` |
| `.js` `.jsx` `.mjs` `.cjs` | `references/languages/javascript.md` |
| `.php` | `references/languages/php-laravel.md` |
| `.ts` `.tsx` `.mts` `.cts` | `references/languages/typescript.md` |
| `.py` `.pyi` | `references/languages/python.md` |
| `.go` | `references/languages/go.md` |
| `.rs` | `references/languages/rust.md` |
| other | this contract only |

## The 20 canonical rules

### Mechanical (rules 1–2)
1. **Braced conditionals:** Every `if`/`else` body uses braces (Python: a full indented suite). Never bind a statement by indentation or compress a guard onto one line.
2. **No magic strings:** Name domain/protocol literals once (`const`, `enum`, shared contract) and reuse the name. One-off strings with no reuse and no domain meaning may stay inline.

### Structural (rules 3–10, 20)
3. **Guard clauses:** Validate and exit early. Keep the happy path last, at the shallowest indent — no pyramid nesting.
4. **Fail fast:** Invalid input, impossible state, or a broken dependency fails immediately with a clear message. No fallback chains or silent defaults.
5. **Explicit error handling:** Never swallow an error in an empty or generic catch/ignore. Re-throw or return with context, or let it propagate.
6. **Clear names:** Names reveal role or domain meaning. Avoid `data`, `info`, `temp`, `result`, `obj`, `val`, `x`.
7. **Command Query Separation (CQS):** A query or getter must never mutate caller-visible state. A command may return the result of the operation it just performed; do not split a public contract only to avoid returning that result.
8. **Null/empty handling:** Pick one convention for absence (`undefined`/`null`/`None`/`nil`/`Option`) and never overload it for several business states; give each state an explicit value or variant.
9. **Immutability by default:** Return new values instead of mutating parameters. Never hide a side effect inside what looks like a pure transform.
10. **Validate once:** Validate at the boundary that owns the input (schema, request model, DTO). Downstream code trusts that contract without re-checking the same rule inward.
20. **Decomposition by intent:** Extract a block into a named function when it represents a coherent operation whose name and contract let the caller read the flow without its implementation, even with one caller. Never split solely to shorten functions or separate coupled steps into shared mutable state or excessive parameters.

### Architectural (rules 11–19)
11. **Single Responsibility (SRP):** One reason to change per unit; do not mix validation, transformation, persistence, and notification in one function.
12. **DRY (real duplication only):** Extract when at least 2 of 3 hold: (a) logic appears 3+ times, (b) a future rule change must touch all occurrences together, (c) the copies represent the same domain concept. Extraction for a present responsibility, clear contract, or testability is valid even with one caller.
13. **KISS:** Choose the simplest design that fully satisfies current requirements and preserves required behavior. Avoid speculative configurability or layers without omitting necessary structure.
14. **YAGNI:** Avoid capabilities for hypothetical future cases without evidence. Never use YAGNI to drop requested behavior, error handling, compatibility, or meaningful tests.
15. **Law of Demeter:** Talk only to immediate collaborators; do not reach through an object's internal structure (`a.b.c.name`).
16. **Composition over inheritance:** Compose small, focused behaviors instead of deep inheritance hierarchies that force unrelated methods onto subtypes.
17. **Dependency direction:** Inner domain/business layers never import outer layers (DB, HTTP, framework). Dependencies point inward.
18. **Testability as a design constraint:** Inject uncontrollable dependencies (clock, network, random, I/O) explicitly instead of hardcoding them. If a unit is hard to test, redesign it.
19. **Comments:** Comment only non-obvious intent — a trade-off, constraint, or hazard names cannot carry. Delete narration, commented-out code, and stale TODOs.

## Steps

1. Load the contract and the guide for every language you touch via `sideroom_guidelines`.
2. Implement a focused change that satisfies the full requirement and preserves contracts.
3. Re-read the lines you added against the loaded guide and fix violations without refactoring unrelated code.
4. Run the project's formatter, linter, type checks, and tests.

## Output

Changed code follows the loaded guide. The final response names the exact checks you ran
and any check that could not run.
