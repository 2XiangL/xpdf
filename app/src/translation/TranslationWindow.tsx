import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from 'react';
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
import { useSettingsStore } from '@/settings/store';
import type { TranslationContent, TranslationError } from './session';
import {
  MAX_TRANSLATION_FONT_SIZE,
  MIN_TRANSLATION_FONT_SIZE,
  stepTranslationFontSize,
  translationContentSizes,
  type TranslationContentSizes,
} from './fontSize';
import {
  translationSession,
  useTranslationSession,
  viewportSize,
} from './useTranslationSession';
import {
  autoWindowMaxHeight,
  clampWindowRect,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  WINDOW_MARGIN,
  type WindowRect,
  type WindowSize,
} from './windowGeometry';

/** Distance from the bottom of the content that still counts as "at the bottom". */
const FOLLOW_BOTTOM_THRESHOLD = 24;

function languageLabel(t: TFunction, language: TargetLanguage): string {
  return t(`settings.general.target.${language}`);
}

function OriginalText({
  content,
  t,
  sizes,
}: {
  content: TranslationContent;
  t: TFunction;
  sizes: TranslationContentSizes;
}) {
  return (
    <div className="rounded-sm bg-surface-2 p-2">
      <div className="mb-1 text-[10.5px] font-medium tracking-wide text-ink-3">
        {t('translationWindow.original')}
      </div>
      <div
        className="max-h-28 overflow-auto whitespace-pre-wrap break-words leading-relaxed text-ink-2"
        style={{ fontSize: sizes.original }}
      >
        {content.input.text}
      </div>
    </div>
  );
}

function TranslationText({
  content,
  t,
  sizes,
}: {
  content: TranslationContent;
  t: TFunction;
  sizes: TranslationContentSizes;
}) {
  return (
    <div
      data-testid="translation-text"
      className="whitespace-pre-wrap break-words leading-relaxed text-ink"
      style={{ fontSize: sizes.translation }}
    >
      {content.text}
      {content.status === 'streaming' ? (
        <span
          className="ml-0.5 inline-block w-[2px] translate-y-0.5 animate-pulse bg-accent align-baseline"
          style={{ height: sizes.caretHeight }}
        />
      ) : null}
      {content.status === 'stopped' ? (
        <div
          data-testid="translation-stopped"
          className="mt-2 rounded-sm bg-surface-2 px-2 py-1 text-ink-2"
          style={{ fontSize: sizes.stoppedNotice }}
        >
          {t('translationWindow.stoppedNotice')}
        </div>
      ) : null}
    </div>
  );
}

function ErrorNotice({
  error,
  t,
  sizes,
}: {
  error: TranslationError;
  t: TFunction;
  sizes: TranslationContentSizes;
}) {
  const openSettings = useAppStore((state) => state.openSettings);
  return (
    <div
      className="flex flex-col gap-2 leading-relaxed"
      style={{ fontSize: sizes.errorMessage }}
    >
      <div className="font-medium text-danger">{t('translationWindow.errorTitle')}</div>
      <div className="text-ink-2">{t(`error.${error.kind}`)}</div>
      {error.detail ? (
        <details className="text-[11.5px] text-ink-3">
          <summary className="cursor-pointer select-none">
            {t('translationWindow.error.details')}
          </summary>
          <p className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-surface-2 p-1.5 font-mono text-[11px]">
            {error.detail}
          </p>
        </details>
      ) : null}
      {error.canOpenSettings ? (
        <button
          type="button"
          className="self-start rounded-sm px-1.5 py-1 text-[11.5px] text-accent hover:bg-accent-soft"
          onClick={() => openSettings('ai')}
        >
          {t('translationWindow.error.openSettings')}
        </button>
      ) : null}
    </div>
  );
}

function WindowBody({
  content,
  t,
  showOriginal,
  sizes,
}: {
  content: TranslationContent;
  t: TFunction;
  showOriginal: boolean;
  sizes: TranslationContentSizes;
}) {
  if (content.status === 'error' && content.error) {
    return (
      <div className="flex flex-col gap-2">
        {content.text ? <TranslationText content={content} t={t} sizes={sizes} /> : null}
        <ErrorNotice error={content.error} t={t} sizes={sizes} />
        {showOriginal ? <OriginalText content={content} t={t} sizes={sizes} /> : null}
      </div>
    );
  }

  if (!content.text) {
    return (
      <div
        className="flex items-center gap-2 text-ink-3"
        style={{ fontSize: sizes.statusText }}
      >
        {content.status === 'stopped' ? (
          <span
            data-testid="translation-stopped"
            style={{ fontSize: sizes.stoppedNotice }}
          >
            {t('translationWindow.stoppedNotice')}
          </span>
        ) : (
          <>
            <Loader2 size={14} className="animate-spin" />
            {content.status === 'requesting'
              ? t('translationWindow.requesting')
              : t('translationWindow.streaming')}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <TranslationText content={content} t={t} sizes={sizes} />
      {showOriginal ? <OriginalText content={content} t={t} sizes={sizes} /> : null}
    </div>
  );
}

function WindowActions({
  content,
  t,
  showOriginal,
  onToggleOriginal,
}: {
  content: TranslationContent;
  t: TFunction;
  showOriginal: boolean;
  onToggleOriginal: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const fontSize = useSettingsStore((state) => state.translationFontSize);
  const setTranslationFontSize = useSettingsStore(
    (state) => state.setTranslationFontSize,
  );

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

  const footerButtonBase =
    'inline-flex items-center justify-center rounded-sm py-1 text-[11.5px] text-ink-2 hover:bg-surface-3 hover:text-ink disabled:cursor-not-allowed disabled:text-ink-3';
  const actionClass = `${footerButtonBase} gap-1 px-1.5`;
  // The size is content reading comfort, so its controls sit with the other
  // content actions; the glyphs are language-neutral and the tooltip/name
  // carries the current value.
  const fontStepClass = `${footerButtonBase} px-1 font-medium`;

  const canRetry =
    content.status === 'stopped' ||
    (content.status === 'error' && content.error?.kind !== 'too-long');

  return (
    <div className="flex items-center gap-0.5 border-t border-line px-1.5 py-1">
      <button
        type="button"
        className={actionClass}
        data-testid="translation-copy"
        onClick={onCopy}
        disabled={!content.text}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
        {t('translationWindow.copy')}
      </button>
      <button
        type="button"
        className={actionClass}
        data-testid="translation-original"
        onClick={onToggleOriginal}
      >
        {showOriginal ? t('translationWindow.hideOriginal') : t('translationWindow.showOriginal')}
      </button>
      {content.status === 'requesting' || content.status === 'streaming' ? (
        <button
          type="button"
          className={actionClass}
          data-testid="translation-stop"
          onClick={() => translationSession.stop()}
        >
          <Square size={11} />
          {t('translationWindow.stop')}
        </button>
      ) : null}
      {canRetry ? (
        <button
          type="button"
          className={actionClass}
          data-testid="translation-retry"
          onClick={() => translationSession.retry()}
        >
          <RefreshCw size={11} />
          {t('translationWindow.retry')}
        </button>
      ) : null}
      <div className="flex-1" />
      <button
        type="button"
        className={fontStepClass}
        data-testid="translation-font-decrease"
        disabled={fontSize <= MIN_TRANSLATION_FONT_SIZE}
        title={t('translationWindow.fontSize.decreaseHint', { size: fontSize })}
        aria-label={t('translationWindow.fontSize.decreaseHint', { size: fontSize })}
        onClick={() =>
          setTranslationFontSize(stepTranslationFontSize(fontSize, 'smaller'))
        }
      >
        A−
      </button>
      <button
        type="button"
        className={fontStepClass}
        data-testid="translation-font-increase"
        disabled={fontSize >= MAX_TRANSLATION_FONT_SIZE}
        title={t('translationWindow.fontSize.increaseHint', { size: fontSize })}
        aria-label={t('translationWindow.fontSize.increaseHint', { size: fontSize })}
        onClick={() =>
          setTranslationFontSize(stepTranslationFontSize(fontSize, 'larger'))
        }
      >
        A+
      </button>
    </div>
  );
}

const headerButtonClass =
  'rounded-sm p-1 text-ink-3 hover:bg-surface-3 hover:text-ink';

/**
 * The one floating translation window. It lives in viewport coordinates, is
 * dragged by its header and resized from its bottom-right corner, and clamps
 * itself inside the app window. Window controls (pin, close) sit in the header;
 * content actions sit in the footer. Document scroll and zoom never touch it.
 */
export function TranslationWindow() {
  const t = useT();
  const snapshot = useTranslationSession();
  const content = snapshot.translation;
  const isPinned = snapshot.mode === 'pinned';
  const fontSize = useSettingsStore((state) => state.translationFontSize);
  const sizes = translationContentSizes(fontSize);
  const [showOriginal, setShowOriginal] = useState(false);
  const [manuallySized, setManuallySized] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const translationId = content?.id ?? null;

  /** The rendered window size, falling back to the session rect before layout. */
  const measureWindow = (rect: WindowRect): WindowSize => {
    const measured = rootRef.current?.getBoundingClientRect();
    return measured
      ? { width: measured.width, height: measured.height }
      : { width: rect.width, height: rect.height };
  };

  useEffect(() => {
    setShowOriginal(false);
    // A new translation starts following the newest text again.
    followingRef.current = true;
  }, [translationId]);

  useEffect(() => {
    // Closing the window forgets a manual size. Replacing the content keeps
    // the explicit size the reader chose until the window is closed.
    if (!translationId) setManuallySized(false);
  }, [translationId]);

  // While streaming, follow the newest text but only while the reader is at
  // the bottom of the content. A scroll or wheel up stops following; scrolling
  // back to the bottom resumes it. The assignment already happens in the frame
  // that painted the coalesced text, so the caret never trails behind. A font
  // size change reflows the text, so following re-pins the bottom here too.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || !followingRef.current) return;
    body.scrollTop = body.scrollHeight;
  }, [content?.id, content?.text, fontSize]);

  const handleBodyScroll = () => {
    const body = bodyRef.current;
    if (!body) return;
    followingRef.current =
      body.scrollHeight - body.scrollTop - body.clientHeight <=
      FOLLOW_BOTTOM_THRESHOLD;
  };

  const handleBodyWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const body = bodyRef.current;
    if (!body || event.deltaY >= 0) return;
    // A wheel up that can move the text stops following immediately; the
    // scroll handler then keeps the state in sync.
    if (body.scrollTop > 0) followingRef.current = false;
  };

  // Transient windows dismiss on an outside pointer-down; pinned stages do not.
  useEffect(() => {
    if (!content || isPinned || snapshot.hidden) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && !root.contains(event.target as Node)) {
        translationSession.dismiss();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [content, isPinned, snapshot.hidden]);

  // Escape closes a transient window only.
  useEffect(() => {
    if (!content || isPinned || snapshot.hidden) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') translationSession.dismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [content, isPinned, snapshot.hidden]);

  // Resizing the app window re-clamps an open window rather than losing it.
  useEffect(() => {
    const onResize = () => {
      const current = translationSession.getSnapshot();
      if (!current.translation || !current.rect) return;
      const next = clampWindowRect(
        { ...current.rect, ...measureWindow(current.rect) },
        viewportSize(),
      );
      if (
        next.x !== current.rect.x ||
        next.y !== current.rect.y ||
        next.width !== current.rect.width ||
        next.height !== current.rect.height
      ) {
        translationSession.setRect(next);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const pinWindow = () => {
    const rect = translationSession.getSnapshot().rect;
    if (!rect) return;
    // The transient window may be auto-sized to its content; pin it at the
    // size it is actually rendered. A remembered pinned geometry is applied by
    // the session when this is a later pin session.
    translationSession.setRect({ ...rect, ...measureWindow(rect) });
    translationSession.pin();
  };

  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button')) return;
    const rect = translationSession.getSnapshot().rect;
    if (!rect) return;
    event.preventDefault();
    const measured = measureWindow(rect);
    const startX = event.clientX;
    const startY = event.clientY;

    const onMove = (moveEvent: PointerEvent) => {
      translationSession.setRect(
        clampWindowRect(
          {
            x: rect.x + moveEvent.clientX - startX,
            y: rect.y + moveEvent.clientY - startY,
            width: measured.width,
            height: measured.height,
          },
          viewportSize(),
        ),
      );
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startResize = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const rect = translationSession.getSnapshot().rect;
    if (!rect) return;
    event.preventDefault();
    event.stopPropagation();
    const measured = measureWindow(rect);
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = measured.width;
    const startHeight = measured.height;
    setManuallySized(true);

    const onMove = (moveEvent: PointerEvent) => {
      const viewport = viewportSize();
      const maxWidth = Math.max(
        MIN_WINDOW_WIDTH,
        viewport.width - rect.x - WINDOW_MARGIN,
      );
      const maxHeight = Math.max(
        MIN_WINDOW_HEIGHT,
        viewport.height - rect.y - WINDOW_MARGIN,
      );
      const width = Math.min(
        Math.max(startWidth + moveEvent.clientX - startX, MIN_WINDOW_WIDTH),
        maxWidth,
      );
      const height = Math.min(
        Math.max(startHeight + moveEvent.clientY - startY, MIN_WINDOW_HEIGHT),
        maxHeight,
      );
      translationSession.setRect({ x: rect.x, y: rect.y, width, height });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  if (!content || !snapshot.rect || snapshot.hidden) return null;

  const rect = snapshot.rect;
  const autoSize = !isPinned && !manuallySized;
  // Content growth is capped by the space below the window, so the footer and
  // resize handle never leave the app window.
  const maxAutoHeight = autoSize
    ? autoWindowMaxHeight(rect, viewportSize())
    : undefined;
  const style: CSSProperties = {
    position: 'fixed',
    left: rect.x,
    top: rect.y,
    width: rect.width,
    height: autoSize ? 'auto' : rect.height,
    maxHeight: autoSize ? maxAutoHeight : undefined,
    zIndex: 60,
  };

  return (
    <div
      ref={rootRef}
      data-testid="translation-window"
      data-window-status={content.status}
      data-window-mode={snapshot.mode}
      data-translation-id={content.id}
      className="flex flex-col overflow-hidden rounded-md border border-line bg-surface shadow-card"
      style={style}
    >
      <div
        data-testid="translation-window-header"
        className="flex cursor-move select-none items-center gap-2 overflow-hidden border-b border-line bg-surface-2 px-2.5 py-1.5"
        title={t('translationWindow.dragHint')}
        onPointerDown={startDrag}
      >
        <Languages size={13} className="shrink-0 text-accent" />
        <span className="truncate whitespace-nowrap text-[12px] font-semibold text-ink">
          {isPinned ? t('translationWindow.pinnedTitle') : t('translationWindow.title')}
        </span>
        <span className="shrink-0 whitespace-nowrap rounded-sm bg-accent-soft px-1.5 py-0.5 text-[10.5px] text-accent">
          {languageLabel(t, content.targetLanguage)}
        </span>
        {content.status === 'stopped' ? (
          <span className="shrink-0 whitespace-nowrap rounded-sm bg-surface-3 px-1.5 py-0.5 text-[10.5px] text-ink-2">
            {t('translationWindow.stopped')}
          </span>
        ) : null}
        {content.profileName ? (
          <span
            className="min-w-0 flex-1 truncate text-right text-[10.5px] text-ink-3"
            title={t('translationWindow.provider', {
              name: content.profileName,
              model: content.model,
            })}
          >
            {t('translationWindow.provider', {
              name: content.profileName,
              model: content.model,
            })}
          </span>
        ) : (
          <div className="flex-1" />
        )}
        <button
          type="button"
          className={headerButtonClass}
          data-testid="translation-pin"
          onClick={() => {
            if (isPinned) {
              // Unpin keeps the pinned geometry: the window stops auto-sizing
              // so it stays exactly where the pinned stage was.
              setManuallySized(true);
              translationSession.unpin();
            } else {
              pinWindow();
            }
          }}
          title={isPinned ? t('translationWindow.unpinHint') : t('translationWindow.pinHint')}
          aria-label={isPinned ? t('translationWindow.unpin') : t('translationWindow.pin')}
        >
          {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
        </button>
        <button
          type="button"
          className={headerButtonClass}
          data-testid="translation-close"
          onClick={() => translationSession.dismiss()}
          title={t('translationWindow.closeHint')}
          aria-label={t('translationWindow.close')}
        >
          <X size={12} />
        </button>
      </div>
      <div
        ref={bodyRef}
        data-testid="translation-body"
        className="min-h-0 flex-1 overflow-auto px-3 py-2.5"
        onScroll={handleBodyScroll}
        onWheel={handleBodyWheel}
      >
        <WindowBody content={content} t={t} showOriginal={showOriginal} sizes={sizes} />
      </div>
      <WindowActions
        content={content}
        t={t}
        showOriginal={showOriginal}
        onToggleOriginal={() => setShowOriginal((value) => !value)}
      />
      <div
        data-testid="translation-window-resize"
        className="absolute bottom-0 right-0 flex h-4 w-4 cursor-nwse-resize items-end justify-end"
        title={t('translationWindow.resizeHint')}
        onPointerDown={startResize}
      >
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="pointer-events-none mb-0.5 mr-0.5 h-2.5 w-2.5 text-ink-3"
        >
          <path
            d="M3 13 L13 3 M8 13 L13 8"
            stroke="currentColor"
            strokeWidth="1.4"
            fill="none"
          />
        </svg>
      </div>
    </div>
  );
}
