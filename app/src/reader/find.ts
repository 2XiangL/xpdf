const MATCH_KEY = 'find-match';
const CURRENT_KEY = 'find-current';

interface HighlightConstructor {
  new (...ranges: Range[]): unknown;
}

function highlightRegistry(): Map<string, unknown> | null {
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> })
    .highlights;
  return registry ?? null;
}

function highlightConstructor(): HighlightConstructor | null {
  const ctor = (window as unknown as { Highlight?: HighlightConstructor })
    .Highlight;
  return ctor ?? null;
}

export function textRangesFor(container: HTMLElement, query: string): Range[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let combined = '';
  let node = walker.nextNode();
  while (node) {
    const textNode = node as Text;
    nodes.push(textNode);
    combined += textNode.data;
    node = walker.nextNode();
  }

  const ranges: Range[] = [];
  const haystack = combined.toLowerCase();
  let index = haystack.indexOf(needle);
  while (index >= 0 && ranges.length < 500) {
    const start = locate(nodes, index);
    const end = locate(nodes, index + needle.length);
    if (start && end) {
      const range = document.createRange();
      try {
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        ranges.push(range);
      } catch {
        // Ranges spanning detached nodes are ignored.
      }
    }
    index = haystack.indexOf(needle, index + Math.max(needle.length, 1));
  }
  return ranges;
}

function locate(
  nodes: Text[],
  absoluteOffset: number,
): { node: Text; offset: number } | null {
  let remaining = absoluteOffset;
  for (const node of nodes) {
    if (remaining <= node.data.length) {
      return { node, offset: remaining };
    }
    remaining -= node.data.length;
  }
  return null;
}

export function highlightInPage(page: HTMLElement, query: string): number {
  const ranges = textRangesFor(page, query);
  const registry = highlightRegistry();
  const HighlightCtor = highlightConstructor();
  if (!registry || !HighlightCtor || ranges.length === 0) return ranges.length;
  registry.set(MATCH_KEY, new HighlightCtor(...ranges));
  const first = ranges[0];
  if (first) registry.set(CURRENT_KEY, new HighlightCtor(first));
  return ranges.length;
}

export function clearFindHighlights(): void {
  const registry = highlightRegistry();
  registry?.delete(MATCH_KEY);
  registry?.delete(CURRENT_KEY);
}
