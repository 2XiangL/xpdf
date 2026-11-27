#!/usr/bin/env node
/**
 * Verify the bundled sample PDFs produced by `pnpm samples`.
 *
 *   cd app && node tools/verify-samples.mjs
 *
 * Loads each file with PDF.js (legacy build) in Node and checks:
 *   - the file exists and is non-trivial in size
 *   - the page count is what the review build expects
 *   - the text layer extracts to non-empty text (all pages of the Chinese sample)
 *   - sample-long.pdf has an outline of at least five entries, every entry
 *     resolving to a real page.
 *
 * Exits non-zero on failure.
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const SAMPLES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'samples');

const SAMPLES = [
  { file: 'sample-en.pdf', pages: { min: 5, max: 7 }, outline: false },
  { file: 'sample-zh.pdf', pages: { min: 2, max: 3 }, outline: false },
  { file: 'sample-long.pdf', pages: { min: 40, max: 40 }, outline: true, outlineMin: 5 },
];

const failures = [];

function fail(message) {
  failures.push(message);
  console.log(`  FAIL ${message}`);
}

function check(condition, message) {
  if (condition) console.log(`  ok   ${message}`);
  else fail(message);
  return condition;
}

async function loadSample(file) {
  const path = join(SAMPLES_DIR, file);
  let size = 0;
  try {
    size = statSync(path).size;
  } catch {
    return { path, size: 0, doc: null };
  }
  const data = new Uint8Array(readFileSync(path));
  const task = getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  return { path, size, doc, task };
}

async function pageText(doc, pageNumber) {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items
    .map((item) => (typeof item.str === 'string' ? item.str : ''))
    .join('')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeText(text) {
  return text.replace(/[’‘]/gu, "'").replace(/[“”]/gu, '"').replace(/\s+/gu, ' ').trim();
}

function flattenOutline(nodes, depth = 0, out = []) {
  for (const node of nodes ?? []) {
    out.push({ title: node.title, dest: node.dest, depth });
    flattenOutline(node.items, depth + 1, out);
  }
  return out;
}

async function destinationPage(doc, dest) {
  try {
    let resolved = dest;
    if (typeof resolved === 'string') resolved = await doc.getDestination(resolved);
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const target = resolved[0];
    if (typeof target === 'number') return target + 1;
    return (await doc.getPageIndex(target)) + 1;
  } catch {
    return null;
  }
}

async function verifySample(spec) {
  console.log(`\n${spec.file}`);

  const { path, size, doc, task } = await loadSample(spec.file);
  check(size > 0, `exists and is non-zero (${size} bytes)`);
  if (!doc) {
    fail(`${spec.file}: could not be loaded by PDF.js`);
    return;
  }

  try {
    const numPages = doc.numPages;
    console.log(`  pages: ${numPages}`);
    check(
      numPages >= spec.pages.min && numPages <= spec.pages.max,
      `page count ${numPages} is within ${spec.pages.min}-${spec.pages.max}`,
    );

    // Text layer: every page must have selectable text.
    let emptyPages = 0;
    let totalChars = 0;
    let nonAsciiChars = 0;
    const charCounts = [];
    for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
      const text = await pageText(doc, pageNumber);
      charCounts.push(text.length);
      totalChars += text.length;
      if (text.length === 0) emptyPages += 1;
      nonAsciiChars += (text.match(/[^\x00-\x7f]/gu) ?? []).length;
    }
    check(emptyPages === 0, `all ${numPages} pages have extractable text (${totalChars} chars)`);

    if (spec.file === 'sample-zh.pdf') {
      check(nonAsciiChars > 100, `Chinese characters found in text layer (${nonAsciiChars} non-ASCII)`);
      const firstPage = await pageText(doc, 1);
      console.log(`  page 1 text: ${firstPage.slice(0, 48)}...`);
    } else {
      console.log(
        `  page char counts: ${charCounts[0]} / ${charCounts[1]} / ... / ${charCounts[charCounts.length - 1]} (last page)`,
      );
    }

    if (spec.outline) {
      const outline = flattenOutline(await doc.getOutline());
      console.log(`  outline entries: ${outline.length}`);
      check(
        outline.length >= spec.outlineMin,
        `outline has at least ${spec.outlineMin} entries (found ${outline.length})`,
      );

      let unresolved = 0;
      let missingHeadings = 0;
      const textCache = new Map();
      const textAt = async (pageNumber) => {
        if (!textCache.has(pageNumber)) textCache.set(pageNumber, await pageText(doc, pageNumber));
        return textCache.get(pageNumber);
      };

      for (const entry of outline) {
        const pageNumber = await destinationPage(doc, entry.dest);
        if (pageNumber === null || pageNumber < 1 || pageNumber > numPages) unresolved += 1;
        let headingFound = false;
        if (pageNumber !== null && pageNumber >= 1 && pageNumber <= numPages) {
          headingFound = normalizeText(await textAt(pageNumber)).includes(
            normalizeText(entry.title),
          );
          if (!headingFound) missingHeadings += 1;
        }
        const indent = '  '.repeat(entry.depth + 1);
        console.log(
          `${indent}- "${entry.title}" -> page ${pageNumber ?? 'unresolved'}${
            headingFound ? '' : ' (heading text not found on page)'
          }`,
        );
      }
      check(unresolved === 0, `every outline destination resolves to a real page`);
      check(
        missingHeadings === 0,
        `every outline destination page contains its heading text`,
      );
    }
  } finally {
    // pdfjs-dist 6 has no PDFDocumentProxy.destroy(); the loading task owns it.
    await task.destroy();
  }
}

console.log(`Verifying samples in ${SAMPLES_DIR}`);
for (const sample of SAMPLES) {
  await verifySample(sample);
}

const sizes = SAMPLES.map((sample) => statSync(join(SAMPLES_DIR, sample.file)).size);
const totalBytes = sizes.reduce((sum, size) => sum + size, 0);
console.log(
  `\nTotal size: ${(totalBytes / 1024).toFixed(1)} KB (${SAMPLES.map(
    (sample, index) => `${sample.file} ${(sizes[index] / 1024).toFixed(1)} KB`,
  ).join(', ')})`,
);
check(totalBytes < 2 * 1024 * 1024, `total size is under 2 MB`);

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\nAll sample checks passed.');
}
