// @vitest-environment jsdom
//
// Seam: settings hydration (spec 0001's Testing Decisions). The persisted
// preferences come back from the platform's versioned storage into the settings
// store: profiles saved before the model kind existed are classified from their
// model id, a stored choice wins, and malformed entries do not abort startup.
// The browser platform's localStorage stands in for the desktop settings file;
// what only a real desktop run can prove is the app restarting against the real
// settings file, which is review evidence rather than a jsdom test.
import { beforeEach, describe, expect, it } from 'vitest';
import { platform } from '@/platform';
import { DEFAULT_PREFERENCES, loadPreferences, useSettingsStore } from '@/settings/store';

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
};

async function storePreferences(data: unknown): Promise<void> {
  await platform.storage.set('preferences', { version: 1, data });
}

describe('settings hydration', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSettingsStore.setState({ ...DEFAULT_PREFERENCES, hydrated: false });
  });

  it('classifies a profile saved before the model kind existed', async () => {
    await storePreferences({ profiles: [legacyProfile] });
    await loadPreferences();
    expect(useSettingsStore.getState().hydrated).toBe(true);
    expect(useSettingsStore.getState().profiles[0]?.modelKind).toBe(
      'translation',
    );
  });

  it('keeps an explicit stored kind so a manual override survives a reload', async () => {
    await storePreferences({ profiles: [{ ...legacyProfile, modelKind: 'general' }] });
    await loadPreferences();
    expect(useSettingsStore.getState().profiles[0]?.modelKind).toBe('general');
  });

  it('drops malformed stored profiles instead of failing to start', async () => {
    await storePreferences({
      profiles: [
        null,
        'not-a-profile',
        { model: 42 },
        { ...legacyProfile, model: 42 },
      ],
    });
    await expect(loadPreferences()).resolves.toBeUndefined();
    const profiles = useSettingsStore.getState().profiles;
    expect(profiles.map((profile) => profile.id)).toEqual(['profile-1']);
    // A stored model of the wrong type cannot name a family, so it becomes the
    // empty id (the user re-enters it) and classifies as general-purpose.
    expect(profiles[0]?.model).toBe('');
    expect(profiles[0]?.modelKind).toBe('general');
  });
});
