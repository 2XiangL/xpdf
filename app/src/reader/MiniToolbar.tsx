import { useT } from '@/i18n';
import { Languages } from 'lucide-react';
import type { PendingSelection } from '@/reader/selection';

interface MiniToolbarProps {
  selection: PendingSelection;
  onTranslate: () => void;
}

export function MiniToolbar({ selection, onTranslate }: MiniToolbarProps) {
  const t = useT();
  const anchor = selection.anchor;
  if (!anchor) return null;

  return (
    <div
      className="absolute z-30 flex items-center gap-1 rounded-md border border-line bg-surface px-1 py-1 shadow-card"
      style={{
        left: anchor.left,
        top: Math.max(4, anchor.top - 36),
      }}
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
