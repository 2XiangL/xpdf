import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiClient, AiProfile, AiStreamRequest } from '@/platform/types';
import { AiError } from '@/platform/types';
import { ProviderHttpError } from '@/providers/errors';
import {
  MAX_SELECTION_CHARS,
  buildTranslationMessages,
} from '@/translation/prompt';
import {
  assertSelectionWithinLimit,
  normalizeTranslationError,
  translateSelection,
} from '@/translation/service';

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

interface FakeClient {
  client: AiClient;
  calls: AiStreamRequest[];
}

function fakeClient(
  deltas: string[],
  failure?: unknown,
): FakeClient {
  const calls: AiStreamRequest[] = [];
  const client: AiClient = {
    async *streamText(request) {
      calls.push(request);
      if (failure) throw failure;
      for (const delta of deltas) yield delta;
    },
    async listModels() {
      return [profile.model];
    },
    async testConnection() {
      return { latencyMs: 1, model: profile.model };
    },
  };
  return { client, calls };
}

const baseRequest = (overrides: Partial<Parameters<typeof translateSelection>[0]> = {}) => ({
  profile,
  targetLanguage: 'zh-CN' as const,
  contextMode: 'paragraph' as const,
  title: 'Reading with AI',
  selection: 'The quick brown fox',
  paragraph: 'A paragraph about a quick brown fox and other animals.',
  signal: new AbortController().signal,
  ...overrides,
});

describe('translation prompt', () => {
  it('sends the title and paragraph context as system background, never in the user message', () => {
    const messages = buildTranslationMessages({
      title: 'Reading with AI',
      selection: 'The quick brown fox',
      paragraph: 'Surrounding context.',
      contextMode: 'paragraph',
      modelKind: 'general',
      targetLanguage: 'zh-CN',
      customInstructions: 'Formal tone.',
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('Simplified Chinese');
    expect(messages[0]?.content).toContain('Formal tone.');
    expect(messages[0]?.content).toContain('Reading with AI');
    expect(messages[0]?.content).toContain('Surrounding context.');
    // Translation-specialised models (e.g. Hunyuan-MT) translate the whole
    // user message, so it must carry the selection and nothing else.
    expect(messages[1]).toEqual({ role: 'user', content: 'The quick brown fox' });
  });

  it('drops the paragraph for a translation-only model, keeping the title', () => {
    const messages = buildTranslationMessages({
      title: 'Reading with AI',
      selection: 'The quick brown fox',
      paragraph: 'Surrounding context.',
      contextMode: 'paragraph',
      modelKind: 'translation',
      targetLanguage: 'zh-CN',
      customInstructions: '',
    });
    expect(messages[0]?.content).toContain('Reading with AI');
    expect(messages[0]?.content).not.toContain('Surrounding context.');
    expect(messages[1]).toEqual({ role: 'user', content: 'The quick brown fox' });
  });

  it('omits paragraph context in selection-only mode', () => {
    const messages = buildTranslationMessages({
      title: 'Reading with AI',
      selection: 'The quick brown fox',
      paragraph: 'Surrounding context.',
      contextMode: 'selection',
      modelKind: 'general',
      targetLanguage: 'en',
      customInstructions: '',
    });
    expect(messages[0]?.content).toContain('English');
    expect(messages[0]?.content).toContain('Reading with AI');
    expect(messages[0]?.content).not.toContain('Surrounding context.');
    expect(messages[1]).toEqual({ role: 'user', content: 'The quick brown fox' });
  });
});

describe('translateSelection', () => {
  it('streams deltas from the AI client', async () => {
    const { client } = fakeClient(['你', '好']);
    const result: string[] = [];
    for await (const delta of translateSelection(baseRequest(), client)) {
      result.push(delta);
    }
    expect(result).toEqual(['你', '好']);
  });

  it('sends the paragraph only when context mode is paragraph', async () => {
    const { client, calls } = fakeClient(['ok']);
    for await (const _ of translateSelection(baseRequest(), client)) {
      // drain
    }
    const [system, user] = calls[0]?.messages ?? [];
    expect(system?.content).toContain('A paragraph about a quick brown fox');
    expect(user).toEqual({ role: 'user', content: 'The quick brown fox' });

    const selectionOnly = fakeClient(['ok']);
    for await (const _ of translateSelection(
      baseRequest({ contextMode: 'selection' }),
      selectionOnly.client,
    )) {
      // drain
    }
    const [selectionSystem, selectionUser] = selectionOnly.calls[0]?.messages ?? [];
    expect(selectionSystem?.content).not.toContain('A paragraph about a quick brown fox');
    expect(selectionUser).toEqual({ role: 'user', content: 'The quick brown fox' });

    // Translation-only profiles keep paragraph mode but send no paragraph.
    const translationOnly = fakeClient(['ok']);
    for await (const _ of translateSelection(
      baseRequest({ profile: { ...profile, modelKind: 'translation' } }),
      translationOnly.client,
    )) {
      // drain
    }
    const [translationSystem, translationUser] =
      translationOnly.calls[0]?.messages ?? [];
    expect(translationSystem?.content).not.toContain(
      'A paragraph about a quick brown fox',
    );
    expect(translationUser).toEqual({ role: 'user', content: 'The quick brown fox' });
  });

  it('rejects over-long selections before calling the provider', async () => {
    const { client, calls } = fakeClient(['ok']);
    const tooLong = 'x'.repeat(MAX_SELECTION_CHARS + 1);
    await expect(
      (async () => {
        for await (const _ of translateSelection(baseRequest({ selection: tooLong }), client)) {
          // drain
        }
      })(),
    ).rejects.toMatchObject({ kind: 'too-long' });
    expect(calls).toHaveLength(0);
  });

  it('surfaces an empty response as an empty error', async () => {
    const { client } = fakeClient([]);
    await expect(
      (async () => {
        for await (const _ of translateSelection(baseRequest(), client)) {
          // drain
        }
      })(),
    ).rejects.toMatchObject({ kind: 'empty' });
  });

  it('maps HTTP status codes', async () => {
    const cases: Array<[number, string]> = [
      [401, 'auth'],
      [403, 'auth'],
      [404, 'model'],
      [429, 'rate-limit'],
      [500, 'provider'],
      [413, 'too-long'],
    ];
    for (const [status, kind] of cases) {
      const { client } = fakeClient([], new ProviderHttpError(status, '{}'));
      await expect(
        (async () => {
          for await (const _ of translateSelection(baseRequest(), client)) {
            // drain
          }
        })(),
      ).rejects.toMatchObject({ kind });
    }
  });

  it('treats aborts as cancelled', () => {
    const controller = new AbortController();
    controller.abort();
    const error = normalizeTranslationError(new Error('boom'), controller.signal);
    expect(error.kind).toBe('cancelled');
  });

  it('keeps AiError instances intact', () => {
    const original = new AiError('protocol', 'bad stream');
    expect(normalizeTranslationError(original, new AbortController().signal)).toBe(
      original,
    );
  });


  it('rejects selections above the limit', () => {
    expect(() =>
      assertSelectionWithinLimit('x'.repeat(MAX_SELECTION_CHARS + 1)),
    ).toThrowError(AiError);
    expect(() => assertSelectionWithinLimit('short')).not.toThrow();
  });
});

/** A provider that emits one token per gap, honouring the abort signal. */
function gapClient(gaps: number[]): { client: AiClient; signals: AbortSignal[] } {
  const signals: AbortSignal[] = [];
  const client: AiClient = {
    async *streamText(request) {
      signals.push(request.signal);
      for (const gap of gaps) {
        await new Promise<void>((resolve, reject) => {
          if (request.signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          const timer = setTimeout(() => {
            request.signal.removeEventListener('abort', onAbort);
            resolve();
          }, gap);
          const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          };
          request.signal.addEventListener('abort', onAbort, { once: true });
        });
        yield '字';
      }
    },
    async listModels() {
      return [];
    },
    async testConnection() {
      return { latencyMs: 0, model: profile.model };
    },
  };
  return { client, signals };
}

describe('translation timeouts', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('judges idleness per token so regular data outlives 30 s of total time', async () => {
    vi.useFakeTimers();
    const startedAt = Date.now();
    const { client } = gapClient([
      10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000,
    ]);
    const iterator = translateSelection(baseRequest(), client);
    const received: string[] = [];

    for (let index = 0; index < 7; index += 1) {
      const next = iterator.next();
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await next;
      if (result.done) throw new Error('stream ended before all tokens arrived');
      received.push(result.value);
    }
    const done = await iterator.next();

    expect(received).toHaveLength(7);
    expect(done.done).toBe(true);
    expect(Date.now() - startedAt).toBe(70_000);
  });

  it('times out after 30 s without a token and aborts the provider request', async () => {
    vi.useFakeTimers();
    const { client, signals } = gapClient([10_000, 1_000_000]);
    const iterator = translateSelection(baseRequest(), client);

    const first = iterator.next();
    await vi.advanceTimersByTimeAsync(10_000);
    const firstResult = await first;
    if (firstResult.done) throw new Error('expected the first token');
    expect(firstResult.value).toBe('字');

    const second = iterator.next();
    // Attach the rejection expectation before advancing the clock so the
    // rejection is observed by the test, not by the runner.
    const timedOut = expect(second).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(30_001);
    await timedOut;

    expect(signals[0]?.aborted).toBe(true);
  });

  it('still enforces the 120 s overall limit even with regular tokens', async () => {
    vi.useFakeTimers();
    const { client } = gapClient([25_000, 25_000, 25_000, 25_000, 25_000, 25_000]);
    const iterator = translateSelection(baseRequest(), client);

    for (let index = 0; index < 5; index += 1) {
      const next = iterator.next();
      await vi.advanceTimersByTimeAsync(25_000);
      const result = await next;
      if (result.done) throw new Error('stream ended before the total limit');
    }

    await expect(iterator.next()).rejects.toMatchObject({ kind: 'timeout' });
  });
});
