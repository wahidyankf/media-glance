// These journeys observe the subscription but suppress the initial open refresh while they inspect scroll state.
export function suppressInitialOpen() {
  const Source = globalThis.EventSource;
  globalThis.EventSource = class extends Source {
    /**
     * @param {string} type
     * @param {unknown} listener
     * @param {boolean | AddEventListenerOptions} [options]
     */
    addEventListener(type, listener, options) {
      if (type === "open") {
        globalThis.liveSubscribed = true;
        return;
      }
      /** @type {unknown} */
      const add = Reflect.get(Source.prototype, "addEventListener");
      if (typeof add !== "function") {
        throw new TypeError("Expected native event registration");
      }
      Reflect.apply(add, this, [type, listener, options]);
    }
  };
}
