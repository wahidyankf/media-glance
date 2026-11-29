import { fileURLToPath } from "node:url";
import { main } from "./tooling.mjs";

// Runs one command line and returns its exit status. The process entry below
// runs only when this file is the entry point, so a test can import the module
// and pass its own error output.
export function runCli(args, root, err) {
  const outcome = main(args, root);
  if (outcome.error) err(outcome.error);
  return outcome.code;
}

if (import.meta.main)
  process.exitCode = runCli(
    process.argv.slice(2),
    fileURLToPath(new URL("..", import.meta.url)),
    console.error,
  );
