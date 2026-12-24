const zoomFactor = 1.25;
const minimumHeight = 120;
const viewportHeightFraction = 0.7;
const percentageFactor = 100;
const minimumZoom = 0.25;
const maximumZoom = 8;
const centerDivisor = 2;

/** @param {HTMLButtonElement} element
 * @param {() => void} action
 */
function bindButton(element, action) {
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    action();
  });
}

// Fit defines the baseline; zoom changes only the media's real scrollable dimensions.
/**
 * @param {{width: number, height: number}} intrinsic
 * @param {{width: number, height: number}} viewport
 * @param {number} zoom
 * @returns {{width: number, height: number}}
 */
export function mediaLayout(intrinsic, viewport, zoom) {
  const fit = Math.min(1, viewport.width / intrinsic.width, viewport.height / intrinsic.height);
  return {
    height: intrinsic.height * fit * zoom,
    width: intrinsic.width * fit * zoom,
  };
}

/**
 * @typedef {{zoom: number, left: number, top: number}} MediaItem
 * @typedef {{items: Map<string, MediaItem>, expanded: string | null}} MediaState
 * @typedef {{document: Document, location: Location, innerHeight: number, HTMLImageElement: typeof HTMLImageElement,
 *   ResizeObserver: typeof ResizeObserver, AbortController: typeof AbortController}} MediaHost
 * @param {MediaState} state
 * @param {MediaHost} [host]
 * @returns {{image: (media: HTMLImageElement) => void, diagram: (media: SVGSVGElement, index: number) => void,
 *   complete: () => void, dispose: (preserve?: boolean) => void}}
 */
export function mediaViewers(state, host = globalThis) {
  const { document, location, HTMLImageElement, ResizeObserver, AbortController } = host;
  /** @type {{resize: ResizeObserver, close: (restoreFocus?: boolean, preserve?: boolean) => void}[]} */
  const controllers = [];
  /** @type {Map<string, number>} */
  const occurrences = new Map();
  /** @type {Set<string>} */
  const present = new Set();
  const lifetime = new AbortController();
  let alive = true;
  /** @type {{close: (restoreFocus?: boolean, preserve?: boolean) => void} | undefined} */
  let expanded;

  /** @param {HTMLImageElement | SVGSVGElement} media
   * @param {string} identity
   * @param {string} label
   */
  function attach(media, identity, label) {
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    const key = `${identity}\n${occurrence}`;
    present.add(key);
    const saved = state.items.get(key) ?? { left: 0, top: 0, zoom: 1 };
    state.items.set(key, saved);
    const wrapper = document.createElement("div");
    wrapper.className = "media-viewer";
    const toolbar = document.createElement("div");
    toolbar.className = "media-toolbar";
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", `${label} zoom controls`);
    const viewport = document.createElement("div");
    viewport.className = "media-viewport";
    viewport.tabIndex = 0;
    viewport.setAttribute("role", "region");
    viewport.setAttribute("aria-label", `${label} — scroll to explore`);
    const canvas = document.createElement("div");
    canvas.className = "media-canvas";
    // Keep linked images linked, but place controls outside their link.
    const link = media.closest("a");
    const payload = link?.querySelectorAll("img").length === 1 && !link.textContent.trim() ? link : media;
    payload.replaceWith(wrapper);
    canvas.append(payload);
    viewport.append(canvas);
    wrapper.append(toolbar, viewport);
    media.classList.add("zoom-media");
    /** @type {{width: number, height: number} | undefined} */
    let dimensions;
    /** @type {{element: HTMLDialogElement, placeholder: Comment} | undefined} */
    let dialog;

    /** @param {string} text
     * @param {string} name
     * @returns {HTMLButtonElement}
     */
    function button(text, name) {
      const element = document.createElement("button");
      element.type = "button";
      element.textContent = text;
      element.setAttribute("aria-label", name);
      toolbar.append(element);
      return element;
    }
    const less = button("−", `Zoom out ${label}`);
    const percent = document.createElement("output");
    percent.setAttribute("aria-label", "Zoom relative to fit");
    percent.setAttribute("aria-live", "polite");
    toolbar.append(percent);
    const more = button("+", `Zoom in ${label}`);
    const fit = button("Fit", `Fit ${label}`);
    const expand = button("Expand", `Expand ${label}`);

    function intrinsic() {
      if (media instanceof HTMLImageElement) {
        return { height: media.naturalHeight, width: media.naturalWidth };
      }
      const box = media.viewBox.baseVal;
      if (box.width > 0 && box.height > 0) {
        return { height: box.height, width: box.width };
      }
      return {
        height: media.height.baseVal.value,
        width: media.width.baseVal.value,
      };
    }
    function layout() {
      if (!alive || !media.isConnected) {
        return;
      }
      const size = intrinsic();
      if (!(size.width > 0 && size.height > 0)) {
        return;
      }
      const width = viewport.clientWidth;
      const height = dialog
        ? viewport.clientHeight
        : Math.max(minimumHeight, host.innerHeight * viewportHeightFraction);
      dimensions = mediaLayout(size, { height, width }, saved.zoom);
      media.style.width = `${dimensions.width}px`;
      media.style.height = `${dimensions.height}px`;
      percent.textContent = `${Math.round(saved.zoom * percentageFactor)}%`;
      less.disabled = saved.zoom <= minimumZoom;
      more.disabled = saved.zoom >= maximumZoom;
      viewport.scrollLeft = saved.left;
      viewport.scrollTop = saved.top;
    }
    /** @param {number} value
     * @param {boolean} [center]
     */
    function zoom(value, center = true) {
      const next = Math.max(minimumZoom, Math.min(maximumZoom, value));
      if (center && dimensions) {
        const ratio = next / saved.zoom;
        saved.left = Math.max(
          0,
          (viewport.scrollLeft + viewport.clientWidth / centerDivisor) * ratio - viewport.clientWidth / centerDivisor
        );
        saved.top = Math.max(
          0,
          (viewport.scrollTop + viewport.clientHeight / centerDivisor) * ratio - viewport.clientHeight / centerDivisor
        );
      }
      saved.zoom = next;
      layout();
    }
    function close(restoreFocus = true, preserve = false) {
      if (!dialog) {
        return;
      }
      const current = dialog;
      dialog = undefined;
      current.placeholder.replaceWith(wrapper);
      current.element.close();
      current.element.remove();
      wrapper.classList.remove("is-expanded");
      expand.textContent = "Expand";
      expand.setAttribute("aria-label", `Expand ${label}`);
      expanded = undefined;
      if (!preserve) {
        state.expanded = null;
      }
      layout();
      if (restoreFocus) {
        expand.focus({ preventScroll: true });
      }
    }
    function open() {
      expanded?.close(false);
      const placeholder = document.createComment("expanded media");
      wrapper.replaceWith(placeholder);
      const element = document.createElement("dialog");
      dialog = { element, placeholder };
      element.className = "media-dialog";
      element.setAttribute("aria-label", `${label} — expanded view`);
      element.append(wrapper);
      document.body.append(element);
      wrapper.classList.add("is-expanded");
      expand.textContent = "Close";
      expand.setAttribute("aria-label", "Close expanded view");
      element.addEventListener("cancel", (event) => {
        event.preventDefault();
        close();
      });
      element.showModal();
      expanded = { close };
      state.expanded = key;
      layout();
      expand.focus({ preventScroll: true });
    }
    bindButton(less, () => zoom(saved.zoom / zoomFactor));
    bindButton(more, () => zoom(saved.zoom * zoomFactor));
    bindButton(fit, () => {
      saved.left = 0;
      saved.top = 0;
      zoom(1, false);
    });
    bindButton(expand, () => (dialog ? close() : open()));

    viewport.addEventListener("scroll", () => {
      saved.left = viewport.scrollLeft;
      saved.top = viewport.scrollTop;
    });
    const resize = new ResizeObserver(layout);
    resize.observe(viewport);
    function ready() {
      if (!alive || !media.isConnected) {
        return;
      }
      layout();
      if (state.expanded === key) {
        open();
      }
    }
    if (media instanceof HTMLImageElement && !media.complete) {
      media.addEventListener("load", ready, {
        once: true,
        signal: lifetime.signal,
      });
    } else {
      ready();
    }
    controllers.push({ close, resize });
  }

  /** @param {HTMLImageElement} media */
  function image(media) {
    const address = new URL(media.src, location.href);
    address.searchParams.delete("revision");
    attach(media, `image:${address.href}`, media.alt || "Image");
  }

  return {
    complete() {
      for (const key of state.items.keys()) {
        if (!present.has(key)) {
          state.items.delete(key);
        }
      }
      if (state.expanded === null || !present.has(state.expanded)) {
        state.expanded = null;
      }
    },
    /** @param {SVGSVGElement} media
     * @param {number} index
     * @returns {void}
     */
    diagram: (media, index) => attach(media, `mermaid:${index}`, "Mermaid diagram"),
    dispose(preserve = false) {
      alive = false;
      lifetime.abort();
      for (const controller of controllers) {
        controller.resize.disconnect();
        controller.close(false, preserve);
      }
    },
    image,
  };
}
