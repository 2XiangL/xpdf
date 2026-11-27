import { create } from 'zustand';
import type { DemoControls, DemoState } from '@/platform/types';

interface DemoStore {
  state: DemoState;
  setState: (state: DemoState) => void;
}

export const useDemoStore = create<DemoStore>((set) => ({
  state: 'normal',
  setState: (state) => set({ state }),
}));

export const demoControls: DemoControls = {
  available: true,
  getState: () => useDemoStore.getState().state,
  setState: (state) => useDemoStore.getState().setState(state),
};
