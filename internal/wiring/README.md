# Wiring

The composition root. `wiring.go` defines `Host`, the operating system calls the program uses, and `Build` and `Run`,
which turn a host into adapters and use cases and run the command line. `system.go` fills a host with the real calls.
Unit tests build a host from fakes; integration tests use the real system.
