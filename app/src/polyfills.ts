/**
 * Runtime polyfills for JavaScript features used by PDF.js that are missing in
 * older Chromium builds (for example an Electron runtime older than Chrome 132).
 * Guarded so modern runtimes are untouched.
 */
type HexUint8Array = Uint8Array & {
  toHex?: () => string;
  toBase64?: (options?: { alphabet?: 'base64' | 'base64url' }) => string;
};

const prototype = Uint8Array.prototype as HexUint8Array;

if (typeof prototype.toHex !== 'function') {
  Object.defineProperty(prototype, 'toHex', {
    configurable: true,
    writable: true,
    value(this: Uint8Array): string {
      let output = '';
      for (const byte of this) {
        output += byte.toString(16).padStart(2, '0');
      }
      return output;
    },
  });
}

if (typeof prototype.toBase64 !== 'function') {
  Object.defineProperty(prototype, 'toBase64', {
    configurable: true,
    writable: true,
    value(this: Uint8Array): string {
      let binary = '';
      const chunkSize = 0x8000;
      for (let index = 0; index < this.length; index += chunkSize) {
        binary += String.fromCharCode(...this.subarray(index, index + chunkSize));
      }
      return btoa(binary);
    },
  });
}

export {};
