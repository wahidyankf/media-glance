# Outbound adapters

Each package implements application ports with the operating system or a third-party library: `clock`, `diag`,
`fswatch` (fsnotify), `fsworkspace`, `ownerpipe`, `process`, `registryfs`, `render` (Goldmark and Chroma), and
`viewerclient`. Third-party libraries are imported only by the adapter that wraps them.
