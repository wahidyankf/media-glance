const MAX_RESULTS = 50;
const MAX_QUERY_CODE_POINTS = 256;
const SEARCH_DEBOUNCE_MS = 150;

/** @param {Element} element */
function focusElement(element) {
  const view = element.ownerDocument.defaultView;
  if (!view || !(element instanceof view.HTMLElement || element instanceof view.SVGElement)) {
    throw new TypeError("Finder focus target cannot be focused");
  }
  element.focus({ preventScroll: true });
}

/** @param {string} query
 * @returns {boolean}
 */
function queryExceedsLimit(query) {
  let count = 0;
  const characters = query[Symbol.iterator]();
  while (!characters.next().done) {
    count++;
    if (count > MAX_QUERY_CODE_POINTS) {
      return true;
    }
  }
  return false;
}

/** @param {unknown} value
 * @returns {value is FinderEntry}
 */
function isFinderEntry(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "path" in value &&
    typeof value.path === "string"
  );
}

/** @param {unknown} value
 * @returns {value is {entries: FinderEntry[], incomplete?: unknown}}
 */
function isSearchResult(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "entries" in value &&
    Array.isArray(value.entries) &&
    value.entries.every(isFinderEntry)
  );
}

/** @param {unknown} error
 * @returns {{name: unknown, message: unknown}}
 */
function errorDetails(error) {
  if (typeof error !== "object" || error === null) {
    return { message: undefined, name: undefined };
  }
  return {
    message: "message" in error ? error.message : undefined,
    name: "name" in error ? error.name : undefined,
  };
}

/** @param {{scrollIntoView?: (options: ScrollIntoViewOptions) => void}} element */
function scrollIfSupported(element) {
  element.scrollIntoView?.({ block: "nearest" });
}

/**
 * @typedef {{name: string, path: string}} FinderEntry
 * @param {{document: Document, window?: Window, fetch: typeof globalThis.fetch,
 *   navigate: (path: string) => Promise<void>, setTimeout: (callback: () => void, delay: number) => number,
 *   clearTimeout: (handle: number | undefined) => void, AbortController: typeof globalThis.AbortController,
 *   signal: AbortSignal}} options
 * @returns {{dispose: () => void}}
 */
export function createFileFinder({ document, fetch, navigate, setTimeout, clearTimeout, AbortController, signal }) {
  const foundOpener = document.querySelector("#search-files");
  const foundDialog = document.querySelector("#file-finder");
  const foundInput = document.querySelector("#file-finder-query");
  const foundStatus = document.querySelector("#file-finder-status");
  const foundResults = document.querySelector("#file-finder-results");
  const foundCloseButton = document.querySelector("#file-finder-close");
  const view = document.defaultView;
  if (
    !view ||
    !(foundOpener instanceof view.HTMLElement) ||
    !(foundDialog instanceof view.HTMLDialogElement) ||
    !(foundInput instanceof view.HTMLInputElement) ||
    !(foundStatus instanceof view.HTMLElement) ||
    !(foundResults instanceof view.HTMLElement) ||
    !(foundCloseButton instanceof view.HTMLElement)
  ) {
    throw new TypeError("File finder requires its document controls");
  }
  const opener = foundOpener;
  const browserView = view;
  const dialog = foundDialog;
  const input = foundInput;
  const status = foundStatus;
  const results = foundResults;
  const closeButton = foundCloseButton;
  let active = -1;
  /** @type {FinderEntry[]} */
  let entries = [];
  /** @type {Element | null | undefined} */
  let openerToRestore;
  /** @type {number | undefined} */
  let debounce;
  /** @type {AbortController | undefined} */
  let request;
  let generation = 0;
  let disposed = false;

  /** @param {unknown} error */
  function reportFailure(error) {
    if (typeof browserView.reportError === "function") {
      browserView.reportError(error);
      return;
    }
    globalThis.setTimeout(() => {
      throw error;
    }, 0);
  }

  function cancelSearch() {
    clearTimeout(debounce);
    debounce = undefined;
    request?.abort();
    request = undefined;
  }

  function clearResults() {
    entries = [];
    active = -1;
    results.replaceChildren();
    input.removeAttribute("aria-activedescendant");
  }

  function close(restoreFocus = true) {
    if (!dialog.open) {
      return;
    }
    cancelSearch();
    generation++;
    dialog.close();
    if (restoreFocus && openerToRestore?.isConnected) {
      focusElement(openerToRestore);
    }
    openerToRestore = undefined;
  }

  function open() {
    if (disposed) {
      return;
    }
    if (dialog.open) {
      input.focus({ preventScroll: true });
      return;
    }
    openerToRestore = document.activeElement;
    if (!openerToRestore || openerToRestore === document.body) {
      openerToRestore = opener;
    }
    input.value = "";
    clearResults();
    status.textContent = "Type to search files.";
    dialog.showModal();
    input.focus({ preventScroll: true });
  }

  /** @param {number} next */
  function markActive(next) {
    if (entries.length === 0) {
      return;
    }
    active = (next + entries.length) % entries.length;
    for (const [index, result] of [...results.querySelectorAll("[role=option]")].entries()) {
      result.setAttribute("aria-selected", String(index === active));
    }
    const selected = results.querySelectorAll("[role=option]")[active];
    if (!selected) {
      throw new TypeError("Finder active option is missing");
    }
    input.setAttribute("aria-activedescendant", selected.id);
    input.focus({ preventScroll: true });
    scrollIfSupported(selected);
  }

  /** @param {string} path
   * @returns {Promise<void>}
   */
  async function choose(path) {
    close(false);
    await navigate(path);
    const selected = document.querySelector('[aria-current="page"]');
    const target = selected ?? document.querySelector("#panel");
    if (target) {
      focusElement(target);
    }
  }

  /** @param {FinderEntry[]} found
   * @param {boolean} incomplete
   */
  function showEntries(found, incomplete) {
    entries = found;
    active = -1;
    input.removeAttribute("aria-activedescendant");
    const fragment = document.createDocumentFragment();
    for (const [index, entry] of entries.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.id = `file-finder-option-${generation}-${index}`;
      button.className = "finder-result";
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      button.dataset.path = entry.path;
      const name = document.createElement("span");
      name.className = "finder-result-name";
      name.textContent = entry.name;
      button.append(name);
      if (entry.path !== entry.name) {
        const path = document.createElement("span");
        path.className = "finder-result-path";
        path.textContent = entry.path;
        button.append(path);
      }
      button.addEventListener(
        "click",
        () => {
          choose(entry.path).catch(reportFailure);
        },
        { signal }
      );
      fragment.append(button);
    }
    results.replaceChildren(fragment);
    if (entries.length === 0) {
      status.textContent = incomplete
        ? "No matching files in the scanned portion; results may be incomplete."
        : "No matching files.";
    } else {
      const count = `${entries.length} file${entries.length === 1 ? "" : "s"} found`;
      status.textContent = incomplete ? `${count}; results may be incomplete.` : `${count}.`;
    }
  }

  /** @param {string} query
   * @param {number} current
   * @returns {Promise<void>}
   */
  async function search(query, current) {
    request = new AbortController();
    status.textContent = "Searching…";
    try {
      const response = await fetch(`api/search?q=${encodeURIComponent(query)}`, {
        cache: "no-store",
        signal: request.signal,
      });
      if (!response.ok) {
        throw new Error(await response.text());
      }
      /** @type {unknown} */
      const result = await response.json();
      if (disposed || current !== generation || request.signal.aborted) {
        return;
      }
      if (!isSearchResult(result)) {
        throw new Error("Invalid file search response");
      }
      showEntries(result.entries.slice(0, MAX_RESULTS), Boolean(result.incomplete));
    } catch (error) {
      const { name, message } = errorDetails(error);
      if (disposed || current !== generation || request.signal.aborted || name === "AbortError") {
        return;
      }
      clearResults();
      status.textContent = typeof message === "string" && message.length > 0 ? message : "File search failed.";
      status.classList.add("error");
    }
  }

  function changed() {
    cancelSearch();
    const current = ++generation;
    clearResults();
    status.classList.remove("error");
    const query = input.value.trim();
    if (!query) {
      status.textContent = "Type to search files.";
      return;
    }
    if (queryExceedsLimit(query)) {
      status.textContent = "Search queries can contain at most 256 characters.";
      status.classList.add("error");
      return;
    }
    status.textContent = "Waiting to search…";
    debounce = setTimeout(() => {
      debounce = undefined;
      search(query, current).catch(reportFailure);
    }, SEARCH_DEBOUNCE_MS);
  }

  /** @param {KeyboardEvent} event */
  function keydown(event) {
    if (event.key.toLowerCase() === "k" && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      open();
    }
    if (!dialog.open) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.target === input && event.key === "ArrowDown" && entries.length > 0) {
      event.preventDefault();
      markActive(active + 1);
    } else if (event.target === input && event.key === "ArrowUp" && entries.length > 0) {
      event.preventDefault();
      markActive(active < 0 ? entries.length - 1 : active - 1);
    } else if (event.target === input && event.key === "Enter" && entries.length > 0) {
      event.preventDefault();
      const selected = entries[Math.max(0, active)];
      if (!selected) {
        throw new TypeError("Finder active entry is missing");
      }
      choose(selected.path).catch(reportFailure);
    }
  }

  opener.addEventListener("click", open, { signal });
  closeButton.addEventListener("click", () => close(), { signal });
  input.addEventListener("input", changed, { signal });
  document.addEventListener("keydown", keydown, { signal });
  dialog.addEventListener(
    "cancel",
    (event) => {
      event.preventDefault();
      close();
    },
    { signal }
  );
  dialog.addEventListener(
    "close",
    () => {
      if (openerToRestore?.isConnected) {
        focusElement(openerToRestore);
      }
      openerToRestore = undefined;
    },
    { signal }
  );

  return {
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      cancelSearch();
      generation++;
      if (dialog.open) {
        dialog.close();
      }
      openerToRestore = undefined;
    },
  };
}
