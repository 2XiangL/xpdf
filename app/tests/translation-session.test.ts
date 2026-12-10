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
  modelKind: 'general',
  customInstructions: 'Keep technical terms in English.',
  createdAt: 0,
  updatedAt: 0,
};

const VIEWPORT = { width: 900, height: 700 };

/** A session whose window geometry is resolved against a fixed app window. */
function openSession(
  ai: AiClient,
  options: {
    context?: Partial<TranslationSessionContext>;
    viewport?: { width: number; height: number };
  } = {},
) {
  return createTranslationSession({
    ai,
    getContext: () => context(options.context),
    getViewport: () => options.viewport ?? VIEWPORT,
  });
}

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
    const session = openSession(ai);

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
    const session = openSession(ai);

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
    const session = openSession(ai);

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
    const session = openSession(ai);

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
    const session = openSession(ai);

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
    const session = openSession(ai);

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


  it('stop aborts the request and keeps the partial translation with a stopped status', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);

    session.start(INPUT);
    streamAt(streams, 0).send('部分');
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.text === '部分',
      'the first delta',
    );

    session.stop();
    expect(streamAt(streams, 0).signal.aborted).toBe(true);
    const stopped = session.getSnapshot();
    expect(stopped.translation).toMatchObject({
      status: 'stopped',
      text: '部分',
      error: null,
      input: INPUT,
    });
    expect(stopped.rect).not.toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(session.getSnapshot().translation).toMatchObject({
      status: 'stopped',
      text: '部分',
    });
  });

  it('retries from stopped in the same window, replacing the partial text', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);

    session.start(INPUT);
    streamAt(streams, 0).send('部分');
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.text === '部分',
      'the first delta',
    );
    const rect = session.getSnapshot().rect;
    session.stop();

    session.retry();
    expect(streams).toHaveLength(2);
    expect(streamAt(streams, 1).signal.aborted).toBe(false);
    expect(session.getSnapshot()).toMatchObject({
      mode: 'transient',
      rect,
      translation: { status: 'requesting', text: '', error: null, input: INPUT },
    });

    streamAt(streams, 1).send('完整');
    streamAt(streams, 1).finish();
    const complete = await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'the retried translation to complete',
    );
    expect(complete.translation?.text).toBe('完整');
  });

  it('ignores Stop once a translation has completed', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);

    session.start(INPUT);
    streamAt(streams, 0).send('完整');
    streamAt(streams, 0).finish();
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'complete',
    );

    session.stop();
    expect(session.getSnapshot().translation).toMatchObject({
      status: 'complete',
      text: '完整',
    });
    expect(streamAt(streams, 0).signal.aborted).toBe(false);
  });

  it('pins while the translation is still streaming and keeps streaming into it', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);
    const RECT = { x: 460, y: 120, width: 380, height: 320 };

    session.start(INPUT);
    streamAt(streams, 0).send('流');
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'streaming',
      'streaming',
    );

    session.pin();
    session.setRect(RECT);
    expect(session.getSnapshot()).toMatchObject({
      mode: 'pinned',
      rect: RECT,
      pinnedRect: RECT,
      translation: { status: 'streaming', text: '流' },
    });

    streamAt(streams, 0).send('式');
    streamAt(streams, 0).finish();
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'complete',
      'complete',
    );
    expect(session.getSnapshot()).toMatchObject({
      mode: 'pinned',
      rect: RECT,
      translation: { status: 'complete', text: '流式' },
    });
  });

  it('dismiss closes the surface and aborts the request', () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);

    session.start(INPUT);
    session.dismiss();

    expect(streamAt(streams, 0).signal.aborted).toBe(true);
    expect(session.getSnapshot().translation).toBeNull();
  });


  it('pins and unpins the session mode without touching the content', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);
    const RECT = { x: 24, y: 80, width: 360, height: 300 };

    session.start(INPUT);
    expect(session.getSnapshot().mode).toBe('transient');
    const transientRect = session.getSnapshot().rect;
    expect(transientRect).not.toBeNull();

    session.pin();
    expect(session.getSnapshot().mode).toBe('pinned');
    expect(session.getSnapshot().rect).toEqual(transientRect);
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
    const session = openSession(ai);
    const RECT = { x: 40, y: 60, width: 420, height: 280 };

    session.start(INPUT);
    session.pin();
    session.setRect(RECT);
    session.dismiss();

    expect(session.getSnapshot().mode).toBe('transient');
    expect(session.getSnapshot().rect).toBeNull();
    expect(session.getSnapshot().pinnedRect).toEqual(RECT);
  });

  it('reopens a later pin session at the remembered pinned geometry', () => {
    const { ai } = scriptedAiClient();
    const session = openSession(ai);
    const REMEMBERED = { x: 120, y: 90, width: 420, height: 280 };

    session.start(INPUT);
    session.pin();
    session.setRect(REMEMBERED);
    session.dismiss();
    expect(session.getSnapshot().pinnedRect).toEqual(REMEMBERED);

    // A new translation opens transient at its action; pinning ends the later
    // pin session at the geometry the reader last gave the pinned stage.
    session.start({ ...INPUT, text: 'A later selection' });
    expect(session.getSnapshot().mode).toBe('transient');
    session.pin();
    expect(session.getSnapshot()).toMatchObject({
      mode: 'pinned',
      rect: REMEMBERED,
      pinnedRect: REMEMBERED,
    });
  });

  it('re-clamps remembered pinned geometry when the app window shrinks', () => {
    const { ai } = scriptedAiClient();
    const viewport = { width: 1200, height: 800 };
    const session = openSession(ai, { viewport });
    const REMEMBERED = { x: 760, y: 500, width: 360, height: 220 };

    session.start(INPUT);
    session.pin();
    session.setRect(REMEMBERED);
    session.unpin();

    // The app window shrinks while the stage is unpinned, so the remembered
    // geometry is now off-screen. A later pin must reopen the stage on-screen.
    viewport.width = 480;
    viewport.height = 420;
    session.pin();

    expect(session.getSnapshot()).toMatchObject({
      mode: 'pinned',
      rect: { x: 112, y: 192, width: 360, height: 220 },
      pinnedRect: { x: 112, y: 192, width: 360, height: 220 },
    });
  });

  it('opens a new translation into the pinned stage on-screen after the app window shrinks', () => {
    const { ai } = scriptedAiClient();
    const viewport = { width: 1200, height: 800 };
    const session = openSession(ai, { viewport });
    const REMEMBERED = { x: 760, y: 500, width: 360, height: 220 };

    session.start(INPUT);
    session.pin();
    session.setRect(REMEMBERED);

    // The app window shrinks before the stage reports a re-clamp; a translation
    // that starts while pinned must still open inside the app window.
    viewport.width = 480;
    viewport.height = 420;
    session.start({ ...INPUT, text: 'A later selection' });

    expect(session.getSnapshot()).toMatchObject({
      mode: 'pinned',
      rect: { x: 112, y: 192, width: 360, height: 220 },
      pinnedRect: { x: 112, y: 192, width: 360, height: 220 },
    });
  });

  it('keeps the transient window size when a new translation replaces the content', () => {
    const { ai } = scriptedAiClient();
    const session = openSession(ai);
    const RESIZED = { x: 8, y: 146, width: 520, height: 300 };

    session.start(INPUT);
    // The window reports the geometry of a resize as an explicit rect.
    session.setRect(RESIZED);
    session.start({
      ...INPUT,
      text: 'The next passage',
      anchor: { left: 600, top: 500, width: 100, height: 16 },
    });

    const rect = session.getSnapshot().rect;
    expect(rect).toMatchObject({ width: 520, height: 300 });
    expect(rect?.y).toBeGreaterThanOrEqual(0);
    expect((rect?.y ?? 0) + (rect?.height ?? 0)).toBeLessThanOrEqual(VIEWPORT.height);
  });

  it('opens each new transient translation near the action that started it', () => {
    const { ai } = scriptedAiClient();
    const session = openSession(ai);

    session.start(INPUT);
    expect(session.getSnapshot().mode).toBe('transient');
    expect(session.getSnapshot().rect).toEqual({
      x: 8,
      y: 146,
      width: 360,
      height: 220,
    });

    session.pin();
    session.setRect({ x: 10, y: 10, width: 300, height: 200 });
    session.dismiss();

    session.start({
      ...INPUT,
      text: 'Another selection',
      anchor: { left: 600, top: 500, width: 100, height: 16 },
    });
    expect(session.getSnapshot().mode).toBe('transient');
    // No room below the action, so the window opens above it.
    expect(session.getSnapshot().rect).toEqual({
      x: 340,
      y: 272,
      width: 360,
      height: 220,
    });
  });

  it('flips a new window above the action and clamps it inside a small viewport', () => {
    const { ai } = scriptedAiClient();
    const session = openSession(ai, { viewport: { width: 640, height: 480 } });

    session.start({
      ...INPUT,
      anchor: { left: 560, top: 440, width: 60, height: 16 },
    });
    expect(session.getSnapshot().rect).toEqual({
      x: 260,
      y: 440 - 8 - 220,
      width: 360,
      height: 220,
    });

    session.start({
      ...INPUT,
      text: 'Another',
      anchor: { left: -40, top: -80, width: 30, height: 10 },
    });
    const rect = session.getSnapshot().rect;
    expect(rect?.x).toBe(8);
    expect(rect?.y).toBe(8);
  });

  it('streams a later translation into the pinned stage at the same geometry', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);
    const PINNED_RECT = { x: 480, y: 120, width: 380, height: 320 };

    session.start(INPUT);
    session.pin();
    session.setRect(PINNED_RECT);

    session.start({
      ...INPUT,
      text: 'A later selection',
      anchor: { left: 620, top: 300, width: 90, height: 16 },
    });

    expect(streamAt(streams, 0).signal.aborted).toBe(true);
    expect(streamAt(streams, 1).signal.aborted).toBe(false);
    const snapshot = session.getSnapshot();
    expect(snapshot.mode).toBe('pinned');
    expect(snapshot.rect).toEqual(PINNED_RECT);
    expect(snapshot.pinnedRect).toEqual(PINNED_RECT);
    expect(snapshot.translation).toMatchObject({
      status: 'requesting',
      text: '',
      input: { text: 'A later selection' },
    });

    streamAt(streams, 1).send('后续');
    streamAt(streams, 1).finish();
    await waitFor(
      session,
      (state) => state.translation?.status === 'complete',
      'the inherited translation to complete',
    );
    expect(session.getSnapshot().rect).toEqual(PINNED_RECT);
  });

  it('retries a failed pinned translation at the pinned geometry and mode', async () => {
    const { ai, streams } = scriptedAiClient();
    const session = openSession(ai);
    const PINNED_RECT = { x: 420, y: 100, width: 400, height: 300 };

    session.start(INPUT);
    session.pin();
    session.setRect(PINNED_RECT);
    streamAt(streams, 0).send('部分');
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.text === '部分',
      'the first delta',
    );
    streamAt(streams, 0).fail(new ProviderHttpError(500, '{}'));
    await waitFor(
      session,
      (snapshot) => snapshot.translation?.status === 'error',
      'the error status',
    );

    session.retry();
    expect(streams).toHaveLength(2);
    expect(session.getSnapshot()).toMatchObject({
      mode: 'pinned',
      rect: PINNED_RECT,
      pinnedRect: PINNED_RECT,
      translation: { status: 'requesting', text: '', input: INPUT },
    });
  });

  it('pins and unpins without moving the window and remembers the pinned geometry', () => {
    const { ai } = scriptedAiClient();
    const session = openSession(ai);
    const RECT = { x: 120, y: 90, width: 420, height: 280 };
    const transientRect = { x: 8, y: 146, width: 360, height: 220 };

    session.start(INPUT);
    expect(session.getSnapshot().rect).toEqual(transientRect);
    expect(session.getSnapshot().pinnedRect).toBeNull();

    session.pin();
    expect(session.getSnapshot().mode).toBe('pinned');
    expect(session.getSnapshot().rect).toEqual(transientRect);
    expect(session.getSnapshot().pinnedRect).toEqual(transientRect);

    session.setRect(RECT);
    expect(session.getSnapshot().rect).toEqual(RECT);
    expect(session.getSnapshot().pinnedRect).toEqual(RECT);

    session.unpin();
    expect(session.getSnapshot().mode).toBe('transient');
    expect(session.getSnapshot().rect).toEqual(RECT);
    expect(session.getSnapshot().pinnedRect).toEqual(RECT);

    // A new translation opens at its action but keeps the explicit size the
    // reader gave the window; the pinned geometry is remembered for later.
    session.start({ ...INPUT, text: 'Another selection' });
    expect(session.getSnapshot().rect).toEqual({
      x: transientRect.x,
      y: transientRect.y,
      width: RECT.width,
      height: RECT.height,
    });
    expect(session.getSnapshot().pinnedRect).toEqual(RECT);
  });

  describe('window lifecycle', () => {
    it('dismisses a transient window on a document switch but keeps a pinned stage', () => {
      const transient = scriptedAiClient();
      const transientSession = openSession(transient.ai);
      transientSession.start(INPUT);
      transientSession.documentChanged();
      expect(transientSession.getSnapshot()).toMatchObject({
        translation: null,
        mode: 'transient',
        rect: null,
      });
      expect(streamAt(transient.streams, 0).signal.aborted).toBe(true);

      const pinned = scriptedAiClient();
      const pinnedSession = openSession(pinned.ai);
      const RECT = { x: 480, y: 120, width: 380, height: 320 };
      pinnedSession.start(INPUT);
      pinnedSession.pin();
      pinnedSession.setRect(RECT);
      pinnedSession.documentChanged();
      expect(pinnedSession.getSnapshot()).toMatchObject({
        mode: 'pinned',
        rect: RECT,
        hidden: false,
        translation: { status: 'requesting', text: '' },
      });
      expect(streamAt(pinned.streams, 0).signal.aborted).toBe(false);
    });

    it('hides a pinned stage when leaving the reader and restores it on return', () => {
      const { ai } = scriptedAiClient();
      const session = openSession(ai);
      const RECT = { x: 480, y: 120, width: 380, height: 320 };
      session.start(INPUT);
      session.pin();
      session.setRect(RECT);

      session.routeChanged('settings');
      expect(session.getSnapshot()).toMatchObject({
        hidden: true,
        mode: 'pinned',
        rect: RECT,
        translation: { input: INPUT },
      });

      session.routeChanged('home');
      expect(session.getSnapshot().hidden).toBe(true);

      session.routeChanged('reader');
      expect(session.getSnapshot()).toMatchObject({
        hidden: false,
        mode: 'pinned',
        rect: RECT,
        translation: { input: INPUT },
      });
    });

    it('dismisses a transient window when leaving the reader', () => {
      const { ai, streams } = scriptedAiClient();
      const session = openSession(ai);
      session.start(INPUT);

      session.routeChanged('home');
      expect(session.getSnapshot()).toMatchObject({
        translation: null,
        mode: 'transient',
        rect: null,
        hidden: false,
      });
      expect(streamAt(streams, 0).signal.aborted).toBe(true);
    });

    it('discards the translation and ends pin mode when the last document closes', () => {
      const { ai } = scriptedAiClient();
      const session = openSession(ai);
      const RECT = { x: 480, y: 120, width: 380, height: 320 };
      session.start(INPUT);
      session.pin();
      session.setRect(RECT);

      session.lastDocumentClosed();
      expect(session.getSnapshot()).toMatchObject({
        translation: null,
        mode: 'transient',
        rect: null,
        pinnedRect: null,
        hidden: false,
      });
    });

    it('ends pin mode when a pinned window is dismissed', () => {
      const { ai } = scriptedAiClient();
      const session = openSession(ai);
      const RECT = { x: 480, y: 120, width: 380, height: 320 };
      session.start(INPUT);
      session.pin();
      session.setRect(RECT);

      session.dismiss();
      expect(session.getSnapshot()).toMatchObject({
        translation: null,
        mode: 'transient',
        rect: null,
        pinnedRect: RECT,
      });

      session.start(INPUT);
      expect(session.getSnapshot()).toMatchObject({
        mode: 'transient',
        rect: { x: 8, y: 146, width: 360, height: 220 },
      });
    });
  });

  it('accepts every intent safely while no translation exists', () => {
    const { ai } = scriptedAiClient();
    const session = openSession(ai);

    expect(() => {
      session.stop();
      session.dismiss();
      session.retry();
      session.pin();
      session.unpin();
      session.setRect({ x: 0, y: 0, width: 320, height: 240 });
      session.documentChanged();
      session.routeChanged('settings');
      session.routeChanged('reader');
      session.lastDocumentClosed();
    }).not.toThrow();

    expect(session.getSnapshot()).toMatchObject({
      translation: null,
      mode: 'transient',
      rect: null,
      pinnedRect: null,
      hidden: false,
    });
  });

});
