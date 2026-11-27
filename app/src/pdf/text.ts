import { pdfjsLib } from './pdfjs';
import type { PageViewport } from 'pdfjs-dist';

export interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

export interface TextLine {
  text: string;
  /** Page-local CSS pixels. */
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
}

const CJK_PATTERN = /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/;

function isCjk(text: string): boolean {
  return CJK_PATTERN.test(text);
}

export function joinTextPieces(pieces: string[]): string {
  let result = '';
  for (const piece of pieces) {
    if (!piece) continue;
    if (!result) {
      result = piece;
      continue;
    }
    const previous = result.slice(-1);
    const next = piece.slice(0, 1);
    const needsSpace = !isCjk(previous) && !isCjk(next) && !/\s$/.test(result);
    result += needsSpace ? ` ${piece}` : piece;
  }
  return result.replace(/\s+/g, ' ').trim();
}

interface PositionedItem {
  text: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function positionItem(item: PdfTextItem, viewport: PageViewport): PositionedItem | null {
  if (!item.str || item.str.length === 0) return null;
  const transform = pdfjsLib.Util.transform(viewport.transform, item.transform);
  const fontHeight = Math.hypot(transform[2], transform[3]) || item.height || 10;
  const left = transform[4];
  const baseline = transform[5];
  const top = baseline - fontHeight;
  const width = Math.abs(item.width) * viewport.scale;
  return {
    text: item.str,
    top,
    bottom: baseline,
    left,
    right: left + (Number.isFinite(width) && width > 0 ? width : item.str.length * fontHeight * 0.55),
  };
}

export function buildLines(items: PdfTextItem[], viewport: PageViewport): TextLine[] {
  const positioned: PositionedItem[] = [];
  for (const item of items) {
    const entry = positionItem(item, viewport);
    if (entry) positioned.push(entry);
  }
  positioned.sort((a, b) => {
    const dy = a.top - b.top;
    return Math.abs(dy) > 1 ? dy : a.left - b.left;
  });

  const lines: Array<{ pieces: string[]; top: number; bottom: number; left: number; right: number; height: number }> = [];
  for (const item of positioned) {
    const current = lines[lines.length - 1];
    if (current && Math.abs(item.top - current.top) <= Math.max(2, current.height * 0.45)) {
      current.pieces.push(item.text);
      current.left = Math.min(current.left, item.left);
      current.right = Math.max(current.right, item.right);
      current.bottom = Math.max(current.bottom, item.bottom);
      current.height = Math.max(current.height, item.bottom - item.top);
      continue;
    }
    lines.push({
      pieces: [item.text],
      top: item.top,
      bottom: item.bottom,
      left: item.left,
      right: item.right,
      height: Math.max(item.bottom - item.top, 1),
    });
  }

  return lines
    .map((line) => ({
      text: joinTextPieces(line.pieces),
      top: line.top,
      bottom: line.bottom,
      left: line.left,
      right: line.right,
      height: line.height,
    }))
    .filter((line) => line.text.length > 0);
}

/**
 * Expands from the line overlapping `pointY` to the surrounding paragraph:
 * consecutive lines separated by a vertical gap smaller than 1.7x the line height.
 */
export function paragraphAt(lines: TextLine[], pointY: number): string | null {
  if (lines.length === 0) return null;
  let anchor = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    if (pointY >= line.top - line.height && pointY <= line.bottom + line.height) {
      anchor = index;
      break;
    }
    const distance = Math.min(
      Math.abs(pointY - line.top),
      Math.abs(pointY - line.bottom),
    );
    if (distance < bestDistance) {
      bestDistance = distance;
      anchor = index;
    }
  }
  if (anchor < 0) return null;

  const anchorLine = lines[anchor];
  if (!anchorLine) return null;
  const medianHeight = anchorLine.height;
  const gapLimit = Math.max(medianHeight * 1.7, 8);

  let start = anchor;
  while (start > 0) {
    const previous = lines[start - 1];
    const current = lines[start];
    if (!previous || !current) break;
    if (current.top - previous.bottom > gapLimit) break;
    start -= 1;
  }

  let end = anchor;
  while (end < lines.length - 1) {
    const next = lines[end + 1];
    const current = lines[end];
    if (!next || !current) break;
    if (next.top - current.bottom > gapLimit) break;
    end += 1;
  }

  return joinTextPieces(lines.slice(start, end + 1).map((line) => line.text));
}
