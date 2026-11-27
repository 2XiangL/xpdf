// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { platform } from '@/platform';

describe('browser platform contract', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('round-trips versioned storage values', async () => {
    await platform.storage.set('preferences', { version: 1, data: { uiLanguage: 'en' } });
    const stored = await platform.storage.get<{ uiLanguage: string }>('preferences');
    expect(stored).toEqual({ version: 1, data: { uiLanguage: 'en' } });
    await platform.storage.remove('preferences');
    expect(await platform.storage.get('preferences')).toBeUndefined();
  });

  it('keeps secrets write-only and exposes only a masked hint', async () => {
    expect(await platform.secrets.hint('profile-1')).toBeNull();
    await platform.secrets.setKey('profile-1', 'sk-test-abcd1234');
    const hint = await platform.secrets.hint('profile-1');
    expect(hint).toBe('••••1234');
    expect(hint).not.toContain('sk-test');
    await platform.secrets.clear('profile-1');
    expect(await platform.secrets.hint('profile-1')).toBeNull();
  });

  it('exposes demo controls that affect the mock provider', () => {
    expect(platform.demo.available).toBe(true);
    platform.demo.setState('auth-error');
    expect(platform.demo.getState()).toBe('auth-error');
    platform.demo.setState('normal');
    expect(platform.demo.getState()).toBe('normal');
  });

  it('ships the sample document descriptors', () => {
    expect(platform.samples.map((sample) => sample.id)).toEqual([
      'sample-en',
      'sample-zh',
      'sample-long',
    ]);
    expect(platform.kind).toBe('browser');
  });
});
