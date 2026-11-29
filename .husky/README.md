# Git hooks

Every hook is a one-line caller of the gate runner: `node scripts/cli.mjs gate <surface>`. The registry in
`scripts/gates.mjs` declares the entries of each surface, and the wiring check (`node scripts/cli.mjs wiring`) keeps
the hooks and workflows in step with it.

- The pre-commit hook formats staged files through lint-staged (Biome, Prettier, gofmt, `go mod edit`, StyLua, shfmt).
- The commit-msg hook lints the message against Conventional Commits through commitlint.
- The pre-push hook scans the pushed range for leaks with the public-safety scanner.

Tests and the full lint run in `npm run test:quick`, not in a hook. Do not bypass failed checks. The contributor setup
command activates this directory through `core.hooksPath`.
