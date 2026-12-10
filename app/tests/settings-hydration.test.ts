// @vitest-environment jsdom
// Seam: settings hydration. Older profiles were stored without a model kind;
// hydrating them classifies the kind from the model id, while any stored choice
// (including a user override) wins.
import { describe, expect, it } from 'vitest';
import type { AiProfile } from '@/platform/types';
import { useSettingsStore } from '@/settings/store';

const legacyProfile = {
  id: 'profile-1',
  name: '硅基流动',
  presetId: 'custom-openai',
  protocol: 'openai-chat',
  baseUrl: 'https://api.siliconflow.cn/v1',
  model: 'tencent/Hunyuan-MT-7B',
  customInstructions: '',
  createdAt: 0,
  updatedAt: 0,
} as AiProfile;

describe('settings hydration', () => {
  it('classifies a profile saved before the model kind existed', () => {
    useSettingsStore.getState().hydrate({ profiles: [legacyProfile] });
    expect(useSettingsStore.getState().profiles[0]?.modelKind).toBe(
      'translation',
    );
  });

  it('keeps an explicit stored kind so a manual override survives', () => {
    useSettingsStore.getState().hydrate({
      profiles: [{ ...legacyProfile, modelKind: 'general' }],
    });
    expect(useSettingsStore.getState().profiles[0]?.modelKind).toBe('general');
  });
});
