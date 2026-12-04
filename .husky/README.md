# Git hooks

Every gate hook is a one-line caller of the gate runner: `node scripts/cli.mjs gate <surface>`. The registry in
`scripts/gates.mjs` declares the entries of each surface, and the wiring check (`node scripts/cli.mjs wiring`) keeps
the hooks and workflows in step with it.

- The pre-commit hook formats staged files through lint-staged (Biome, Prettier, gofmt, `go mod edit`, StyLua, shfmt),
  then runs the tracked-path guard, which refuses a secret or machine-local path in the Git index.
- The commit-msg hook lints the message against Conventional Commits through commitlint.
- The pre-push hook scans the pushed range for leaks with the public-safety scanner.

The `post-merge` and `post-checkout` hooks are no gates and call no gate runner. They run
`scripts/generate-local-adapters.sh`, which generates this machine's coding-agent adapters and never fails the Git
operation.

Tests and the full lint run in `npm run test:quick`, not in a hook. Do not bypass failed checks. The contributor setup
command activates this directory through `core.hooksPath`.
