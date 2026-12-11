# Workspace file adapter

`fsworkspace.go` implements the `Workspace` and `Paths` ports. A workspace is opened as an `os.Root`, so every read
stays beneath the opened directory even when a path or link points elsewhere.
