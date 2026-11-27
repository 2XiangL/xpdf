import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  Check,
  Copy,
  Languages,
  Loader2,
  Pin,
  PinOff,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import type { TargetLanguage } from '@/platform/types';
import { useAppStore } from '@/app/store';
import { notify } from '@/app/notify';
import { useT, type TFunction } from '@/i18n';
import type { TranslationCardModel } from './store';
import { useTranslationStore } from './store';

function languageLabel(t: TFunction, language: TargetLanguage): string {
  return t(`settings.general.target.${language}`);
}

function CardBody({
  card,
  t,
  showOriginal,
}: {
  card: TranslationCardModel;
  t: TFunction;
  showOriginal: boolean;
}) {
  if (card.status === 'error' && card.errorKind) {
    return (
      <div className="flex flex-col gap-2 text-[12.5px] leading-relaxed">
        <div className="font-medium text-danger">{t('card.errorTitle')}</div>
        <div className="text-ink-2">{t(`error.${card.errorKind}`)}</div>
        {card.errorDetail ? (
          <details className="text-[11.5px] text-ink-3">
            <summary className="cursor-pointer select-none">
              {t('card.error.details')}
            </summary>
            <p className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-surface-2 p-1.5 font-mono text-[11px]">
              {card.errorDetail}
            </p>
          </details>
        ) : null}
      </div>
    );
  }

  const text = card.text;
  if (!text) {
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
        <Loader2 size={14} className="animate-spin" />
        {card.status === 'requesting' ? t('card.requesting') : t('card.streaming')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">
        {text}
        {card.status === 'streaming' ? (
          <span className="ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 animate-pulse bg-accent align-baseline" />
        ) : null}
      </div>
      {showOriginal ? (
        <div className="rounded-sm bg-surface-2 p-2">
          <div className="mb-1 text-[10.5px] font-medium tracking-wide text-ink-3">
            {t('card.original')}
          </div>
          <div className="max-h-28 overflow-auto whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-2">
            {card.input.text}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CardActions({
  card,
  t,
  showOriginal,
  onToggleOriginal,
}: {
  card: TranslationCardModel;
  t: TFunction;
  showOriginal: boolean;
  onToggleOriginal: () => void;
}) {
  const stop = useTranslationStore((state) => state.stop);
  const retry = useTranslationStore((state) => state.retry);
  const openSettings = useAppStore((state) => state.openSettings);
  const setPinned = useTranslationStore((state) => state.setPinned);
  const dismiss = useTranslationStore((state) => state.dismiss);
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    if (!card.text) return;
    void navigator.clipboard
      .writeText(card.text)
      .then(() => {
        setCopied(true);
        notify('toast.copied');
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => notify('toast.copyFailed', undefined, 'error'));
  };

  const actionClass =
    'inline-flex items-center gap-1 rounded-sm px-1.5 py-1 text-[11.5px] text-ink-2 hover:bg-surface-3 hover:text-ink disabled:cursor-not-allowed disabled:text-ink-3';

  return (
    <div className="flex items-center gap-0.5 border-t border-line px-1.5 py-1">
      <button type="button" className={actionClass} onClick={onCopy} disabled={!card.text}>
        {copied ? <Check size={12} /> : <Copy size={12} />}
        {t('card.copy')}
      </button>
      <button type="button" className={actionClass} onClick={onToggleOriginal}>
        {showOriginal ? t('card.hideOriginal') : t('card.showOriginal')}
      </button>
      {card.status === 'requesting' || card.status === 'streaming' ? (
        <button type="button" className={actionClass} onClick={stop}>
          <Square size={11} />
          {t('card.stop')}
        </button>
      ) : null}
      {card.status === 'error' && card.errorKind !== 'too-long' ? (
        <button type="button" className={actionClass} onClick={retry}>
          <RefreshCw size={11} />
          {t('card.retry')}
        </button>
      ) : null}
      {card.status === 'error' && card.canOpenSettings ? (
        <button
          type="button"
          className={actionClass}
          onClick={() => openSettings('ai')}
        >
          {t('card.error.openSettings')}
        </button>
      ) : null}
      <div className="flex-1" />
      <button
        type="button"
        className={actionClass}
        onClick={() => setPinned(!card.pinned)}
        title={card.pinned ? t('card.unpin') : t('card.pin')}
      >
        {card.pinned ? <PinOff size={12} /> : <Pin size={12} />}
        {card.pinned ? t('card.unpin') : t('card.pin')}
      </button>
      <button
        type="button"
        className={actionClass}
        onClick={dismiss}
        title={t('card.close')}
        aria-label={t('card.close')}
      >
        <X size={12} />
      </button>
    </div>
  );
}

function usePinnedDrag(card: TranslationCardModel | null): {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  panelStyle: CSSProperties;
} {
  const setPanel = useTranslationStore((state) => state.setPanel);
  const panel = card?.panel ?? {
    x: Math.max(16, window.innerWidth - 420),
    y: 96,
    width: 380,
    height: 320,
  };
  const dragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!card || card.panel) return;
    setPanel(panel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, card?.panel]);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      x: panel.x,
      y: panel.y,
    };

    const onMove = (moveEvent: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const nextX = Math.min(
        Math.max(0, drag.x + moveEvent.clientX - drag.startX),
        window.innerWidth - 160,
      );
      const nextY = Math.min(
        Math.max(0, drag.y + moveEvent.clientY - drag.startY),
        window.innerHeight - 80,
      );
      setPanel({ ...panel, x: nextX, y: nextY });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  };

  const panelStyle: CSSProperties = {
    left: panel.x,
    top: panel.y,
    width: panel.width,
    height: panel.height,
    resize: 'both',
    overflow: 'hidden',
  };

  return { onPointerDown, panelStyle };
}

function CardShell({
  card,
  t,
  children,
  footer,
  headerExtra,
  onDragStart,
  style,
  className = '',
}: {
  card: TranslationCardModel;
  t: TFunction;
  children: ReactNode;
  footer: ReactNode;
  headerExtra?: ReactNode;
  onDragStart?: (event: ReactPointerEvent<HTMLElement>) => void;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <div
      data-testid="translation-card"
      data-card-status={card.status}
      className={`flex flex-col overflow-hidden rounded-md border border-line bg-surface shadow-card ${className}`}
      style={style}
    >
      <div
        className="flex items-center gap-2 border-b border-line bg-surface-2 px-2.5 py-1.5"
        onPointerDown={onDragStart}
      >
        <Languages size={13} className="text-accent" />
        <span className="text-[12px] font-semibold text-ink">{t('card.title')}</span>
        <span className="rounded-sm bg-accent-soft px-1.5 py-0.5 text-[10.5px] text-accent">
          {languageLabel(t, card.targetLanguage)}
        </span>
        <div className="flex-1" />
        {headerExtra}
        {card.profileName ? (
          <span
            className="max-w-40 truncate text-[10.5px] text-ink-3"
            title={t('card.provider', { name: card.profileName, model: card.model })}
          >
            {t('card.provider', { name: card.profileName, model: card.model })}
          </span>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 py-2.5">{children}</div>
      {footer}
    </div>
  );
}

export function TranslationCard({ mode }: { mode: 'anchored' | 'pinned' }) {
  const t = useT();
  const card = useTranslationStore((state) => state.card);
  const dismiss = useTranslationStore((state) => state.dismiss);
  const setPinned = useTranslationStore((state) => state.setPinned);
  const [showOriginal, setShowOriginal] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isPinned = Boolean(card?.pinned);
  const pinned = mode === 'pinned';
  const visible = Boolean(card) && isPinned === pinned;
  const drag = usePinnedDrag(card);

  useEffect(() => {
    setShowOriginal(false);
  }, [card?.id]);

  useEffect(() => {
    if (!visible || pinned) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current && !ref.current.contains(target)) dismiss();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [visible, pinned, dismiss]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isPinned) dismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, isPinned, dismiss]);

  if (!card || !visible) return null;

  const declared = (
    <CardShell
      card={card}
      t={t}
      onDragStart={pinned ? drag.onPointerDown : undefined}
      style={
        pinned
          ? { ...drag.panelStyle, position: 'fixed', zIndex: 60 }
          : {
              position: 'absolute',
              left: card.input.anchor?.left ?? 24,
              top:
                (card.input.anchor?.top ?? 24) +
                (card.input.anchor?.height ?? 0) +
                8,
              width: 360,
              maxHeight: '46vh',
              zIndex: 40,
            }
      }
      headerExtra={
        card.pinned ? (
          <button
            type="button"
            className="rounded-sm p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink"
            onClick={() => setPinned(false)}
            title={t('card.unpin')}
          >
            <PinOff size={12} />
          </button>
        ) : null
      }
      footer={
        <CardActions
          card={card}
          t={t}
          showOriginal={showOriginal}
          onToggleOriginal={() => setShowOriginal((value) => !value)}
        />
      }
    >
      <CardBody card={card} t={t} showOriginal={showOriginal} />
    </CardShell>
  );

  return <div ref={ref}>{declared}</div>;
}
