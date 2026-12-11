# Registry file adapter

`registryfs.go` keeps viewer registry records as private JSON files in the state directory. A record is written to a
temporary file and then linked under its identity, so a reader never sees a partial record.
