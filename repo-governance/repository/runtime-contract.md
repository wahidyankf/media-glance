---
description: >-
  Holds what the Neovim plugin, the viewer server, and the release binaries must keep true for users.
when_to_use: >-
  Use when changing the plugin, the server, the installer, the bundled assets, or the supported platforms.
---

# Runtime Contract

- Support Neovim 0.10 and later on macOS and Linux; release binaries target arm64 and amd64. Do not claim Windows
  support without its implementation and tests.
- Keep the user runtime to Lua, a prebuilt Go binary, and a browser. Opening the viewer must not build, download,
  require Node.js or a Go toolchain, or acquire a development resource reservation.
- Bundle pinned browser assets into the binary. Keep preview rendering available offline after installation.
- Install explicitly from the plugin's matching release, verify binary checksums and binary version/protocol, and
  publish the installed binary atomically.
- Preserve focused-file opening, external filesystem updates, media zoom, multiple-server isolation, and server
  shutdown when its owning editor exits.
