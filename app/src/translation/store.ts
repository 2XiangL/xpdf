import { create } from 'zustand';
import { platform } from '@/platform';
import type {
  AiErrorKind,
  AiProfile,
  ContextMode,
  TargetLanguage,
} from '@/platform/types';
import { selectActiveProfile, useSettingsStore } from '@/settings/store';
import {
  isConfigError,
  normalizeTranslationError,
  translateSelection,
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

export type CardStatus = 'requesting' | 'streaming' | 'complete' | 'error';

export interface CardPanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TranslationCardModel {
  id: string;
  status: CardStatus;
  input: TranslationInput;
  text: string;
  errorKind: AiErrorKind | null;
  errorDetail: string | null;
  canOpenSettings: boolean;
  targetLanguage: TargetLanguage;
  profileName: string;
  model: string;
  pinned: boolean;
  panel: CardPanelRect | null;
}

interface TranslationState {
  card: TranslationCardModel | null;
  start: (input: TranslationInput) => void;
  stop: () => void;
  retry: () => void;
  dismiss: () => void;
  setPinned: (pinned: boolean) => void;
  setPanel: (panel: CardPanelRect) => void;
}

interface StreamContext {
  profile: AiProfile;
  targetLanguage: TargetLanguage;
  contextMode: ContextMode;
  title: string;
  selection: string;
  paragraph: string | null;
  signal: AbortSignal;
}

let activeController: AbortController | null = null;

function patchCard(
  cardId: string,
  patch: Partial<TranslationCardModel>,
): void {
  useTranslationStore.setState((state) => {
    if (!state.card || state.card.id !== cardId) return state;
    return { card: { ...state.card, ...patch } };
  });
}

async function consumeStream(
  cardId: string,
  controller: AbortController,
  context: StreamContext,
): Promise<void> {
  try {
    for await (const delta of translateSelection(context, platform.ai)) {
      if (controller.signal.aborted) return;
      useTranslationStore.setState((state) => {
        if (!state.card || state.card.id !== cardId) return state;
        return {
          card: {
            ...state.card,
            status: 'streaming',
            text: state.card.text + delta,
          },
        };
      });
    }
    if (controller.signal.aborted) return;
    patchCard(cardId, { status: 'complete' });
  } catch (error) {
    const aiError = normalizeTranslationError(error, controller.signal);
    if (aiError.kind === 'cancelled') return;
    patchCard(cardId, {
      status: 'error',
      errorKind: aiError.kind,
      errorDetail: aiError.detail ?? aiError.message,
      canOpenSettings: isConfigError(aiError.kind),
    });
  } finally {
    if (activeController === controller) {
      activeController = null;
    }
  }
}

export const useTranslationStore = create<TranslationState>((set, get) => ({
  card: null,

  start: (input) => {
    activeController?.abort();
    const settings = useSettingsStore.getState();
    const profile = selectActiveProfile(settings);
    const controller = new AbortController();
    activeController = controller;

    const card: TranslationCardModel = {
      id: crypto.randomUUID(),
      status: 'requesting',
      input,
      text: '',
      errorKind: null,
      errorDetail: null,
      canOpenSettings: false,
      targetLanguage: settings.targetLanguage,
      profileName: profile?.name ?? '',
      model: profile?.model ?? '',
      pinned: false,
      panel: null,
    };
    set({ card });

    if (!profile) {
      set({
        card: {
          ...card,
          status: 'error',
          errorKind: 'not-configured',
          canOpenSettings: true,
        },
      });
      return;
    }

    void consumeStream(card.id, controller, {
      profile,
      targetLanguage: settings.targetLanguage,
      contextMode: settings.contextMode,
      title: input.title,
      selection: input.text,
      paragraph: input.spansPages ? null : input.paragraph,
      signal: controller.signal,
    });
  },

  stop: () => {
    activeController?.abort();
    activeController = null;
    set((state) => {
      if (!state.card) return state;
      if (!state.card.text) return { card: null };
      return { card: { ...state.card, status: 'complete' } };
    });
  },

  retry: () => {
    const { card } = get();
    if (!card) return;
    get().start(card.input);
  },

  dismiss: () => {
    activeController?.abort();
    activeController = null;
    set({ card: null });
  },

  setPinned: (pinned) => {
    set((state) => (state.card ? { card: { ...state.card, pinned } } : state));
  },

  setPanel: (panel) => {
    set((state) => (state.card ? { card: { ...state.card, panel } } : state));
  },
}));
