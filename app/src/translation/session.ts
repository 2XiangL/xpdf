import type {
  AiClient,
  AiErrorKind,
  AiProfile,
  ContextMode,
  TargetLanguage,
} from '@/platform/types';
import {
  isConfigError,
  normalizeTranslationError,
  translateSelection,
  type TranslationRequest,
} from './service';
import {
  clampWindowRect,
  defaultPinnedWindowRect,
  resolveTransientWindowRect,
  type WindowAnchor,
  type WindowRect,
  type WindowSize,
} from './windowGeometry';

export type { WindowRect } from './windowGeometry';

export interface TranslationInput {
  text: string;
  paragraph: string | null;
  pageIndex: number;
  spansPages: boolean;
  title: string;
  /** The selection action's on-screen rect, in viewport coordinates. */
  anchor: WindowAnchor | null;
}

export type TranslationStatus =
  | 'requesting'
  | 'streaming'
  | 'complete'
  | 'stopped'
  | 'error';

export type TranslationMode = 'transient' | 'pinned';

export interface TranslationError {
  kind: AiErrorKind;
  detail: string | null;
  canOpenSettings: boolean;
}

/** The current translation's content. A session holds at most one at a time. */
export interface TranslationContent {
  id: string;
  status: TranslationStatus;
  input: TranslationInput;
  text: string;
  error: TranslationError | null;
  targetLanguage: TargetLanguage;
  profileName: string;
  model: string;
}

/** The app screens the session reacts to; only the reader hosts the window. */
export type TranslationRoute = 'home' | 'reader' | 'settings';

/** Everything the translation surface renders. Immutable; replaced on change. */
export interface TranslationSessionSnapshot {
  translation: TranslationContent | null;
  mode: TranslationMode;
  rect: WindowRect | null;
  pinnedRect: WindowRect | null;
  /** A pinned stage retained while the reader is not the active screen. */
  hidden: boolean;
}

export interface TranslationSessionContext {
  profile: AiProfile | null;
  targetLanguage: TargetLanguage;
  contextMode: ContextMode;
}

export interface TranslationSessionDeps {
  ai: AiClient;
  getContext: () => TranslationSessionContext;
  /** The app window in viewport pixels; window placement clamps against it. */
  getViewport?: () => WindowSize;
  createId?: () => string;
}

const FALLBACK_VIEWPORT: WindowSize = { width: 1280, height: 800 };

export interface TranslationSession {
  getSnapshot(): TranslationSessionSnapshot;
  subscribe(listener: (snapshot: TranslationSessionSnapshot) => void): () => void;
  start(input: TranslationInput): void;
  retry(): void;
  stop(): void;
  dismiss(): void;
  pin(): void;
  unpin(): void;
  setRect(rect: WindowRect): void;
  /** The active document or tab changed. */
  documentChanged(): void;
  /** The app navigated to Home, Settings or back to the reader. */
  routeChanged(route: TranslationRoute): void;
  /** The last open document was closed. */
  lastDocumentClosed(): void;
}

const EMPTY_SNAPSHOT: TranslationSessionSnapshot = {
  translation: null,
  mode: 'transient',
  rect: null,
  pinnedRect: null,
  hidden: false,
};

export function createTranslationSession(
  deps: TranslationSessionDeps,
): TranslationSession {
  const { ai, getContext, getViewport, createId = () => crypto.randomUUID() } = deps;
  let snapshot = EMPTY_SNAPSHOT;
  const currentViewport = (): WindowSize =>
    getViewport ? getViewport() : FALLBACK_VIEWPORT;
  const listeners = new Set<(snapshot: TranslationSessionSnapshot) => void>();
  let activeController: AbortController | null = null;

  const publish = (next: TranslationSessionSnapshot): void => {
    snapshot = next;
    for (const listener of listeners) listener(snapshot);
  };

  const patchTranslation = (
    translationId: string,
    patch: Partial<TranslationContent>,
  ): void => {
    const current = snapshot.translation;
    if (!current || current.id !== translationId) return;
    publish({ ...snapshot, translation: { ...current, ...patch } });
  };

  async function consume(
    translationId: string,
    controller: AbortController,
    request: TranslationRequest,
  ): Promise<void> {
    try {
      for await (const delta of translateSelection(request, ai)) {
        if (controller.signal.aborted) return;
        const current = snapshot.translation;
        if (!current || current.id !== translationId) return;
        publish({
          ...snapshot,
          translation: {
            ...current,
            status: 'streaming',
            text: current.text + delta,
          },
        });
      }
      if (controller.signal.aborted) return;
      patchTranslation(translationId, { status: 'complete' });
    } catch (error) {
      const aiError = normalizeTranslationError(error, controller.signal);
      if (aiError.kind === 'cancelled') return;
      patchTranslation(translationId, {
        status: 'error',
        error: {
          kind: aiError.kind,
          detail: aiError.detail ?? aiError.message,
          canOpenSettings: isConfigError(aiError.kind),
        },
      });
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  /**
   * The window geometry for the translation about to start. A new translation
   * keeps the pinned stage's geometry; a transient window opens at the action
   * that started it but keeps the explicit size the reader gave it until the
   * window is closed. Retry keeps whatever geometry the window already has.
   */
  const placeWindow = (
    input: TranslationInput,
    keepGeometry: boolean,
  ): WindowRect => {
    const viewport = currentViewport();
    if (snapshot.mode === 'pinned') {
      return clampWindowRect(
        snapshot.pinnedRect ?? defaultPinnedWindowRect(viewport),
        viewport,
      );
    }
    if (keepGeometry && snapshot.rect) return snapshot.rect;
    const opening = resolveTransientWindowRect(input.anchor, viewport);
    if (!snapshot.rect) return opening;
    return clampWindowRect(
      {
        ...opening,
        width: snapshot.rect.width,
        height: snapshot.rect.height,
      },
      viewport,
    );
  };

  const begin = (
    input: TranslationInput,
    options: { keepGeometry: boolean },
  ): void => {
    activeController?.abort();
    const sessionContext = getContext();
    const controller = new AbortController();
    activeController = controller;
    const translation: TranslationContent = {
      id: createId(),
      status: 'requesting',
      input,
      text: '',
      error: null,
      targetLanguage: sessionContext.targetLanguage,
      profileName: sessionContext.profile?.name ?? '',
      model: sessionContext.profile?.model ?? '',
    };
    const rect = placeWindow(input, options.keepGeometry);
    publish({
      ...snapshot,
      translation,
      rect,
      pinnedRect: snapshot.mode === 'pinned' ? rect : snapshot.pinnedRect,
      hidden: snapshot.mode === 'pinned' ? snapshot.hidden : false,
    });
    if (!sessionContext.profile) {
      if (activeController === controller) activeController = null;
      patchTranslation(translation.id, {
        status: 'error',
        error: { kind: 'not-configured', detail: null, canOpenSettings: true },
      });
      return;
    }
    void consume(translation.id, controller, {
      profile: sessionContext.profile,
      targetLanguage: sessionContext.targetLanguage,
      contextMode: sessionContext.contextMode,
      title: input.title,
      selection: input.text,
      paragraph: input.spansPages ? null : input.paragraph,
      signal: controller.signal,
    });
  };

  const start = (input: TranslationInput): void => {
    begin(input, { keepGeometry: false });
  };

  const pin = (): void => {
    if (!snapshot.translation) return;
    // The first pin keeps the window where it is and remembers that geometry;
    // a later pin session reopens at it, clamped if the app window shrank since.
    const viewport = currentViewport();
    const rect = clampWindowRect(
      snapshot.pinnedRect ?? snapshot.rect ?? defaultPinnedWindowRect(viewport),
      viewport,
    );
    publish({ ...snapshot, mode: 'pinned', rect, pinnedRect: rect });
  };

  const unpin = (): void => {
    if (!snapshot.translation) return;
    publish({ ...snapshot, mode: 'transient' });
  };

  const setRect = (rect: WindowRect): void => {
    if (!snapshot.translation) return;
    publish({
      ...snapshot,
      rect,
      pinnedRect: snapshot.mode === 'pinned' ? rect : snapshot.pinnedRect,
    });
  };

  const clearSurface = (options: { forgetGeometry?: boolean } = {}): void => {
    activeController?.abort();
    activeController = null;
    publish({
      ...snapshot,
      translation: null,
      mode: 'transient',
      rect: null,
      pinnedRect: options.forgetGeometry ? null : snapshot.pinnedRect,
      hidden: false,
    });
  };

  /** A transient window belongs to one document; a pinned stage outlives it. */
  const documentChanged = (): void => {
    if (snapshot.translation && snapshot.mode !== 'pinned') clearSurface();
  };

  /**
   * Home and Settings dismiss a transient window and hide a pinned stage,
   * which comes back with its content when the reader is shown again.
   */
  const routeChanged = (route: TranslationRoute): void => {
    if (route === 'reader') {
      if (snapshot.hidden) publish({ ...snapshot, hidden: false });
      return;
    }
    if (!snapshot.translation) {
      if (snapshot.hidden) publish({ ...snapshot, hidden: false });
      return;
    }
    if (snapshot.mode === 'pinned') {
      if (!snapshot.hidden) publish({ ...snapshot, hidden: true });
      return;
    }
    clearSurface();
  };

  const lastDocumentClosed = (): void => clearSurface({ forgetGeometry: true });

  const stop = (): void => {
    const current = snapshot.translation;
    if (!current) return;
    if (current.status !== 'requesting' && current.status !== 'streaming') return;
    activeController?.abort();
    activeController = null;
    patchTranslation(current.id, { status: 'stopped' });
  };

  const retry = (): void => {
    const current = snapshot.translation;
    if (!current) return;
    if (current.status !== 'stopped' && current.status !== 'error') return;
    begin(current.input, { keepGeometry: true });
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    retry,
    stop,
    dismiss: () => clearSurface(),
    pin,
    unpin,
    setRect,
    documentChanged,
    routeChanged,
    lastDocumentClosed,
  };
}