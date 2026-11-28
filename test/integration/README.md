# Git hook integration

This level also holds the browser journeys in `../browser`, which run through the `integration-js` entry. Each browser
scenario is bound by its Playwright spec in `../browser`, and the `node:test` files here do not repeat those journeys.
`behaviour-viewer.test.mjs` is the one exception: it binds the font-face scenario that `behaviour-viewer.spec.mjs` also
binds, because it checks that the stylesheet names exactly four families and that every face it declares is served from
the viewer's own origin, which the spec does not check.

The real Git fixture configures the tracked hooks through the public setup command and pushes to a temporary
local bare repository. It proves coverage failure in each runtime refuses transmission, then verifies that a
successful gate permits the push. Its npm stand-in tests the Git/hook boundary; coverage decisions have unit tests.
The bash hooks and the CLI entry point run here as real processes, because they read the disk and the environment.
