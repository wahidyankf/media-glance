// Pi's guard for this repository's protected paths. Every model tool call is judged by scripts/pi-guard.mjs, which asks
// the repository's policy endpoint, and a call that cannot be judged is refused. The judgement is loaded for each call,
// so that a missing or broken file refuses instead of leaving Pi without a guard. It enforces no resource boundary: this
// repository tracks no compute guard.
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const guard = new URL("../../scripts/pi-guard.mjs", import.meta.url);

// Pi passes only its API; a unit test passes its own loader.
/**
 * @typedef {{toolName: string, input: Record<string, unknown>}} ToolCall
 * @typedef {{cwd: string}} ToolContext
 * @typedef {{block: true, reason: string} | undefined} ToolDecision
 * @typedef {{on: (event: "tool_call", handler: (event: ToolCall, context: ToolContext) => Promise<ToolDecision>) => unknown}} PiToolPort
 * @typedef {{judge?: (root: string, cwd: string, tool: string, input: Record<string, unknown>) => string}} GuardModule
 */
/**
 * @param {PiToolPort} pi - Pi tool-call event port.
 * @param {(url: string) => Promise<GuardModule>} [load] - Guard module loader.
 * @returns {void} Registers the event callback.
 */
export default function guardToolCalls(pi, load = (url) => import(url)) {
  pi.on("tool_call", async (event, ctx) => {
    let reason;
    try {
      const { judge } = await load(guard.href);
      if (typeof judge !== "function") {
        throw new TypeError("Guard module has no judge");
      }
      reason = judge(root, ctx.cwd, event.toolName, event.input);
    } catch {
      reason = "Repository secret policy could not judge this call; tool refused.";
    }
    return reason ? { block: true, reason } : undefined;
  });
}
