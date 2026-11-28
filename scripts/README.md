# Development tooling

`cli.mjs` exposes the package commands through `tooling.mjs`. `gates.mjs` declares every gate entry, `gate-runner.mjs`
runs them, and `wiring.mjs` checks that hooks and workflows dispatch them. `command.mjs` stops failed subprocesses.
`coverage.mjs` holds the per-runtime 99% floor.
`tools.mjs` explicitly installs checksum-verified development tools; checks never download or install automatically.

Each unit entry generates fresh reports, validates the complete authored-source inventory of its runtime, and
enforces 99% independently for Go statements and Lua/JavaScript executable lines. The build stages pinned renderer modules
without source maps, isolates vendored Go source, and embeds assets into the server. Release builds create the four
macOS/Linux executables and checksum files. See the root contributor guide for commands and prerequisites.

The pinned Mermaid 11.16.1 staging step applies one fail-closed ER compatibility patch: explicit class/node fills
cover attribute rows; unstyled rows keep normal theme stripes. It verifies the exact expression occurs once before
changing the copied graph. Installed upstream files remain unchanged. Update the patch only after inspecting a
changed renderer and rerunning the style-preservation regressions.
