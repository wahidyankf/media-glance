import { basename, dirname, isAbsolute, join } from "node:path";

// An in-memory file system with the io shape the scripts take. A unit test names
// every path it reads or writes, so nothing reaches the disk. Missing paths fail
// with the disk error codes, so a test can match the same messages.
export function memoryFs() {
  const files = new Map();
  const dirs = new Set(["/"]);
  const modes = new Map();
  let made = 0;
  const fail = (code, op, path) =>
    Object.assign(new Error(code + ": " + op + " '" + path + "'"), { code });
  const addDirs = (path) => {
    if (!isAbsolute(path)) throw new Error("needs an absolute path: " + path);
    for (let at = path; !dirs.has(at); at = dirname(at)) dirs.add(at);
  };
  const requireDir = (path, op) => {
    if (!dirs.has(path)) throw fail("ENOENT", op, path);
  };
  const children = (dir) => {
    const names = new Set();
    for (const path of [...files.keys(), ...dirs])
      if (path !== dir && dirname(path) === dir) names.add(basename(path));
    return [...names].sort();
  };
  const io = {
    mkdirSync(path, options = {}) {
      if (files.has(path)) throw fail("EEXIST", "mkdir", path);
      if (dirs.has(path)) {
        if (options.recursive) return;
        throw fail("EEXIST", "mkdir", path);
      }
      if (!options.recursive) requireDir(dirname(path), "mkdir");
      addDirs(path);
    },
    mkdtempSync(prefix) {
      requireDir(dirname(prefix), "mkdtemp");
      made += 1;
      const path = prefix + made;
      dirs.add(path);
      return path;
    },
    writeFileSync(path, data) {
      if (dirs.has(path)) throw fail("EISDIR", "open", path);
      requireDir(dirname(path), "open");
      files.set(path, Buffer.from(data));
    },
    readFileSync(path, encoding) {
      if (!files.has(path)) throw fail("ENOENT", "open", path);
      const data = files.get(path);
      return encoding ? data.toString(encoding) : Buffer.from(data);
    },
    statSync(path) {
      if (dirs.has(path)) return { mtimeMs: 0, isDirectory: () => true };
      if (!files.has(path)) throw fail("ENOENT", "stat", path);
      return { mtimeMs: 0, isDirectory: () => false };
    },
    readdirSync(path, options = {}) {
      requireDir(path, "scandir");
      const names = children(path);
      if (!options.withFileTypes) return names;
      return names.map((name) => {
        const full = join(path, name);
        return { name, isDirectory: () => dirs.has(full) };
      });
    },
    cpSync(source, destination) {
      if (!files.has(source)) throw fail("ENOENT", "copyfile", source);
      io.writeFileSync(destination, files.get(source));
    },
    chmodSync(path, mode) {
      if (!files.has(path)) throw fail("ENOENT", "chmod", path);
      modes.set(path, mode);
    },
    rmSync(path, options = {}) {
      if (!files.has(path) && !dirs.has(path)) {
        if (options.force) return;
        throw fail("ENOENT", "rm", path);
      }
      if (files.has(path)) {
        files.delete(path);
        modes.delete(path);
        return;
      }
      if (!options.recursive) throw fail("ERR_FS_EISDIR", "rm", path);
      const inside = (p) => p === path || p.startsWith(path + "/");
      for (const file of [...files.keys()])
        if (inside(file)) files.delete(file);
      for (const dir of [...dirs]) if (inside(dir)) dirs.delete(dir);
    },
    existsSync(path) {
      return files.has(path) || dirs.has(path);
    },
    list() {
      return [...files.keys(), ...dirs].sort();
    },
    modeOf(path) {
      return modes.get(path);
    },
  };
  return io;
}
