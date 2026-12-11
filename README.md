# media-glance.nvim

👀 **Read your workspace in a browser without leaving your Neovim workflow.** Preview Markdown, Mermaid diagrams,
images, and other media beside a file explorer, with live updates from saved changes made by any editor or agent.

media-glance.nvim pairs a Lua plugin with a local Go server. Install its prebuilt binary once; the viewer bundles
its browser interface and Mermaid renderer. Opening a preview works offline for local files and needs no Node.js
or Go toolchain.

## Demo

![Search for a file, copy highlighted Python, and expand a Mermaid diagram](docs/assets/demo.gif)

The demo searches for a Python file, copies its highlighted source, then expands a Mermaid diagram and switches to
light mode. All sample content is invented. See the [recording details](docs/assets/README.md) or follow the
[first-preview tutorial](docs/tutorials/preview-your-first-document.md) at your own pace.

## Highlights

- 🎯 **Start with the file you are editing.** Open your current saved file and reveal it in the explorer sidebar.
- 📄 **Read rich documents.** Render Markdown tables, task lists, local images, links, and Mermaid diagrams.
- 🎨 **Read code comfortably.** Recognized source files and fenced code use syntax highlighting, with plain-text
  fallback for unknown or oversized files.
- 🔍 **Find files quickly.** Press **Ctrl+K** on any platform to search filenames and paths, including files in
  collapsed folders.
- 🧭 **Hide the explorer for more room.** Use the header button, or **⌘B** on macOS and **Ctrl+B** on Windows/Linux.
- 🕘 **Go back through opened files.** Ctrl+O and Ctrl+I step back and forward through the files you opened in this tab.
- 🔎 **Enlarge the media, keep the text size.** Zoom each image or diagram, fit it, or open an expanded view.
- 🔄 **See changes from outside Neovim.** Saved and atomic file replacements refresh the preview.
- 🧩 **Keep sessions independent.** Each Neovim session owns its server; exiting the editor stops it. Pick a running
  server to reopen it or stop it explicitly.

## Appearance

![Light theme with a focused synthetic Markdown file and Mermaid diagram](docs/assets/light-mode.png)

[View the dark theme](docs/assets/dark-mode.png). The initial mode follows your system preference; the visible
mode control lets you choose and remembers your choice. The light/dark images, [file finder](docs/assets/file-finder.png),
[expanded diagram](docs/assets/expanded-diagram.png), and [syntax-highlighted code with copy confirmation](docs/assets/code-copy.png)
use invented content from one small temporary workspace. The [styled ER diagram](docs/assets/er-styles.png) remains
an earlier example.

## Install

You need **Neovim 0.10 or later**, a browser, and **macOS or Linux on arm64 or amd64**. Explicit binary installation
also needs `curl` and either `shasum` or `sha256sum`. Windows is not supported.

Add this [lazy.nvim](https://lazy.folke.io/spec) spec to your plugin configuration:

```lua
{
  "wahidyankf/media-glance",
  tag = "v0.6.0",
  lazy = false,
  main = "media-glance",
  opts = {},
}
```

Install the plugin with your plugin manager, restart Neovim, then run:

```vim
:MediaGlanceInstall
```

The installer downloads the matching v0.6.0 binary for your platform, verifies its SHA-256 checksum and
version/protocol, and publishes it atomically in Neovim's cache. Installation is explicit: opening or listing
previews never downloads or builds anything. See [installation and upgrades](docs/how-to/install-and-upgrade.md)
for source builds and recovery from an interrupted installation.

## First preview

Open Neovim from the directory you want to browse, open a saved file inside it, and run:

```vim
:MediaGlanceOpen
```

The browser opens that file with the workspace explorer on the left. Save a change to the file, or let another
process update it: the preview refreshes while preserving document scroll and relevant media zoom.

| Command               | Action                                                                 |
| --------------------- | ---------------------------------------------------------------------- |
| Command               | Action                                                                 |
| --------------------- | ---------------------------------------------------------------------- |
| `:MediaGlanceOpen`    | Start or reuse this session's server and open the current saved file.  |
| `:MediaGlanceList`    | Pick a server and open your current file when it belongs to that root. |
| `:MediaGlanceClose`   | Pick a running server and stop it.                                     |
| `:MediaGlanceCopy`    | Pick a server and copy its URL for your current file (`:MediaCopy`).   |
| `:MediaGlanceInstall` | Download and verify the plugin's declared binary release.              |

With common picker providers, Enter confirms and Escape cancels. Server pickers use `vim.ui.select`; an installed
UI provider can supply the picker. The open, close, and copy lists show the workspace, owner PID, `[this session]`
when applicable, and the port at the end: `/workspace/notes | owner 1234 [this session] | :57300`.
Copy yanks the selected server URL, including the current-file query, to the system clipboard and notifies it;
it never starts or stops a server.
Fuzzy search depends on that provider: Telescope's `ui-select` extension lets you type a workspace or port to filter;
Neovim's native selector does not provide fuzzy search. The plugin creates no default Neovim mappings.
For example, add these mappings after plugin setup:

```lua
local media = require("media-glance")
vim.keymap.set("n", "<BS>wvmo", media.open, { desc = "Open workspace media" })
vim.keymap.set("n", "<BS>wvml", media.list, { desc = "List workspace media" })
vim.keymap.set("n", "<BS>wvmx", media.close, { desc = "Close workspace media" })
```

[Preview your first document](docs/tutorials/preview-your-first-document.md) walks through diagrams, external
updates, zoom, and cleanup in a temporary workspace.

## Workspace and media behavior

By default, the workspace is Neovim's **global working directory**, captured when the server starts. Changing
Neovim's directory later does not move an existing server. An unnamed buffer, missing file, or file outside that
root falls back to the root's `README.md`, then the explorer. List selection captures your file before the picker
opens, so the picker buffer does not replace your intended preview.

Images and Mermaid diagrams have independent **−**, **+**, **Fit**, and **Expand** controls. Zoom ranges from
25% to 800% relative to fit; scroll inside enlarged media to explore it. Escape closes the expanded view and
returns focus. The document column allows up to 123ch without changing text size.

The viewer starts with your system’s light or dark appearance. **Light mode** / **Dark mode** lets you override it;
the browser remembers your choice for that viewer origin. Diagrams follow the theme, and images keep their colors.
HTTP/HTTPS document links open with a native new-tab target and no viewer referrer; browser preferences decide
whether that target becomes a tab or window. A bundled eye icon identifies the viewer tab.

Fenced code blocks and recognized source files have syntax highlighting and a **Copy** button. Copy preserves the
exact source, including tabs and newlines, and reports success or failure beside the button. Unknown languages and
oversized files remain plain text. The browser file finder opens with **Ctrl+K** on every platform; it searches
names and relative paths in collapsed folders too. Ctrl+O and Ctrl+I step through the files opened in this tab. These
browser shortcuts do not add Neovim mappings. The page header holds the sidebar toggle and theme selection;
expanded media has only its media controls.

Mermaid labels use semibold text and follow the selected light or dark theme. Explicit colors and font weights in a
diagram remain in effect.

The viewer bundles free, open fonts under the SIL Open Font License: Source Serif 4 for prose, Source Sans 3 for
controls and diagrams, Source Code Pro for code, and STIX Two Math for supported Mermaid math. No font purchase
is required; all files load locally from the binary. [Font sources and licenses](web/fonts/README.md) record the
immutable upstream files. Explicit ER diagram fills apply to every attribute row, retaining the author’s text colors.

The sidebar loads folders as you expand them. Live updates watch the selected file, referenced local assets, and
visible directories rather than recursively indexing the entire workspace. The explorer skips `.git`,
`node_modules`, `.cache`, and `worktrees`. See [supported media and limits](docs/reference/preview-behavior.md)
for file types, browser codec requirements, and watcher limits.

The sidebar can be hidden with **Hide sidebar** in the header, or with **⌘B** on macOS and **Ctrl+B** on
Windows/Linux. The browser remembers a hidden sidebar for this viewer origin, and the document keeps its scroll
position. Drag the sidebar's right edge to resize it, or double-click the edge to restore the default
width (17rem, or 11rem in a window 700px wide or narrower). The width is remembered for this viewer origin.

## Configuration

```lua
require("media-glance").setup({
  root = function() return vim.fn.getcwd(-1, -1) end,
  state_dir = vim.fn.stdpath("state") .. "/media-glance",
  cache_dir = vim.fn.stdpath("cache") .. "/media-glance",
  -- binary = "/absolute/path/to/media-glance",
})
```

The defaults work without configuration. Use `root` to integrate your own workspace detection and `binary` for an
explicit source build. The Lua API exposes `setup`, `open`, `list`, `close`, `shutdown`, and `install`.
[Configuration and API reference](docs/reference/configuration-and-api.md) covers every option and command.

## Local access and lifecycle

Servers bind only to `127.0.0.1`, selecting an available port in **57300–57399** by binding it. Occupied ports are
skipped. Multiple editor sessions can serve different workspaces independently.

The server authenticates routes, validates host/origin headers, and confines file and symlink access to the workspace.
Raw Markdown HTML is escaped, and document scripts do not run. **Keep viewer URLs private:** they contain a session
access token. Anyone with a token and local access can read files in that workspace; the explorer's hidden folders
are not access restrictions. Remote images in documents can still contact their external hosts.

Closing a browser tab leaves its server available until you stop it or exit its owning Neovim session.
[How sessions and live updates work](docs/explanation/sessions-and-live-updates.md) explains ownership and cleanup.

## Documentation and support

Open `:help media-glance.nvim` inside Neovim, or browse the [documentation index](docs/README.md).

The `doc/` directory contains Vimdoc `.txt` help files that Neovim indexes for `:help`.
The `docs/` directory contains Markdown tutorials, guides, and reference pages for GitHub or a browser.

| Section                                   | Use it when                                                         |
| ----------------------------------------- | ------------------------------------------------------------------- |
| [Tutorials](docs/tutorials/README.md)     | You want a complete first preview.                                  |
| [How-to guides](docs/how-to/README.md)    | You need installation, workspace control, or troubleshooting steps. |
| [Reference](docs/reference/README.md)     | You need an exact option, command, file type, or limit.             |
| [Explanation](docs/explanation/README.md) | You want to understand sessions, watching, and access boundaries.   |

For a problem, start with [troubleshooting](docs/how-to/troubleshoot.md). Report reproducible issues through
[GitHub Issues](https://github.com/wahidyankf/media-glance/issues); include your platform, Neovim version, plugin
tag or commit, and the error message. Remove viewer tokens and private workspace content from reports.

## Memory use

In a v0.1.1 measurement on macOS arm64, each Go server used roughly **12–20 MiB of resident memory (RSS)**:
about 12 MiB idle and 19 MiB after browsing documents or processing repeated external saves. The workloads used
a workspace with about 22,000 files and a synthetic workspace with Mermaid and an SVG image. This measures the
server process only; Neovim and browser memory are additional. Usage varies with documents, media, and platform.
See the [measurement scope](docs/explanation/sessions-and-live-updates.md#memory-measurement-scope) for the workload
and resource regression checks.

## Contributing and license

External contributions are currently closed. Forks remain welcome under the MIT license.

[CONTRIBUTING.md](CONTRIBUTING.md) covers native development tools, hooks, complete checks, and releases. The
[Go server architecture](docs/reference/architecture.md) describes the server's ports-and-adapters layout.
Go, Lua, and JavaScript each have an independent **99% unit coverage gate**, with separate integration, Neovim,
and browser tests. Changes reach `main` through pull requests with required CI.

media-glance.nvim is available under the [MIT license](LICENSE). Bundled dependency notices are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
