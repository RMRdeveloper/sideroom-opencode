# Domain modeling templates

Concrete shapes for glossary entries, multi-context maps, and ADRs. Keep entries short
and free of implementation detail.

## Glossary entry (`CONTEXT.md` or `GLOSSARY.md`)

```md
# Domain Glossary

- **Reservation** — A time-bounded hold a customer places on one slot before payment is
  confirmed. _Avoid_: booking, lock, order.
- **Confirmed booking** — A reservation whose payment settled and whose slot is now
  committed to the customer. _Avoid_: active reservation, paid hold.
```

## Context map (`CONTEXT-MAP.md`)

```md
# Context Map

| Bounded context | Glossary path | Owns |
| --- | --- | --- |
| Scheduling | `src/scheduling/CONTEXT.md` | Slots, reservations, expiry rules |
| Billing | `src/billing/CONTEXT.md` | Invoices, charges, refunds |
```

## ADR (`docs/adr/0001-kebab-case-title.md`)

Use sequential four-digit numbering (`0001-...`, `0002-...`). Create an ADR only when
all three gates pass: hard to reverse, surprising without context, and a real trade-off.

```md
# 0001. Process webhook deliveries through a deduplicated outbox

- **Status:** Accepted
- **Date:** 2026-04-12

## Context

The payment provider guarantees at-least-once webhook delivery and retries on slow
responses. Handling payment state transitions synchronously inside the HTTP handler
caused duplicate ledger entries under transient database lock contention.

## Decision

Persist incoming webhook event IDs in a unique-indexed `webhook_events` table inside
the same transaction as the ledger transition, and acknowledge HTTP `200` only after
the transaction commits or reports a known duplicate ID.

## Rejected alternatives

- **In-memory deduplication cache:** fast to build, but loses state across restarts and
  multiple instances.
- **External message broker first:** isolates spikes well, but adds broker operations
  and delayed acknowledgment semantics we do not yet need at current volume (< 50 req/s).

## Trade-offs

Adds one transactional write per webhook and couples ingestion availability to the
primary database. Accepted because ledger idempotency is mandatory and peak load stays
well below primary write capacity.

## What reopens this decision

Sustained webhook volume above 500 req/s, multi-second downstream work inside the
handler, or a requirement to buffer provider traffic during primary database downtime.
```
