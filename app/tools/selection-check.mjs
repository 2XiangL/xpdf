// Real-engine checks for PDF text-layer selection, driven through the Chrome
// DevTools Protocol with real mouse input. jsdom cannot hit-test text, so these
// gestures are the behavioural evidence for the selection fix.
//
// A dev server must already be running:
//   node node_modules/vite/bin/vite.js --port 5173
// then:
//   node tools/selection-check.mjs        # or: pnpm check:selection
//
// Scenarios:
//   1 line-end-and-back  drag past the end of a line, then slide back: the
//                        selection must stay on that line. This is the reported
//                        defect — without the sentinel it jumped from 22 chars
//                        to the whole page (1758) about 2 px past the right edge.
//   2 drag-into-margin   drag from a line down into a lower line: the selection
//                        must cover the lines dragged over and not escape.
//   3 blank-click-clears select part of a line, then click the empty part of the
//                        page: the selection must clear.
//   4 drag-to-next-page  drag from page 1 text onto page 2 text: the selection
//                        must span both pages (cross-page selection is allowed).
//
// Env: XPDF_URL (page under test), XPDF_READY (readiness expression),
//      XPDF_CDP_PORT (default 9415), XPDF_STEP (px per mouse move, default 10),
//      CHROME_PATH (browser binary override).
//
// Exit code 0 when every scenario passes, 1 otherwise.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const APP_URL = process.env.XPDF_URL ?? 'http://localhost:5173/?sample=sample-en';
const READY =
  process.env.XPDF_READY ??
  "document.querySelectorAll('[data-page-index=\"0\"] .textLayer span').length > 8";
const PORT = Number(process.env.XPDF_CDP_PORT ?? 9415);
const STEP = Number(process.env.XPDF_STEP ?? 10);
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];
const CHROME =
  process.env.CHROME_PATH ?? CHROME_CANDIDATES.find((path) => existsSync(path));

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
  }
  static async connect(port) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < 25000) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const page = list.find((target) => target.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((resolvePromise, rejectPromise) => {
            ws.addEventListener('open', resolvePromise, { once: true });
            ws.addEventListener('error', rejectPromise, { once: true });
          });
          const cdp = new Cdp(ws);
          ws.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            if (!message.id) return;
            const entry = cdp.pending.get(message.id);
            if (!entry) return;
            cdp.pending.delete(message.id);
            if (message.error) entry.reject(new Error(message.error.message));
            else entry.resolve(message.result);
          });
          return cdp;
        }
      } catch {
        // devtools not ready yet
      }
      await sleep(200);
    }
    throw new Error('devtools did not become ready');
  }
  send(method, params = {}) {
    return new Promise((resolvePromise, rejectPromise) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
    }
    return result.result?.value;
  }
  async waitFor(expression, timeoutMs = 60000, label = expression) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      try {
        if (await this.evaluate(expression)) return true;
      } catch {
        // page still loading
      }
      await sleep(150);
    }
    throw new Error(`timeout waiting for ${label}`);
  }
  mouse(type, x, y, buttons) {
    return this.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType: 'mouse',
    });
  }
  move(x, y) {
    return this.mouse('mouseMoved', x, y, 1);
  }
  hover(x, y) {
    return this.mouse('mouseMoved', x, y, 0);
  }
  press(x, y) {
    return this.mouse('mousePressed', x, y, 1);
  }
  release(x, y) {
    return this.mouse('mouseReleased', x, y, 0);
  }
  async click(x, y) {
    await this.press(x, y);
    await sleep(30);
    await this.release(x, y);
  }
}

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
    return { len: 0, rects: 0, text: '', collapsed: true, startPage: null, endPage: null };
  }
  const text = sel.toString().replace(/\\s+/g, ' ').trim();
  const range = sel.getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
  const pageOf = (node) => {
    let element = node.nodeType === 1 ? node : node.parentElement;
    while (element && element.dataset?.pageIndex === undefined) element = element.parentElement;
    return element ? Number(element.dataset.pageIndex) : null;
  };
  return {
    len: text.length,
    rects: rects.length,
    text,
    collapsed: false,
    startPage: pageOf(range.startContainer),
    endPage: pageOf(range.endContainer),
  };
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
  const scroller = first?.closest('.overflow-auto') ?? null;
  const second = document.querySelector('[data-page-index="1"]');
  if (!scroller || !first || !second) return null;
  const boundary = second.getBoundingClientRect().top;
  scroller.scrollTop += boundary - window.innerHeight * 0.45;
  return Math.round(scroller.scrollTop);
})()`;

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name} — ${detail}`);
}

async function main() {
  if (!CHROME) throw new Error('no Chrome or Edge binary found (set CHROME_PATH)');
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${resolve('.chrome-temp-check')}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  try {
    const cdp = await Cdp.connect(PORT);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url: APP_URL });
    await cdp.waitFor(READY, 60000, 'page ready');
    await sleep(800);
    console.log(`url: ${APP_URL}`);
    console.log(`browser: ${await cdp.evaluate('navigator.userAgent')}`);
    console.log('');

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
      record(
        'line-end-and-back: selection stays on the dragged line',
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
      // The drag ends part-way into the target line, so the selection has to end
      // with some prefix of it; any prefix length keeps this glyph-width
      // agnostic (latin and CJK lines differ by ~2x).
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
      record(
        'drag-into-margin: selection covers the lines dragged over and does not escape the page',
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
        record(
          'blank-click-clears: clicking empty page area clears the selection',
          false,
          'no blank point found',
        );
      } else {
        await cdp.click(blank.x, blank.y);
        await sleep(150);
        const afterClick = await cdp.evaluate(SELECTION);
        record(
          'blank-click-clears: clicking empty page area clears the selection',
          afterClick.collapsed,
          afterClick.collapsed
            ? `selected ${beforeClick.len} chars, then cleared at (${blank.x}, ${blank.y})`
            : `selection of ${afterClick.len} chars survived the blank click at (${blank.x}, ${blank.y})`,
        );
      }
    }

    // ---- 4: drag from page 1 text onto page 2 text -----------------------
    {
      const scrolled = await cdp.evaluate(SCROLL_TO_BOUNDARY);
      if (scrolled === null) {
        console.log('SKIP  drag-to-next-page (single-page document or no page 2)');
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
        // Skip page furniture (page numbers, footers): the drag has to start on
        // real prose, or the selection between the pages is legitimately tiny.
        const isBodyLine = (line) =>
          line.text.trim().length > 20 && !/^\d+ \/ \d+$/.test(line.text.trim());
        const fromLine = (geometry.first?.lines ?? [])
          .filter((line) => line.bottom < geometry.viewport - 40 && isBodyLine(line))
          .pop();
        const toLine = (geometry.second?.lines ?? []).find(
          (line) => line.top > 40 && isBodyLine(line),
        );
        if (!fromLine || !toLine) {
          console.log('SKIP  drag-to-next-page (page boundary not measurable)');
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
          // Cross-page drags are allowed (see the spec); the guarantee is that the
          // selection keeps growing onto the next page instead of stopping at the
          // boundary. Exactly which glyph the caret lands on is scenario 2's job.
          const spansPages = snap.startPage === 0 && snap.endPage === 1;
          record(
            'drag-to-next-page: selection spans both pages',
            spansPages && snap.len > 20,
            `pages ${snap.startPage}->${snap.endPage}, ${snap.len} chars over ${snap.rects} rects, ends ${JSON.stringify(snap.text.slice(-24))}`,
          );
        }
      }
    }

    const failed = results.filter((entry) => !entry.pass);
    console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
    process.exitCode = failed.length === 0 ? 0 : 1;
  } finally {
    chrome.kill();
    await sleep(300);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
