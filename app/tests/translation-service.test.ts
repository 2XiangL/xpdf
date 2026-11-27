import { describe, expect, it } from 'vitest';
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
  it('includes the title and paragraph context in paragraph mode', () => {
    const messages = buildTranslationMessages({
      title: 'Reading with AI',
      selection: 'The quick brown fox',
      paragraph: 'Surrounding context.',
      contextMode: 'paragraph',
      targetLanguage: 'zh-CN',
      customInstructions: 'Formal tone.',
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('Simplified Chinese');
    expect(messages[0]?.content).toContain('Formal tone.');
    expect(messages[1]?.content).toContain('Reading with AI');
    expect(messages[1]?.content).toContain('Surrounding context.');
    expect(messages[1]?.content).toContain('The quick brown fox');
  });

  it('omits paragraph context in selection-only mode', () => {
    const messages = buildTranslationMessages({
      title: 'Reading with AI',
      selection: 'The quick brown fox',
      paragraph: 'Surrounding context.',
      contextMode: 'selection',
      targetLanguage: 'en',
      customInstructions: '',
    });
    expect(messages[1]?.content).not.toContain('Surrounding context.');
    expect(messages[0]?.content).toContain('English');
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
    const userMessage = calls[0]?.messages[1]?.content ?? '';
    expect(userMessage).toContain('A paragraph about a quick brown fox');

    const selectionOnly = fakeClient(['ok']);
    for await (const _ of translateSelection(
      baseRequest({ contextMode: 'selection' }),
      selectionOnly.client,
    )) {
      // drain
    }
    const selectionMessage = selectionOnly.calls[0]?.messages[1]?.content ?? '';
    expect(selectionMessage).not.toContain('A paragraph about a quick brown fox');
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
