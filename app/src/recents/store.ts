import { create } from 'zustand';
import { platform } from '@/platform';
import type { OpenedDocument, RecentDocument } from '@/platform/types';

const STORAGE_KEY = 'recents';
const STORAGE_VERSION = 1;
const MAX_RECENTS = 20;

export interface RecentsState {
  items: RecentDocument[];
  hydrated: boolean;
  hydrate: (items?: RecentDocument[]) => void;
  remember: (document: OpenedDocument) => void;
  updateLastPage: (docId: string, page: number) => void;
  setThumbnail: (docId: string, thumbnail: string) => void;
  remove: (docId: string) => void;
}

let persistTimer: ReturnType<typeof setTimeout> | undefined;

function schedulePersist(get: () => RecentsState): void {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void platform.storage.set(STORAGE_KEY, {
      version: STORAGE_VERSION,
      data: get().items,
    });
  }, 200);
}

function sanitize(items: RecentDocument[] | undefined): RecentDocument[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter(
      (item): item is RecentDocument =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.docId === 'string' &&
        typeof item.title === 'string' &&
        typeof item.lastPage === 'number' &&
        typeof item.openedAt === 'number' &&
        (item.source?.kind === 'sample' || item.source?.kind === 'file'),
    )
    .sort((a, b) => b.openedAt - a.openedAt)
    .slice(0, MAX_RECENTS);
}

export const useRecentsStore = create<RecentsState>((set, get) => ({
  items: [],
  hydrated: false,

  hydrate: (items) => {
    set({ items: sanitize(items), hydrated: true });
  },

  remember: (document) => {
    const now = Date.now();
    set((state) => {
      const existing = state.items.find((item) => item.docId === document.docId);
      const entry: RecentDocument = {
        docId: document.docId,
        title: document.title,
        lastPage: existing?.lastPage ?? 1,
        openedAt: now,
        source: document.source,
        ...(existing?.thumbnail ? { thumbnail: existing.thumbnail } : {}),
      };
      const items = [
        entry,
        ...state.items.filter((item) => item.docId !== document.docId),
      ].slice(0, MAX_RECENTS);
      return { items };
    });
    schedulePersist(get);
  },

  setThumbnail: (docId, thumbnail) => {
    const state = get();
    const existing = state.items.find((item) => item.docId === docId);
    if (!existing || existing.thumbnail === thumbnail) return;
    set({
      items: state.items.map((item) =>
        item.docId === docId ? { ...item, thumbnail } : item,
      ),
    });
    schedulePersist(get);
  },

  updateLastPage: (docId, page) => {
    const state = get();
    const existing = state.items.find((item) => item.docId === docId);
    if (!existing || existing.lastPage === page) return;
    set({
      items: state.items.map((item) =>
        item.docId === docId ? { ...item, lastPage: page } : item,
      ),
    });
    schedulePersist(get);
  },

  remove: (docId) => {
    set((state) => ({
      items: state.items.filter((item) => item.docId !== docId),
    }));
    schedulePersist(get);
  },
}));

export async function loadRecents(): Promise<void> {
  let items: RecentDocument[] | undefined;
  try {
    const stored = await platform.storage.get<RecentDocument[]>(STORAGE_KEY);
    if (stored && stored.version === STORAGE_VERSION) {
      items = stored.data;
    }
  } catch {
    items = undefined;
  }
  useRecentsStore.getState().hydrate(items);
}
