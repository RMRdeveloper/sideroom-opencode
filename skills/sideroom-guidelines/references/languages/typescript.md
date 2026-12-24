# TypeScript Coding Guidelines

Language-specific conventions extending the 20 canonical rules for `.ts`, `.tsx`, `.mts`, and `.cts`.

## Language-specific idioms

### Destructured parameter objects (3+ params)
When a function takes 3 or more parameters (including optional or defaulted ones), accept one typed object and destructure its properties. Keep signatures fixed by external APIs, framework callbacks, or public compatibility contracts; do not rewrite unrelated callers.

```ts
// bad
function createInvoice(order: Order, currency: string, dueDate: Date): Invoice {
  return { items: order.items, total: order.total, currency, dueDate };
}

// good
interface InvoiceInput {
  order: Order;
  currency: string;
  dueDate: Date;
}

function createInvoice({ order, currency, dueDate }: InvoiceInput): Invoice {
  return { items: order.items, total: order.total, currency, dueDate };
}
```

### Boundary typing (`unknown` + narrowing, never `any`)
Treat external input as `unknown` and narrow once at the boundary. Never silence type errors with `any`, `as unknown as T`, `@ts-ignore`, or `@ts-nocheck` (use `@ts-expect-error` only with a concrete reason when testing invalid types).

```ts
// bad
function parsePayload(raw: any): Order {
  return raw as Order;
}

// good
function parsePayload(raw: unknown): Order {
  if (!isOrderPayload(raw)) {
    throw new Error('Invalid order payload');
  }
  return raw;
}
```

### Discriminated unions over overloaded optional fields
Model distinct domain states with a tagged union instead of boolean flags and nullable fields that allow impossible combinations.

```ts
// bad
interface PaymentState {
  status: string;
  receiptId?: string | null;
  error?: string | null;
}

// good
type PaymentState
  = | { kind: 'pending' }
    | { kind: 'paid'; receiptId: string }
    | { kind: 'failed'; reason: string };
```

### Explicit error propagation with `cause`
Never catch and return `null` or swallow rejections. Preserve the original error with `{ cause: error }`, and avoid floating promises.

```ts
// bad
async function loadUser(id: string): Promise<User | null> {
  try {
    return await api.getUser(id);
  } catch {
    return null;
  }
}

// good
async function loadUser(id: string): Promise<User> {
  try {
    return await api.getUser(id);
  } catch (error) {
    throw new Error(`Failed to load user ${id}`, { cause: error });
  }
}
```

### Immutable inputs and explicit clocks
Accept `readonly` arrays/records on transforms, return new values instead of mutating inputs, and inject `now: Date` or a clock function rather than calling `new Date()` inside business logic.

```ts
// bad
function addItem(cart: Cart, item: Item): Cart {
  cart.items.push(item);
  return cart;
}

// good
function addItem(cart: Readonly<Cart>, item: Item): Cart {
  return { ...cart, items: [...cart.items, item] };
}
```
