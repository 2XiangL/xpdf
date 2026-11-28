import { describe, expect, it } from 'vitest';
import type { AiClient, AiProfile, AiStreamRequest } from '@/platform/types';
import { ProviderHttpError } from '@/providers/errors';
import {
  createTranslationSession,
  type TranslationInput,
  type TranslationSession,
  type TranslationSessionContext,
  type TranslationSessionSnapshot,
} from '@/translation/session';

const profile: AiProfile = {
  id: 'profile-1',
  name: 'DeepSeek',
  presetId: 'deepseek',
  protocol: 'openai-chat',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  customInstructions: 'Keep technical terms in English.',
  createdAt: 0,
  updatedAt: 0,
};

const INPUT: TranslationInput = {
  text: 'The quick brown fox',
  paragraph: 'A paragraph about a quick brown fox and other animals.',
  pageIndex: 2,
  spansPages: false,
  title: 'Reading with AI',
  anchor: { left: 40, top: 120, width: 220, height: 18 },
};

function context(
  overrides: Partial<TranslationSessionContext> = {},
): TranslationSessionContext {
  return {
    profile,
    targetLanguage: 'zh-CN',
    contextMode: 'paragraph',
    ...overrides,
  };
}

type ScriptedEvent =
  | { type: 'delta'; value: string }
  | { type: 'error'; error: unknown }
  | { type: 'done' };

interface ScriptedStream {
  signal: AbortSignal;
  send(delta: string): void;
  finish(): void;
  fail(error: unknown): void;
}

/** Fake AI transport: each call gets a stream the test drives by hand. */
function scriptedAiClient(): { ai: AiClient; streams: ScriptedStream[] } {
  const streams: ScriptedStream[] = [];
  const ai: AiClient = {
    streamText(request: AiStreamRequest) {
      const queue: ScriptedEvent[] = [];
      let notify: (() => void) | null = null;
      const wake = () => {
        const pending = notify;
        notify = null;
        pending?.();
      };
      const onAbort = () => {
        queue.push({ type: 'done' });
        wake();
      };
      request.signal.addEventListener('abort', onAbort, { once: true });
      streams.push({
        signal: request.signal,
        send: (delta) => {
          queue.push({ type: 'delta', value: delta });
          wake();
        },
        finish: () => {
          queue.push({ type: 'done' });
          wake();
        },
        fail: (error) => {
          queue.push({ type: 'error', error });
          wake();
        },
      });

      async function* iterate(): AsyncGenerator<string, void, undefined> {
        try {
          for (;;) {
            if (queue.length === 0) {
              await new Promise<void>((resolve) => {
                notify = resolve;
              });
            }
            const event = queue.shift();
            if (!event) continue;
            if (event.type === 'delta') yield event.value;
            else if (event.type === 'error') throw event.error;
            else return;
          }
        } finally {
          request.signal.removeEventListener('abort', onAbort);
        }
      }
      return iterate();
    },
    async listModels() {
      return [profile.model];
    },
    async testConnection() {
      return { latencyMs: 1, model: profile.model };
    },
  };
  return { ai, streams };
}

function waitFor(
  session: TranslationSession,
  predicate: (snapshot: TranslationSessionSnapshot) => boolean,
  description: string,
): Promise<TranslationSessionSnapshot> {
  const current = session.getSnapshot();
  if (predicate(current)) return Promise.resolve(current);
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      unsubscribe();
      reject(new Error(`timed out waiting for ${description}`));
    }, 2000);
    const unsubscribe = session.subscribe((snapshot) => {
      if (settled || !predicate(snapshot)) return;
      settled = true;
      clearTimeout(timeout);
      unsubscribe();
      resolve(snapshot);
    });
  });
}

function streamAt(streams: ScriptedStream[], index: number): ScriptedStream {
  const stream = streams[index];
  if (!stream) throw new Error(`no scripted stream at index ${index}`);
  return stream;
}

describe('translation session', () => {
  it('streams a new translation from requesting to streaming to complete', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    expect(session.getSnapshot().translation).toBeNull();

    session.start(INPUT);
    expect(streams).toHaveLength(1);
    expect(session.getSnapshot().translation).toMatchObject({
      status: 'requesting',
      text: '',
      error: null,
      input: INPUT,
      targetLanguage: 'zh-CN',
      profileName: 'DeepSeek',
      model: 'deepseek-chat',
    });

    streamAt(streams, 0).send('你');
    const streaming = await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'streaming',
      'streaming',
    );
    expect(streaming.translation?.text).toBe('你');

    streamAt(streams, 0).send('好');
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.text === '你好',
      'the second delta',
    );

    streamAt(streams, 0).finish();
    const complete = await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'complete',
    );
    expect(complete.translation?.text).toBe('你好');
    expect(complete.translation?.error).toBeNull();
  });

  it('supersedes the previous request, aborting it', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start(INPUT);
    session.start({ ...INPUT, text: 'A second selection' });

    expect(streams).toHaveLength(2);
    expect(streamAt(streams, 0).signal.aborted).toBe(true);
    expect(streamAt(streams, 1).signal.aborted).toBe(false);

    streamAt(streams, 1).send('第二段');
    streamAt(streams, 1).finish();
    const complete = await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'the superseding translation to complete',
    );
    expect(complete.translation?.text).toBe('第二段');
    expect(complete.translation?.input.text).toBe('A second selection');
  });

  it('ignores output that arrives from a superseded request', async () => {
    let releaseFirst = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const ai: AiClient = {
      async *streamText(request: AiStreamRequest) {
        const isFirst = (request.messages[1]?.content ?? '').includes(
          'First selection',
        );
        if (isFirst) {
          await firstGate;
          yield 'late first';
          return;
        }
        yield 'second';
      },
      async listModels() {
        return [];
      },
      async testConnection() {
        return { latencyMs: 0, model: profile.model };
      },
    };
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start({ ...INPUT, text: 'First selection' });
    session.start({ ...INPUT, text: 'Second selection' });
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'the superseding translation to complete',
    );

    releaseFirst();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const after = session.getSnapshot();
    expect(after.translation?.text).toBe('second');
    expect(after.translation?.status).toBe('complete');
  });


  it('keeps partial text and classifies a mid-stream failure', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start(INPUT);
    streamAt(streams, 0).send('部分');
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.text === '部分',
      'the first delta',
    );
    streamAt(streams, 0).fail(new ProviderHttpError(429, '{}'));

    const failed = await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'error',
      'the error status',
    );
    expect(failed.translation?.text).toBe('部分');
    expect(failed.translation?.error).toMatchObject({
      kind: 'rate-limit',
      canOpenSettings: false,
    });
  });

  it('marks authentication failures as fixable in settings', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start(INPUT);
    streamAt(streams, 0).fail(new ProviderHttpError(401, '{}'));
    const failed = await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'error',
      'the error status',
    );
    expect(failed.translation?.text).toBe('');
    expect(failed.translation?.error).toMatchObject({
      kind: 'auth',
      canOpenSettings: true,
    });
  });

  it('reports an unconfigured provider without calling it', () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({
      ai,
      getContext: () => context({ profile: null }),
    });

    session.start(INPUT);
    expect(streams).toHaveLength(0);
    expect(session.getSnapshot().translation).toMatchObject({
      status: 'error',
      text: '',
      error: { kind: 'not-configured', detail: null, canOpenSettings: true },
    });
  });

  it('retries the same input after a failure', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start(INPUT);
    streamAt(streams, 0).fail(new ProviderHttpError(500, '{}'));
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'error',
      'the error status',
    );

    session.retry();
    expect(streams).toHaveLength(2);
    expect(streamAt(streams, 1).signal.aborted).toBe(false);
    expect(session.getSnapshot().translation).toMatchObject({
      status: 'requesting',
      text: '',
      error: null,
      input: INPUT,
    });

    streamAt(streams, 1).send('译文');
    streamAt(streams, 1).finish();
    const complete = await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'the retried translation to complete',
    );
    expect(complete.translation?.text).toBe('译文');
    expect(complete.translation?.error).toBeNull();
    expect(complete.translation?.input).toEqual(INPUT);
  });


  it('stop aborts the request and closes the surface', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start(INPUT);
    streamAt(streams, 0).send('部分');
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.text === '部分',
      'the first delta',
    );

    session.stop();
    expect(streamAt(streams, 0).signal.aborted).toBe(true);
    expect(session.getSnapshot().translation).toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(session.getSnapshot().translation).toBeNull();
  });

  it('dismiss closes the surface and aborts the request', () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start(INPUT);
    session.dismiss();

    expect(streamAt(streams, 0).signal.aborted).toBe(true);
    expect(session.getSnapshot().translation).toBeNull();
  });


  it('pins and unpins the session mode without touching the content', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });
    const RECT = { x: 24, y: 80, width: 360, height: 300 };

    session.start(INPUT);
    expect(session.getSnapshot().mode).toBe('transient');
    expect(session.getSnapshot().rect).toBeNull();

    session.pin();
    expect(session.getSnapshot().mode).toBe('pinned');
    session.setRect(RECT);
    expect(session.getSnapshot().rect).toEqual(RECT);
    expect(session.getSnapshot().pinnedRect).toEqual(RECT);
    expect(session.getSnapshot().translation?.status).toBe('requesting');

    session.unpin();
    expect(session.getSnapshot().mode).toBe('transient');
    expect(session.getSnapshot().rect).toEqual(RECT);
    expect(session.getSnapshot().translation?.input).toEqual(INPUT);

    streamAt(streams, 0).send('译');
    streamAt(streams, 0).finish();
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'complete',
    );
    expect(session.getSnapshot().translation?.input).toEqual(INPUT);
  });

  it('remembers the pinned geometry for the session', () => {
    const { ai } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });
    const RECT = { x: 40, y: 60, width: 420, height: 280 };

    session.start(INPUT);
    session.pin();
    session.setRect(RECT);
    session.dismiss();

    expect(session.getSnapshot().mode).toBe('transient');
    expect(session.getSnapshot().rect).toBeNull();
    expect(session.getSnapshot().pinnedRect).toEqual(RECT);
  });

  it('starts each translation transient with no window rect', () => {
    const { ai } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    session.start(INPUT);
    session.pin();
    session.setRect({ x: 10, y: 10, width: 300, height: 200 });
    session.start({ ...INPUT, text: 'Another selection' });

    expect(session.getSnapshot().mode).toBe('transient');
    expect(session.getSnapshot().rect).toBeNull();
  });

  it('accepts every intent safely while no translation exists', () => {
    const { ai } = scriptedAiClient();
    const session = createTranslationSession({ ai, getContext: () => context() });

    expect(() => {
      session.stop();
      session.dismiss();
      session.retry();
      session.pin();
      session.unpin();
      session.setRect({ x: 0, y: 0, width: 320, height: 240 });
    }).not.toThrow();

    expect(session.getSnapshot()).toMatchObject({
      translation: null,
      mode: 'transient',
      rect: null,
    });
  });

});
