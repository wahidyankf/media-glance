// Runtime hooks installed only by the browser fixtures in viewer.spec.mjs.
import type mermaid from "mermaid";

declare global {
  var liveSubscribed: boolean | undefined;
  var initialEROpenQueued: boolean | undefined;
  var initialOpenQueued: boolean | undefined;
  var pendingERRender: number | undefined;
  var releaseInitialEROpen: (() => void) | undefined;
  var releaseERRender: (() => void) | undefined;
  var releaseInitialOpen: (() => void) | undefined;
  var releaseSecondMathRender: (() => void) | undefined;
  var releaseImageFits: (() => void) | undefined;
  var holdImageFits: (() => void) | undefined;
  var mgRenderPwned: boolean | undefined;
  var loadMermaid:
    | (() => Promise<{
        default: Pick<typeof mermaid, "initialize" | "render">;
      }>)
    | undefined;
}
