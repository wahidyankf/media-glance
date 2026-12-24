import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const hostIo = { readFileSync, readdirSync, statSync };
// Files that the unit-js c8 run leaves out. gates.mjs passes these as --exclude patterns, and the inventory skips them
// too, so the two cannot drift. Test files are not source. The canonical checker is proved by checker-integration,
// which runs it from fixture copies that c8 cannot measure.
export const jsCoverageExcludes = ["scripts/*.test.mjs", "scripts/check-js-toolchain.mjs"];
const PERCENT_SCALE = 100;
const MINIMUM_PERCENT = 99;

// Coverage inventory and the 99% floor, per runtime (contract C15). A whole run
// checks all three runtimes; a runtime's entry checks only its own report.

/**
 * @param {string} file - A root-relative path.
 * @returns {boolean} True when a jsCoverageExcludes pattern names the file.
 */
function jsCoverageExcluded(file) {
  return jsCoverageExcludes.some((pattern) =>
    new RegExp(`^${pattern.replaceAll(".", String.raw`\.`).replaceAll("*", "[^/]*")}$`, "u").test(file)
  );
}

/** @param {string} root
 * @param {string} directory
 * @param {RegExp} suffix
 * @param {{readdirSync: (path: string, options: {withFileTypes: true}) => {name: string, isDirectory: () => boolean}[]}} [io]
 * @returns {string[]}
 */
export function inventory(root, directory, suffix, io = hostIo) {
  const result = [];
  const listing = io.readdirSync(path.join(root, directory), {
    withFileTypes: true,
  });
  for (const entry of listing.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const name = path.join(directory, entry.name);
    if (["vendor", "node_modules", ".git", ".deps", ".coverage", "worktrees", "build", "dist"].includes(entry.name)) {
      continue;
    }
    if (entry.isDirectory()) {
      result.push(...inventory(root, name, suffix, io));
    } else if (suffix.test(entry.name)) {
      result.push(name.split("\\").join("/"));
    }
  }
  return result;
}
/** @typedef {"go" | "lua" | "js"} Language
 * @typedef {Record<Language, string[]>} Sources
 * @typedef {{covered: number, total: number, percent: number}} Outcome
 * @typedef {{readdirSync: (path: string, options: {withFileTypes: true}) => {name: string, isDirectory: () => boolean}[],
 *   readFileSync: (path: string, encoding: "utf8") => string, statSync: (path: string) => {mtimeMs: number}}} CoverageIO
 */

/** @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value
 * @returns {value is {covered: number, total: number}}
 */
function isMetric(value) {
  return (
    isRecord(value) &&
    typeof value.covered === "number" &&
    typeof value.total === "number" &&
    Number.isInteger(value.covered) &&
    Number.isInteger(value.total) &&
    value.covered >= 0 &&
    value.total >= value.covered
  );
}

/** @param {string} text
 * @param {"lua" | "js"} lang
 * @param {string} root
 * @param {string[]} files
 * @returns {{covered: number, total: number, coveredFiles: Set<string>}}
 */
function readJsonCoverage(text, lang, root, files) {
  /** @type {unknown} */
  const report = JSON.parse(text);
  if (!isRecord(report)) {
    throw new TypeError(`Invalid ${lang} coverage report`);
  }
  const entries = lang === "lua" ? report.files : report;
  if (!isRecord(entries)) {
    throw new TypeError(`Invalid ${lang} coverage report`);
  }
  /** @type {Set<string>} */
  const coveredFiles = new Set();
  let covered = 0;
  let total = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (name === "total") {
      continue;
    }
    const normalized = name.startsWith(root) ? path.relative(root, name).split("\\").join("/") : name;
    let metric = data;
    if (lang === "js") {
      metric = isRecord(data) ? data.lines : undefined;
    }
    if (!isMetric(metric)) {
      throw new Error(`Invalid ${lang} coverage counts`);
    }
    if (!files.includes(normalized)) {
      throw new Error(`Unexpected ${lang} coverage source: ${normalized}`);
    }
    if (coveredFiles.has(normalized)) {
      throw new Error(`Duplicate ${lang} coverage source: ${normalized}`);
    }
    coveredFiles.add(normalized);
    covered += metric.covered;
    total += metric.total;
  }
  return { covered, coveredFiles, total };
}

/** @param {string} text
 * @param {string[]} files
 * @returns {{covered: number, total: number, coveredFiles: Set<string>}}
 */
function readGoCoverage(text, files) {
  /** @type {Set<string>} */
  const coveredFiles = new Set();
  let covered = 0;
  let total = 0;
  const lines = text.trim().split("\n");
  if (!/^mode: (?:set|count|atomic)$/u.test(lines[0] ?? "")) {
    throw new Error("Malformed Go coverage mode");
  }
  /** @type {Map<string, {count: number, covered: boolean}>} */
  const blocks = new Map();
  for (const line of lines.slice(1)) {
    const match = /^(?<file>.+):(?<block>\d+\.\d+,\d+\.\d+) (?<count>\d+) (?<covered>\d+)$/u.exec(line);
    if (!match?.groups?.file || !match.groups.block || !match.groups.count || !match.groups.covered) {
      throw new Error("Malformed Go coverage");
    }
    const file = match.groups.file.replace(/^github\.com\/wahidyankf\/media-glance\//u, "");
    if (!files.includes(file)) {
      throw new Error(`Unexpected go coverage source: ${file}`);
    }
    const count = Number(match.groups.count);
    const key = `${file}:${match.groups.block}`;
    const previous = blocks.get(key);
    if (previous && previous.count !== count) {
      throw new Error("Inconsistent Go coverage block");
    }
    blocks.set(key, {
      count,
      covered: (previous?.covered ?? false) || Number(match.groups.covered) > 0,
    });
    coveredFiles.add(file);
  }
  for (const block of blocks.values()) {
    total += block.count;
    if (block.covered) {
      covered += block.count;
    }
  }
  return { covered, coveredFiles, total };
}

/** @param {string} root
 * @param {CoverageIO} reader
 * @returns {Sources}
 */
function sourceInventory(root, reader) {
  const go = inventory(root, ".", /\.go$/u, reader).filter(
    (p) =>
      !p.includes("/worktrees/") &&
      !p.startsWith("worktrees/") &&
      !p.endsWith("_test.go") &&
      !p.startsWith("node_modules/")
  );
  const lua = inventory(root, "lua", /\.lua$/u, reader);
  const js = [
    ...inventory(root, "web", /\.js$/u, reader),
    ...inventory(root, "scripts", /\.mjs$/u, reader).filter((file) => !jsCoverageExcluded(file)),
    ...inventory(root, ".pi/extensions", /\.[cm]?[jt]s$/u, reader),
    ...inventory(root, ".opencode/plugins", /\.[cm]?[jt]s$/u, reader),
  ];
  return { go, js, lua };
}

/** @param {string} root
 * @param {number} since
 * @param {CoverageIO} [io]
 * @param {Sources} [sources]
 * @param {Language[]} [languages]
 * @returns {Partial<Record<Language, Outcome>>}
 */
export function checkCoverage(root, since, io, sources, languages = ["go", "lua", "js"]) {
  const reader = io ?? hostIo;
  const files = sources ?? sourceInventory(root, reader);
  const reports = {
    go: ".coverage/go.out",
    js: ".coverage/js/coverage-summary.json",
    lua: ".coverage/lua.json",
  };
  /** @type {Partial<Record<Language, Outcome>>} */
  const outcomes = {};
  for (const lang of languages) {
    const reportPath = path.join(root, reports[lang]);
    if (reader.statSync(reportPath).mtimeMs < since) {
      throw new Error(`${lang} coverage report is stale`);
    }
    const text = reader.readFileSync(reportPath, "utf8");
    const { covered, coveredFiles, total } =
      lang === "go" ? readGoCoverage(text, files.go) : readJsonCoverage(text, lang, root, files[lang]);
    if (files[lang].length === 0 || files[lang].some((file) => !coveredFiles.has(file))) {
      throw new Error(`${lang} coverage source inventory is incomplete`);
    }
    if (!total || covered * PERCENT_SCALE < total * MINIMUM_PERCENT) {
      throw new Error(`${lang} coverage below 99%: ${covered}/${total}`);
    }
    outcomes[lang] = { covered, percent: (covered / total) * PERCENT_SCALE, total };
  }
  return outcomes;
}
