# Python Coding Guidelines

Language-specific conventions extending the 20 canonical rules for `.py` and `.pyi`.

## Language-specific idioms

### Full indented suites (no one-line conditionals)
Python has no braces: every `if`/`else` body uses a full indented suite, never a compressed single-line statement.

```python
# bad
if user is None: return 0

# good
if user is None:
    return 0
```

### Specific exceptions and chained `raise ... from`
Never use bare `except:` or broad `except Exception: return None` to swallow failures. Catch the specific exception you can handle and chain context with `from error`.

```python
# bad
def load_user(user_id: str):
    try:
        return api.get_user(user_id)
    except Exception:
        return None

# good
def load_user(user_id: str) -> User:
    try:
        return api.get_user(user_id)
    except ApiError as error:
        raise UserLoadError(f"Failed to load user {user_id}") from error
```

### Immutable value objects and no mutable defaults
Never use mutable default arguments (`items=[]`, `config={}`). Prefer `@dataclass(frozen=True)` and return new collections instead of mutating caller-owned dicts or lists.

```python
# bad
def add_item(cart: dict, item: Item, extra: list = []) -> dict:
    cart["items"].append(item)
    return cart

# good
def add_item(cart: Cart, item: Item) -> Cart:
    return Cart(items=(*cart.items, item))
```

### Explicit types, enums, and boundary validation
Annotate public function signatures, represent domain statuses with `StrEnum`/`Enum`, validate external data once at the boundary (e.g. Pydantic/dataclass constructor), and trust validated models downstream.

```python
# bad
def charge_if_pending(order):
    if order.status == "pending_payment":
        charge(order)

# good
class OrderStatus(StrEnum):
    PENDING_PAYMENT = "pending_payment"

def charge_if_pending(order: ValidatedOrder) -> None:
    if order.status is OrderStatus.PENDING_PAYMENT:
        charge(order)
```

### Context managers and injected dependencies
Manage files, locks, and network connections with `with` blocks. Inject clocks (`now: datetime`) and external ports explicitly instead of calling `datetime.now()` inside domain functions.

```python
# bad
def is_expired(subscription: Subscription) -> bool:
    return subscription.expires_at < datetime.now(timezone.utc)

# good
def is_expired(subscription: Subscription, now: datetime) -> bool:
    return subscription.expires_at < now
```
