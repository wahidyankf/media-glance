import { boot } from "./app.js";

// The page starts once a window exists. A test passes its own window to start.
/**
 * @param {import("./app.js").AppHost} [win]
 * @returns {ReturnType<typeof boot>} The viewer controller.
 */
export function start(win = globalThis.window) {
  return boot(win);
}

if (typeof window !== "undefined") {
  await start();
}
