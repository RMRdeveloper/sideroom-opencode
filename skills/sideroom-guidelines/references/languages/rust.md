# Rust Coding Guidelines

Language-specific conventions extending the 20 canonical rules for `.rs`.

## Language-specific idioms

### Multi-line guards and `let ... else`
Keep every `if`/`else` body as a full multi-line block. Use `let ... else` for flat guard clauses instead of nested `if let` pyramids.

```rust
// bad
if let Some(user) = user { if user.active { return 20; } } 0

// good
let Some(user) = user else {
    return 0;
};
if !user.active {
    return 0;
}
20
```

### Propagate errors with `Result` and `?` (no production `unwrap`)
Never use `unwrap()`, `expect()`, `.ok()`, or `unwrap_or` to hide failures or impossible states in production code. Convert errors with `map_err` / `ok_or_else` and propagate with `?`.

```rust
// bad
let zone = zones.get(&order.zone_id).unwrap_or(&default_zone);

// good
let zone = zones
    .get(&order.zone_id)
    .ok_or_else(|| ZoneError::Unknown(order.zone_id.clone()))?;
```

### Make invalid states unrepresentable with enums
Use `Option<T>` only for genuine absence. Model distinct business states and domain literals as explicit `enum` variants rather than strings or overloaded `None`.

```rust
// bad
fn discount(user: Option<&User>) -> Option<u8> {
    user.and_then(|u| u.plan.as_ref()).and_then(|p| (p.discount > 0).then_some(p.discount))
}

// good
fn discount(user: Option<&User>) -> u8 {
    user.and_then(|u| u.plan.as_ref()).map_or(0, |plan| plan.discount)
}
```

### Borrow at interfaces instead of cloning
Accept slices (`&[T]`) and `&str` rather than `&Vec<T>` or `&String`, and avoid `.clone()` just to appease the borrow checker when borrowing expresses ownership cleanly.

```rust
// bad
fn active_count(subscriptions: &Vec<Subscription>) -> usize {
    subscriptions.clone().into_iter().filter(|s| s.remaining_days > 0).count()
}

// good
fn active_count(subscriptions: &[Subscription]) -> usize {
    subscriptions.iter().filter(|subscription| subscription.remaining_days > 0).count()
}
```

### Explicit ownership for pure transforms and injected clocks
Return new values (or take owned values explicitly) instead of mutating behind `&mut` in functions that look like queries, and pass `now: DateTime<Utc>` instead of calling `Utc::now()` in domain logic.

```rust
// bad
fn expired(subscription: &Subscription) -> bool {
    subscription.expires_at < Utc::now()
}

// good
fn expired(subscription: &Subscription, now: DateTime<Utc>) -> bool {
    subscription.expires_at < now
}
```
