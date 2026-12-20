// Denies the network to a unit run where the host allows it (contract C21). On Linux the probe asks whether an
// unprivileged network namespace can be made. When it can, the unit command runs under unshare. When it cannot, a CI
// run fails, so the denial cannot vanish while the job passes; a local run goes on without it and says so in one line.
// macOS has no unshare, so its run goes on and prints the platform limit. The command runner, the platform, and the
// environment are injected.
export const notFeasible = "network denial not feasible on this host";
export const macosLimit = "network denial unavailable on macOS; the lint layer bans network calls in unit tests";

/**
 * @param {{run: (command: string, args: string[], options: {stdio: "ignore"}) => {status?: number | null} | undefined,
 *   platform: string, env?: NodeJS.ProcessEnv, log: (line: string) => void}} options
 * @returns {string[]}
 */
export function networkDenialPrefix({ run, platform, env = {}, log }) {
  if (platform === "darwin") {
    log(macosLimit);
    return [];
  }
  if (platform === "linux") {
    const probe = run("unshare", ["-rn", "true"], { stdio: "ignore" });
    if (probe?.status === 0) {
      return ["unshare", "-rn", "--"];
    }
    if (env.CI === "true") {
      throw new Error(
        `network denial unavailable in CI: unshare -rn true exited with ${probe?.status ?? "no status"}, so unit tests would run with network access`
      );
    }
  }
  log(notFeasible);
  return [];
}
