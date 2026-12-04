// Unit seam for the pdf.js factory-asset URL. pdf.js 6 decodes JBIG2 and JPEG
// 2000 images through WebAssembly modules that it fetches from the `wasmUrl`
// directory, and it rejects a URL without a trailing slash. A page whose image
// is JBIG2 renders blank when that URL is missing, so the resolution is pinned
// here; the decoding itself is checked in a real engine by
// `tools/scan-check.mjs` against a scanned reference PDF.
import { describe, expect, it } from 'vitest';
import { pdfjsWasmUrl } from '@/pdf/pdfjsAssets';

describe('pdf.js wasm asset URL', () => {
  it('resolves the factory directory against a dev page URL', () => {
    expect(pdfjsWasmUrl('http://localhost:5173/?sample=sample-en')).toBe(
      'http://localhost:5173/pdfjs/wasm/',
    );
  });

  it('resolves against the packaged xpdf:// page', () => {
    expect(pdfjsWasmUrl('xpdf://app/index.html')).toBe('xpdf://app/pdfjs/wasm/');
  });

  it('resolves inside a subpath deployment', () => {
    expect(pdfjsWasmUrl('https://example.test/xpdf/index.html')).toBe(
      'https://example.test/xpdf/pdfjs/wasm/',
    );
  });
});
