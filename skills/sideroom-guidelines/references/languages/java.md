# Java Coding Guidelines

Language-specific conventions extending the 20 canonical rules for `.java`.

## Language-specific idioms

### Braced conditionals and enum domain literals
Always brace `if`/`else` bodies, and represent domain statuses with `enum` values compared by `==` rather than raw strings.

```java
// bad
if (order.status().equals("pending_payment")) charge(order);

// good
if (order.status() == OrderStatus.PENDING_PAYMENT) {
    charge(order);
}
```

### Immutable values (`record`, `final`, unmodifiable collections)
Model value objects with `record` (or `final` fields), copy collections defensively with `List.copyOf` / `Map.copyOf`, and return new instances instead of mutating parameters.

```java
// bad
Cart addItem(Cart cart, Item item) {
    cart.items().add(item);
    return cart;
}

// good
Cart addItem(Cart cart, Item item) {
    List<Item> updated = new ArrayList<>(cart.items());
    updated.add(item);
    return new Cart(List.copyOf(updated));
}
```

### `Optional` for return absence only
Use `Optional<T>` as a return type for genuine absence — never as a field, parameter, or overloaded error channel. Never return `null` from a method returning a collection or `Optional`.

```java
// bad
Optional<Integer> discount(Optional<User> user) {
    if (user.isEmpty() || user.get().plan() == null || user.get().plan().discount() == 0) {
        return Optional.empty();
    }
    return Optional.of(user.get().plan().discount());
}

// good
int discount(User user) {
    if (user == null || user.plan() == null) {
        return 0;
    }
    return user.plan().discount();
}
```

### Explicit exceptions with cause (never swallow)
Never catch `Exception` only to return `null` or log-and-continue. Wrap checked or transport exceptions with domain context and preserve the root cause.

```java
// bad
User loadUser(UUID id) {
    try {
        return api.getUser(id);
    } catch (IOException ignored) {
        return null;
    }
}

// good
User loadUser(UUID id) {
    try {
        return api.getUser(id);
    } catch (IOException error) {
        throw new UserLoadException("Failed to load user " + id, error);
    }
}
```

### Inject `Clock` and ports; compose over inheritance
Inject `Clock` instead of calling `Instant.now()` in business rules, and compose focused collaborators via constructor injection rather than abstract base classes.

```java
// bad
boolean expired(Subscription subscription) {
    return subscription.expiresAt().isBefore(Instant.now());
}

// good
boolean expired(Subscription subscription, Clock clock) {
    return subscription.expiresAt().isBefore(clock.instant());
}
```
