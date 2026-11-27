import { ArrowLeft } from 'lucide-react';
import { useT } from '@/i18n';
import { useAppStore, type SettingsTab } from '@/app/store';
import { useReaderStore } from '@/reader/store';
import { AiSettings } from './AiSettings';
import { GeneralSettings } from './GeneralSettings';
import { AboutSettings } from './AboutSettings';

const TABS: Array<{ id: SettingsTab; labelKey: string }> = [
  { id: 'general', labelKey: 'settings.tab.general' },
  { id: 'ai', labelKey: 'settings.tab.ai' },
  { id: 'about', labelKey: 'settings.tab.about' },
];

export function SettingsView() {
  const t = useT();
  const tab = useAppStore((state) => state.settingsTab);
  const navigate = useAppStore((state) => state.navigate);
  const hasTabs = useReaderStore((state) => state.tabs.length > 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-surface px-4">
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-sm px-1.5 py-1 text-[12px] text-ink-2 hover:bg-surface-2 hover:text-ink"
          onClick={() => navigate(hasTabs ? 'reader' : 'home')}
        >
          <ArrowLeft size={14} />
          {t('settings.back')}
        </button>
        <span className="text-[13.5px] font-medium text-ink">{t('settings.title')}</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-48 shrink-0 flex-col gap-1 border-r border-line bg-surface p-2">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`rounded-sm px-2.5 py-1.5 text-left text-[12.5px] ${
                tab === entry.id
                  ? 'bg-accent-soft font-medium text-accent'
                  : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
              }`}
              onClick={() => useAppStore.setState({ settingsTab: entry.id })}
            >
              {t(entry.labelKey)}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 overflow-auto bg-surface-2 p-7">
          {tab === 'general' ? <GeneralSettings /> : null}
          {tab === 'ai' ? <AiSettings /> : null}
          {tab === 'about' ? <AboutSettings /> : null}
        </div>
      </div>
    </div>
  );
}
