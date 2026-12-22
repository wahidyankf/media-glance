/**
 * @param {number} turns - The number of microtask turns to drain.
 * @returns {Promise<void>} Completion after the requested turns.
 */
export function drainMicrotasks(turns) {
  if (!(turns > 0)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let remaining = turns;
    function next() {
      remaining -= 1;
      if (remaining > 0) {
        queueMicrotask(next);
      } else {
        resolve();
      }
    }
    queueMicrotask(next);
  });
}
