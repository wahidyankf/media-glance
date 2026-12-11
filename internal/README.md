# Internal packages

The Go server is laid out as ports and adapters around a small domain:

- `domain/` holds pure rules with no I/O.
- `application/` holds the use cases and the ports they need.
- `adapters/in/` turns the command line and HTTP requests into use case calls.
- `adapters/out/` implements the ports with the operating system and third-party libraries.
- `wiring/` builds the adapters and connects every layer.
- `testkit/` holds in-memory doubles for unit tests.

The [Go server architecture](../docs/reference/architecture.md) page describes the import rules and the checks that
enforce them. These packages are internal implementation details. The supported interfaces are the Neovim plugin and
the CLI.
