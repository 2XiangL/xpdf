/**
 * Selection sentinel for the pdf.js text layer.
 *
 * A pdf.js text layer is a stack of absolutely positioned spans, so the area
 * around them (past the end of a line, page margins, gaps between lines) is part
 * of the `.textLayer` box but is not text. When a drag selection reaches that
 * area the browser has to pick a caret position from the block layout, and it
 * picks the layer's *block end* — which turns "I slid past the end of this line"
 * into "I selected the rest of the page".
 *
 * pdf.js's own viewer avoids this with an `endOfContent` sentinel inside the
 * layer. While a selection is dragged, the layer carries `selecting`, which the
 * text layer stylesheet uses to stretch the sentinel over the whole layer; the
 * sentinel is not selectable, so the empty area no longer resolves to the layer's
 * block end. Chromium before 148 needs more: there the sentinel is also parked
 * next to the moving end of the selection and made selectable, because that
 * build needs somewhere concrete to put the caret. That branch is a best-effort
 * port — the project's targets (Electron 45 / Chromium 156 and current Chrome)
 * only take the overlay path, which is the one exercised by
 * `tools/selection-check.mjs`.
 *
 * This mirrors `TextLayerBuilder` without pulling in the pdf.js viewer bundle.
 * One set of shared listeners serves every installed layer, so a 40-page
 * document does not attach 40 sets. The sentinel is only active while the
 * pointer is down: a permanently covering overlay would stop a plain click on
 * the empty part of a page from clearing a selection.
 */

const SENTINEL_CLASS = 'endOfContent';
const SELECTING_CLASS = 'selecting';

/** Upstream `TextLayerBuilder` stops parking the sentinel from this Chromium on. */
const LEGACY_CHROMIUM_VERSION = 148;

interface UserAgentBrand {
  brand?: string;
  version?: string;
}

interface LayerState {
  readonly layer: HTMLElement;
  readonly sentinel: HTMLDivElement;
  active: boolean;
  previousRange: Range | null;
}

interface Environment {
  readonly doc: Document;
  readonly win: Window | null;
  /** Legacy Chromium: park the sentinel beside the caret instead of covering. */
  readonly caretParking: boolean;
}

const installed = new Set<LayerState>();
let environment: Environment | null = null;
let pointerDown = false;

function chromiumMajorVersion(win: Window | null): number | null {
  const navigator_ = win?.navigator as
    | (Navigator & { userAgentData?: { brands?: UserAgentBrand[] } })
    | undefined;
  if (!navigator_) return null;
  const fromBrands = navigator_.userAgentData?.brands?.find(
    (entry) => entry.brand === 'Chromium',
  )?.version;
  if (fromBrands) {
    const parsed = Number.parseInt(fromBrands, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  const uaVersion = /\bChrome\/(\d+)\b/.exec(navigator_.userAgent ?? '')?.[1];
  if (uaVersion) {
    const parsed = Number.parseInt(uaVersion, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function resolveEnvironment(doc: Document): Environment {
  const win = doc.defaultView;
  const major = chromiumMajorVersion(win);
  // Only older Chromium needs the caret-side sentinel; other engines resolve
  // drags in this layout without it.
  return { doc, win, caretParking: major !== null && major < LEGACY_CHROMIUM_VERSION };
}

/**
 * The child of the layer that precedes `node`, so the sentinel can be parked at
 * span level. pdf.js wraps runs in `.markedContent` divs, so the anchor may sit
 * a level or two below the layer.
 */
function previousLayerChild(node: Node, layer: HTMLElement): Node | null {
  let current: Node = node;
  while (current !== layer) {
    if (current.parentNode === layer && current.previousSibling) {
      return current.previousSibling;
    }
    const parent = current.parentNode;
    if (!parent || !layer.contains(parent)) return null;
    current = parent;
  }
  return null;
}


function resetLayer(state: LayerState): void {
  state.active = false;
  state.previousRange = null;
  state.layer.classList.remove(SELECTING_CLASS);
  state.sentinel.style.userSelect = '';
  if (state.layer.lastElementChild !== state.sentinel) {
    state.layer.append(state.sentinel);
  }
}

function resetAll(): void {
  for (const state of installed) {
    if (state.active || state.previousRange !== null) resetLayer(state);
  }
}

/** Older Chromium: park the sentinel right beside the moving end. */
function moveBesideCaret(state: LayerState, range: Range): void {
  const { layer, sentinel } = state;
  const modifyStart =
    state.previousRange !== null &&
    (range.compareBoundaryPoints(Range.END_TO_END, state.previousRange) === 0 ||
      range.compareBoundaryPoints(Range.START_TO_END, state.previousRange) === 0);

  let anchor: Node = modifyStart ? range.startContainer : range.endContainer;
  if (anchor.nodeType === Node.TEXT_NODE && anchor.parentNode) {
    anchor = anchor.parentNode;
  }
  if (!modifyStart && range.endOffset === 0) {
    anchor = previousLayerChild(anchor, layer) ?? anchor;
  }
  const parent = anchor === layer ? layer : anchor.parentNode;
  if (!parent || !layer.contains(parent)) {
    layer.append(sentinel);
    return;
  }
  if (anchor === layer) {
    if (modifyStart) layer.prepend(sentinel);
    else layer.append(sentinel);
  } else {
    parent.insertBefore(sentinel, modifyStart ? anchor : anchor.nextSibling);
  }
  state.previousRange = range.cloneRange();
}

function trackLayer(state: LayerState, range: Range, env: Environment): void {
  state.layer.classList.add(SELECTING_CLASS);
  state.active = true;
  if (!env.caretParking) {
    // The non-selectable overlay is enough: it keeps the empty area from
    // resolving to the layer's block end.
    if (state.layer.lastElementChild !== state.sentinel) {
      state.layer.append(state.sentinel);
    }
    return;
  }
  state.sentinel.style.userSelect = 'text';
  moveBesideCaret(state, range);
}

function onSelectionChange(): void {
  // Only steer the browser while a drag is in flight; an idle selection needs no
  // sentinel and must not block clicks on the empty part of the page.
  if (!pointerDown || !environment || installed.size === 0) return;
  const selection = environment.doc.getSelection();
  if (!selection || selection.rangeCount === 0) {
    resetAll();
    return;
  }
  const touched = new Map<LayerState, Range>();
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const range = selection.getRangeAt(index);
    if (range.collapsed) continue;
    for (const state of installed) {
      if (!touched.has(state) && range.intersectsNode(state.layer)) {
        touched.set(state, range);
      }
    }
  }
  for (const state of installed) {
    const range = touched.get(state);
    if (range) trackLayer(state, range, environment);
    else if (state.active || state.previousRange !== null) resetLayer(state);
  }
}

function onPointerDown(): void {
  pointerDown = true;
}

/** A release outside the window never reaches us as `pointerup`. */
function onPointerMove(event: PointerEvent): void {
  if (pointerDown && event.buttons === 0) {
    pointerDown = false;
    resetAll();
  }
}

function onPointerEnd(): void {
  pointerDown = false;
  resetAll();
}

let listeners = 0;

function acquireListeners(env: Environment): void {
  listeners += 1;
  if (listeners > 1) return;
  env.doc.addEventListener('pointerdown', onPointerDown, true);
  env.doc.addEventListener('pointermove', onPointerMove, true);
  env.doc.addEventListener('pointerup', onPointerEnd, true);
  env.doc.addEventListener('pointercancel', onPointerEnd, true);
  env.doc.addEventListener('selectionchange', onSelectionChange);
  env.win?.addEventListener('blur', onPointerEnd);
}

function releaseListeners(env: Environment): void {
  listeners -= 1;
  if (listeners > 0) return;
  listeners = 0;
  env.doc.removeEventListener('pointerdown', onPointerDown, true);
  env.doc.removeEventListener('pointermove', onPointerMove, true);
  env.doc.removeEventListener('pointerup', onPointerEnd, true);
  env.doc.removeEventListener('pointercancel', onPointerEnd, true);
  env.doc.removeEventListener('selectionchange', onSelectionChange);
  env.win?.removeEventListener('blur', onPointerEnd);
  pointerDown = false;
}

export function installSelectionSentinel(layer: HTMLElement): () => void {
  const doc = layer.ownerDocument;
  environment ??= resolveEnvironment(doc);
  const env = environment;

  for (const stale of Array.from(layer.children)) {
    if (stale.classList.contains(SENTINEL_CLASS)) stale.remove();
  }

  const sentinel = doc.createElement('div');
  sentinel.className = SENTINEL_CLASS;
  layer.append(sentinel);

  const state: LayerState = { layer, sentinel, active: false, previousRange: null };
  installed.add(state);
  acquireListeners(env);

  return () => {
    installed.delete(state);
    sentinel.remove();
    layer.classList.remove(SELECTING_CLASS);
    releaseListeners(env);
    if (installed.size === 0) environment = null;
  };
}
