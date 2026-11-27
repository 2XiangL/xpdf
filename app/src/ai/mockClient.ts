import type {
  AiClient,
  AiProfile,
  AiStreamRequest,
  ProviderProtocol,
  TargetLanguage,
} from '@/platform/types';
import { NetworkError, ProviderHttpError } from '@/providers/errors';
import { adapterFor, type BuiltRequest } from '@/providers/protocols';
import { useDemoStore } from './demo';

const MOCK_MODELS: Record<string, string[]> = {
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  'openai-chat': ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'],
  'openai-responses': ['gpt-4.1-mini', 'gpt-4.1', 'o4-mini'],
  anthropic: ['claude-sonnet-4-5', 'claude-haiku-4-5'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  qwen: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
  kimi: ['moonshot-v1-8k', 'moonshot-v1-32k'],
  glm: ['glm-4-plus', 'glm-4-air'],
  openrouter: ['openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4.5'],
  ollama: ['llama3.1', 'qwen2.5:7b'],
  lmstudio: ['local-model'],
  custom: ['your-model'],
};

const MOCK_TRANSLATIONS: Record<TargetLanguage, string[]> = {
  'zh-CN': [
    '阅读不再只是从页面中提取信息，而是一场持续的对话：你把注意力交给一段文字，AI 则把它的含义、语境与言外之意带回给你。\n\n当工具尊重阅读的节奏时，翻译就不再是一项独立的任务。选中一句话，它的另一种语言版本就在原地展开——不必离开文档，也不必打断思路。',
    '语言之间的转换本质上是一次重新表达。好的翻译保留原文的结构与语气，同时让目标语言的读者无需停顿就能理解。\n\n这正是把 AI 放进阅读器最有价值的地方：它缩短了从「看不懂」到「理解了」之间的距离，而且始终围绕着你正在读的那一段。',
  ],
  en: [
    'Reading is no longer only about extracting information from a page; it is a continuous conversation. You give a passage your attention, and the AI hands back its meaning, its context, and what lies between the lines.\n\nWhen a tool respects the rhythm of reading, translation stops being a separate task. Select a sentence and its other-language version unfolds right there — without leaving the document and without breaking your train of thought.',
    'Translation between languages is, at heart, a re-expression. A good translation keeps the structure and tone of the original while letting readers in the target language understand without pausing.\n\nThat is where putting AI inside a reader earns its keep: it shortens the distance between "I do not understand this" and "I understand", and it always stays close to the passage you are reading.',
  ],
};

function abortError(): Error {
  return new DOMException('Aborted', 'AbortError');
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function tokensOf(text: string, language: TargetLanguage): string[] {
  if (language === 'zh-CN') {
    const chars = Array.from(text);
    const tokens: string[] = [];
    for (let index = 0; index < chars.length; index += 2) {
      tokens.push(chars.slice(index, index + 2).join(''));
    }
    return tokens;
  }
  return text.match(/\S+\s*/g) ?? [text];
}

function mockTranslation(language: TargetLanguage): string {
  const options = MOCK_TRANSLATIONS[language];
  const index = Math.floor(Date.now() / 1000) % options.length;
  return options[index] ?? options[0] ?? '';
}

function sseForProtocol(protocol: ProviderProtocol, text: string, language: TargetLanguage): string[] {
  const events: string[] = [];
  for (const token of tokensOf(text, language)) {
    if (protocol === 'openai-chat') {
      events.push(
        `data: ${JSON.stringify({
          id: 'mock',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { content: token }, finish_reason: null }],
        })}\n\n`,
      );
    } else if (protocol === 'openai-responses') {
      events.push(
        `event: response.output_text.delta\ndata: ${JSON.stringify({
          type: 'response.output_text.delta',
          delta: token,
        })}\n\n`,
      );
    } else {
      events.push(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: token },
        })}\n\n`,
      );
    }
  }
  if (protocol === 'openai-chat') {
    events.push('data: [DONE]\n\n');
  } else if (protocol === 'openai-responses') {
    events.push(
      `event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed' })}\n\n`,
    );
  } else {
    events.push(
      `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
    );
  }
  return events;
}

async function* chunkedTransport(
  events: string[],
  delayMs: number,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array, void, undefined> {
  const encoder = new TextEncoder();
  for (const event of events) {
    await sleep(delayMs, signal);
    if (signal.aborted) throw abortError();
    const boundary = Math.max(1, Math.floor(event.length / 2));
    yield encoder.encode(event.slice(0, boundary));
    yield encoder.encode(event.slice(boundary));
  }
}

function mockTransport(request: BuiltRequest, text: string, language: TargetLanguage, delayMs: number, signal: AbortSignal) {
  const events = sseForProtocol(request.protocol, text, language);
  return chunkedTransport(events, delayMs, signal);
}

export function createMockAiClient(): AiClient {
  return {
    async *streamText(request: AiStreamRequest): AsyncGenerator<string, void, undefined> {
      const demoState = useDemoStore.getState().state;
      const { profile, messages, targetLanguage, signal } = request;

      await sleep(demoState === 'slow' ? 520 : 220, signal);

      if (demoState === 'auth-error') {
        throw new ProviderHttpError(
          401,
          JSON.stringify({ error: { message: 'Invalid API key provided.' } }),
        );
      }
      if (demoState === 'rate-limit') {
        throw new ProviderHttpError(
          429,
          JSON.stringify({ error: { message: 'Rate limit exceeded. Try again later.' } }),
        );
      }
      if (demoState === 'network-error') {
        throw new NetworkError('Failed to fetch');
      }
      if (demoState === 'empty-response') {
        return;
      }

      const adapter = adapterFor(profile.protocol);
      const built = adapter.buildRequest(profile, 'mock-key', messages);
      const text = mockTranslation(targetLanguage);
      const transport = mockTransport(
        built,
        text,
        targetLanguage,
        demoState === 'slow' ? 140 : 26,
        signal,
      );

      for await (const delta of adapter.parseDeltas(transport)) {
        if (signal.aborted) throw abortError();
        yield delta;
      }
    },

    async listModels(profile: AiProfile): Promise<string[]> {
      await sleep(280, new AbortController().signal);
      return MOCK_MODELS[profile.presetId] ?? [profile.model];
    },

    async testConnection(profile: AiProfile) {
      const startedAt = Date.now();
      const demoState = useDemoStore.getState().state;
      await sleep(demoState === 'slow' ? 900 : 350, new AbortController().signal);
      if (demoState === 'auth-error') {
        throw new ProviderHttpError(
          401,
          JSON.stringify({ error: { message: 'Invalid API key provided.' } }),
        );
      }
      if (demoState === 'network-error') {
        throw new NetworkError('Failed to fetch');
      }
      return { latencyMs: Date.now() - startedAt, model: profile.model };
    },
  };
}
