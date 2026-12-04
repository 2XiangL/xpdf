import { createReadStream, cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const PDFJS_WASM_DIR = fileURLToPath(
  new URL('./node_modules/pdfjs-dist/wasm/', import.meta.url),
);

const WASM_CONTENT_TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'text/javascript',
};

/**
 * Serves pdf.js's WebAssembly decoders at `/pdfjs/wasm/` in dev and copies them
 * into the build output. `src/reader/documents.ts` points pdf.js at that
 * directory; without the modules, pages whose images are JBIG2 or JPEG 2000 are
 * skipped and render blank.
 */
function pdfjsWasmAssets(): Plugin {
  let outDir = 'dist';
  return {
    name: 'xpdf-pdfjs-wasm',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? '';
        if (!url.startsWith('/pdfjs/wasm/')) {
          next();
          return;
        }
        const name = path.basename(decodeURIComponent(url.split('?')[0] ?? ''));
        const file = name ? path.join(PDFJS_WASM_DIR, name) : '';
        if (!file || !existsSync(file)) {
          next();
          return;
        }
        response.setHeader(
          'content-type',
          WASM_CONTENT_TYPES[path.extname(name)] ?? 'application/octet-stream',
        );
        createReadStream(file).pipe(response);
      });
    },
    closeBundle() {
      cpSync(PDFJS_WASM_DIR, path.join(outDir, 'pdfjs', 'wasm'), { recursive: true });
    },
  };
}

export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  plugins: [react(), tailwindcss(), pdfjsWasmAssets()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    pool: 'threads',
  },
}));
