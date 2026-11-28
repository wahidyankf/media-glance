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
  lua: [
    /\b(?:io|os)\.[A-Za-z_]\w*/,
    /\bvim\.(?:uv|loop)\.\w+\s*\(/,
    /\bvim\.(?:system|wait)\s*\(/,
    /\bvim\.fn\.(?:system|tempname|mkdir|writefile|readfile|delete|getcwd|getpid|jobstart|executable|filereadable|isdirectory|glob|readdir|expand|fnamemodify)\s*\(/,
    /\bvim\.cmd\.edit\b/,
    /\bvim\.cmd\s*\(?\s*['"]\s*edit\b/,
  ],
  js: [
    /\bDate\.now\s*\(/,
    /\bnew\s+Date\s*\(/,
    /\bMath\.random\s*\(/,
    /\bperformance\.now\s*\(/,
    /(?:\bcrypto\.)?\brandomUUID\s*\(|\bcrypto\.random\w*\s*\(/,
  ],
};

const comments = {
  lua: /^\s*--/,
  js: /^\s*(?:\/\/|\/\*|\*)/,
};

// The findings of one file, in line order. A line that is a comment is not scanned.
export function scanSource(path, text, language) {
  const found = [];
  text.split("\n").forEach((line, index) => {
    if (comments[language].test(line)) return;
    for (const rule of rules[language]) {
      const match = rule.exec(line);
      if (match) found.push({ path, line: index + 1, call: match[0].trim() });
    }
  });
  return found;
}

// The findings of every Lua unit spec, then of every JavaScript unit test, relative to the repository root.
export function hermeticFindings(io) {
  const unitTests = io
    .listDir("test/unit")
    .filter((name) => name.endsWith(".test.mjs"))
    .sort();
  return [
    ...luaUnitSpecs.flatMap((spec) =>
      scanSource(spec, io.readText(spec), "lua"),
    ),
    ...unitTests.flatMap((name) => {
      const path = `test/unit/${name}`;
      return scanSource(path, io.readText(path), "js");
    }),
  ];
}

// Prints each finding and returns 1, or prints a summary and returns 0.
export function runScan(io, out) {
  const found = hermeticFindings(io);
  for (const finding of found) {
    out(
      `${finding.path}:${finding.line}: banned call ${finding.call} in a unit test`,
    );
  }
  if (found.length > 0) return 1;
  const units = io
    .listDir("test/unit")
    .filter((name) => name.endsWith(".test.mjs"));
  out(
    `hermetic scan: ${luaUnitSpecs.length} Lua specs and ${units.length} JavaScript unit tests are clean`,
  );
  return 0;
}
