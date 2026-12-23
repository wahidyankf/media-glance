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

// Each background task handles its own failure and never rejects. The set keeps every handle, so none is left unawaited.
const background = new Set<Promise<void>>();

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
          background.add(generate());
        }
      } catch (error: unknown) {
        warn(`warning: adapter generation stopped watching: ${String(error)}`);
      }
    };
    // OpenCode can create a project's first session before it loads the project's plugins, so loading generates too.
    background.add(generate());
    background.add(watch());
  },
};

export default generateAdaptersPlugin;
