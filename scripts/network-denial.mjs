// Denies the network to a unit run where the host allows it (contract C21). The probe asks whether an unprivileged
// network namespace can be made. When it can, the unit command runs under unshare; when it cannot, the run goes on
// without it and says so in one line. The command runner and the platform are injected.
export const notFeasible = "network denial not feasible on this host";

export function networkDenialPrefix({ run, platform, log }) {
  if (
    platform === "linux" &&
    run("unshare", ["-rn", "true"], { stdio: "ignore" })?.status === 0
  )
    return ["unshare", "-rn", "--"];
  log(notFeasible);
  return [];
}
