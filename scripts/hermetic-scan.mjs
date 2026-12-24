// Finds calls of impure APIs in the unit tests, which no stock linter bans in these runtimes (contract C21). The
// Lua unit specs and the JavaScript unit tests are scanned by text: a finding names the path, the line, and the call.
// Assigning a stub is allowed, because only a dotted call reaches the real API. The file reader is injected, so the
// scan's own tests run without a file system.

export const luaUnitSpecs = [
  "test/lua/unit.lua",
  "test/lua/core.lua",
  "test/lua/installer.lua",
  "test/lua/failures.lua",
  "test/lua/copy.lua",
  "test/lua/behaviour-unit.lua",
  "test/lua/memory-host.lua",
];

const rules = {
  js: [
    /\bDate\.now\s*\(/u,
    /\bnew\s+Date\s*\(/u,
    /\bMath\.random\s*\(/u,
    /\bperformance\.now\s*\(/u,
    /(?:\bcrypto\.)?\brandomUUID\s*\(|\bcrypto\.random\w*\s*\(/u,
  ],
  lua: [
    /\b(?:io|os)\.[A-Za-z_]\w*/u,
    /\bvim\.(?:uv|loop)\.\w+\s*\(/u,
    /\bvim\.(?:system|wait)\s*\(/u,
    /\bvim\.fn\.(?:system|tempname|mkdir|writefile|readfile|delete|getcwd|getpid|jobstart|executable|filereadable|isdirectory|glob|readdir|expand|fnamemodify)\s*\(/u,
    /\bvim\.cmd\.edit\b/u,
    /\bvim\.cmd\s*\(?\s*['"]\s*edit\b/u,
  ],
};

const comments = {
  js: /^\s*(?:\/\/|\/\*|\*)/u,
  lua: /^\s*--/u,
};

/** @typedef {{path: string, line: number, call: string}} Finding
 * @typedef {{listDir: (path: string) => string[], readText: (path: string) => string}} ScanIO
 */

// The findings of one file, in line order. A line that is a comment is not scanned.
/** @param {string} path
 * @param {string} text
 * @param {"js" | "lua"} language
 * @returns {Finding[]}
 */
export function scanSource(path, text, language) {
  const found = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (comments[language].test(line)) {
      continue;
    }
    for (const rule of rules[language]) {
      const match = rule.exec(line);
      if (match) {
        found.push({ call: match[0].trim(), line: index + 1, path });
      }
    }
  }
  return found;
}

// The findings of every Lua unit spec, then of every JavaScript unit test, relative to the repository root.
/** @param {ScanIO} io
 * @returns {Finding[]}
 */
export function hermeticFindings(io) {
  const unitTests = io
    .listDir("test/unit")
    .filter((name) => name.endsWith(".test.mjs"))
    .toSorted();
  return [
    ...luaUnitSpecs.flatMap((spec) => scanSource(spec, io.readText(spec), "lua")),
    ...unitTests.flatMap((name) => {
      const path = `test/unit/${name}`;
      return scanSource(path, io.readText(path), "js");
    }),
  ];
}

// Prints each finding and returns 1, or prints a summary and returns 0.
/** @param {ScanIO} io
 * @param {(message: string) => void} out
 * @returns {number}
 */
export function runScan(io, out) {
  const found = hermeticFindings(io);
  for (const finding of found) {
    out(`${finding.path}:${finding.line}: banned call ${finding.call} in a unit test`);
  }
  if (found.length > 0) {
    return 1;
  }
  const units = io.listDir("test/unit").filter((name) => name.endsWith(".test.mjs"));
  out(`hermetic scan: ${luaUnitSpecs.length} Lua specs and ${units.length} JavaScript unit tests are clean`);
  return 0;
}
