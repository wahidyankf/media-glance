# Git hook integration

This level also holds the browser journeys in `../browser`, which run through the `integration-js` entry.

The real Git fixture configures the tracked hooks through the public setup command and pushes to a temporary
local bare repository. It proves coverage failure in each runtime refuses transmission, then verifies that a
successful gate permits the push. Its npm stand-in tests the Git/hook boundary; coverage decisions have unit tests.
The bash hooks and the CLI entry point run here as real processes, because they read the disk and the environment.
