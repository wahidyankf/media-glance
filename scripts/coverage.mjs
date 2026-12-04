import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Coverage inventory and the 99% floor, per runtime (contract C15). A whole run
// checks all three runtimes; a runtime's entry checks only its own report.

export function inventory(root, directory, suffix, io = { readdirSync }) {
  const result = [];
  const listing = io.readdirSync(join(root, directory), {
    withFileTypes: true,
  });
  for (const entry of listing.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = join(directory, entry.name);
    if (
      [
        "vendor",
        "node_modules",
        ".git",
        ".deps",
        ".coverage",
        "worktrees",
        "build",
        "dist",
      ].includes(entry.name)
    )
      continue;
    if (entry.isDirectory()) result.push(...inventory(root, name, suffix, io));
    else if (suffix.test(entry.name)) result.push(name.split("\\").join("/"));
  }
  return result;
}
export function checkCoverage(
  root,
  since,
  io = { readFileSync, statSync, readdirSync },
  sources,
  languages = ["go", "lua", "js"],
) {
  const files = sources ?? {
    go: inventory(root, ".", /\.go$/, io).filter(
      (p) =>
        !p.includes("/worktrees/") &&
        !p.startsWith("worktrees/") &&
        !p.endsWith("_test.go") &&
        !p.startsWith("node_modules/"),
    ),
    lua: inventory(root, "lua", /\.lua$/, io),
    js: [
      ...inventory(root, "web", /\.js$/, io),
      ...inventory(root, "scripts", /\.mjs$/, io),
      ...inventory(root, ".pi/extensions", /\.[cm]?[jt]s$/, io),
      ...inventory(root, ".opencode/plugins", /\.[cm]?[jt]s$/, io),
    ],
  };
  const reports = {
    go: ".coverage/go.out",
    lua: ".coverage/lua.json",
    js: ".coverage/js/coverage-summary.json",
  };
  const outcomes = {};
  for (const lang of languages) {
    const path = join(root, reports[lang]);
    if (io.statSync(path).mtimeMs < since)
      throw new Error(`${lang} coverage report is stale`);
    const coveredFiles = new Map();
    let covered = 0,
      total = 0;
    if (lang === "go") {
      const lines = io.readFileSync(path, "utf8").trim().split("\n");
      if (!/^mode: (set|count|atomic)$/.test(lines[0]))
        throw new Error("Malformed Go coverage mode");
      const blocks = new Map();
      for (const line of lines.slice(1)) {
        const match = line.match(/^(.+):(\d+\.\d+,\d+\.\d+) (\d+) (\d+)$/);
        if (!match) throw new Error("Malformed Go coverage");
        const file = match[1].replace(
          /^github\.com\/wahidyankf\/media-glance\//,
          "",
        );
        if (!files.go.includes(file))
          throw new Error(`Unexpected go coverage source: ${file}`);
        const count = Number(match[3]);
        const key = `${file}:${match[2]}`;
        const previous = blocks.get(key);
        if (previous && previous.count !== count)
          throw new Error("Inconsistent Go coverage block");
        blocks.set(key, {
          count,
          covered: Boolean(previous?.covered || Number(match[4]) > 0),
        });
        coveredFiles.set(file, true);
      }
      for (const block of blocks.values()) {
        total += block.count;
        if (block.covered) covered += block.count;
      }
    } else {
      const report = JSON.parse(io.readFileSync(path, "utf8"));
      const entries = lang === "lua" ? report.files : report;
      for (const [name, data] of Object.entries(entries)) {
        if (name === "total") continue;
        const normalized = name.startsWith(root)
          ? relative(root, name).split("\\").join("/")
          : name;
        const metric = lang === "lua" ? data : data.lines;
        if (
          !metric ||
          !Number.isInteger(metric.covered) ||
          !Number.isInteger(metric.total) ||
          metric.covered < 0 ||
          metric.total < metric.covered
        )
          throw new Error(`Invalid ${lang} coverage counts`);
        if (!files[lang].includes(normalized))
          throw new Error(`Unexpected ${lang} coverage source: ${normalized}`);
        coveredFiles.set(normalized, true);
        covered += metric.covered;
        total += metric.total;
      }
    }
    if (
      !files[lang].length ||
      files[lang].some((file) => !coveredFiles.has(file))
    )
      throw new Error(`${lang} coverage source inventory is incomplete`);
    if (!total || covered * 100 < total * 99)
      throw new Error(`${lang} coverage below 99%: ${covered}/${total}`);
    outcomes[lang] = { covered, total, percent: (covered / total) * 100 };
  }
  return outcomes;
}
