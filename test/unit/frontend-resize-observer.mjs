/**
 * Synchronously notifies the viewer on observation and tracks its disconnect calls.
 * @param {() => void} disconnected
 * @returns {typeof ResizeObserver}
 */
export function createResizeObserverFixture(disconnected) {
  return class {
    /** @param {ResizeObserverCallback} notifyResize */
    constructor(notifyResize) {
      this.notifyResize = notifyResize;
      /** @type {Set<Element>} */
      this.targets = new Set();
    }

    /** @param {Element} target */
    observe(target) {
      this.targets.add(target);
      this.notifyResize([], this);
    }

    disconnect() {
      this.targets.clear();
      disconnected();
    }

    /** @param {Element} target */
    unobserve(target) {
      this.targets.delete(target);
    }
  };
}
