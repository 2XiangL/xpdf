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

export interface TranslationAnchor {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TranslationInput {
  text: string;
  paragraph: string | null;
  pageIndex: number;
  spansPages: boolean;
  title: string;
  anchor: TranslationAnchor | null;
}

export type TranslationStatus =
  | 'requesting'
  | 'streaming'
  | 'complete'
  | 'stopped'
  | 'error';

export type TranslationMode = 'transient' | 'pinned';

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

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

/** Everything the translation surface renders. Immutable; replaced on change. */
export interface TranslationSessionSnapshot {
  translation: TranslationContent | null;
  mode: TranslationMode;
  rect: WindowRect | null;
  pinnedRect: WindowRect | null;
}

export interface TranslationSessionContext {
  profile: AiProfile | null;
  targetLanguage: TargetLanguage;
  contextMode: ContextMode;
}

export interface TranslationSessionDeps {
  ai: AiClient;
  getContext: () => TranslationSessionContext;
  createId?: () => string;
}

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
}

const EMPTY_SNAPSHOT: TranslationSessionSnapshot = {
  translation: null,
  mode: 'transient',
  rect: null,
  pinnedRect: null,
};

export function createTranslationSession(
  deps: TranslationSessionDeps,
): TranslationSession {
  const { ai, getContext, createId = () => crypto.randomUUID() } = deps;
  let snapshot = EMPTY_SNAPSHOT;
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

  const start = (input: TranslationInput): void => {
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
    publish({ ...snapshot, translation, mode: 'transient', rect: null });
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

  const pin = (): void => {
    if (!snapshot.translation) return;
    publish({ ...snapshot, mode: 'pinned' });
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

  const clearSurface = (): void => {
    activeController?.abort();
    activeController = null;
    publish({ ...snapshot, translation: null, mode: 'transient', rect: null });
  };

  const retry = (): void => {
    const input = snapshot.translation?.input;
    if (!input) return;
    start(input);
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
    stop: clearSurface,
    dismiss: clearSurface,
    pin,
    unpin,
    setRect,
  };
}