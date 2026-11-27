import type { CSSProperties } from 'react';
import { Minus, Square, X, BookOpenText } from 'lucide-react';
import { platform } from '@/platform';
import { useT } from '@/i18n';
import { useAppStore } from './store';
import { notify } from './notify';

const dragStyle = { WebkitAppRegion: 'drag' } as CSSProperties;
const noDragStyle = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export function TitleBar() {
  const t = useT();
  const navigate = useAppStore((state) => state.navigate);

  const controlWindow = (action: 'minimize' | 'toggleMaximize' | 'close') => {
    if (platform.kind === 'browser') {
      notify('window.browserOnly');
      return;
    }
    platform.window[action]();
  };

  return (
    <header
      className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-surface px-2 select-none"
      style={dragStyle}
      onDoubleClick={() => {
        if (platform.kind === 'electron') platform.window.toggleMaximize();
      }}
    >
      <button
        type="button"
        className="flex items-center gap-1.5 rounded-sm px-1.5 py-1 hover:bg-surface-2"
        onClick={() => navigate('home')}
        title={t('app.name')}
        style={noDragStyle}
      >
        <span className="flex h-5 w-5 items-center justify-center rounded-sm bg-accent text-white">
          <BookOpenText size={13} strokeWidth={2.2} />
        </span>
        <span className="text-[12.5px] font-semibold tracking-wide text-ink">
          {t('app.name')}
        </span>
      </button>
      <div className="flex-1" />
      <button
        type="button"
        className="rounded-sm px-2 py-1 text-[11.5px] text-ink-2 hover:bg-surface-2"
        onClick={() => useAppStore.getState().openSettings()}
        style={noDragStyle}
      >
        {t('common.settings')}
      </button>
      <div className="ml-1 flex items-center" style={noDragStyle}>
        <button
          type="button"
          aria-label={t('window.minimize')}
          title={t('window.minimize')}
          className="flex h-7 w-9 items-center justify-center text-ink-2 hover:bg-surface-2"
          onClick={() => controlWindow('minimize')}
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          aria-label={t('window.maximize')}
          title={t('window.maximize')}
          className="flex h-7 w-9 items-center justify-center text-ink-2 hover:bg-surface-2"
          onClick={() => controlWindow('toggleMaximize')}
        >
          <Square size={11} />
        </button>
        <button
          type="button"
          aria-label={t('window.close')}
          title={t('window.close')}
          className="flex h-7 w-9 items-center justify-center text-ink-2 hover:bg-danger hover:text-white"
          onClick={() => controlWindow('close')}
        >
          <X size={13} />
        </button>
      </div>
    </header>
  );
}
