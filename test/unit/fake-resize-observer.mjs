/**
 * @param {() => void} onDisconnect - Records one disconnect of an observer.
 * @returns {new (notify: ResizeObserverCallback) => {observe: (target: Element) => void, disconnect: () => void, unobserve: (target: Element) => void, callback: ResizeObserverCallback, targets: Set<Element>}} The fake observer class.
 */
export function fakeResizeObserver(onDisconnect) {
  return class {
    /** @param {ResizeObserverCallback} notify - The callback the viewer registers. */
    constructor(notify) {
      this.callback = notify;
      /** @type {Set<Element>} */
      this.targets = new Set();
    }
    /** @param {Element} target - The element to watch. */
    observe(target) {
      this.targets.add(target);
      this.callback([], this);
    }
    disconnect() {
      this.targets.clear();
      onDisconnect();
    }
    /** @param {Element} target - The element to stop watching. */
    unobserve(target) {
      this.targets.delete(target);
    }
  };
}
