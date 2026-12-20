export const SIDEBAR_WIDTH_KEY = "media-glance.sidebar-width";

/** @typedef {{min: number, max: number, fallback: number}} WidthLimits */
/** @type {Record<string, number>} */
const keySteps = { ArrowLeft: -1, ArrowRight: 1 };
const plainStep = 16;
const shiftStep = 64;
const defaultRootPx = 16;
const minimumRootUnits = 11;
const maximumRootUnits = 40;
const maximumViewportFraction = 0.6;
const fallbackRootUnits = 17;

/**
 * @param {number} viewport
 * @param {number} [rootPx]
 * @returns {WidthLimits}
 */
export function widthLimits(viewport, rootPx = defaultRootPx) {
  const min = Math.ceil(minimumRootUnits * rootPx);
  const max = Math.max(min, Math.floor(Math.min(maximumRootUnits * rootPx, maximumViewportFraction * viewport)));
  return { fallback: Math.round(fallbackRootUnits * rootPx), max, min };
}

/**
 * @param {number} width
 * @param {WidthLimits} limits
 * @returns {number}
 */
export function clampWidth(width, limits) {
  return Math.min(limits.max, Math.max(limits.min, Math.round(width)));
}

/**
 * @param {string | null} raw
 * @param {WidthLimits} limits
 * @returns {number | null}
 */
export function parseSavedWidth(raw, limits) {
  if (raw === null || !/^-?\d+(?:\.\d+)?$/u.test(raw)) {
    return null;
  }
  return clampWidth(Number(raw), limits);
}

/**
 * @param {number} current
 * @param {string} key
 * @param {boolean} shiftKey
 * @param {WidthLimits} limits
 * @returns {number | null}
 */
export function nextWidth(current, key, shiftKey, limits) {
  if (key === "Home") {
    return limits.min;
  }
  if (key === "End") {
    return limits.max;
  }
  if (!Object.hasOwn(keySteps, key)) {
    return null;
  }
  const direction = keySteps[key];
  if (direction === undefined) {
    return null;
  }
  const step = shiftKey ? shiftStep : plainStep;
  return clampWidth(current + direction * step, limits);
}
