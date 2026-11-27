import type { ReactNode } from 'react';
import type { ContextMode, TargetLanguage, UiLanguage } from '@/platform/types';
import { platform } from '@/platform';
import { useT } from '@/i18n';
import { useDemoStore } from '@/ai/demo';
import { useSettingsStore } from './store';

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="rounded-md border border-line bg-surface p-4">
      <h2 className="text-[13px] font-medium text-ink">{title}</h2>
      {description ? <p className="mt-1 text-[11.5px] text-ink-3">{description}</p> : null}
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[12.5px] text-ink">{label}</span>
        {hint ? <span className="text-[11px] text-ink-3">{hint}</span> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-sm border border-line bg-surface-2 p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`rounded-sm px-2.5 py-1 text-[11.5px] ${
            value === option.value
              ? 'bg-surface font-medium text-ink shadow-sm'
              : 'text-ink-3 hover:text-ink'
          }`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function GeneralSettings() {
  const t = useT();
  const uiLanguage = useSettingsStore((state) => state.uiLanguage);
  const targetLanguage = useSettingsStore((state) => state.targetLanguage);
  const contextMode = useSettingsStore((state) => state.contextMode);
  const setUiLanguage = useSettingsStore((state) => state.setUiLanguage);
  const setTargetLanguage = useSettingsStore((state) => state.setTargetLanguage);
  const setContextMode = useSettingsStore((state) => state.setContextMode);
  const demoState = useDemoStore((state) => state.state);
  const setDemoState = useDemoStore((state) => state.setState);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <Section title={t('settings.general.uiLanguage')}>
        <Row label={t('settings.general.uiLanguage')}>
          <Segmented<UiLanguage>
            value={uiLanguage}
            options={[
              { value: 'zh-CN', label: '简体中文' },
              { value: 'en', label: 'English' },
            ]}
            onChange={setUiLanguage}
          />
        </Row>
      </Section>

      <Section
        title={t('settings.general.targetLanguage')}
        description={t('settings.general.contextHint')}
      >
        <Row label={t('settings.general.targetLanguage')}>
          <Segmented<TargetLanguage>
            value={targetLanguage}
            options={[
              { value: 'zh-CN', label: t('settings.general.target.zh-CN') },
              { value: 'en', label: t('settings.general.target.en') },
            ]}
            onChange={setTargetLanguage}
          />
        </Row>
        <Row label={t('settings.general.contextMode')}>
          <Segmented<ContextMode>
            value={contextMode}
            options={[
              {
                value: 'paragraph',
                label: t('settings.general.contextMode.paragraph'),
              },
              {
                value: 'selection',
                label: t('settings.general.contextMode.selection'),
              },
            ]}
            onChange={setContextMode}
          />
        </Row>
      </Section>

      {platform.demo.available ? (
        <Section
          title={t('settings.general.demo')}
          description={t('settings.general.demo.hint')}
        >
          <Row label={t('settings.general.demo')}>
            <select
              className="h-7 rounded-sm border border-line bg-surface px-1.5 text-[12px] text-ink outline-none focus:border-accent"
              value={demoState}
              onChange={(event) =>
                setDemoState(event.target.value as typeof demoState)
              }
              aria-label={t('settings.general.demo')}
            >
              {(
                [
                  'normal',
                  'slow',
                  'auth-error',
                  'rate-limit',
                  'network-error',
                  'empty-response',
                ] as const
              ).map((state) => (
                <option key={state} value={state}>
                  {t(`demo.${state}`)}
                </option>
              ))}
            </select>
          </Row>
        </Section>
      ) : null}
    </div>
  );
}
