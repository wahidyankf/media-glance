// Generate this machine's agent adapters when OpenCode loads this project and when it creates a session here. The script
// bounds its own wait, reports its failure as one warning, and exits 0, so nothing here waits for it.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/generate-local-adapters.sh", import.meta.url));

type Events = {
  readonly subscribe: (filter: { readonly types: readonly string[] }) => AsyncIterable<unknown>;
};

// OpenCode needs only the first argument; a unit test passes its own process runner and warning sink.
type Host = {
  readonly run?: (
    command: string,
    args: readonly string[],
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ) => unknown;
  readonly warn?: (message: string) => void;
};

export default {
  id: "generate-adapters",
  setup: async ({ event }: { readonly event: Events }, host?: Host): Promise<void> => {
    const run = host?.run ?? execFile;
    const warn = host?.warn ?? console.warn;
    let running = false;
    const generate = (): void => {
      if (running) return;
      running = true;
      run("bash", [script], (error, _stdout, stderr) => {
        running = false;
        const warning = stderr.trim() || error?.message;
        if (warning) warn(warning);
      });
    };
    // OpenCode can create a project's first session before it loads the project's plugins, so loading generates too.
    generate();
    void (async () => {
      for await (const _created of event.subscribe({
        types: ["session.created"],
      }))
        generate();
    })().catch((error: unknown) => warn(`warning: adapter generation stopped watching: ${error}`));
  },
};
