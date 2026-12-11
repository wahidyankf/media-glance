# Media rendering

`render.go` renders Markdown with Goldmark, rewrites local links and asset URLs, and identifies referenced assets for
live updates. `syntax.go` highlights source code with Chroma.

The package renders supplied content without opening workspace files; the `fsworkspace` adapter owns file access.
Unit tests cover rendering, refusal cases, and failure handling; the integration tests in `internal/wiring` exercise
actual files, symlink retargeting, HTTP, and filesystem watches.
