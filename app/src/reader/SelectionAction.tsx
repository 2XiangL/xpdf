import { useLayoutEffect, useRef } from 'react';
import { Languages } from 'lucide-react';
import { useT } from '@/i18n';
import type { SelectionActionPlacement } from './selectionPlacement';

interface SelectionActionProps {
  placement: SelectionActionPlacement;
  onTranslate: () => void;
  /** Reports the rendered size so the resolver can flip and clamp with it. */
  onMeasure: (size: { width: number; height: number }) => void;
}

/**
 * The Translate action for the live PDF selection, positioned inside the
 * reader viewport by `resolveSelectionActionPlacement`. It mousedown-
 * prevents so pressing it never collapses the selection it belongs to.
 */
export function SelectionAction({
  placement,
  onTranslate,
  onMeasure,
}: SelectionActionProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const report = () =>
      onMeasure({ width: element.offsetWidth, height: element.offsetHeight });
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onMeasure, t]);

  return (
    <div
      ref={ref}
      data-testid="selection-action"
      data-selection-action-surface=""
      data-side={placement.side}
      className="absolute z-30 flex items-center gap-1 rounded-md border border-line bg-surface px-1 py-1 shadow-card"
      style={{ left: placement.left, top: placement.top }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-sm bg-accent px-2 py-1 text-[12px] font-medium text-white hover:bg-accent-hover"
        onClick={onTranslate}
      >
        <Languages size={13} />
        {t('selection.translate')}
      </button>
    </div>
  );
}
