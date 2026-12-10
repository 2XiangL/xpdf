import { create } from 'zustand';
import { platform } from '@/platform';
import type {
  AiProfile,
  ContextMode,
  TargetLanguage,
  UiLanguage,
} from '@/platform/types';
import { resolveModelKind } from '@/providers/modelKind';
import {
  DEFAULT_TRANSLATION_FONT_SIZE,
  normalizeTranslationFontSize,
} from '@/translation/fontSize';

export interface Preferences {
  uiLanguage: UiLanguage;
  targetLanguage: TargetLanguage;
  contextMode: ContextMode;
  /** The floating translation window's content size, in px. */
  translationFontSize: number;
  activeProfileId: string | null;
  profiles: AiProfile[];
}

export const DEFAULT_PREFERENCES: Preferences = {
  uiLanguage: 'zh-CN',
  targetLanguage: 'zh-CN',
  contextMode: 'paragraph',
  translationFontSize: DEFAULT_TRANSLATION_FONT_SIZE,
  activeProfileId: null,
  profiles: [],
};

const STORAGE_KEY = 'preferences';
const STORAGE_VERSION = 1;

/** The editable fields of a profile: everything except identity and timestamps. */
export type ProfileDraft = Omit<AiProfile, 'id' | 'createdAt' | 'updatedAt'>;

export interface SettingsState extends Preferences {
  hydrated: boolean;
  hydrate: (preferences?: Partial<Preferences>) => void;
  setUiLanguage: (language: UiLanguage) => void;
  setTargetLanguage: (language: TargetLanguage) => void;
  setContextMode: (mode: ContextMode) => void;
  setTranslationFontSize: (size: number) => void;
  addProfile: (profile: AiProfile) => void;
  updateProfile: (id: string, patch: Partial<ProfileDraft>) => void;
  removeProfile: (id: string) => void;
  setActiveProfile: (id: string | null) => void;
}

let persistTimer: ReturnType<typeof setTimeout> | undefined;

function schedulePersist(get: () => SettingsState): void {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const state = get();
    const preferences: Preferences = {
      uiLanguage: state.uiLanguage,
      targetLanguage: state.targetLanguage,
      contextMode: state.contextMode,
      translationFontSize: state.translationFontSize,
      activeProfileId: state.activeProfileId,
      profiles: state.profiles,
    };
    void platform.storage.set(STORAGE_KEY, {
      version: STORAGE_VERSION,
      data: preferences,
    });
  }, 120);
}

/**
 * Older profiles have no stored model kind. Deriving it from the model id on
 * hydrate upgrades them automatically (the reported Hunyuan-MT profile starts
 * sending only the selection instead of its paragraph); a stored choice always
 * wins so a manual override survives.
 *
 * Stored data is untrusted input. An entry that is not an object or has no
 * usable id is dropped; a model of the wrong type is repaired to the empty id.
 * Other fields pass through as before — `hydrate` runs unguarded during
 * startup, so it must not throw.
 */
function normalizeProfile(value: unknown): AiProfile | null {
  if (!value || typeof value !== 'object') return null;
  const profile = value as Partial<AiProfile>;
  if (typeof profile.id !== 'string' || profile.id.length === 0) return null;
  const model = typeof profile.model === 'string' ? profile.model : '';
  return {
    ...profile,
    model,
    modelKind: resolveModelKind(model, profile.modelKind),
  } as AiProfile;
}

function normalizePreferences(
  preferences: Partial<Preferences> | undefined,
): Preferences {
  const merged: Preferences = { ...DEFAULT_PREFERENCES, ...preferences };
  const profiles = Array.isArray(merged.profiles)
    ? merged.profiles
        .map(normalizeProfile)
        .filter((profile): profile is AiProfile => profile !== null)
    : [];
  const activeProfileId =
    merged.activeProfileId && profiles.some((p) => p.id === merged.activeProfileId)
      ? merged.activeProfileId
      : (profiles[0]?.id ?? null);
  return {
    uiLanguage: merged.uiLanguage === 'en' ? 'en' : 'zh-CN',
    targetLanguage: merged.targetLanguage === 'en' ? 'en' : 'zh-CN',
    contextMode: merged.contextMode === 'selection' ? 'selection' : 'paragraph',
    // Preferences from before the font-size feature have no value here; the
    // normalizer turns that (or anything corrupt) into the default size.
    translationFontSize: normalizeTranslationFontSize(merged.translationFontSize),
    activeProfileId,
    profiles,
  };
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  hydrated: false,

  hydrate: (preferences) => {
    set({ ...normalizePreferences(preferences), hydrated: true });
  },

  setUiLanguage: (language) => {
    set({ uiLanguage: language });
    schedulePersist(get);
  },

  setTargetLanguage: (language) => {
    set({ targetLanguage: language });
    schedulePersist(get);
  },

  setContextMode: (mode) => {
    set({ contextMode: mode });
    schedulePersist(get);
  },

  setTranslationFontSize: (size) => {
    set({ translationFontSize: normalizeTranslationFontSize(size) });
    schedulePersist(get);
  },

  addProfile: (profile) => {
    set((state) => ({
      profiles: [...state.profiles, profile],
      activeProfileId: state.activeProfileId ?? profile.id,
    }));
    schedulePersist(get);
  },

  updateProfile: (id, patch) => {
    set((state) => ({
      profiles: state.profiles.map((profile) =>
        profile.id === id
          ? { ...profile, ...patch, updatedAt: Date.now() }
          : profile,
      ),
    }));
    schedulePersist(get);
  },

  removeProfile: (id) => {
    set((state) => {
      const profiles = state.profiles.filter((profile) => profile.id !== id);
      const activeProfileId =
        state.activeProfileId === id
          ? (profiles[0]?.id ?? null)
          : state.activeProfileId;
      return { profiles, activeProfileId };
    });
    schedulePersist(get);
  },

  setActiveProfile: (id) => {
    set({ activeProfileId: id });
    schedulePersist(get);
  },
}));

export function selectActiveProfile(state: SettingsState): AiProfile | null {
  if (!state.activeProfileId) return null;
  return state.profiles.find((profile) => profile.id === state.activeProfileId) ?? null;
}

export function createProfile(input: ProfileDraft): AiProfile {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    name: input.name,
    presetId: input.presetId,
    protocol: input.protocol,
    baseUrl: input.baseUrl,
    model: input.model,
    modelKind: input.modelKind,
    customInstructions: input.customInstructions,
    createdAt: now,
    updatedAt: now,
  };
}

export async function loadPreferences(): Promise<void> {
  let preferences: Partial<Preferences> | undefined;
  try {
    const stored = await platform.storage.get<Partial<Preferences>>(STORAGE_KEY);
    if (stored && stored.version === STORAGE_VERSION) {
      preferences = stored.data;
    }
  } catch {
    preferences = undefined;
  }
  useSettingsStore.getState().hydrate(preferences);
}
