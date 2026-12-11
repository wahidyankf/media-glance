# Search domain

`search.go` ranks workspace file names against a finder query and keeps the best results within a limit. The package
performs no I/O; the application walks the workspace and feeds it names.
