import { create } from 'zustand';

export type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

export interface ReaderTab {
  id: string;
  docId: string;
  title: string;
  pageCount: number;
  currentPage: number;
  zoomMode: ZoomMode;
  zoom: number;
}

interface ReaderState {
  tabs: ReaderTab[];
  activeTabId: string | null;
  openTab: (input: {
    docId: string;
    title: string;
    pageCount: number;
    startPage?: number;
  }) => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  updateTab: (tabId: string, patch: Partial<Omit<ReaderTab, 'id'>>) => void;
}

export const useReaderStore = create<ReaderState>((set) => ({
  tabs: [],
  activeTabId: null,

  openTab: ({ docId, title, pageCount, startPage }) => {
    set((state) => {
      const existing = state.tabs.find((tab) => tab.docId === docId);
      if (existing) {
        return {
          activeTabId: existing.id,
          tabs: state.tabs.map((tab) =>
            tab.id === existing.id
              ? { ...tab, currentPage: startPage ?? tab.currentPage, title, pageCount }
              : tab,
          ),
        };
      }
      const tab: ReaderTab = {
        id: `tab:${docId}`,
        docId,
        title,
        pageCount,
        currentPage: startPage ?? 1,
        zoomMode: 'fit-width',
        zoom: 1,
      };
      return { tabs: [...state.tabs, tab], activeTabId: tab.id };
    });
  },

  closeTab: (tabId) => {
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.id === tabId);
      if (index < 0) return state;
      const tabs = state.tabs.filter((tab) => tab.id !== tabId);
      let activeTabId = state.activeTabId;
      if (state.activeTabId === tabId) {
        const next = tabs[Math.min(index, tabs.length - 1)];
        activeTabId = next?.id ?? null;
      }
      return { tabs, activeTabId };
    });
  },

  setActiveTab: (tabId) => set({ activeTabId: tabId }),

  updateTab: (tabId, patch) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, ...patch } : tab)),
    }));
  },
}));

export function selectActiveTab(state: ReaderState): ReaderTab | null {
  if (!state.activeTabId) return null;
  return state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
}
