// Generate this machine's agent adapters when OpenCode loads this project and when it creates a session here. The script
// bounds its own wait, reports its failure as one warning, and exits 0, so nothing here waits for it.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/generate-local-adapters.sh", import.meta.url));

interface Events {
  readonly subscribe: (filter: { readonly types: readonly string[] }) => AsyncIterable<unknown>;
}

interface ProcessResult {
  readonly stdout: string;
  readonly stderr: string;
}

type ProcessRunner = (command: string, args: readonly string[]) => Promise<ProcessResult>;

// OpenCode needs only the first argument; a unit test passes its own process runner and warning sink.
interface Host {
  readonly run?: ProcessRunner;
  readonly warn?: (message: string) => void;
}

// The background tasks that have not settled yet, keyed by the number each one was started with.
const background = new Map<number, Promise<void>>();
let startedTasks = 0;

// Runs a background task and reports its failure through warn, so no rejection goes unhandled. It leaves the map once it settles.
const track = async (
  work: () => Promise<void>,
  warn: (message: string) => void,
  release: () => void
): Promise<void> => {
  try {
    await work();
  } catch (error: unknown) {
    warn(`warning: adapter task failed: ${String(error)}`);
  } finally {
    release();
  }
};

// Starts a background task and keeps it in the map until it settles.
const keep = (work: () => Promise<void>, warn: (message: string) => void): void => {
  const id = startedTasks;
  startedTasks += 1;
  background.set(
    id,
    track(work, warn, () => {
      background.delete(id);
    })
  );
};

// The number of background tasks still running. A test reads it to check that finished tasks leave the map.
export const backgroundTaskCount = (): number => background.size;

// Runs a command and collects what it writes. A run that exits non-zero rejects with the stderr it left behind.
export const runProcess: ProcessRunner = async (command, args) =>
  new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code: number | null) => {
      if (code === 0) {
        resolve({ stderr, stdout });
      } else {
        reject(
          Object.assign(new Error(`Command failed: ${[command, ...args].join(" ")}\n${stderr}`), { stderr, stdout })
        );
      }
    });
  });

const writeWarning = (message: string): void => {
  process.stderr.write(`${message}\n`);
};

// The warning a failed run leaves: its stderr when it wrote any, else its error message.
const failureWarning = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return "";
  }
  const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr.trim() : "";
  return stderr || error.message;
};

// The generator's warning, or an empty string when it ran clean.
const generatorWarning = async (run: ProcessRunner): Promise<string> => {
  try {
    const result = await run("bash", [script]);
    return result.stderr.trim();
  } catch (error: unknown) {
    return failureWarning(error);
  }
};

const generateAdaptersPlugin = {
  id: "generate-adapters",
  setup: async ({ event }: { readonly event: Events }, host?: Host): Promise<void> => {
    const run: ProcessRunner = host?.run ?? runProcess;
    const warn = host?.warn ?? writeWarning;
    let running = false;
    const generate = async (): Promise<void> => {
      if (running) {
        return;
      }
      running = true;
      const warning = await generatorWarning(run);
      running = false;
      if (warning) {
        warn(warning);
      }
    };
    const watch = async (): Promise<void> => {
      try {
        for await (const _ of event.subscribe({ types: ["session.created"] })) {
          keep(generate, warn);
        }
      } catch (error: unknown) {
        warn(`warning: adapter generation stopped watching: ${String(error)}`);
      }
    };
    // OpenCode can create a project's first session before it loads the project's plugins, so loading generates too.
    keep(generate, warn);
    keep(watch, warn);
  },
};

export default generateAdaptersPlugin;
