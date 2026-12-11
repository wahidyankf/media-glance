# HTTP adapter

This package serves one viewer session on its loopback port. `handler.go` checks the host, origin, token, and method
of every request and maps each route to a use case; `events.go` streams change events; `assets.go` serves the embedded
frontend; `errors.go` is the only place that turns a use case failure into a status code and public text; `listen.go`
binds the first free port in 57300–57399.
