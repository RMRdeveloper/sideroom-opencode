# Diverge (Round 0)

Load this reference only when the user has an open problem or early idea with no chosen
direction, or explicitly asks to explore alternatives. Keep Diverge sharp and bounded;
it is structured exploration, never a long brainstorm list.

## Rules

1. **Read the code first.** Anchor every candidate approach to real repository facts —
   what already exists, what constraints hold, and what cannot change casually.
2. **3 to 4 orthogonal approaches, never more.** Each option must differ on a real axis
   (mechanism, module boundary, operational model, or cost profile) — never cosmetic
   variations of the same solution.
3. **Include the minimum-intervention baseline** (do not build, solve by process, or the
   smallest local change) whenever it is credible. It anchors the trade-off against
   over-engineering.
4. **Make every approach falsifiable.** Present each option in four short lines before
   asking the user to pick:
   - **Bet:** what it does and why it addresses the root problem.
   - **Cost (now vs later):** upfront build effort and ongoing maintenance or lock-in.
   - **Invalidated if:** the concrete condition or assumption that would make it fail.
   - **Reversibility:** how expensive changing course would be later.
5. **Recommend one approach.** Apply the same bar as `SKILL.md` (maintainability and
   known growth over the cheapest first build). If one missing figure would flip the
   recommendation, ask for that figure first instead of inventing it.
6. **Hard cap on divergence:** run **at most 1 divergent round** (a second round is
   allowed only when the user asks to explore another axis or combine two options into a
   hybrid). Once a direction is chosen, close Diverge and move into Converge.

## Present Round 0

1. Open with **one framing line**: the problem being solved, the key project facts, and
   what is already out of scope.
2. Show the 3–4 orthogonal approaches with their four-line cards.
3. Ask **one selection question** in `sideroom_ask`:
   - Set `recommendationIndex` to the recommended approach (the UI highlights it and adds
     *Out of scope* and a custom answer automatically; do not add those rows manually).
   - Keep option descriptions to one concrete sentence naming consequence and cost.

## Hand off to Converge

Once the user chooses an approach (or hybrid), lock the direction in two lines —
**Chosen direction** and **Discarded approaches (with why)** — and move straight into
Converge rounds in `SKILL.md`. Keep the discarded approaches in the closing summary so
they carry directly into any ADR written through `sideroom-domain-modeling`.
