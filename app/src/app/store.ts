import { create } from 'zustand';

export type Route = 'home' | 'reader' | 'settings';
export type SettingsTab = 'general' | 'ai' | 'about';
export type ToastKind = 'info' | 'error';

export interface Toast {
  id: string;
  message: string;
  kind: ToastKind;
}

interface AppState {
  route: Route;
  settingsTab: SettingsTab;
  toasts: Toast[];
  navigate: (route: Route) => void;
  openSettings: (tab?: SettingsTab) => void;
  toast: (message: string, kind?: ToastKind) => void;
  dismissToast: (id: string) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  route: 'home',
  settingsTab: 'general',
  toasts: [],

  navigate: (route) => set({ route }),

  openSettings: (tab = 'general') => set({ route: 'settings', settingsTab: tab }),

  toast: (message, kind = 'info') => {
    const id = crypto.randomUUID();
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, kind }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, kind === 'error' ? 4200 : 2800);
  },

  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
