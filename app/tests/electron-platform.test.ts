// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AiProfile,
  ElectronBridge,
  StreamEvent,
  StreamStartPayload,
} from '@/platform/types';
import { createElectronPlatform } from '@/platform/electron';
import { NetworkError } from '@/providers/errors';

const profile: AiProfile = {
  id: 'profile-demo',
  name: 'DeepSeek',
  presetId: 'deepseek',
  protocol: 'openai-chat',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  modelKind: 'general',
  customInstructions: '',
  createdAt: 0,
  updatedAt: 0,
};

interface FakeHost extends ElectronBridge {
  emit: (event: StreamEvent) => void;
  starts: StreamStartPayload[];
  cancelled: string[];
  storedKeys: Map<string, string>;
}

function createFakeHost(
  streamScript: (payload: StreamStartPayload, emit: (event: StreamEvent) => void) => void = () => undefined,
  options: { startGate?: Promise<void>; startReject?: Error } = {},
): FakeHost {
  const storage = new Map<string, unknown>();
  const storedKeys = new Map<string, string>();
  const listeners: Array<(event: StreamEvent) => void> = [];
  const starts: StreamStartPayload[] = [];
  const cancelled: string[] = [];
  const host: FakeHost = {
    openDocument: async () => null,
    reopenFile: async () => null,
    storageGet: async (key) => storage.get(key) as never,
    storageSet: async (key, value) => {
      storage.set(key, value);
    },
    storageRemove: async (key) => {
      storage.delete(key);
    },
    secretsSet: async (profileId, apiKey) => {
      storedKeys.set(profileId, apiKey);
    },
    secretsHint: async (profileId) => {
      const key = storedKeys.get(profileId);
      return key ? `••••${key.slice(-4)}` : null;
    },
    secretsClear: async (profileId) => {
      storedKeys.delete(profileId);
    },
    streamStart: async (payload) => {
      starts.push(payload);
      streamScript(payload, host.emit);
      if (options.startReject) throw options.startReject;
      if (options.startGate) await options.startGate;
    },
    streamCancel: async (requestId) => {
      cancelled.push(requestId);
    },
    onStreamEvent: (callback) => {
      listeners.push(callback);
    },
    listModels: async () => ({
      ok: true,
      status: 200,
      body: JSON.stringify({ data: [{ id: 'model-b' }, { id: 'model-a' }] }),
    }),
    testConnection: async () => ({ ok: true, latencyMs: 42 }),
    windowMinimize: () => undefined,
    windowToggleMaximize: () => undefined,
    windowClose: () => undefined,
    emit: (event) => {
      for (const listener of listeners) listener(event);
    },
    starts,
    cancelled,
    storedKeys,
  };
  return host;
}

const encoder = new TextEncoder();

describe('electron platform contract', () => {
  let host: FakeHost;

  beforeEach(() => {
    host = createFakeHost();
  });

  it('round-trips versioned storage through the bridge', async () => {
    const platform = createElectronPlatform(host);
    await platform.storage.set('preferences', { version: 1, data: { uiLanguage: 'en' } });
    expect(await platform.storage.get('preferences')).toEqual({
      version: 1,
      data: { uiLanguage: 'en' },
    });
    await platform.storage.remove('preferences');
    expect(await platform.storage.get('preferences')).toBeUndefined();
    expect(platform.kind).toBe('electron');
  });

  it('keeps secrets write-only and exposes only masked hints', async () => {
    const platform = createElectronPlatform(host);
    expect(await platform.secrets.hint(profile.id)).toBeNull();
    await platform.secrets.setKey(profile.id, 'sk-live-9876');
    expect(await platform.secrets.hint(profile.id)).toBe('••••9876');
    expect(host.storedKeys.get(profile.id)).toBe('sk-live-9876');
    await platform.secrets.clear(profile.id);
    expect(await platform.secrets.hint(profile.id)).toBeNull();
  });

  it('streams parsed deltas over the bridge', async () => {
    host = createFakeHost((payload, emit) => {
      setTimeout(() => {
        emit({
          requestId: payload.requestId,
          type: 'chunk',
          chunk: encoder.encode(
            'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
          ),
        });
        emit({
          requestId: payload.requestId,
          type: 'chunk',
          chunk: encoder.encode(
            'data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\n',
          ),
        });
        emit({ requestId: payload.requestId, type: 'done' });
      }, 0);
    });
    const platform = createElectronPlatform(host);
    const deltas: string[] = [];
    for await (const delta of platform.ai.streamText({
      profile,
      messages: [{ role: 'user', content: 'Hello' }],
      targetLanguage: 'zh-CN',
      signal: new AbortController().signal,
    })) {
      deltas.push(delta);
    }
    expect(deltas.join('')).toBe('你好');
    expect(host.starts[0]?.url).toBe(
      'https://api.deepseek.com/v1/chat/completions',
    );
    expect(host.starts[0]?.headers.Authorization).toContain('@@XPDF_API_KEY@@');
  });

  it('consumes deltas while stream start is still pending', async () => {
    let releaseStart = () => {};
    const startGate = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    host = createFakeHost(
      (payload, emit) => {
        setTimeout(() => {
          emit({
            requestId: payload.requestId,
            type: 'chunk',
            chunk: encoder.encode(
              'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
            ),
          });
          emit({ requestId: payload.requestId, type: 'done' });
        }, 0);
      },
      { startGate },
    );
    const platform = createElectronPlatform(host);
    const deltas: string[] = [];
    let finished = false;
    const drained = (async () => {
      for await (const delta of platform.ai.streamText({
        profile,
        messages: [{ role: 'user', content: 'Hello' }],
        targetLanguage: 'zh-CN',
        signal: new AbortController().signal,
      })) {
        deltas.push(delta);
      }
      finished = true;
    })();

    // The host has not acknowledged the start yet; deltas still flow because
    // the adapter consumes events instead of waiting for the start call.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deltas.join('')).toBe('你');
    expect(finished).toBe(true);

    releaseStart();
    await drained;
  });

  it('cancels the provider request when the stream is abandoned', async () => {
    host = createFakeHost((payload, emit) => {
      setTimeout(() => {
        emit({
          requestId: payload.requestId,
          type: 'chunk',
          chunk: encoder.encode(
            'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
          ),
        });
      }, 0);
    });
    const platform = createElectronPlatform(host);
    const controller = new AbortController();
    const deltas: string[] = [];

    for await (const delta of platform.ai.streamText({
      profile,
      messages: [{ role: 'user', content: 'Hello' }],
      targetLanguage: 'zh-CN',
      signal: controller.signal,
    })) {
      deltas.push(delta);
      controller.abort();
    }

    expect(deltas).toEqual(['你']);
    expect(host.cancelled).toEqual([host.starts[0]?.requestId]);
  });

  it('surfaces a failed stream start as a stream error', async () => {
    host = createFakeHost(() => undefined, {
      startReject: new NetworkError('host transport unavailable'),
    });
    const platform = createElectronPlatform(host);

    await expect(async () => {
      for await (const _ of platform.ai.streamText({
        profile,
        messages: [{ role: 'user', content: 'Hello' }],
        targetLanguage: 'zh-CN',
        signal: new AbortController().signal,
      })) {
        // drain
      }
    }).rejects.toThrow('host transport unavailable');
  });

  it('maps provider errors from the bridge', async () => {
    host = createFakeHost((payload, emit) => {
      setTimeout(() => {
        emit({ requestId: payload.requestId, type: 'error', status: 401, body: 'bad key' });
      }, 0);
    });
    const platform = createElectronPlatform(host);
    await expect(async () => {
      for await (const _ of platform.ai.streamText({
        profile,
        messages: [{ role: 'user', content: 'Hello' }],
        targetLanguage: 'zh-CN',
        signal: new AbortController().signal,
      })) {
        // drain
      }
    }).rejects.toMatchObject({ kind: 'auth' });
  });

  it('lists models and tests connections through the bridge', async () => {
    const platform = createElectronPlatform(host);
    expect(await platform.ai.listModels(profile)).toEqual(['model-a', 'model-b']);
    expect(await platform.ai.testConnection(profile)).toEqual({
      latencyMs: 42,
      model: profile.model,
    });
  });

  it('disables the mock demo controls in the desktop app', () => {
    const platform = createElectronPlatform(host);
    expect(platform.demo.available).toBe(false);
    expect(platform.demo.getState()).toBe('normal');
  });
});
