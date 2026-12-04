// Pi's guard for this repository's protected paths. Every model tool call is judged by scripts/pi-guard.mjs, which asks
// the repository's policy endpoint, and a call that cannot be judged is refused. The judgement is loaded for each call,
// so that a missing or broken file refuses instead of leaving Pi without a guard. It enforces no resource boundary: this
// repository tracks no compute guard.
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const guard = new URL("../../scripts/pi-guard.mjs", import.meta.url);

export default function (pi) {
  pi.on("tool_call", async (event, ctx) => {
    let reason;
    try {
      const { judge } = await import(guard.href);
      reason = judge(root, ctx.cwd, event.toolName, event.input);
    } catch {
      reason =
        "Repository secret policy could not judge this call; tool refused.";
    }
    return reason ? { block: true, reason } : undefined;
  });
}
