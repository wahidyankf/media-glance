# Configuration and Lua API

The public module is `require("media-glance")`. Call `setup` before using commands; it creates commands and
`VimLeavePre` cleanup without starting a server or installing a binary.

## Options

```lua
require("media-glance").setup({
  root = function() return vim.fn.getcwd(-1, -1) end,
  state_dir = vim.fn.stdpath("state") .. "/media-glance",
  cache_dir = vim.fn.stdpath("cache") .. "/media-glance",
  -- binary = "/absolute/path/to/media-glance",
})
```

| Option      | Default                               | Meaning                                                        |
| ----------- | ------------------------------------- | -------------------------------------------------------------- |
| `root`      | Function returning global cwd         | Resolve the workspace when starting an owned server.           |
| `binary`    | Versioned cache executable            | Optional explicit executable path, for example a source build. |
| `state_dir` | `stdpath("state") .. "/media-glance"` | Private server registry directory.                             |
| `cache_dir` | `stdpath("cache") .. "/media-glance"` | Parent of versioned binaries and install locks.                |

`binary`, `state_dir`, and `cache_dir` are optional strings. Use absolute paths for directory and executable
overrides. The root must resolve to an existing directory. The default callback returns `vim.fn.getcwd(-1, -1)`.
`root` must be callable and return a string; callback failures produce a notification. It does not run when
reopening an already owned server. The default binary is `cache_dir/v0.6.0/media-glance` in this release.

A `setup` call replaces the option table; it does not merge with options from an earlier call. Configure before
starting a server. Existing roots stay fixed, and changing registry options while a server is active can make list
commands look in a different registry.

There are no default mappings, port options, or automatic Git-root detection. Server selection uses `vim.ui.select`.
The browser shortcuts are **Ctrl+K** for the file finder on every platform, and **⌘B** for the sidebar on macOS. On
Windows/Linux the sidebar is **Ctrl+B**. Ctrl+O and Ctrl+I step through opened files. They do not add a Neovim mapping.
See [viewer shortcuts](shortcuts.md). The browser stores the sidebar visibility as `media-glance.sidebar` and a dragged
sidebar width in CSS pixels as `media-glance.sidebar-width`, both per viewer origin. The file history adds no storage
key: it lives in memory for each viewer tab, and a reload starts a new one.

## Commands and functions

| Command               | Lua function     | Behavior                                                            |
| --------------------- | ---------------- | ------------------------------------------------------------------- |
| `:MediaGlanceOpen`    | `open()`         | Start or reuse this session's server and open a focused saved file. |
| `:MediaGlanceList`    | `list()`         | Discover validated servers and open the selected instance.          |
| `:MediaGlanceClose`   | `close()`        | Discover validated servers and stop the selected instance.          |
| `:MediaGlanceCopy`    | `copy()`         | Discover validated servers and copy the selected instance URL.      |
| `:MediaCopy`          | `copy()`         | Alias of `:MediaGlanceCopy`.                                        |
| `:MediaGlanceInstall` | `install()`      | Download, verify, and atomically install the matching release.      |
| No command            | `shutdown()`     | Stop only this session's owned server through its ownership pipe.   |
| No command            | `setup(options)` | Register commands and exit cleanup; replace configuration.          |

`install()` returns `path, nil` on success or `nil, failure` for an expected installation failure. It also sends a
Neovim notification. It operates on `cache_dir` even when `binary` overrides the runtime executable.
The other functions return no result; startup, browser-open, list, and stop failures produce notifications.

Open/list/close use asynchronous jobs or subprocess callbacks. `install()` waits for its download and verification
steps to finish. `shutdown()` initiates cleanup; it does not wait for the server's exit callback. Normal editor exit waits for the
owned server to stop, up to 10 seconds.

The list orders this session's owned server first, then other servers by port. The open, close, and copy lists
display `root | owner PID [this session] | :port`, omitting `[this session]` for other sessions. The port appears at
the end.
Selection opens the file captured before the picker, if that
file belongs to the selected root. Otherwise it falls back to root `README.md`, then the explorer. Copy yanks that
same URL to the system clipboard (`+` register) and notifies the URL at INFO level; when the clipboard is
unavailable the notification still carries the URL text for manual copying. Copy never starts, restarts, or stops a
server.

## Installed binary and protocol

The installer targets binary release v0.6.0 and protocol 1. It executes
`version --json` and requires both
values to match before publishing the binary. The CLI reports:

```json
{ "version": "v0.6.0", "protocol": 1 }
```

Readiness, list, and stop records use protocol version 1; the plugin validates their shapes and identity before
acting on them. Configure a source-built binary from matching source rather than assuming an arbitrary executable
is compatible. The CLI is the plugin's server boundary; contributor implementation details live in the source.

The authenticated browser API returns `html` alongside `text` for source files when syntax highlighting succeeds;
`text` remains the exact file content. `GET api/search?q=<query>` returns `{"entries":[{"name":"…","path":"…"}],
"incomplete":false}`. Empty queries return an empty list, queries over 256 Unicode characters receive HTTP 400, and
search returns at most 50 ranked results. Partial scans set `incomplete` to true.

## Timeouts

- Server readiness: 30 seconds, then the plugin initiates shutdown.
- List and stop subprocesses: 10 seconds each.
- Each installer download: 10-second connection timeout and 60-second transfer limit.
- Installer binary version probe: 5 seconds.

A failed or interrupted installation never substitutes an unverified download for the installed executable.
An interrupted process can leave an install lock; use the [recovery guide](../how-to/install-and-upgrade.md).
