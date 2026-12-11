# Adapters

Adapters connect the use cases in `internal/application` to the outside world. `in/` holds the driving
adapters that call use cases; `out/` holds the driven adapters that implement the application's ports. Adapters import
the application and the domain, never each other; `internal/wiring` assembles them. See the
[Go server architecture](../../docs/reference/architecture.md).
