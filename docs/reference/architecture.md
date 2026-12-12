# Go server architecture

The Go server follows a hexagonal (ports and adapters) layout with a small, pure domain. This page is contributor
reference: it names each layer, what it may import, and which check enforces the rule. The CLI, the JSON lines, the
HTTP routes, and the registry format are the public contract; this layout is an implementation detail behind them.

## Layers

```mermaid
flowchart TD
  accTitle: Go server package dependencies
  accDescr {
    main.go depends on wiring. Wiring depends on the command line and HTTP inbound adapters, the outbound adapters,
    the web assets, and the application. Both kinds of adapter, inbound and outbound, depend on the application and
    the domain, and the application depends on the domain.
  }
  classDef default fill:#DE8F05,stroke:#000000,color:#000000,stroke-width:2px
  main["main.go"] --> wiring["internal/wiring"]
  wiring --> cli["adapters/in/cli"]
  wiring --> http["adapters/in/httpapi"]
  wiring --> out["adapters/out/*"]
  wiring --> web["web"]
  wiring --> app["internal/application"]
  cli --> app
  http --> app
  out --> app
  app --> domain["internal/domain/*"]
  cli --> domain
  http --> domain
  out --> domain
```

Arrows show the direction of dependency: each package imports the packages its arrows point to.

- **Domain** (`internal/domain`: `preview`, `registry`, `search`, `workspace`): pure rules for file kinds,
  path containment, ranking, and registry records.
- **Application** (`internal/application`): the use cases and the ports they need.
- **Inbound adapters** (`internal/adapters/in`: `cli`, `httpapi`): turn commands and HTTP requests into use case
  calls.
- **Outbound adapters** (`internal/adapters/out`: `clock`, `diag`, `fswatch`, `fsworkspace`, `ownerpipe`,
  `process`, `registryfs`, `render`, `viewerclient`): implement the ports with the operating system and
  third-party libraries.
- **Composition root** (`internal/wiring`): builds the adapters from a `Host` and connects every layer.
- **Assets** (`web`): the embedded frontend.
- **Test doubles** (`internal/testkit`): in-memory ports, imported only by tests.

The root `main.go` only calls `wiring.Run` with `wiring.System()` and exits with its status.

## Domain

The domain holds decisions without effects. `workspace` names and contains paths beneath a root, `preview` picks a
presentation for a file, `search` ranks names against a finder query, and `registry` defines the ready record and the
private registry record with their validation. Domain packages import only an allow list of standard packages,
such as `strings`, `bytes`, `path/filepath`, `net/url`, and `time` (the full list is `domainStd` in
`architecture_test.go`), and no other layer.

## Application

Each use case is a struct built from its dependencies: `Browser` (tree, file preview, raw file, search),
`Watcher` (event streams), `Registry` (publish, list, stop), and `Sessions` (serve and its lifecycle). Ports are
interfaces declared beside the use cases that consume them, such as `Workspace`, `Paths`, `Renderer`,
`RegistryStore`, `ViewerClient`, `Processes`, `Clock`, and `Diagnostics`.

Failures carry an `application.Error` with a `Kind` (invalid, forbidden, not found, unavailable, internal) and a
public message. The HTTP adapter maps the kind to a status code in one place and answers with only the public message,
so internal paths and tokens never reach a browser. The application may not import `os` (nor `os/exec` or
`os/signal`), `net`, `net/http`, `syscall`, `crypto/rand`, `math/rand`, or `database/sql`; it reaches files,
processes, the network, and randomness only through its ports. Other standard packages, such as `context`, `io/fs`,
and `time`, are allowed.

## Adapters

Inbound adapters parse input and format output. `httpapi` checks the host, origin, token, and method of every
request before it calls a use case; `cli` parses the commands and prints one JSON line or one error line.

Outbound adapters hold every effect. `fsworkspace` opens the workspace as an `os.Root`, so reads stay beneath it.
`registryfs` writes records to a private temporary file and links them into place. `fswatch` forwards fsnotify
events, `render` uses Goldmark and Chroma, and `clock`, `process`, `ownerpipe`, and `viewerclient` wrap time,
processes, the owner pipe, and the loopback client. Adapters import the application and the domain, never each other.

## Composition root

`wiring.Host` lists the operating system calls the program uses; `wiring.System()` fills it with the real ones.
`wiring.Build` turns a host into adapters and use cases, and `wiring.Run` runs the command line. Tests build a host
from fakes, so the whole program runs in memory in unit tests and against the real system in integration tests.

## Enforcement

- `architecture_test.go` parses the imports of every production package and fails on a layer violation. It also
  fails when a package fits no layer, so a new directory must be placed deliberately, and when the domain,
  application, inbound adapter, outbound adapter, wiring, or main layer has no package. `internal/testkit` may
  import only the domain and the application, and `web` imports no other package of the module.
- golangci-lint `depguard` rules repeat the layer rules per path, forbid network, process, and randomness packages in
  unit tests, and keep third-party libraries in the adapters that wrap them.
- NilAway and govulncheck run in the same lint gate. See
  [checks and coverage](../../repo-governance/repository/checks-and-coverage.md).
