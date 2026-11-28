// @vitest-environment jsdom
//
// Unit seam for the text-layer selection sentinel. The sentinel's DOM contract
// *is* the behaviour under test here: the defect it prevents only shows up in
// the browser's caret resolution, which jsdom cannot reproduce, so the real drag
// gestures are covered by `tools/selection-check.mjs` in a real engine.
import { afterEach, describe, expect, it } from 'vitest';
import { installSelectionSentinel } from '@/pdf/textLayerSelection';

const detachers: Array<() => void> = [];

function install(layer: HTMLElement): () => void {
  const detach = installSelectionSentinel(layer);
  detachers.push(detach);
  return detach;
}

function makeLayer(texts: string[]): HTMLDivElement {
  const layer = document.createElement('div');
  layer.className = 'textLayer';
  for (const text of texts) {
    const span = document.createElement('span');
    span.textContent = text;
    layer.append(span);
  }
  document.body.append(layer);
  return layer;
}

function elementAt(layer: Element, index: number): Element {
  const child = layer.children[index];
  if (!(child instanceof Element)) throw new Error(`layer has no child at ${index}`);
  return child;
}

function textNodeOf(element: Element): Node {
  const node = element.firstChild;
  if (!node) throw new Error('element has no text node');
  return node;
}

function sentinelOf(layer: HTMLElement): HTMLElement {
  const sentinel = layer.querySelector('.endOfContent');
  if (!(sentinel instanceof HTMLElement)) throw new Error('no sentinel');
  return sentinel;
}

function selectRange(start: Node, startOffset: number, end: Node, endOffset: number): void {
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
}

function stubChromium(major: number): void {
  Object.defineProperty(window.navigator, 'userAgentData', {
    configurable: true,
    value: { brands: [{ brand: 'Chromium', version: String(major) }] },
  });
}

afterEach(() => {
  while (detachers.length > 0) detachers.pop()?.();
  Reflect.deleteProperty(window.navigator, 'userAgentData');
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

describe('installSelectionSentinel', () => {
  it('keeps a single sentinel as the last child of the text layer', () => {
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    install(layer);

    expect(layer.querySelectorAll('.endOfContent')).toHaveLength(1);
    expect(layer.lastElementChild?.classList.contains('endOfContent')).toBe(true);
  });

  it('flags the layer while a drag selection runs inside it, on engines without a caret-parking quirk', () => {
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    const beta = elementAt(layer, 1);
    install(layer);

    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(beta), 0, textNodeOf(beta), 4);

    expect(layer.classList.contains('selecting')).toBe(true);
    expect(layer.lastElementChild).toBe(sentinelOf(layer));
    expect(sentinelOf(layer).style.userSelect).not.toBe('text');
  });

  it('treats modern Chromium the same way: overlay only, no caret parking', () => {
    stubChromium(156);
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    const beta = elementAt(layer, 1);
    install(layer);

    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(beta), 0, textNodeOf(beta), 3);

    expect(layer.classList.contains('selecting')).toBe(true);
    expect(layer.lastElementChild).toBe(sentinelOf(layer));
    expect(sentinelOf(layer).style.userSelect).not.toBe('text');
  });

  it('parks the sentinel beside the caret on Chromium older than 148', () => {
    stubChromium(140);
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    const beta = elementAt(layer, 1);
    install(layer);

    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(beta), 0, textNodeOf(beta), 3);

    expect(beta.nextElementSibling).toBe(sentinelOf(layer));
    expect(sentinelOf(layer).style.userSelect).toBe('text');
    expect(layer.classList.contains('selecting')).toBe(true);
  });

  it('follows the selection as it grows while parking on old Chromium', () => {
    stubChromium(140);
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    const alpha = elementAt(layer, 0);
    const beta = elementAt(layer, 1);
    const gamma = elementAt(layer, 2);
    install(layer);

    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(alpha), 0, textNodeOf(beta), 2);
    expect(beta.nextElementSibling).toBe(sentinelOf(layer));

    selectRange(textNodeOf(alpha), 0, textNodeOf(gamma), 5);
    expect(gamma.nextElementSibling).toBe(sentinelOf(layer));
  });

  it('puts the sentinel back and stops marking the layer once the pointer is released', () => {
    stubChromium(140);
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    const beta = elementAt(layer, 1);
    install(layer);

    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(beta), 0, textNodeOf(beta), 4);
    document.dispatchEvent(new Event('pointerup'));

    const sentinel = sentinelOf(layer);
    expect(layer.lastElementChild).toBe(sentinel);
    expect(sentinel.style.userSelect).not.toBe('text');
    expect(layer.classList.contains('selecting')).toBe(false);
  });

  it('recovers when the pointer is released outside the window', () => {
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    const beta = elementAt(layer, 1);
    install(layer);

    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(beta), 0, textNodeOf(beta), 4);
    expect(layer.classList.contains('selecting')).toBe(true);

    // No pointerup arrives; the next move reports no buttons pressed.
    document.dispatchEvent(new MouseEvent('pointermove', { buttons: 0 }));

    expect(layer.classList.contains('selecting')).toBe(false);
    expect(layer.lastElementChild).toBe(sentinelOf(layer));
  });

  it('never matches a selection that lives in another layer', () => {
    const first = makeLayer(['alpha ', 'beta']);
    const second = makeLayer(['delta ', 'epsilon']);
    install(first);
    install(second);

    const epsilon = elementAt(second, 1);
    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(epsilon), 0, textNodeOf(epsilon), 3);

    expect(first.lastElementChild?.classList.contains('endOfContent')).toBe(true);
    expect(first.classList.contains('selecting')).toBe(false);
    expect(second.classList.contains('selecting')).toBe(true);
  });

  it('leaves a collapsed caret alone when no drag is in progress', () => {
    const layer = makeLayer(['alpha ', 'beta ', 'gamma']);
    const alpha = elementAt(layer, 0);
    install(layer);

    selectRange(textNodeOf(alpha), 2, textNodeOf(alpha), 2);

    expect(layer.lastElementChild?.classList.contains('endOfContent')).toBe(true);
    expect(layer.classList.contains('selecting')).toBe(false);
  });

  it('detach removes the sentinel and stops listening', () => {
    const layer = makeLayer(['alpha ', 'beta ']);
    const detach = installSelectionSentinel(layer);
    const [alpha, beta] = [elementAt(layer, 0), elementAt(layer, 1)];

    detach();

    expect(layer.querySelector('.endOfContent')).toBeNull();
    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(alpha), 0, textNodeOf(beta), 2);
    expect(layer.querySelector('.endOfContent')).toBeNull();
    expect(layer.classList.contains('selecting')).toBe(false);
  });

  it('keeps other layers working after one layer is detached', () => {
    const first = makeLayer(['alpha ']);
    const second = makeLayer(['delta ', 'epsilon']);
    const detachFirst = install(first);
    install(second);

    detachFirst();

    const epsilon = elementAt(second, 1);
    document.dispatchEvent(new Event('pointerdown'));
    selectRange(textNodeOf(epsilon), 0, textNodeOf(epsilon), 3);

    expect(second.classList.contains('selecting')).toBe(true);
    expect(first.querySelector('.endOfContent')).toBeNull();
  });
});
