# Command line adapter

`cli.go` parses the `serve`, `list`, `stop`, and `version` commands, runs the matching use case, and prints one
JSON line on success or one `media viewer:` line on failure. The command line contract is described in
[configuration and API](../../../../docs/reference/configuration-and-api.md).
