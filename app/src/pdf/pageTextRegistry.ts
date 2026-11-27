import type { TextLine } from './text';

const registry = new Map<string, TextLine[]>();

function key(docId: string, pageIndex: number): string {
  return `${docId}#${pageIndex}`;
}

export function registerPageLines(
  docId: string,
  pageIndex: number,
  lines: TextLine[],
): void {
  registry.set(key(docId, pageIndex), lines);
}

export function getPageLines(
  docId: string,
  pageIndex: number,
): TextLine[] | undefined {
  return registry.get(key(docId, pageIndex));
}

export function forgetPageLines(docId: string): void {
  const prefix = `${docId}#`;
  for (const existing of [...registry.keys()]) {
    if (existing.startsWith(prefix)) registry.delete(existing);
  }
}
