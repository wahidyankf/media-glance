# Application

The use cases of the viewer and the ports they depend on: `browse.go` (tree, file preview, raw file, search),
`watch.go` (change streams), `registry.go` (publish, list, stop), and `session.go` (serve and its lifecycle). Ports
are declared in `ports.go` and `clock.go`; `errors.go` holds the failure kinds. The package imports no I/O, network,
process, or randomness package; unit tests run it against the doubles in `internal/testkit`.
