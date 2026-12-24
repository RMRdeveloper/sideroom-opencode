# Go Coding Guidelines

Language-specific conventions extending the 20 canonical rules for `.go`.

## Language-specific idioms

### Multi-line conditional blocks
Keep every `if`/`else` guard as a full multi-line formatted block rather than compressing it onto a single line.

```go
// bad
if user == nil { return 0 }

// good
if user == nil {
	return 0
}
```

### Explicit error wrapping with `%w`
Never discard errors with `_`. Wrap errors with actionable operation context using `fmt.Errorf("...: %w", err)` so callers can inspect them with `errors.Is` and `errors.As`.

```go
// bad
user, _ := api.GetUser(ctx, id)

// good
user, err := api.GetUser(ctx, id)
if err != nil {
	return User{}, fmt.Errorf("load user %s: %w", id, err)
}
```

### `context.Context` first and bounded resources
Pass `ctx context.Context` as the first parameter for any I/O, RPC, or cancellable work, never store it in a struct, and always pair resource acquisition with `defer` cleanup.

```go
// bad
type Client struct {
	ctx context.Context
}

// good
func (c *Client) FetchOrder(ctx context.Context, id OrderID) (Order, error) {
	return c.store.Get(ctx, id)
}
```

### Define interfaces at the consumer, return concrete types
Keep interfaces small and owned by the package that consumes them. Avoid speculative producer-side interfaces with a single implementation.

```go
// bad
func Total(id string) (Money, error) {
	return mysql.NewInvoiceRepository().Get(id)
}

// good
type InvoiceReader interface {
	Get(ctx context.Context, id InvoiceID) (Invoice, error)
}

func Total(ctx context.Context, reader InvoiceReader, id InvoiceID) (Money, error) {
	invoice, err := reader.Get(ctx, id)
	if err != nil {
		return Money{}, fmt.Errorf("read invoice %s: %w", id, err)
	}
	return invoice.Total(), nil
}
```

### Avoid mutating caller-owned slices and maps
`append` can overwrite a caller's backing array when spare capacity exists. Copy before appending in pure transforms, and inject `time.Time` instead of calling `time.Now()` inside business logic.

```go
// bad
func addItem(items []Item, item Item) []Item {
	return append(items, item)
}

// good
func addItem(items []Item, item Item) []Item {
	updated := make([]Item, len(items), len(items)+1)
	copy(updated, items)
	return append(updated, item)
}
```
