// Real-engine check for pdf.js factory assets on scanned documents.
//
// The reference PDF is an image-only scan whose body pages embed JBIG2 images.
// pdf.js decodes JBIG2 through a WebAssembly module fetched from `wasmUrl`; when
// that URL is missing it silently skips the image and the page renders blank
// (the symptom this check was added for). The check loads the document through
// the app's own `loadPdf` and renders a few known image pages, then asserts each
// one carries ink.
//
// A dev server must already be running:
//   node node_modules/vite/bin/vite.js --port 5173
// then:
//   node tools/scan-check.mjs            # or: pnpm check:scan
//
// The PDF is read by this script and served to the page from a local
// CORS-enabled server, so the dev server never needs the file in `public/`.
// `XPDF_SCAN_PDF` overrides the path; without it the check uses the gitignored
// reference copy in `../docs/reference/` and skips when that file is absent.
//
// Env: XPDF_SCAN_PDF, XPDF_SCAN_PAGES (default 1,28,29,60,120), XPDF_URL,
//      XPDF_CDP_PORT, XPDF_SHOTS, CHROME_PATH.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { Cdp, launchChrome } from './cdp-client.mjs';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CDP_PORT = Number(process.env.XPDF_CDP_PORT ?? 9419);
const BASE_URL = (process.env.XPDF_URL ?? 'http://localhost:5173/').replace(/\?.*$/, '');
const SHOTS_DIR = resolve(APP_ROOT, '..', process.env.XPDF_SHOTS ?? '.screenshots');
const PDF_PATH =
  process.env.XPDF_SCAN_PDF ??
  resolve(APP_ROOT, '..', 'docs', 'reference', '运筹学导论(目录版).pdf');
const PAGES = (process.env.XPDF_SCAN_PAGES ?? '1,28,29,60,120')
  .split(',')
  .map((value) => Number.parseInt(value.trim(), 10))
  .filter((value) => Number.isFinite(value));
const MIN_INK = 0.02;

if (!existsSync(PDF_PATH)) {
  console.log(`scan-check: skipped — no scanned PDF at ${PDF_PATH}`);
  process.exit(0);
}

const bytes = readFileSync(PDF_PATH);
const server = createServer((request, response) => {
  response.writeHead(200, {
    'content-type': 'application/pdf',
    'content-length': bytes.length,
    'access-control-allow-origin': '*',
  });
  response.end(request.method === 'HEAD' ? undefined : bytes);
});
await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
const { port } = server.address();
const scanUrl = `http://127.0.0.1:${port}/scan.pdf`;

let chrome = null;
let cdp = null;
let exitCode = 0;
try {
  chrome = launchChrome({ port: CDP_PORT, userDataDir: resolve(APP_ROOT, '.chrome-temp-scan') });
  cdp = await Cdp.connect(CDP_PORT);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.setViewport(1280, 900);
  await cdp.navigate(BASE_URL);
  await cdp.waitFor("document.querySelector('#root') !== null", 20000, 'app shell');

  const result = await cdp.evaluate(`(async () => {
    const { loadPdf } = await import('/src/reader/documents.ts');
    const response = await fetch(${JSON.stringify(scanUrl)});
    const bytes = await response.arrayBuffer();
    const loaded = await loadPdf({ docId: 'scan-check', bytes });
    const shots = [];
    for (const pageNumber of ${JSON.stringify(PAGES)}) {
      if (pageNumber > loaded.document.numPages) {
        shots.push({ pageNumber, skipped: true });
        continue;
      }
      const page = await loaded.document.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 0.5 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let nonWhite = 0;
      let sampled = 0;
      for (let i = 0; i < data.length; i += 4 * 17) {
        sampled += 1;
        if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) nonWhite += 1;
      }
      shots.push({
        pageNumber,
        ink: Number((nonWhite / sampled).toFixed(4)),
        png: canvas.toDataURL('image/png'),
      });
    }
    return { pageCount: loaded.document.numPages, shots };
  })()`);

  console.log(`scan: ${result.pageCount} pages from ${PDF_PATH}`);
  mkdirSync(SHOTS_DIR, { recursive: true });
  for (const shot of result.shots) {
    if (shot.skipped) {
      console.log(`  page ${shot.pageNumber}: skipped (past the end)`);
      continue;
    }
    const file = resolve(SHOTS_DIR, `scan-page-${shot.pageNumber}.png`);
    writeFileSync(file, Buffer.from(shot.png.split(',')[1] ?? '', 'base64'));
    const ok = shot.ink >= MIN_INK;
    console.log(
      `  page ${shot.pageNumber}: ink ${shot.ink.toFixed(4)} ${ok ? 'ok' : `BLANK (< ${MIN_INK})`} -> ${file}`,
    );
    if (!ok) exitCode = 1;
  }
  const consoleLines = cdp.consoleLines.filter((line) => !line.includes('[vite]'));
  if (consoleLines.length > 0) {
    console.log('console:', JSON.stringify(consoleLines.slice(-10), null, 2));
  }
} catch (error) {
  console.error('scan-check failed:', error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  cdp?.close();
  chrome?.kill();
  server.close();
  await sleep(200);
}
console.log(exitCode === 0 ? 'scan-check: green' : 'scan-check: red');
process.exit(exitCode);
