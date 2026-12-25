---
name: sideroom-grill
description: "Explore open problems and interview non-trivial plans in rounds via sideroom_ask until no assumption stays hidden. Use when brainstorming approaches, exploring an early idea, or planning a non-trivial change with unresolved requirements. Not for small settled edits or drafting stories from settled decisions (use sideroom-user-stories)."
license: MIT
metadata:
  author: RMRdeveloper
---

# Sideroom grill

Read the code first and gather every **project fact** before asking anything. Ask in
**rounds**: one focused batch of questions, then wait for answers before the next batch.
Use the harness question tool when it has one (in OpenCode with Sideroom, `sideroom_ask`); otherwise ask in
the conversation and wait.

## Choose the entry mode

- **Direction is still open** (a goal, symptom, or early idea with no chosen solution, or
  the user explicitly asks to brainstorm alternatives): read
  [references/diverge.md](references/diverge.md) and run **Round 0 (Diverge)** first.
- **Direction is already chosen** (a concrete plan or change with open gaps): skip
  Diverge and start directly with **Converge**. Never push unsolicited alternatives onto
  a settled direction unless the code reveals a fatal blocker — and if it does, name
  that blocker in one line.
- **Small and settled:** skip the grill, state any minor choice you made, and move to
  implementation.

## Converge (fill a round)

Keep each round tight (**at most 3–4 questions**), prioritizing decisions that unlock or
invalidate later ones.

Bring only what the code cannot settle. Reuse every **project fact**. Take **minor
decisions** yourself and say so. Expose structural choices as **architectural** and let
`sideroom-architecture` carry their detail.

Write questions and option labels in the user's language; keep ids and option values in
English. In `sideroom_ask`, declare the recommended option via `recommendationIndex` (or
`recommendedIndices` for multiple selection); the UI highlights recommendations and adds
*Out of scope* and custom answers automatically.

Design every question cleanly before showing it:
- **Mutually exclusive options:** two options in one single-choice question never cover
  the same outcome under different wording.
- **One decision per question:** never bundle unrelated choices into a single answer;
  split independent decisions into separate questions.
- **Grounded recommendation:** the recommended option agrees with the question and its
  own description, and never asserts an unverified fact.

A recommendation weighs maintainability and room for known growth over the cheapest
first build, and names both the upfront cost and the cost of changing course later.

When a missing figure could flip the choice, ask for it in a preliminary round whose
recommended option is to go and get it. An invented number is not a recommendation.

An **out of scope** answer closes its thread. If the effort is too big to hold in one
session, say so and stop.

## Close

Stop when no open term and no open decision remains, or the user cancels. Close with a
compact handoff summary (`Settled`, `Discarded`, `Out of scope`, `Written`, `Next step`)
so the decisions survive compaction or feed directly into a plan, ADR, or story: a story
for anything non-trivial, implementation for what is small enough to build now.

`sideroom-domain-modeling` owns the writing: glossary entries inline in `CONTEXT.md` (or
`GLOSSARY.md` when `CONTEXT.md` is an architecture doc) and the ADR offer under
`docs/adr/`. Everything else stays in the conversation, so the session is handed forward
rather than cleared.
