// Vim-style jumplist over opened files, with jumpoptions=stack semantics.
// Entries are file paths; the current position is an index into them.
/**
 * @param {string} [initial]
 * @returns {{readonly current: string, visit: (path: string) => boolean,
 *   peek: (step: number) => string | null | undefined, move: (step: number) => string | null | undefined,
 *   drop: (path: string) => void}}
 */
export function createFileHistory(initial = "") {
  const entries = initial ? [initial] : [];
  let index = entries.length - 1;
  /** @param {number} position
   * @returns {string | null | undefined}
   */
  const at = (position) => (position >= 0 && position < entries.length ? entries[position] : null);
  return {
    get current() {
      return at(index) ?? "";
    },
    // Removes every entry for a file that can no longer be opened. The
    // position stays on the same entry when it survives; when the current
    // entry itself is removed, it moves to the entry before it.
    /** @param {string} path */
    drop(path) {
      /** @type {string[]} */
      const kept = [];
      let reached = 0;
      for (const [position, entry] of entries.entries()) {
        if (entry === path) {
          continue;
        }
        kept.push(entry);
        if (position <= index) {
          reached++;
        }
      }
      entries.splice(0, entries.length, ...kept);
      index = reached - 1;
    },
    // Moves one step and returns the file reached, or null at an end.
    /** @param {number} step
     * @returns {string | null | undefined}
     */
    move(step) {
      const target = at(index + step);
      if (target !== null) {
        index += step;
      }
      return target;
    },
    // The file one step away (-1 back, 1 forward), without moving.
    /** @param {number} step
     * @returns {string | null | undefined}
     */
    peek(step) {
      return at(index + step);
    },
    // Records a newly opened file and drops the forward entries. Returns
    // false, and records nothing, for an empty path or the current file.
    /** @param {string} path
     * @returns {boolean}
     */
    visit(path) {
      if (!path || path === at(index)) {
        return false;
      }
      entries.splice(index + 1);
      entries.push(path);
      index = entries.length - 1;
      return true;
    },
  };
}
