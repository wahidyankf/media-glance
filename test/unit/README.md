# JavaScript unit tests

These node:test suites use jsdom for browser boundaries and injected adapters for build, release, tool bootstrap,
coverage, and gate decisions. An in-memory file system, a fixed clock, and fake subprocess runners stand in for the
disk, the clock, and processes, so no unit test reaches them. c8 measures every authored production JavaScript source
under `web/` and `scripts/`, excluding generated vendor files. These are separate from browser journeys.
