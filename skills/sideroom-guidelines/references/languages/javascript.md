# JavaScript Coding Guidelines

Language-specific conventions extending the 20 canonical rules for `.js`, `.jsx`, `.mjs`, and `.cjs`.

## Language-specific idioms

### Destructured parameter objects (3+ params)
When a function takes 3 or more parameters (including optional or defaulted ones), accept one object and destructure its named properties. Keep signatures fixed by external APIs, framework callbacks, or public compatibility contracts.

```js
// bad
function createInvoice(order, currency, dueDate) {
  return { items: order.items, total: order.total, currency, dueDate };
}

// good
function createInvoice({ order, currency, dueDate }) {
  return { items: order.items, total: order.total, currency, dueDate };
}
```

### Strict equality and explicit absence
Use `===` and `!==`. Keep one convention for absence (`undefined` vs `null`) and avoid truthy checks that accidentally treat `0`, `''`, or `false` as missing.

```js
// bad
function effectiveDiscount(plan) {
  return plan && plan.discount ? plan.discount : null;
}

// good
function effectiveDiscount(plan) {
  if (plan === undefined || plan === null) {
    return 0;
  }
  return plan.discount ?? 0;
}
```

### Explicit error propagation with `cause`
Never leave an empty `catch` or fall back to a silent default on failure. Re-throw with context using `{ cause: error }` and always handle promise rejections.

```js
// bad
async function loadUser(id) {
  try {
    return await api.getUser(id);
  } catch {
    return null;
  }
}

// good
async function loadUser(id) {
  try {
    return await api.getUser(id);
  } catch (error) {
    throw new Error(`Failed to load user ${id}`, { cause: error });
  }
}
```

### Immutable transforms and explicit dependencies
Return new objects and arrays instead of mutating parameters (`push`, `sort`, property assignment). Pass `now` or I/O collaborators explicitly instead of hiding `new Date()` in defaults or business logic.

```js
// bad
function isSubscriptionExpired(subscription) {
  return subscription.expiresAt < new Date();
}

// good
function isSubscriptionExpired(subscription, now) {
  return subscription.expiresAt < now;
}
```

### Named constants for domain literals
Freeze domain lookup tables with `Object.freeze` and reference named constants instead of scattering raw status strings.

```js
// bad
if (order.status === 'pending_payment') {
  charge(order);
}

// good
const ORDER_STATUS = Object.freeze({ PENDING_PAYMENT: 'pending_payment' });
if (order.status === ORDER_STATUS.PENDING_PAYMENT) {
  charge(order);
}
```
