import { platform } from '@/platform';
import { useT } from '@/i18n';

export function AboutSettings() {
  const t = useT();
  return (
    <div className="mx-auto max-w-2xl">
      <section className="rounded-md border border-line bg-surface p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-accent text-[16px] font-semibold text-white">
            X
          </span>
          <div>
            <h2 className="text-[15px] font-medium text-ink">{t('settings.about.product')}</h2>
            <p className="text-[11.5px] text-ink-3">
              {t('settings.about.version')} 0.1.0
            </p>
          </div>
        </div>
        <p className="mt-4 text-[12.5px] leading-relaxed text-ink-2">
          {t('settings.about.description')}
        </p>
        <div className="mt-3 rounded-sm bg-surface-2 p-3 text-[11.5px] leading-relaxed text-ink-3">
          <p>{platform.demo.available ? t('settings.about.phase') : t('settings.about.desktop')}</p>
          <p className="mt-1">{t('settings.about.reference')}</p>
        </div>
      </section>
    </div>
  );
}
