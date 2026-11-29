// Real-engine checks for PDF text-layer selection and the selection action,
// driven through the Chrome DevTools Protocol with real mouse and keyboard
// input. jsdom cannot hit-test text or scroll an overflow container, so these
// gestures are the behavioural evidence for both seams.
//
// A dev server must already be running:
//   node node_modules/vite/bin/vite.js --port 5173
// then:
//   node tools/selection-check.mjs        # or: pnpm check:selection
//
// Both bundled sample documents are checked by default; XPDF_URL overrides that.
//
// Selection-sentinel scenarios (the drag must never resolve to the page end):
//   1 line-end-and-back  drag past the end of a line, then slide back: the
//                        selection must stay on that line.
//   2 drag-into-margin   drag from a line down into a lower line: the selection
//                        must cover the lines dragged over and not escape.
//   3 blank-click-clears select part of a line, then click the empty part of
//                        the page: the selection must clear.
//   4 drag-to-next-page  drag from page 1 text onto page 2 text: the selection
//                        must span both pages.
//
// Selection-action scenarios (issue 02):
//   5 action-at-selection-end   after a drag the action sits 8 px below the
//                        last selected line, right-aligned to the selection
//                        end and inside the reader viewport.
//   6 action-through-scroll     wheel scrolling keeps the selection highlight
//                        and the action; the action follows and re-clamps to
//                        the top edge once the end leaves the viewport.
//   7 escape-clears       Escape clears the DOM selection and the action.
//   8 action-hides-during-drag   a new drag hides the old action at
//                        pointerdown and shows it at the new selection end.
//   9 zoom-clears         zoom clears selection and action, and the rebuilt
//                        text layer has no duplicated spans (one sentinel).
//  10 action-after-zoom   a fresh selection after the rebuild still gets an
//                        action at its end.
//  11 action-after-double-click   double-clicking a word raises the action.
//  12 action-after-keyboard-selection   a keyboard-extended selection raises
//                        the action without a pointer release.
//  13 translate-consumes  pressing the action consumes the selection and
//                        opens the floating translation window.
//  14 translate-shortcut-consumes   Ctrl+Shift+E consumes the selection from
//                        the keyboard and opens the same window.
//  15 backward-drag-action  dragging upward puts the action at the focus (the
//                        upper line where the drag finished), not the anchor.
//  16 chrome-selection-ignored  a selection that reaches into the translation
//                        window raises no action.
//
// Env: XPDF_URL (only this page instead of both samples), XPDF_READY,
//      XPDF_CDP_PORT (default 9415), XPDF_STEP (px per mouse move, default 10),
//      XPDF_PROFILE (Chrome profile directory), CHROME_PATH.
//
// Exit code 0 when every scenario passes, 1 otherwise.
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  Cdp,
  createRecorder,
  launchChrome,
  waitForGone,
} from './cdp-client.mjs';

const DOCUMENTS = process.env.XPDF_URL
  ? [{ name: 'custom', url: process.env.XPDF_URL }]
  : [
      { name: 'sample-en', url: 'http://localhost:5173/?sample=sample-en' },
      { name: 'sample-zh', url: 'http://localhost:5173/?sample=sample-zh' },
    ];
const READY =
  process.env.XPDF_READY ??
  "document.querySelectorAll('[data-page-index=\"0\"] .textLayer span').length > 8";
const PORT = Number(process.env.XPDF_CDP_PORT ?? 9415);
const STEP = Number(process.env.XPDF_STEP ?? 10);
const PROFILE_DIR = resolve(process.env.XPDF_PROFILE ?? '.chrome-temp-check');

// Mirrors SELECTION_ACTION_GAP / SELECTION_ACTION_MARGIN in
// src/reader/selectionPlacement.ts.
const ACTION_GAP = 8;
const ACTION_MARGIN = 8;

const MEASURE = `(() => {
  const page = document.querySelector('[data-page-index="0"]');
  if (!page) return null;
  const layer = page.querySelector('.textLayer');
  if (!layer) return null;
  const spans = [...layer.querySelectorAll('span')];
  if (spans.length === 0) return null;
  const buckets = new Map();
  for (const span of spans) {
    const rect = span.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    const key = Math.round(rect.top / 3);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ text: span.textContent ?? '', x: rect.left, y: rect.top, w: rect.width, h: rect.height });
  }
  const lines = [...buckets.values()].map((items) => ({
    top: Math.min(...items.map((i) => i.y)),
    bottom: Math.max(...items.map((i) => i.y + i.h)),
    left: Math.min(...items.map((i) => i.x)),
    right: Math.max(...items.map((i) => i.x + i.w)),
    text: items.map((i) => i.text).join('').replace(/\\s+/g, ' ').trim(),
  })).sort((a, b) => a.top - b.top);
  const pageRect = page.getBoundingClientRect();
  const layerRect = layer.getBoundingClientRect();
  const scroller = page.closest('.overflow-auto');
  return {
    lines,
    page: { left: pageRect.left, top: pageRect.top, right: pageRect.right, bottom: pageRect.bottom },
    layer: { left: layerRect.left, top: layerRect.top, right: layerRect.right, bottom: layerRect.bottom },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    scrollable: Boolean(scroller),
  };
})()`;

const SELECTION = `(() => {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
    return { len: 0, rects: 0, text: '', collapsed: true, startPage: null, endPage: null, first: null, last: null, focus: null };
  }
  const text = sel.toString().replace(/\\s+/g, ' ').trim();
  const range = sel.getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
  const plain = rects.map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
  const pageOf = (node) => {
    let element = node.nodeType === 1 ? node : node.parentElement;
    while (element && element.dataset?.pageIndex === undefined) element = element.parentElement;
    return element ? Number(element.dataset.pageIndex) : null;
  };
  const focusRange = document.createRange();
  if (!sel.focusNode) return null;
  focusRange.setStart(sel.focusNode, sel.focusOffset);
  focusRange.collapse(true);
  const caret = focusRange.getBoundingClientRect();
  const focus = caret.height > 0
    ? { left: caret.left, top: caret.top, bottom: caret.bottom }
    : null;
  return {
    len: text.length,
    rects: rects.length,
    text,
    collapsed: false,
    startPage: pageOf(range.startContainer),
    endPage: pageOf(range.endContainer),
    first: plain[0] ?? null,
    last: plain[plain.length - 1] ?? null,
    focus,
  };
})()`;

const ACTION = `(() => {
  const action = document.querySelector('[data-testid="selection-action"]');
  if (!action) return null;
  const rect = action.getBoundingClientRect();
  const page = document.querySelector('[data-page-index="0"]');
  const scroller = page ? page.closest('.overflow-auto') : null;
  const scrollerRect = scroller ? scroller.getBoundingClientRect() : null;
  return {
    count: document.querySelectorAll('[data-testid="selection-action"]').length,
    side: action.dataset.side ?? null,
    label: (action.querySelector('button')?.textContent ?? '').replace(/\\s+/g, ' ').trim(),
    left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
    width: rect.width, height: rect.height,
    scroller: scrollerRect
      ? {
          left: scrollerRect.left, top: scrollerRect.top,
          right: scrollerRect.right, bottom: scrollerRect.bottom,
          scrollTop: scroller.scrollTop, scrollLeft: scroller.scrollLeft,
          scrollHeight: scroller.scrollHeight,
        }
      : null,
  };
})()`;

const LAYERS = `(() => {
  return [...document.querySelectorAll('[data-page-index]')].map((page) => {
    const layer = page.querySelector('.textLayer');
    const spans = layer ? [...layer.querySelectorAll('span')] : [];
    return {
      page: Number(page.dataset.pageIndex),
      spans: spans.length,
      chars: spans.reduce((sum, span) => sum + (span.textContent ?? '').length, 0),
      sentinels: layer ? layer.querySelectorAll('.endOfContent').length : 0,
    };
  });
})()`;

const BLANK_POINT = `(() => {
  const page = document.querySelector('[data-page-index="0"]');
  const layer = page.querySelector('.textLayer');
  const layerRect = layer.getBoundingClientRect();
  const viewportBottom = Math.min(window.innerHeight, layerRect.bottom) - 12;
  const spanRects = [...layer.querySelectorAll('span')].map((span) => span.getBoundingClientRect());
  for (let y = layerRect.top + 40; y < viewportBottom; y += 12) {
    for (let x = layerRect.right - 14; x > layerRect.left + 40; x -= 20) {
      const hit = document.elementFromPoint(x, y);
      if (hit !== layer) continue;
      const nearText = spanRects.some((rect) => y > rect.top - 22 && y < rect.bottom + 22 && x < rect.right + 16 && x > rect.left - 16);
      if (nearText) continue;
      return { x: Math.round(x), y: Math.round(y) };
    }
  }
  return null;
})()`;

const SCROLL_TO_BOUNDARY = `(() => {
  const first = document.querySelector('[data-page-index="0"]');
  const scroller = first ? first.closest('.overflow-auto') : null;
  const second = document.querySelector('[data-page-index="1"]');
  if (!scroller || !first || !second) return null;
  const boundary = second.getBoundingClientRect().top;
  scroller.scrollTop += boundary - window.innerHeight * 0.45;
  return Math.round(scroller.scrollTop);
})()`;

const recorder = createRecorder();
let documentName = '';

function near(actual, expected, tolerance = 2) {
  return Math.abs(actual - expected) <= tolerance;
}

async function waitForAction(cdp, timeoutMs = 8000) {
  await cdp.waitFor(
    "Boolean(document.querySelector('[data-testid=\"selection-action\"]'))",
    timeoutMs,
    'selection action',
  );
  return cdp.evaluate(ACTION);
}

/** Clears any selection and scrolls the reader back to the top of page 1. */
async function resetReader(cdp) {
  await cdp.evaluate(`(() => {
    window.getSelection()?.removeAllRanges();
    const page = document.querySelector('[data-page-index="0"]');
    const scroller = page ? page.closest('.overflow-auto') : null;
    if (scroller) { scroller.scrollTop = 0; scroller.scrollLeft = 0; }
    return true;
  })()`);
  await sleep(250);
  await waitForGone(cdp, '[data-testid="selection-action"]', 3000);
}

/** Drags from the start of one visible line to the middle of a lower line. */
async function dragAcrossLines(cdp, { offset = 1, span = 2, endFraction = 0.55 } = {}) {
  const measured = await cdp.evaluate(MEASURE);
  if (!measured) return null;
  const top = Math.max(measured.page.top, 0);
  const bottom = Math.min(measured.page.bottom, measured.viewport.height);
  const visible = measured.lines.filter(
    (line) => line.top > top + 50 && line.bottom < bottom - 120 && line.text.length > 12,
  );
  const candidates = visible.filter((line, index) => index + span < visible.length);
  if (candidates.length === 0) return null;
  const fromLine = candidates[Math.min(offset, candidates.length - 1)];
  const fromIndex = visible.indexOf(fromLine);
  const toLine = visible[Math.min(fromIndex + span, visible.length - 1)];
  const startX = Math.round(fromLine.left + 12);
  const startY = Math.round((fromLine.top + fromLine.bottom) / 2);
  const endX = Math.round(toLine.left + Math.max(24, (toLine.right - toLine.left) * endFraction));
  const endY = Math.round((toLine.top + toLine.bottom) / 2);
  await cdp.hover(startX, startY);
  await cdp.press(startX, startY);
  await sleep(50);
  const steps = 16;
  for (let index = 1; index <= steps; index += 1) {
    await cdp.move(
      Math.round(startX + ((endX - startX) * index) / steps),
      Math.round(startY + ((endY - startY) * index) / steps),
    );
    await sleep(20);
  }
  await sleep(80);
  const snap = await cdp.evaluate(SELECTION);
  await cdp.release(endX, endY);
  await sleep(120);
  return { snap, fromLine, toLine };
}

/**
 * Asserts the action sits just below the live selection's end line: 8 px below
 * the last line, right-aligned to the selection end unless that would leave the
 * reader viewport. Multi-line drags must not put it at the selection's start.
 */
async function checkActionAtEnd(cdp, name, { requireMultiLine = true } = {}) {
  const snap = await cdp.evaluate(SELECTION);
  let action = null;
  try {
    action = await waitForAction(cdp);
  } catch {
    action = null;
  }
  if (!action) {
    recorder.record(name, false, `no action after selecting ${snap.len} chars (${snap.rects} rects)`);
    return false;
  }
  const end = snap.last;
  const first = snap.first;
  const scroller = action.scroller;
  const multiLine = snap.rects >= 2;
  const belowEnd = Boolean(end) && near(action.top, end.bottom + ACTION_GAP) && action.side === 'below';
  const inside = Boolean(scroller) &&
    action.left >= scroller.left + ACTION_MARGIN - 2 &&
    action.right <= scroller.right - ACTION_MARGIN + 2 &&
    action.top >= scroller.top + ACTION_MARGIN - 2 &&
    action.bottom <= scroller.bottom - ACTION_MARGIN + 2;
  const expectedLeft = end && scroller
    ? Math.min(
        Math.max(end.right - action.width, scroller.left + ACTION_MARGIN),
        scroller.right - action.width - ACTION_MARGIN,
      )
    : null;
  const atRight = expectedLeft !== null && near(action.left, expectedLeft);
  const atEndNotStart = !multiLine || (Boolean(first) && action.top > first.bottom + ACTION_GAP + 4);
  const ok = !snap.collapsed && snap.len > 0 && (requireMultiLine ? multiLine : true) &&
    action.count === 1 && belowEnd && inside && atRight && atEndNotStart;
  const viewport = scroller
    ? `${Math.round(scroller.right - scroller.left)}x${Math.round(scroller.bottom - scroller.top)}`
    : 'none';
  recorder.record(
    name,
    ok,
    `selection ${snap.len} chars over ${snap.rects} rects; action side=${action.side} top=${Math.round(action.top)} (end bottom ${end ? Math.round(end.bottom) : '?'} + ${ACTION_GAP}); right=${Math.round(action.right)} vs end right ${end ? Math.round(end.right) : '?'}; reader viewport ${viewport}` +
      `${multiLine ? '' : ' (not a multi-line selection)'}${belowEnd ? '' : ' (not below the end line)'}${inside ? '' : ' (outside the reader viewport)'}${atRight ? '' : ' (not at the selection end)'}${atEndNotStart ? '' : ' (positioned at the start, not the end)'}`,
  );
  return ok;
}

async function scenarioActionAtEnd(cdp) {
  await resetReader(cdp);
  const dragged = await dragAcrossLines(cdp, { offset: 1, span: 2 });
  if (!dragged) {
    recorder.record('action-at-selection-end', false, 'no measurable lines to drag over');
    return false;
  }
  return checkActionAtEnd(cdp, 'action-at-selection-end');
}

async function scenarioActionThroughScroll(cdp) {
  const before = await cdp.evaluate(SELECTION);
  const actionBefore = await cdp.evaluate(ACTION);
  if (before.collapsed || !actionBefore) {
    recorder.record('action-through-scroll', false, 'no live selection/action from the previous scenario');
    return false;
  }
  const scroller = actionBefore.scroller;
  const x = Math.round((scroller.left + scroller.right) / 2);
  const y = Math.round(scroller.top + Math.min(240, (scroller.bottom - scroller.top) * 0.4));
  for (let index = 0; index < 4; index += 1) {
    await cdp.wheel(x, y, 200);
    await sleep(90);
  }
  try {
    await cdp.waitFor(`(() => {
      const page = document.querySelector('[data-page-index="0"]');
      const scroller = page ? page.closest('.overflow-auto') : null;
      return Boolean(scroller) && scroller.scrollTop > 300;
    })()`, 6000, 'reader to scroll');
  } catch {
    // Reported by the assertions below.
  }
  await sleep(400);
  const snap = await cdp.evaluate(SELECTION);
  const action = await cdp.evaluate(ACTION);
  if (!action) {
    recorder.record('action-through-scroll', false, 'Escape-like dismissal: the action disappeared while scrolling');
    return false;
  }
  const after = action.scroller;
  const end = snap.last;
  const clampedToTop = Boolean(end && after && end.bottom < after.top);
  const inside = action.left >= after.left + ACTION_MARGIN - 2 &&
    action.right <= after.right - ACTION_MARGIN + 2 &&
    action.top >= after.top + ACTION_MARGIN - 2 &&
    action.bottom <= after.bottom - ACTION_MARGIN + 2;
  const highlightSurvives = !snap.collapsed && snap.len === before.len && snap.text === before.text;
  const moved = action.top <= actionBefore.top + 1;
  const clamped = clampedToTop ? near(action.top, after.top + ACTION_MARGIN) : inside;
  const ok = action.count === 1 && highlightSurvives && inside && moved && clamped;
  recorder.record(
    'action-through-scroll',
    ok,
    `scrolled ${Math.round(after.scrollTop)} px; highlight ${highlightSurvives ? `kept (${snap.len} chars)` : 'lost'}; action ${clampedToTop ? `re-clamped to the top edge at ${Math.round(action.top)} px` : `followed to ${Math.round(action.top)} px`} (was ${Math.round(actionBefore.top)} px)` +
      `${inside ? '' : ' (outside the reader viewport)'}${moved ? '' : ' (did not move with the selection)'}`,
  );
  return ok;
}

async function scenarioEscapeClears(cdp) {
  const before = await cdp.evaluate(SELECTION);
  await cdp.pressKey('Escape');
  const gone = await waitForGone(cdp, '[data-testid="selection-action"]', 5000);
  await sleep(120);
  const snap = await cdp.evaluate(SELECTION);
  const ok = gone && snap.collapsed;
  recorder.record(
    'escape-clears',
    ok,
    `selection ${snap.collapsed ? 'cleared' : `still ${snap.len} chars`}; action ${gone ? 'removed' : 'still present'}` +
      `${before.collapsed ? ' (there was no selection)' : ''}`,
  );
  return ok;
}

/** A drag starts on existing text: the action hides at pointerdown and returns on release. */
async function scenarioActionHidesDuringDrag(cdp) {
  await resetReader(cdp);
  const first = await dragAcrossLines(cdp, { offset: 1, span: 1 });
  if (!first) {
    recorder.record('action-hides-during-drag', false, 'no measurable lines for the first selection');
    return false;
  }
  let before = null;
  try {
    before = await waitForAction(cdp);
  } catch {
    before = null;
  }
  const measured = await cdp.evaluate(MEASURE);
  const bottom = Math.min(measured.page.bottom, measured.viewport.height);
  // Start the new drag on a line clear of both the old selection and the action.
  const line = measured.lines.find(
    (entry) =>
      entry.top > before.bottom + 24 &&
      entry.bottom < bottom - 120 &&
      entry.text.length > 20,
  );
  if (!before || !line) {
    recorder.record(
      'action-hides-during-drag',
      false,
      before ? 'no line below the action to start a new drag on' : 'no action before the drag',
    );
    return false;
  }
  const x = Math.round(line.left + 10);
  const y = Math.round((line.top + line.bottom) / 2);
  await cdp.hover(x, y);
  await cdp.press(x, y);
  await sleep(60);
  await cdp.move(x + 80, y);
  await sleep(80);
  const during = await cdp.evaluate(ACTION);
  await cdp.release(x + 80, y);
  await sleep(150);
  let after = null;
  try {
    after = await waitForAction(cdp);
  } catch {
    after = null;
  }
  const ok = during === null && Boolean(after);
  recorder.record(
    'action-hides-during-drag',
    ok,
    `action before the drag=${Boolean(before)}; during the drag ${during === null ? 'hidden' : 'still visible'}; after release ${after ? 'shown again at the new selection end' : 'missing'}`,
  );
  return ok;
}
/** Double-clicking a word selects it and raises the action without a drag. */
async function scenarioDoubleClickAction(cdp) {
  await resetReader(cdp);
  const measured = await cdp.evaluate(MEASURE);
  const top = Math.max(measured.page.top, 0);
  const bottom = Math.min(measured.page.bottom, measured.viewport.height);
  const line = measured.lines.find(
    (entry) => entry.top > top + 60 && entry.bottom < bottom - 140 && entry.text.length > 24,
  );
  if (!line) {
    recorder.record('action-after-double-click', false, 'no measurable line to double-click');
    return false;
  }
  const x = Math.round(line.left + Math.max(18, Math.min(90, (line.right - line.left) * 0.3)));
  const y = Math.round((line.top + line.bottom) / 2);
  await cdp.hover(x, y);
  await cdp.click(x, y);
  await sleep(60);
  await cdp.click(x, y, { clickCount: 2 });
  await sleep(200);
  return checkActionAtEnd(cdp, 'action-after-double-click', { requireMultiLine: false });
}

/** Shift+Arrow keyboard selections raise the action without a pointer release. */
async function scenarioKeyboardSelection(cdp) {
  await resetReader(cdp);
  const measured = await cdp.evaluate(MEASURE);
  const top = Math.max(measured.page.top, 0);
  const bottom = Math.min(measured.page.bottom, measured.viewport.height);
  const line = measured.lines.find(
    (entry) => entry.top > top + 60 && entry.bottom < bottom - 140 && entry.text.length > 24,
  );
  if (!line) {
    recorder.record('action-after-keyboard-selection', false, 'no measurable line to extend a selection on');
    return false;
  }
  // Headless Chrome does not apply the synthetic Shift+Arrow default action to
  // a collapsed caret, so place the caret and extend it with the browser's own
  // selection-extend operation (what Shift+Arrow performs), then extend further
  // with real key events.
  const started = await cdp.evaluate(`(() => {
    const page = document.querySelector('[data-page-index="0"]');
    const spans = [...page.querySelectorAll('.textLayer span')];
    const span = spans.find((entry) => (entry.textContent ?? '').trim().length > 12);
    if (!span || !span.firstChild) return false;
    const range = document.createRange();
    range.setStart(span.firstChild, 4);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    for (let index = 0; index < 12; index += 1) {
      selection.modify('extend', 'forward', 'character');
    }
    return true;
  })()`);
  await sleep(150);
  for (let index = 0; index < 4; index += 1) {
    await cdp.pressKey('ArrowRight', { modifiers: 8 }); // Shift
    await sleep(40);
  }
  await sleep(250);
  if (!started) {
    recorder.record('action-after-keyboard-selection', false, 'could not place a caret in the text layer');
    return false;
  }
  return checkActionAtEnd(cdp, 'action-after-keyboard-selection', { requireMultiLine: false });
}
/** The existing Ctrl+Shift+E shortcut consumes the same selection the action would. */
async function scenarioTranslateShortcut(cdp) {
  await resetReader(cdp);
  const dragged = await dragAcrossLines(cdp, { offset: 1, span: 1 });
  if (!dragged) {
    recorder.record('translate-shortcut-consumes', false, 'no measurable lines to select');
    return false;
  }
  try {
    await waitForAction(cdp);
  } catch {
    // The assertions below report the missing action through the selection state.
  }
  const snapBefore = await cdp.evaluate(SELECTION);
  await cdp.pressKey('E', { modifiers: 10, code: 'KeyE', keyCode: 69 }); // Ctrl+Shift+E
  let card = null;
  try {
    await cdp.waitFor(
      "Boolean(document.querySelector('[data-testid=\"translation-window\"]'))",
      8000,
      'translation window',
    );
    card = await cdp.evaluate(
      "(() => { const card = document.querySelector('[data-testid=\"translation-window\"]'); return card ? { status: card.dataset.windowStatus ?? null } : null; })()",
    );
  } catch {
    card = null;
  }
  await sleep(200);
  const snap = await cdp.evaluate(SELECTION);
  const action = await cdp.evaluate(ACTION);
  const ok = !snapBefore.collapsed && Boolean(card) && snap.collapsed && action === null;
  recorder.record(
    'translate-shortcut-consumes',
    ok,
    `selection ${snapBefore.len} chars before; translation window ${card ? `opened (${card.status})` : 'missing'}; selection ${snap.collapsed ? 'consumed' : 'still present'}; action ${action === null ? 'removed' : 'still present'}`,
  );
  return ok;
}

async function scenarioZoomClears(cdp) {
  await resetReader(cdp);
  const dragged = await dragAcrossLines(cdp, { offset: 1, span: 1 });
  if (!dragged) {
    recorder.record('zoom-clears', false, 'no measurable lines to select before zooming');
    return false;
  }
  let action = null;
  try {
    action = await waitForAction(cdp);
  } catch {
    action = null;
  }
  if (!action) {
    recorder.record('zoom-clears', false, 'no action appeared before zooming');
    return false;
  }
  const layersBefore = await cdp.evaluate(LAYERS);
  const pageBefore = layersBefore.find((layer) => layer.page === 0) ?? null;
  const canvasBefore = await cdp.evaluate(
    "document.querySelector('[data-page-index=\"0\"] canvas')?.style.width ?? null",
  );
  const clicked = await cdp.evaluate(`(() => {
    const button = document.querySelector('svg.lucide-zoom-in')?.closest('button');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) {
    recorder.record('zoom-clears', false, 'zoom-in control not found');
    return false;
  }
  let zoomed = true;
  try {
    await cdp.waitFor(`(() => {
      const canvas = document.querySelector('[data-page-index="0"] canvas');
      return Boolean(canvas) && canvas.style.width !== ${JSON.stringify(canvasBefore)};
    })()`, 10000, 'zoomed canvas');
    await cdp.waitFor(
      "document.querySelectorAll('[data-page-index=\"0\"] .textLayer span').length > 8",
      10000,
      'rebuilt text layer',
    );
  } catch {
    zoomed = false;
  }
  const actionGone = await waitForGone(cdp, '[data-testid="selection-action"]', 6000);
  await sleep(700);
  const snap = await cdp.evaluate(SELECTION);
  const layersAfter = await cdp.evaluate(LAYERS);
  const pageAfter = layersAfter.find((layer) => layer.page === 0) ?? null;
  const clean = Boolean(pageBefore && pageAfter) &&
    pageAfter.spans <= Math.ceil(pageBefore.spans * 1.2) + 4 &&
    pageAfter.sentinels === 1;
  const ok = zoomed && actionGone && snap.collapsed && clean;
  recorder.record(
    'zoom-clears',
    ok,
    `zoom ${zoomed ? 'applied' : 'not applied'}; selection ${snap.collapsed ? 'cleared' : 'still present'}; action ${actionGone ? 'removed' : 'still present'}; page-1 text layer spans ${pageBefore ? pageBefore.spans : '?'} -> ${pageAfter ? pageAfter.spans : '?'} (chars ${pageBefore ? pageBefore.chars : '?'} -> ${pageAfter ? pageAfter.chars : '?'}), sentinels ${pageAfter ? pageAfter.sentinels : '?'}${clean ? '' : ' (duplicated text layer?)'}`,
  );
  return ok;
}

async function scenarioActionAfterZoom(cdp) {
  const dragged = await dragAcrossLines(cdp, { offset: 1, span: 2 });
  if (!dragged) {
    recorder.record('action-after-zoom', false, 'no measurable lines to select after the rebuild');
    return false;
  }
  return checkActionAtEnd(cdp, 'action-after-zoom');
}

async function scenarioTranslateConsumes(cdp) {
  const action = await cdp.evaluate(ACTION);
  if (!action) {
    recorder.record('translate-consumes', false, 'no action to press');
    return false;
  }
  const pressed = await cdp.evaluate(`(() => {
    const button = document.querySelector('[data-testid="selection-action"] button');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  let card = null;
  try {
    await cdp.waitFor(
      "Boolean(document.querySelector('[data-testid=\"translation-window\"]'))",
      8000,
      'translation window',
    );
    card = await cdp.evaluate(
      "(() => { const card = document.querySelector('[data-testid=\"translation-window\"]'); return card ? { status: card.dataset.windowStatus ?? null } : null; })()",
    );
  } catch {
    card = null;
  }
  await sleep(200);
  const snap = await cdp.evaluate(SELECTION);
  const actionAfter = await cdp.evaluate(ACTION);
  const ok = pressed && snap.collapsed && actionAfter === null && Boolean(card);
  recorder.record(
    'translate-consumes',
    ok,
    `action pressed=${pressed}; selection ${snap.collapsed ? 'consumed' : `still ${snap.len} chars`}; action ${actionAfter === null ? 'removed' : 'still present'}; translation window ${card ? `opened (${card.status})` : 'missing'}`,
  );
  return ok;
}

/**
 * A backward drag finishes on an upper line, so the range's focus is above its
 * last rect in document order. The action must appear at the focus line — where
 * the drag ended — not at the anchor line where it started.
 */
async function scenarioBackwardDragAction(cdp) {
  // A translation window from the previous scenarios could cover the lines.
  await cdp.evaluate("document.querySelector('[data-testid=translation-close]')?.click()");
  await sleep(200);
  await resetReader(cdp);
  const measured = await cdp.evaluate(MEASURE);
  if (!measured) {
    recorder.record('backward-drag-action', false, 'no text layer to measure');
    return false;
  }
  const top = Math.max(measured.page.top, 0);
  const bottom = Math.min(measured.page.bottom, measured.viewport.height);
  const visible = measured.lines.filter(
    (line) => line.top > top + 50 && line.bottom < bottom - 120 && line.text.length > 12,
  );
  if (visible.length < 5) {
    recorder.record('backward-drag-action', false, 'not enough visible lines');
    return false;
  }
  const fromLine = visible[Math.min(4, visible.length - 1)];
  const fromIndex = visible.indexOf(fromLine);
  const toLine = visible[Math.max(0, fromIndex - 3)];
  const startX = Math.round(fromLine.left + (fromLine.right - fromLine.left) * 0.75);
  const startY = Math.round((fromLine.top + fromLine.bottom) / 2);
  const endX = Math.round(toLine.left + 20);
  const endY = Math.round((toLine.top + toLine.bottom) / 2);
  await cdp.hover(startX, startY);
  await cdp.press(startX, startY);
  await sleep(60);
  const steps = 14;
  for (let index = 1; index <= steps; index += 1) {
    await cdp.move(
      Math.round(startX + ((endX - startX) * index) / steps),
      Math.round(startY + ((endY - startY) * index) / steps),
    );
    await sleep(25);
  }
  await cdp.release(endX, endY);
  await sleep(220);
  let action = null;
  try {
    action = await waitForAction(cdp);
  } catch {
    action = null;
  }
  const snap = await cdp.evaluate(SELECTION);
  const focusLine = snap.focus;
  const anchorLine = snap.last;
  if (!action || !focusLine) {
    recorder.record(
      'backward-drag-action',
      false,
      action ? 'the range reported no focus caret' : 'no action after the backward drag',
    );
    return false;
  }
  const belowFocus =
    action.side === 'below' && near(action.top, focusLine.bottom + ACTION_GAP, 3);
  const aboveFocus =
    action.side === 'above' && near(action.bottom, focusLine.top - ACTION_GAP, 3);
  const atAnchor = anchorLine
    ? near(action.top, anchorLine.bottom + ACTION_GAP, 3)
    : false;
  const ok =
    !snap.collapsed &&
    snap.len > 0 &&
    action.count === 1 &&
    (belowFocus || aboveFocus) &&
    !atAnchor;
  recorder.record(
    'backward-drag-action',
    ok,
    `dragged upward ${snap.len} chars over ${snap.rects} rects; focus line bottom ${Math.round(focusLine.bottom)}, anchor line bottom ${Math.round(anchorLine ? anchorLine.bottom : NaN)}; action side=${action.side} top=${Math.round(action.top)} (expected ${Math.round(focusLine.bottom + ACTION_GAP)} below the focus)` +
      `${ok ? '' : (atAnchor ? ' (positioned at the anchor instead of the focus)' : ' (not at the focus line)')}`,
  );
  return ok;
}

/**
 * Story 8: a selection that reaches into the translation window is chrome, not
 * a PDF selection, so no action may appear. A pinned stage is used because the
 * transient window dismisses on the outside pointer-down that would start such
 * a drag; the range itself still starts in real page text.
 */
async function scenarioChromeSelectionIgnored(cdp) {
  await resetReader(cdp);
  await dragAcrossLines(cdp, { span: 1 });
  let action = null;
  try {
    action = await waitForAction(cdp);
  } catch {
    action = null;
  }
  if (!action) {
    recorder.record('chrome-selection-ignored', false, 'no action to open the translation window');
    return false;
  }
  await cdp.evaluate(`(() => {
    document.querySelector('[data-testid="selection-action"] button')?.click();
    return true;
  })()`);
  try {
    await cdp.waitFor(
      "Boolean(document.querySelector('[data-testid=\"translation-window\"]'))",
      8000,
      'translation window',
    );
  } catch {
    recorder.record('chrome-selection-ignored', false, 'translation window did not open');
    return false;
  }
  // Pin the stage so the window is real app chrome that may stay while the
  // reader is used elsewhere; a transient window would already be dismissed.
  await cdp.evaluate("document.querySelector('[data-testid=\"translation-pin\"]')?.click()");
  await sleep(250);
  const setup = await cdp.evaluate(`(() => {
    const page = document.querySelector('[data-page-index="0"]');
    const layer = page ? page.querySelector('.textLayer') : null;
    const pageText = layer
      ? [...layer.querySelectorAll('span')].find(
          (entry) => (entry.textContent ?? '').trim().length > 4 && entry.firstChild,
        )
      : null;
    const win = document.querySelector('[data-testid="translation-window"]');
    const winText = win
      ? [...win.querySelectorAll('span, div, p')].find(
          (entry) => entry.firstChild?.nodeType === 3 && (entry.textContent ?? '').trim().length > 0,
        )
      : null;
    if (!pageText || !winText || !pageText.firstChild) return null;
    const range = document.createRange();
    range.setStart(pageText.firstChild, 0);
    range.setEnd(winText.firstChild, 1);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const pageOf = (node) => {
      let element = node.nodeType === 1 ? node : node.parentElement;
      while (element && element.dataset?.pageIndex === undefined) element = element.parentElement;
      return element ? Number(element.dataset.pageIndex) : null;
    };
    return {
      len: selection.toString().trim().length,
      startPage: pageOf(range.startContainer),
      endPage: pageOf(range.endContainer),
    };
  })()`);
  if (!setup) {
    recorder.record('chrome-selection-ignored', false, 'no page text or window text to select across');
    return false;
  }
  await sleep(300);
  let shown = null;
  try {
    shown = await waitForAction(cdp, 1500);
  } catch {
    shown = null;
  }
  const ok =
    setup.len > 0 &&
    setup.startPage === 0 &&
    setup.endPage === null &&
    shown === null;
  recorder.record(
    'chrome-selection-ignored',
    ok,
    `selection ${setup.len} chars, pages ${setup.startPage}->${setup.endPage} into the pinned window (scripted range); action ${shown ? 'shown (should be hidden)' : 'hidden'}`,
  );
  await cdp.evaluate(
    "window.getSelection()?.removeAllRanges(); document.querySelector('[data-testid=translation-close]')?.click()",
  );
  await sleep(200);
  return ok;
}

async function runDocument(cdp, { name, url }) {
  documentName = name;
  recorder.setPrefix(name);
  console.log(`\n=== ${name}: ${url}`);
  await cdp.navigate(url);
  await cdp.waitFor(READY, 60000, `${name} page ready`);
  await cdp.waitFor(
    "document.querySelector('[data-page-index=\"0\"] canvas')?.width > 0",
    30000,
    'reader canvas',
  );
  await sleep(1200);
  console.log(`browser: ${await cdp.evaluate('navigator.userAgent')}`);

  // ---- 1: drag past the end of a line, then slide back ------------------
  {
    const measured = await cdp.evaluate(MEASURE);
    const target =
      measured.lines.find((line) => line.text.startsWith('The window and the room')) ??
      measured.lines[Math.min(3, measured.lines.length - 1)];
    const lineLength = target.text.length;
    const y = Math.round((target.top + target.bottom) / 2);
    const startX = Math.round(target.left + 12);
    await cdp.hover(startX, y);
    await cdp.press(startX, y);
    await sleep(60);
    let worst = 0;
    let jumpedAt = null;
    let lastGoodX = startX;
    for (let x = startX + STEP; x <= target.right + 90; x += STEP) {
      await cdp.move(x, y);
      await sleep(30);
      const snap = await cdp.evaluate(SELECTION);
      if (snap.len > worst) worst = snap.len;
      if (snap.len > lineLength * 2 + 40 && jumpedAt === null) jumpedAt = Math.round(x);
      if (jumpedAt === null) lastGoodX = x;
    }
    for (let x = Math.round(target.right) + 80; x >= Math.round(target.left) - 20; x -= STEP) {
      await cdp.move(x, y);
      await sleep(30);
      const snap = await cdp.evaluate(SELECTION);
      if (snap.len > worst) worst = snap.len;
      if (snap.len > lineLength * 2 + 40 && jumpedAt === null) jumpedAt = Math.round(x);
    }
    await cdp.release(Math.round(target.left), y);
    await sleep(60);
    recorder.record(
      'line-end-and-back',
      jumpedAt === null,
      jumpedAt === null
        ? `${JSON.stringify(target.text.slice(0, 30))} stayed at ${worst} chars (line is ${lineLength})`
        : `jumped to ${worst} chars at x=${jumpedAt}; line ${JSON.stringify(target.text.slice(0, 30))} is ${lineLength} chars (x=${lastGoodX} still clean)`,
    );
  }

  // ---- 2: drag into the right margin of a lower line --------------------
  {
    const measured = await cdp.evaluate(MEASURE);
    const visible = measured.lines.filter(
      (line) => line.top > measured.page.top + 60 && line.bottom < measured.viewport.height - 60,
    );
    const fromLine =
      visible.find((line) => line.text.startsWith('For most of my reading life')) ??
      visible[1] ??
      visible[0];
    const toLine = visible[Math.min(visible.indexOf(fromLine) + 5, visible.length - 1)];
    const fromY = Math.round((fromLine.top + fromLine.bottom) / 2);
    const toY = Math.round((toLine.top + toLine.bottom) / 2);
    const startX = Math.round(fromLine.left + 10);
    const endX = Math.round(toLine.left + 30);
    await cdp.click(measured.page.left + 8, measured.page.top + 8);
    await sleep(60);
    await cdp.hover(startX, fromY);
    await cdp.press(startX, fromY);
    await sleep(60);
    const steps = 14;
    for (let index = 1; index <= steps; index += 1) {
      await cdp.move(
        Math.round(startX + ((endX - startX) * index) / steps),
        Math.round(fromY + ((toY - fromY) * index) / steps),
      );
      await sleep(25);
    }
    await sleep(80);
    const snap = await cdp.evaluate(SELECTION);
    await cdp.release(endX, toY);
    await sleep(60);
    let reached = false;
    for (let length = Math.min(8, toLine.text.length); length >= 1; length -= 1) {
      if (snap.text.endsWith(toLine.text.slice(0, length))) {
        reached = true;
        break;
      }
    }
    const escaped = snap.endPage !== 0;
    const fromIndex = visible.indexOf(fromLine);
    const toIndex = visible.indexOf(toLine);
    const expected = visible
      .slice(fromIndex, toIndex + 1)
      .reduce((sum, line) => sum + line.text.length, 0);
    const overshot = snap.len > expected * 1.6 + 60 || snap.len < expected * 0.6;
    recorder.record(
      'drag-into-margin',
      reached && !escaped && !overshot,
      `from ${JSON.stringify(fromLine.text.slice(0, 22))} to ${JSON.stringify(toLine.text.slice(0, 22))}: ${snap.len} chars (expected ~${expected}), pages ${snap.startPage}->${snap.endPage}, ends ${JSON.stringify(snap.text.slice(-28))}${reached ? '' : ' (did not reach target line)'}${escaped ? ' (escaped page 1)' : ''}${overshot ? ' (selected far beyond the drag)' : ''}`,
    );
  }

  // ---- 3: clicking the blank part of the page clears the selection -----
  {
    const measured = await cdp.evaluate(MEASURE);
    const line = measured.lines.find((entry) => entry.text.length > 30) ?? measured.lines[0];
    const y = Math.round((line.top + line.bottom) / 2);
    const startX = Math.round(line.left + 6);
    await cdp.hover(startX, y);
    await cdp.press(startX, y);
    await sleep(40);
    await cdp.move(startX + 90, y);
    await sleep(40);
    await cdp.release(startX + 90, y);
    await sleep(120);
    const beforeClick = await cdp.evaluate(SELECTION);
    const blank = await cdp.evaluate(BLANK_POINT);
    if (!blank) {
      recorder.record('blank-click-clears', false, 'no blank point found');
    } else {
      await cdp.click(blank.x, blank.y);
      await sleep(150);
      const afterClick = await cdp.evaluate(SELECTION);
      const actionGone = await waitForGone(cdp, '[data-testid="selection-action"]', 3000);
      recorder.record(
        'blank-click-clears',
        afterClick.collapsed && actionGone,
        afterClick.collapsed
          ? `selected ${beforeClick.len} chars, then cleared at (${blank.x}, ${blank.y}); action ${actionGone ? 'removed' : 'still present'}`
          : `selection of ${afterClick.len} chars survived the blank click at (${blank.x}, ${blank.y})`,
      );
    }
  }

  // ---- 4: drag from page 1 text onto page 2 text -----------------------
  {
    const scrolled = await cdp.evaluate(SCROLL_TO_BOUNDARY);
    if (scrolled === null) {
      recorder.skip('drag-to-next-page', 'single-page document or no page 2');
    } else {
      await cdp.waitFor(
        "document.querySelectorAll('[data-page-index=\"1\"] .textLayer span').length > 0",
        30000,
        'page 2 text layer',
      );
      await sleep(500);
      const geometry = await cdp.evaluate(`(() => {
        const read = (index) => {
          const page = document.querySelector('[data-page-index="' + index + '"]');
          if (!page) return null;
          const spans = [...page.querySelectorAll('.textLayer span')].map((span) => {
            const rect = span.getBoundingClientRect();
            return { text: span.textContent ?? '', left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
          }).filter((entry) => entry.right - entry.left > 1);
          if (spans.length === 0) return null;
          return {
            lines: spans
              .map((entry) => ({ text: entry.text, left: entry.left, right: entry.right, top: entry.top, bottom: entry.bottom }))
              .sort((a, b) => a.top - b.top),
          };
        };
        return { first: read(0), second: read(1), viewport: window.innerHeight };
      })()`);
      const isBodyLine = (line) =>
        line.text.trim().length > 20 && !/^\d+ \/ \d+$/.test(line.text.trim());
      const fromLine = (geometry.first?.lines ?? [])
        .filter((line) => line.bottom < geometry.viewport - 40 && isBodyLine(line))
        .pop();
      const toLine = (geometry.second?.lines ?? []).find(
        (line) => line.top > 40 && isBodyLine(line),
      );
      if (!fromLine || !toLine) {
        recorder.skip('drag-to-next-page', 'page boundary not measurable');
      } else {
        const fromY = Math.round((fromLine.top + fromLine.bottom) / 2);
        const toY = Math.round((toLine.top + toLine.bottom) / 2);
        const startX = Math.round(fromLine.left + 8);
        const endX = Math.round(toLine.left + 80);
        await cdp.evaluate('window.getSelection()?.removeAllRanges()');
        await sleep(60);
        await cdp.hover(startX, fromY);
        await cdp.press(startX, fromY);
        await sleep(60);
        const steps = 12;
        for (let index = 1; index <= steps; index += 1) {
          await cdp.move(
            Math.round(startX + ((endX - startX) * index) / steps),
            Math.round(fromY + ((toY - fromY) * index) / steps),
          );
          await sleep(25);
        }
        await sleep(80);
        const snap = await cdp.evaluate(SELECTION);
        await cdp.release(endX, toY);
        await sleep(60);
        const spansPages = snap.startPage === 0 && snap.endPage === 1;
        recorder.record(
          'drag-to-next-page',
          spansPages && snap.len > 20,
          `pages ${snap.startPage}->${snap.endPage}, ${snap.len} chars over ${snap.rects} rects, ends ${JSON.stringify(snap.text.slice(-24))}`,
        );
      }
    }
  }

  // ---- 5-10: the selection action ---------------------------------------
  await scenarioActionAtEnd(cdp);
  await scenarioActionThroughScroll(cdp);
  await scenarioEscapeClears(cdp);
  await scenarioActionHidesDuringDrag(cdp);
  await scenarioZoomClears(cdp);
  await scenarioActionAfterZoom(cdp);
  await scenarioDoubleClickAction(cdp);
  await scenarioKeyboardSelection(cdp);
  await scenarioTranslateConsumes(cdp);
  await scenarioTranslateShortcut(cdp);
  await scenarioBackwardDragAction(cdp);
  await scenarioChromeSelectionIgnored(cdp);
  documentName = '';
  recorder.setPrefix('');
}

async function main() {
  rmSync(PROFILE_DIR, { recursive: true, force: true });
  const chrome = launchChrome({ port: PORT, userDataDir: PROFILE_DIR });
  let cdp = null;
  try {
    cdp = await Cdp.connect(PORT);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.setViewport(1280, 900);
    for (const document_ of DOCUMENTS) {
      try {
        await runDocument(cdp, document_);
      } catch (error) {
        recorder.record('document-run', false, error.message);
      }
    }
  } finally {
    cdp?.close();
    chrome.kill();
    await sleep(300);
  }

  const failed = recorder.results.filter((entry) => !entry.pass);
  console.log(`\n${recorder.results.length - failed.length}/${recorder.results.length} scenarios passed`);
  if (cdp && cdp.consoleLines.length > 0) {
    const exceptions = cdp.consoleLines.filter((line) => line.startsWith('[exception]'));
    if (exceptions.length > 0) {
      console.log('page exceptions:');
      for (const line of exceptions.slice(-10)) console.log(`  ${line}`);
    }
  }
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});