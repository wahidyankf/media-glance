/** Holds image fit callbacks until a journey releases them, as a page init script. */
export function imageFitsHold() {
  /** @type {Array<() => void>} */
  const queued = [];
  globalThis.holdImageFits = () => {
    globalThis.releaseImageFits = () => {
      globalThis.releaseImageFits = undefined;
      for (const resume of queued.splice(0)) {
        resume();
      }
    };
  };
  globalThis.holdImageFits();
  const Observer = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class extends Observer {
    /** @param {ResizeObserverCallback} notify */
    constructor(notify) {
      super((entries, observer) => {
        const apply = () => notify(entries, observer);
        if (globalThis.releaseImageFits && entries.some((entry) => entry.target.querySelector("img"))) {
          queued.push(apply);
        } else {
          apply();
        }
      });
    }
  };
  /** @type {unknown} */
  const add = Reflect.get(globalThis.HTMLImageElement.prototype, "addEventListener");
  if (typeof add !== "function") {
    throw new TypeError("Expected native image event registration");
  }
  /**
   * @this {HTMLImageElement}
   * @param {string} type
   * @param {unknown} listener
   * @param {boolean | AddEventListenerOptions} [options]
   */
  globalThis.HTMLImageElement.prototype.addEventListener = function addEventListener(type, listener, options) {
    /** @param {Event} event */
    const onLoad = (event) => {
      const apply = () => {
        if (typeof listener !== "function") {
          throw new TypeError("Expected the image load listener");
        }
        Reflect.apply(listener, this, [event]);
      };
      if (globalThis.releaseImageFits) {
        queued.push(apply);
      } else {
        apply();
      }
    };
    const wrapped = type === "load" ? onLoad : listener;
    Reflect.apply(add, this, [type, wrapped, options]);
  };
}
