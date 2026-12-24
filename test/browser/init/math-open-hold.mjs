/** Holds the first EventSource open and the second Mermaid render for the MathML journey, as a page init script. */
export function mathOpenHold() {
  const Source = globalThis.EventSource;
  /** @type {Array<() => void>} */
  const pending = [];
  let holdOpen = true;
  globalThis.releaseInitialOpen = () => {
    holdOpen = false;
    for (const resume of pending.splice(0)) {
      resume();
    }
  };
  globalThis.EventSource = class extends Source {
    /**
     * @param {string} type
     * @param {unknown} listener
     * @param {boolean | AddEventListenerOptions} [options]
     */
    addEventListener(type, listener, options) {
      /** @param {Event} event */
      const onOpen = (event) => {
        const apply = () => {
          if (typeof listener !== "function") {
            throw new TypeError("Expected the open listener");
          }
          Reflect.apply(listener, this, [event]);
        };
        if (holdOpen) {
          pending.push(apply);
          globalThis.initialOpenQueued = true;
        } else {
          apply();
        }
      };
      const wrapped = type === "open" ? onOpen : listener;
      /** @type {unknown} */
      const add = Reflect.get(Source.prototype, "addEventListener");
      if (typeof add !== "function") {
        throw new TypeError("Expected native event registration");
      }
      Reflect.apply(add, this, [type, wrapped, options]);
    }
  };
  let renders = 0;
  const SECOND_RENDER = 2;
  /**
   * @returns {Promise<{default: {initialize: (config: unknown) => unknown, render: (...args: unknown[]) => Promise<{svg: string}>}}>} The Mermaid API the journey loads.
   */
  Reflect.set(globalThis, "loadMermaid", async () => {
    /** @type {unknown} */
    const loaded = await import(new URL("vendor/mermaid.esm.min.mjs", globalThis.location.href).href);
    if (typeof loaded !== "object" || loaded === null || !("default" in loaded)) {
      throw new TypeError("Expected a Mermaid module");
    }
    const api = loaded.default;
    if (typeof api !== "object" || api === null || !("initialize" in api) || !("render" in api)) {
      throw new TypeError("Expected the Mermaid API");
    }
    const { initialize, render } = api;
    if (typeof initialize !== "function" || typeof render !== "function") {
      throw new TypeError("Expected Mermaid functions");
    }
    return {
      default: {
        initialize: (config) => {
          Reflect.apply(initialize, api, [config]);
        },
        render: async (...args) => {
          /** @type {unknown} */
          const result = await Reflect.apply(render, api, args);
          if (typeof result !== "object" || result === null || !("svg" in result) || typeof result.svg !== "string") {
            throw new TypeError("Expected a Mermaid render result");
          }
          const current = ++renders;
          if (current === SECOND_RENDER) {
            /** @type {PromiseWithResolvers<void>} */
            const gate = Promise.withResolvers();
            globalThis.releaseSecondMathRender = gate.resolve;
            await gate.promise;
          }
          return { svg: result.svg };
        },
      },
    };
  });
}
