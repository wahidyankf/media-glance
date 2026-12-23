/** Holds the first EventSource open and the Mermaid render gate for the ER diagram journey, as a page init script. */
export function erOpenHold() {
  const Source = globalThis.EventSource;
  /** @type {Array<() => void>} */
  const pending = [];
  let holdOpen = true;
  globalThis.releaseInitialEROpen = () => {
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
          globalThis.initialEROpenQueued = true;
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
  const FIRST_HELD_RENDER = 6;
  const SECOND_HELD_RENDER = 10;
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
          // Hold the first SSE refresh before its first and fifth SVGs attach.
          const current = ++renders;
          if (current === FIRST_HELD_RENDER || current === SECOND_HELD_RENDER) {
            /** @type {PromiseWithResolvers<void>} */
            const gate = Promise.withResolvers();
            globalThis.pendingERRender = renders;
            globalThis.releaseERRender = gate.resolve;
            await gate.promise;
          }
          return { svg: result.svg };
        },
      },
    };
  });
}
