import nodePath from "node:path";

/** @typedef {{name: string, isDirectory: () => boolean}} MemoryEntry */

/**
 * @param {string} code
 * @param {string} op
 * @param {string} path
 * @returns {Error & {code: string}}
 */
function fail(code, op, path) {
  return Object.assign(new Error(`${code}: ${op} '${path}'`), { code });
}

/**
 * @param {string} first
 * @param {string} second
 * @returns {number} The same code-unit ordering as the default string sort.
 */
function compareNames(first, second) {
  if (first === second) {
    return 0;
  }
  return first < second ? -1 : 1;
}

// An in-memory file system with the io shape the scripts take. A unit test names
// every path it reads or writes, so nothing reaches the disk. Missing paths fail
// with the disk error codes, so a test can match the same messages.
export function memoryFs() {
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  const dirs = new Set(["/"]);
  /** @type {Map<string, number>} */
  const modes = new Map();
  let made = 0;

  /** @param {string} path */
  function addDirs(path) {
    if (!nodePath.isAbsolute(path)) {
      throw new Error(`needs an absolute path: ${path}`);
    }
    for (let at = path; !dirs.has(at); at = nodePath.dirname(at)) {
      dirs.add(at);
    }
  }

  /**
   * @param {string} path
   * @param {string} op
   */
  function requireDir(path, op) {
    if (!dirs.has(path)) {
      throw fail("ENOENT", op, path);
    }
  }

  /**
   * @param {string} dir
   * @returns {string[]}
   */
  function children(dir) {
    /** @type {Set<string>} */
    const names = new Set();
    for (const path of [...files.keys(), ...dirs]) {
      if (path !== dir && nodePath.dirname(path) === dir) {
        names.add(nodePath.basename(path));
      }
    }
    return [...names].toSorted(compareNames);
  }

  /**
   * @overload
   * @param {string} path
   * @param {BufferEncoding} encoding
   * @returns {string}
   */
  /**
   * @overload
   * @param {string} path
   * @returns {Buffer}
   */
  /**
   * @param {string} path
   * @param {BufferEncoding} [encoding]
   * @returns {string | Buffer}
   */
  function readFileSync(path, encoding) {
    const data = files.get(path);
    if (!data) {
      throw fail("ENOENT", "open", path);
    }
    return encoding ? data.toString(encoding) : Buffer.from(data);
  }

  /**
   * @overload
   * @param {string} path
   * @param {{withFileTypes: true}} options
   * @returns {MemoryEntry[]}
   */
  /**
   * @overload
   * @param {string} path
   * @param {{withFileTypes?: false}} [options]
   * @returns {string[]}
   */
  /**
   * @param {string} path
   * @param {{withFileTypes?: boolean}} [options]
   * @returns {string[] | MemoryEntry[]}
   */
  function readdirSync(path, options = {}) {
    requireDir(path, "scandir");
    const names = children(path);
    if (!options.withFileTypes) {
      return names;
    }
    return names.map((name) => {
      const full = nodePath.join(path, name);
      return { isDirectory: () => dirs.has(full), name };
    });
  }

  const io = {
    /**
     * @param {string} path
     * @param {number} mode
     */
    chmodSync(path, mode) {
      if (!files.has(path)) {
        throw fail("ENOENT", "chmod", path);
      }
      modes.set(path, mode);
    },
    /**
     * @param {string} source
     * @param {string} destination
     */
    cpSync(source, destination) {
      const data = files.get(source);
      if (!data) {
        throw fail("ENOENT", "copyfile", source);
      }
      io.writeFileSync(destination, data);
    },
    /**
     * @param {string} path
     * @returns {boolean}
     */
    existsSync(path) {
      return files.has(path) || dirs.has(path);
    },
    /** @returns {string[]} */
    list() {
      return [...files.keys(), ...dirs].toSorted(compareNames);
    },
    /**
     * @param {string} path
     * @param {{recursive?: boolean}} [options]
     */
    mkdirSync(path, options = {}) {
      if (files.has(path)) {
        throw fail("EEXIST", "mkdir", path);
      }
      if (dirs.has(path)) {
        if (options.recursive) {
          return;
        }
        throw fail("EEXIST", "mkdir", path);
      }
      if (!options.recursive) {
        requireDir(nodePath.dirname(path), "mkdir");
      }
      addDirs(path);
    },
    /**
     * @param {string} prefix
     * @returns {string}
     */
    mkdtempSync(prefix) {
      requireDir(nodePath.dirname(prefix), "mkdtemp");
      made += 1;
      const path = prefix + made;
      dirs.add(path);
      return path;
    },
    /**
     * @param {string} path
     * @returns {number | undefined}
     */
    modeOf(path) {
      return modes.get(path);
    },
    readFileSync,
    readdirSync,
    /**
     * @param {string} path
     * @param {{force?: boolean, recursive?: boolean}} [options]
     */
    rmSync(path, options = {}) {
      if (!files.has(path) && !dirs.has(path)) {
        if (options.force) {
          return;
        }
        throw fail("ENOENT", "rm", path);
      }
      if (files.has(path)) {
        files.delete(path);
        modes.delete(path);
        return;
      }
      if (!options.recursive) {
        throw fail("ERR_FS_EISDIR", "rm", path);
      }
      /**
       * @param {string} p
       * @returns {boolean}
       */
      const inside = (p) => p === path || p.startsWith(`${path}/`);
      for (const file of files.keys()) {
        if (inside(file)) {
          files.delete(file);
          modes.delete(file);
        }
      }
      for (const dir of dirs) {
        if (inside(dir)) {
          dirs.delete(dir);
        }
      }
    },
    /**
     * @param {string} path
     * @returns {{isDirectory: () => boolean, mtimeMs: number}}
     */
    statSync(path) {
      if (dirs.has(path)) {
        return { isDirectory: () => true, mtimeMs: 0 };
      }
      if (!files.has(path)) {
        throw fail("ENOENT", "stat", path);
      }
      return { isDirectory: () => false, mtimeMs: 0 };
    },
    /**
     * @param {string} path
     * @param {string | Uint8Array} data
     */
    writeFileSync(path, data) {
      if (dirs.has(path)) {
        throw fail("EISDIR", "open", path);
      }
      requireDir(nodePath.dirname(path), "open");
      files.set(path, Buffer.from(data));
    },
  };
  return io;
}
