/**
 * Runs a step for each item in order, and starts each step only after the one before it has finished. A journey drives
 * one shared page, so its steps depend on each other and must never overlap.
 * @template T - The type of one input.
 * @param {readonly T[]} items - The inputs, in the order they run.
 * @param {(item: T) => Promise<unknown>} step - The step for one input.
 * @returns {Promise<void>} Settles after the last step, or rejects with the first failing step's error.
 */
export async function inOrder(items, step) {
  const pending = [...items];
  /** @returns {Promise<void>} Settles once every remaining step has run. */
  const runNext = async () => {
    const next = pending.shift();
    if (next === undefined) {
      return;
    }
    await step(next);
    await runNext();
  };
  await runNext();
}

/**
 * Runs a step count times, one after another, with the index of each run.
 * @param {number} count - How many runs to make.
 * @param {(index: number) => Promise<unknown>} step - The step for one run.
 * @returns {Promise<void>} Settles after the last run.
 */
export async function repeatInOrder(count, step) {
  await inOrder(
    Array.from({ length: count }, (_, index) => index),
    step
  );
}
