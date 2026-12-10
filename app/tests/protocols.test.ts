import { describe, expect, it } from 'vitest';
import { AiError, type AiProfile, type ChatMessage } from '@/platform/types';
import {
  anthropicAdapter,
  openAiChatAdapter,
  openAiResponsesAdapter,
  parseSseBlock,
  sseEvents,
} from '@/providers/protocols';

const profile = (overrides: Partial<AiProfile> = {}): AiProfile => ({
  id: 'profile-1',
  name: 'Test provider',
  presetId: 'custom',
  protocol: 'openai-chat',
  baseUrl: 'https://api.example.com/v1',
  model: 'test-model',
  modelKind: 'general',
  customInstructions: '',
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
});

const messages: ChatMessage[] = [
  { role: 'system', content: 'Translate into Simplified Chinese.' },
  { role: 'user', content: 'Hello world' },
];

function stringChunks(parts: string[]): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  return (async function* generate() {
    for (const part of parts) yield encoder.encode(part);
  })();
}

async function collect(stream: AsyncGenerator<string>): Promise<string> {
  let text = '';
  for await (const delta of stream) text += delta;
  return text;
}

describe('request mapping', () => {
  it('maps an OpenAI chat completion request', () => {
    const request = openAiChatAdapter.buildRequest(profile(), 'secret-key', messages);
    expect(request.url).toBe('https://api.example.com/v1/chat/completions');
    expect(request.headers.Authorization).toBe('Bearer secret-key');
    const body = JSON.parse(request.body ?? '{}');
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(true);
    expect(body.messages).toEqual(messages);
  });

  it('maps an OpenAI Responses request', () => {
    const request = openAiResponsesAdapter.buildRequest(
      profile({ protocol: 'openai-responses' }),
      'secret-key',
      messages,
    );
    expect(request.url).toBe('https://api.example.com/v1/responses');
    const body = JSON.parse(request.body ?? '{}');
    expect(body.instructions).toContain('Translate into Simplified Chinese');
    expect(body.input).toBe('Hello world');
    expect(body.stream).toBe(true);
  });

  it('maps an Anthropic Messages request', () => {
    const request = anthropicAdapter.buildRequest(
      profile({ protocol: 'anthropic-messages' }),
      'secret-key',
      messages,
    );
    expect(request.url).toBe('https://api.example.com/v1/messages');
    expect(request.headers['x-api-key']).toBe('secret-key');
    expect(request.headers['anthropic-version']).toBeTruthy();
    const body = JSON.parse(request.body ?? '{}');
    expect(body.system).toContain('Translate into Simplified Chinese');
    expect(body.messages).toEqual([{ role: 'user', content: 'Hello world' }]);
    expect(body.max_tokens).toBeGreaterThan(0);
  });

  it('omits the authorization header when the key is empty', () => {
    const request = openAiChatAdapter.buildRequest(profile(), '', messages);
    expect(request.headers.Authorization).toBeUndefined();
  });
});

describe('SSE parsing', () => {
  it('parses an event split across chunk boundaries', () => {
    const block = parseSseBlock('event: message\r\ndata: {"a":1}\r\n\r\n');
    expect(block).toEqual({ event: 'message', data: '{"a":1}' });
  });

  it('ignores comments and blank events', async () => {
    const events: unknown[] = [];
    for await (const event of sseEvents(stringChunks([': keep-alive\n\n', 'data: x\n\n']))) {
      events.push(event);
    }
    expect(events).toEqual([{ event: null, data: 'x' }]);
  });

  it('streams OpenAI chat deltas with arbitrary chunking', async () => {
    const events = [
      'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const split: string[] = [];
    for (const event of events) {
      const middle = Math.floor(event.length / 2);
      split.push(event.slice(0, middle), event.slice(middle));
    }
    expect(await collect(openAiChatAdapter.parseDeltas(stringChunks(split)))).toBe('你好');
  });

  it('streams OpenAI Responses deltas', async () => {
    const events = [
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel"}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"lo"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed"}\n\n',
    ];
    expect(
      await collect(openAiResponsesAdapter.parseDeltas(stringChunks(events))),
    ).toBe('Hello');
  });

  it('streams Anthropic deltas', async () => {
    const events = [
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ];
    expect(
      await collect(anthropicAdapter.parseDeltas(stringChunks(events))),
    ).toBe('你好');
  });

  it('maps provider error events to provider errors', async () => {
    const events = [
      'data: {"error":{"message":"upstream exploded"}}\n\n',
    ];
    await expect(
      collect(openAiChatAdapter.parseDeltas(stringChunks(events))),
    ).rejects.toMatchObject({ kind: 'provider' });
  });

  it('rejects malformed event data as a protocol error', async () => {
    await expect(
      collect(openAiChatAdapter.parseDeltas(stringChunks(['data: not-json\n\n']))),
    ).rejects.toBeInstanceOf(AiError);
    await expect(
      collect(openAiChatAdapter.parseDeltas(stringChunks(['data: not-json\n\n']))),
    ).rejects.toMatchObject({ kind: 'protocol' });
  });

  it('parses model lists and deduplicates', () => {
    const models = openAiChatAdapter.parseModelList({
      data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }],
    });
    expect(models).toEqual(['a', 'b']);
  });
});
