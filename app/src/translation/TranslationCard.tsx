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
import type { TranslationContent, TranslationMode, WindowRect } from './session';
import { translationSession, useTranslationSession } from './useTranslationSession';

function languageLabel(t: TFunction, language: TargetLanguage): string {
  return t(`settings.general.target.${language}`);
}

function CardBody({
  content,
  t,
  showOriginal,
}: {
  content: TranslationContent;
  t: TFunction;
  showOriginal: boolean;
}) {
  if (content.status === 'error' && content.error) {
    return (
      <div className="flex flex-col gap-2 text-[12.5px] leading-relaxed">
        <div className="font-medium text-danger">{t('card.errorTitle')}</div>
        <div className="text-ink-2">{t(`error.${content.error.kind}`)}</div>
        {content.error.detail ? (
          <details className="text-[11.5px] text-ink-3">
            <summary className="cursor-pointer select-none">
              {t('card.error.details')}
            </summary>
            <p className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-surface-2 p-1.5 font-mono text-[11px]">
              {content.error.detail}
            </p>
          </details>
        ) : null}
      </div>
    );
  }

  const text = content.text;
  if (!text) {
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
        <Loader2 size={14} className="animate-spin" />
        {content.status === 'requesting' ? t('card.requesting') : t('card.streaming')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">
        {text}
        {content.status === 'streaming' ? (
          <span className="ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 animate-pulse bg-accent align-baseline" />
        ) : null}
      </div>
      {showOriginal ? (
        <div className="rounded-sm bg-surface-2 p-2">
          <div className="mb-1 text-[10.5px] font-medium tracking-wide text-ink-3">
            {t('card.original')}
          </div>
          <div className="max-h-28 overflow-auto whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-2">
            {content.input.text}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CardActions({
  content,
  pinned,
  t,
  showOriginal,
  onToggleOriginal,
}: {
  content: TranslationContent;
  pinned: boolean;
  t: TFunction;
  showOriginal: boolean;
  onToggleOriginal: () => void;
}) {
  const openSettings = useAppStore((state) => state.openSettings);
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    if (!content.text) return;
    void navigator.clipboard
      .writeText(content.text)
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
      <button type="button" className={actionClass} onClick={onCopy} disabled={!content.text}>
        {copied ? <Check size={12} /> : <Copy size={12} />}
        {t('card.copy')}
      </button>
      <button type="button" className={actionClass} onClick={onToggleOriginal}>
        {showOriginal ? t('card.hideOriginal') : t('card.showOriginal')}
      </button>
      {content.status === 'requesting' || content.status === 'streaming' ? (
        <button
          type="button"
          className={actionClass}
          onClick={() => translationSession.stop()}
        >
          <Square size={11} />
          {t('card.stop')}
        </button>
      ) : null}
      {content.status === 'error' && content.error && content.error.kind !== 'too-long' ? (
        <button
          type="button"
          className={actionClass}
          onClick={() => translationSession.retry()}
        >
          <RefreshCw size={11} />
          {t('card.retry')}
        </button>
      ) : null}
      {content.status === 'error' && content.error?.canOpenSettings ? (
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
        onClick={() =>
          pinned ? translationSession.unpin() : translationSession.pin()
        }
        title={pinned ? t('card.unpin') : t('card.pin')}
      >
        {pinned ? <PinOff size={12} /> : <Pin size={12} />}
        {pinned ? t('card.unpin') : t('card.pin')}
      </button>
      <button
        type="button"
        className={actionClass}
        onClick={() => translationSession.dismiss()}
        title={t('card.close')}
        aria-label={t('card.close')}
      >
        <X size={12} />
      </button>
    </div>
  );
}

function defaultPinnedRect(): WindowRect {
  return {
    x: Math.max(16, window.innerWidth - 420),
    y: 96,
    width: 380,
    height: 320,
  };
}

function usePinnedDrag(
  mode: TranslationMode,
  rect: WindowRect | null,
): {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  panelStyle: CSSProperties;
} {
  const panel = rect ?? defaultPinnedRect();
  const dragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);

  useEffect(() => {
    if (mode !== 'pinned' || rect) return;
    translationSession.setRect(defaultPinnedRect());
  }, [mode, rect]);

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
      translationSession.setRect({ ...panel, x: nextX, y: nextY });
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
  content,
  t,
  children,
  footer,
  headerExtra,
  onDragStart,
  style,
  className = '',
}: {
  content: TranslationContent;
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
      data-card-status={content.status}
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
          {languageLabel(t, content.targetLanguage)}
        </span>
        <div className="flex-1" />
        {headerExtra}
        {content.profileName ? (
          <span
            className="max-w-40 truncate text-[10.5px] text-ink-3"
            title={t('card.provider', { name: content.profileName, model: content.model })}
          >
            {t('card.provider', { name: content.profileName, model: content.model })}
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
  const snapshot = useTranslationSession();
  const content = snapshot.translation;
  const isPinned = snapshot.mode === 'pinned';
  const pinned = mode === 'pinned';
  const visible = Boolean(content) && isPinned === pinned;
  const [showOriginal, setShowOriginal] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const drag = usePinnedDrag(snapshot.mode, snapshot.rect);

  useEffect(() => {
    setShowOriginal(false);
  }, [content?.id]);

  useEffect(() => {
    if (!visible || pinned) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current && !ref.current.contains(target)) translationSession.dismiss();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [visible, pinned]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isPinned) translationSession.dismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, isPinned]);

  if (!content || !visible) return null;

  const declared = (
    <CardShell
      content={content}
      t={t}
      onDragStart={pinned ? drag.onPointerDown : undefined}
      style={
        pinned
          ? { ...drag.panelStyle, position: 'fixed', zIndex: 60 }
          : {
              position: 'absolute',
              left: content.input.anchor?.left ?? 24,
              top:
                (content.input.anchor?.top ?? 24) +
                (content.input.anchor?.height ?? 0) +
                8,
              width: 360,
              maxHeight: '46vh',
              zIndex: 40,
            }
      }
      headerExtra={
        isPinned ? (
          <button
            type="button"
            className="rounded-sm p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink"
            onClick={() => translationSession.unpin()}
            title={t('card.unpin')}
          >
            <PinOff size={12} />
          </button>
        ) : null
      }
      footer={
        <CardActions
          content={content}
          pinned={isPinned}
          t={t}
          showOriginal={showOriginal}
          onToggleOriginal={() => setShowOriginal((value) => !value)}
        />
      }
    >
      <CardBody content={content} t={t} showOriginal={showOriginal} />
    </CardShell>
  );

  return <div ref={ref}>{declared}</div>;
}
