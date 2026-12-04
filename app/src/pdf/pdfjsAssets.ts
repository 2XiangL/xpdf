const WASM_DIRECTORY = 'pdfjs/wasm/';

/**
 * pdf.js loads its WebAssembly image decoders (JBIG2, JPEG 2000) from the
 * `wasmUrl` directory, appending the module filename. The value must be an
 * absolute directory URL ending in a slash; without it those images are
 * skipped and the pages render blank.
 *
 * `pageUrl` is the page the renderer runs on: the dev server in the browser
 * build, `xpdf://app/index.html` in the packaged app.
 */
export function pdfjsWasmUrl(pageUrl: string): string {
  return new URL(WASM_DIRECTORY, pageUrl).href;
}
