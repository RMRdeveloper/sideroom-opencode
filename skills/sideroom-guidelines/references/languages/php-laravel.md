# PHP / Laravel Coding Guidelines

Language-specific conventions extending the 20 canonical rules for `.php` and Laravel applications.

## Language-specific idioms

### Strict types, backed enums, and braced conditionals
Enable `declare(strict_types=1);` in new files, brace every `if`/`else`, and represent domain states with PHP backed enums instead of raw strings.

```php
// bad
if ($order->status === 'pending_payment') $this->charge($order);

// good
if ($order->status === OrderStatus::PendingPayment) {
    $this->charge($order);
}
```

### Validate once in Form Requests; authorize in Policies
Own HTTP validation in a dedicated `FormRequest` and authorization in a `Policy`. Downstream actions and domain classes receive validated data and must not duplicate the same request validation rules.

```php
// bad
public function store(Request $request): JsonResponse {
    if (!$request->filled('email')) {
        abort(422);
    }
    $this->createUser($request->all());
    return response()->json(['ok' => true]);
}

// good
public function store(CreateUserRequest $request, CreateUser $action): JsonResponse {
    $user = $action->execute($request->toDto());
    return response()->json(['id' => $user->id], 201);
}
```

### Keep domain logic out of controllers and Eloquent queries
Isolate business rules in focused Action/Domain classes with constructor-injected collaborators instead of calling static Facades or `new EloquentRepository()` deep inside business logic.

```php
// bad
function calculateTotal(string $id): Money {
    return Invoice::findOrFail($id)->total();
}

// good
function calculateTotal(Invoice $invoice): Money {
    return $invoice->total();
}
```

### Prevent N+1 queries and wrap multi-write state changes
Eager-load relations (`with(...)`) when iterating over collections, and wrap multi-step persistence in `DB::transaction(...)` so partial writes fail atomically.

```php
// bad
$orders = Order::all();
foreach ($orders as $order) {
    $names[] = $order->customer->name;
}

// good
$orders = Order::with('customer')->get();
$names = $orders->map(fn (Order $order): string => $order->customer->name)->all();
```

### Explicit error propagation and injected clocks
Never catch `Throwable` to return `null` silently. Re-throw with context (`previous: $error`) and inject a `ClockInterface` / `CarbonImmutable` instead of calling `now()` inside pure domain methods.

```php
// bad
function isExpired(Subscription $subscription): bool {
    return $subscription->expiresAt < now();
}

// good
function isExpired(Subscription $subscription, DateTimeImmutable $now): bool {
    return $subscription->expiresAt < $now;
}
```
