import { useState } from 'react';
import type { DragEvent } from 'react';
import {
  ArrowRight,
  BookOpenText,
  FileText,
  FolderOpen,
  Languages,
  Plus,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { platform } from '@/platform';
import type { RecentDocument } from '@/platform/types';
import { useT } from '@/i18n';
import { openDocument } from '@/app/openDocument';
import { notify } from '@/app/notify';
import { useAppStore } from '@/app/store';
import { useRecentsStore } from '@/recents/store';
import { selectActiveProfile, useSettingsStore } from '@/settings/store';

function relativeTime(openedAt: number, t: ReturnType<typeof useT>): string {
  const minutes = Math.floor((Date.now() - openedAt) / 60000);
  if (minutes < 1) return t('home.time.justNow');
  if (minutes < 60) return t('home.time.minutes', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('home.time.hours', { n: hours });
  return t('home.time.days', { n: Math.floor(hours / 24) });
}

function Thumbnail({ recent }: { recent: RecentDocument }) {
  if (recent.thumbnail) {
    return (
      <img
        src={recent.thumbnail}
        alt=""
        className="h-[76px] w-[56px] shrink-0 rounded-[3px] border border-line bg-white object-cover"
      />
    );
  }
  return (
    <div className="flex h-[76px] w-[56px] shrink-0 items-center justify-center rounded-[3px] border border-line bg-surface-2 text-ink-3">
      <FileText size={18} />
    </div>
  );
}

export function HomeView() {
  const t = useT();
  const recents = useRecentsStore((state) => state.items);
  const settings = useSettingsStore();
  const activeProfile = selectActiveProfile(settings);
  const openSettings = useAppStore((state) => state.openSettings);
  const [dragging, setDragging] = useState(false);

  const openLocal = async () => {
    try {
      const document_ = await platform.openDocumentDialog();
      if (!document_) return;
      await openDocument(document_);
      notify('toast.opened', { title: document_.title });
    } catch {
      notify('toast.openFailed', undefined, 'error');
    }
  };

  const openRecent = async (recent: RecentDocument) => {
    try {
      const document_ = await platform.reopenRecent(recent);
      if (!document_) {
        notify('toast.openFailed', undefined, 'error');
        return;
      }
      await openDocument(document_, { startPage: recent.lastPage });
      notify('toast.opened', { title: document_.title });
    } catch {
      notify('toast.openFailed', undefined, 'error');
    }
  };

  const openSample = async (sampleId: string) => {
    try {
      const document_ = await platform.openSample(sampleId);
      await openDocument(document_);
      notify('toast.opened', { title: document_.title });
    } catch (error) {
      const details =
        error instanceof Error
          ? `${error.name}: ${error.message} ${(error as { details?: string }).details ?? ''}`
          : String(error);
      console.error('[xpdf] could not open sample', details);
      notify('toast.sampleMissing', undefined, 'error');
    }
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    try {
      const document_ = await platform.openDroppedFile(file);
      await openDocument(document_);
      notify('toast.opened', { title: document_.title });
    } catch {
      notify('toast.openFailed', undefined, 'error');
    }
  };

  const latest = recents[0];
  const targetLanguageLabel = t(`settings.general.target.${settings.targetLanguage}`);

  return (
    <div
      className="relative h-full min-h-0 overflow-auto"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      <div className="mx-auto flex w-full max-w-[1080px] gap-6 px-10 py-8">
        <div className="flex min-w-0 flex-1 flex-col gap-7">
          <header className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-[19px] font-semibold text-ink">{t('home.continue')}</h1>
              <p className="mt-1 text-[12px] text-ink-3">{t('app.subtitle')}</p>
            </div>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-sm bg-accent px-3 py-1.5 text-[12px] font-medium text-white hover:bg-accent-hover"
              onClick={() => void openLocal()}
            >
              <FolderOpen size={13} />
              {t('home.open')}
            </button>
          </header>

          {latest ? (
            <button
              type="button"
              onClick={() => void openRecent(latest)}
              className="group flex items-center gap-4 rounded-lg border border-line bg-surface p-4 text-left shadow-sm transition-colors hover:border-accent/40"
            >
              {latest.thumbnail ? (
                <img
                  src={latest.thumbnail}
                  alt=""
                  className="h-[132px] w-[98px] shrink-0 rounded-[3px] border border-line bg-white object-cover"
                />
              ) : (
                <div className="flex h-[132px] w-[98px] shrink-0 items-center justify-center rounded-[3px] border border-line bg-surface-2 text-ink-3">
                  <FileText size={26} />
                </div>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="truncate text-[14.5px] font-medium text-ink">
                  {latest.title}
                </span>
                <span className="text-[12px] text-ink-3">
                  {t('home.page', { page: latest.lastPage })} ·{' '}
                  {relativeTime(latest.openedAt, t)}
                </span>
                <span className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-accent">
                  {t('home.continue')}
                  <ArrowRight size={12} className="transition-transform group-hover:translate-x-0.5" />
                </span>
              </div>
            </button>
          ) : (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-line-strong bg-surface p-8">
              <BookOpenText size={26} className="text-ink-3" />
              <h2 className="text-[15px] font-medium text-ink">{t('home.emptyTitle')}</h2>
              <p className="max-w-md text-[12.5px] leading-relaxed text-ink-3">
                {t('home.emptyBody')}
              </p>
              <p className="rounded-sm bg-surface-2 px-2 py-1 text-[11.5px] text-ink-2">
                {t('home.emptyGesture')}
              </p>
              <button
                type="button"
                className="mt-2 inline-flex items-center gap-1.5 rounded-sm bg-accent px-3 py-1.5 text-[12px] font-medium text-white hover:bg-accent-hover"
                onClick={() => void openLocal()}
              >
                <UploadCloud size={13} />
                {t('home.open')}
              </button>
            </div>
          )}

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[13.5px] font-medium text-ink">{t('home.recent')}</h2>
              <span className="text-[11.5px] text-ink-3">{t('home.openHint')}</span>
            </div>
            {recents.length === 0 ? (
              <p className="rounded-md border border-line bg-surface px-3 py-6 text-center text-[12px] text-ink-3">
                {t('home.recentsEmpty')}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {recents.map((recent) => (
                  <button
                    key={recent.docId}
                    type="button"
                    onClick={() => void openRecent(recent)}
                    className="flex items-center gap-3 rounded-md border border-line bg-surface p-2.5 text-left transition-colors hover:border-accent/40 hover:bg-surface-2"
                  >
                    <Thumbnail recent={recent} />
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="truncate text-[12.5px] font-medium text-ink">
                        {recent.title}
                      </span>
                      <span className="text-[11px] text-ink-3">
                        {t('home.page', { page: recent.lastPage })} ·{' '}
                        {relativeTime(recent.openedAt, t)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="flex w-[264px] shrink-0 flex-col gap-3">
          <div className="rounded-md border border-line bg-surface p-3">
            <div className="flex items-center gap-2">
              <Sparkles size={14} className="text-accent" />
              <span className="text-[12.5px] font-medium text-ink">
                {activeProfile ? t('home.ai.ready') : t('home.ai.notReady')}
              </span>
            </div>
            {activeProfile ? (
              <p className="mt-1.5 truncate text-[11.5px] text-ink-2">
                {t('home.ai.profile', {
                  name: activeProfile.name,
                  model: activeProfile.model,
                })}
              </p>
            ) : (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-3">
                {t('settings.ai.empty')}
              </p>
            )}
            <div className="mt-2 flex items-center gap-1 text-[11.5px] text-ink-3">
              <Languages size={12} />
              {t('settings.general.targetLanguage')}: {targetLanguageLabel}
            </div>
            <button
              type="button"
              className="mt-3 inline-flex w-full items-center justify-center rounded-sm border border-line bg-surface-2 px-2 py-1 text-[11.5px] font-medium text-ink-2 hover:bg-surface-3"
              onClick={() => openSettings('ai')}
            >
              {activeProfile ? t('common.settings') : t('home.ai.configure')}
            </button>
            <p className="mt-2 text-[10.5px] text-ink-3">
              {platform.demo.available ? t('toast.demo') : t('home.ai.desktop')}
            </p>
          </div>

          <div className="rounded-md border border-line bg-surface p-3">
            <h3 className="text-[12.5px] font-medium text-ink">{t('home.samples')}</h3>
            <div className="mt-2 flex flex-col gap-1">
              {platform.samples.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  className="flex items-center gap-2 rounded-sm px-1.5 py-1.5 text-left text-[12px] text-ink-2 hover:bg-surface-2 hover:text-ink"
                  onClick={() => void openSample(sample.id)}
                >
                  <FileText size={13} className="shrink-0 text-ink-3" />
                  <span className="truncate">{sample.title}</span>
                  <Plus size={11} className="ml-auto shrink-0 text-ink-3" />
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {dragging ? (
        <div className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent-soft/70">
          <div className="flex flex-col items-center gap-2 text-accent">
            <UploadCloud size={30} />
            <span className="text-[13px] font-medium">{t('home.drop')}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
