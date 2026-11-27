import type {
  AiProfile,
  ChatMessage,
  ProviderProtocol,
} from '@/platform/types';
import { AiError } from '@/platform/types';

export interface BuiltRequest {
  url: string;
  method: 'POST' | 'GET';
  headers: Record<string, string>;
  body?: string;
  protocol: ProviderProtocol;
}

export interface ModelListRequest {
  url: string;
  headers: Record<string, string>;
}

export interface SseEvent {
  event: string | null;
  data: string;
}

export interface ProtocolAdapter {
  buildRequest(
    profile: AiProfile,
    apiKey: string,
    messages: ChatMessage[],
  ): BuiltRequest;
  buildModelListRequest(profile: AiProfile, apiKey: string): ModelListRequest;
  parseModelList(payload: unknown): string[];
  parseDeltas(
    chunks: AsyncIterable<Uint8Array | string>,
  ): AsyncGenerator<string, void, undefined>;
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

function authHeaders(apiKey: string): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

function anthropicHeaders(apiKey: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
    ...(apiKey ? { 'x-api-key': apiKey } : {}),
  };
}

function systemPromptOf(messages: ChatMessage[]): string {
  return messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n');
}

function userPromptOf(messages: ChatMessage[]): string {
  return messages
    .filter((message) => message.role === 'user')
    .map((message) => message.content)
    .join('\n\n');
}

export function buildChatRequest(
  profile: AiProfile,
  apiKey: string,
  messages: ChatMessage[],
): BuiltRequest {
  return {
    url: joinUrl(profile.baseUrl, 'chat/completions'),
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...authHeaders(apiKey),
    },
    body: JSON.stringify({
      model: profile.model,
      messages,
      stream: true,
      temperature: 0.2,
    }),
    protocol: 'openai-chat',
  };
}

export function buildResponsesRequest(
  profile: AiProfile,
  apiKey: string,
  messages: ChatMessage[],
): BuiltRequest {
  return {
    url: joinUrl(profile.baseUrl, 'responses'),
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...authHeaders(apiKey),
    },
    body: JSON.stringify({
      model: profile.model,
      instructions: systemPromptOf(messages),
      input: userPromptOf(messages),
      stream: true,
    }),
    protocol: 'openai-responses',
  };
}

export function buildAnthropicRequest(
  profile: AiProfile,
  apiKey: string,
  messages: ChatMessage[],
): BuiltRequest {
  return {
    url: joinUrl(profile.baseUrl, 'messages'),
    method: 'POST',
    headers: anthropicHeaders(apiKey),
    body: JSON.stringify({
      model: profile.model,
      system: systemPromptOf(messages),
      messages: [{ role: 'user', content: userPromptOf(messages) }],
      max_tokens: 2048,
      stream: true,
    }),
    protocol: 'anthropic-messages',
  };
}

export function findSseBoundary(
  buffer: string,
): { index: number; length: number } | null {
  const match = /\r?\n\r?\n/.exec(buffer);
  if (!match || match.index === undefined) return null;
  return { index: match.index, length: match[0].length };
}

export function parseSseBlock(block: string): SseEvent | null {
  let event: string | null = null;
  const dataLines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim();
      continue;
    }
    if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).replace(/^ /, ''));
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

export async function* sseEvents(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<SseEvent, void, undefined> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of chunks) {
    buffer +=
      typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let boundary = findSseBoundary(buffer);
    while (boundary) {
      const raw = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary.length);
      const event = parseSseBlock(raw);
      if (event) yield event;
      boundary = findSseBoundary(buffer);
    }
  }
  buffer += decoder.decode();
  const trailing = parseSseBlock(buffer);
  if (trailing) yield trailing;
}

function parseJson(data: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(data) as unknown;
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through
  }
  throw new AiError('protocol', 'Could not parse a stream event', {
    detail: data.slice(0, 300),
  });
}

function readNested(
  value: Record<string, unknown>,
  path: string[],
): unknown {
  let current: unknown = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function errorMessageOf(value: Record<string, unknown>): string | null {
  const nested = readNested(value, ['error', 'message']);
  if (typeof nested === 'string') return nested;
  const message = value.message;
  return typeof message === 'string' ? message : null;
}

async function* parseOpenAiChat(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<string, void, undefined> {
  for await (const event of sseEvents(chunks)) {
    if (event.data === '[DONE]') return;
    const json = parseJson(event.data);
    if (json.error) {
      throw new AiError('provider', errorMessageOf(json) ?? 'Provider error', {
        detail: event.data.slice(0, 500),
      });
    }
    const delta = readNested(json, ['choices', '0', 'delta', 'content']);
    if (typeof delta === 'string' && delta.length > 0) yield delta;
  }
}

async function* parseOpenAiResponses(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<string, void, undefined> {
  for await (const event of sseEvents(chunks)) {
    const json = parseJson(event.data);
    const type =
      (typeof json.type === 'string' ? json.type : null) ?? event.event;
    if (type === 'response.output_text.delta') {
      const delta = json.delta;
      if (typeof delta === 'string' && delta.length > 0) yield delta;
      continue;
    }
    if (type === 'response.completed' || type === 'response.incomplete') return;
    if (type === 'error' || type === 'response.failed') {
      throw new AiError('provider', errorMessageOf(json) ?? 'Provider error', {
        detail: event.data.slice(0, 500),
      });
    }
  }
}

async function* parseAnthropicMessages(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<string, void, undefined> {
  for await (const event of sseEvents(chunks)) {
    const json = parseJson(event.data);
    const type =
      (typeof json.type === 'string' ? json.type : null) ?? event.event;
    if (type === 'content_block_delta') {
      const text = readNested(json, ['delta', 'text']);
      if (typeof text === 'string' && text.length > 0) yield text;
      continue;
    }
    if (type === 'message_stop') return;
    if (type === 'error') {
      throw new AiError('provider', errorMessageOf(json) ?? 'Provider error', {
        detail: event.data.slice(0, 500),
      });
    }
  }
}

function parseModels(payload: unknown): string[] {
  if (typeof payload !== 'object' || payload === null) return [];
  const data = (payload as Record<string, unknown>).data;
  if (!Array.isArray(data)) return [];
  const ids: string[] = [];
  for (const entry of data) {
    if (typeof entry === 'object' && entry !== null) {
      const id = (entry as Record<string, unknown>).id;
      if (typeof id === 'string') ids.push(id);
    }
  }
  return [...new Set(ids)].sort();
}

export const openAiChatAdapter: ProtocolAdapter = {
  buildRequest: buildChatRequest,
  buildModelListRequest(profile, apiKey) {
    return {
      url: joinUrl(profile.baseUrl, 'models'),
      headers: authHeaders(apiKey),
    };
  },
  parseModelList: parseModels,
  parseDeltas: parseOpenAiChat,
};

export const openAiResponsesAdapter: ProtocolAdapter = {
  buildRequest: buildResponsesRequest,
  buildModelListRequest(profile, apiKey) {
    return {
      url: joinUrl(profile.baseUrl, 'models'),
      headers: authHeaders(apiKey),
    };
  },
  parseModelList: parseModels,
  parseDeltas: parseOpenAiResponses,
};

export const anthropicAdapter: ProtocolAdapter = {
  buildRequest: buildAnthropicRequest,
  buildModelListRequest(profile, apiKey) {
    return {
      url: joinUrl(profile.baseUrl, 'models'),
      headers: anthropicHeaders(apiKey),
    };
  },
  parseModelList: parseModels,
  parseDeltas: parseAnthropicMessages,
};

export function adapterFor(protocol: ProviderProtocol): ProtocolAdapter {
  switch (protocol) {
    case 'openai-chat':
      return openAiChatAdapter;
    case 'openai-responses':
      return openAiResponsesAdapter;
    case 'anthropic-messages':
      return anthropicAdapter;
  }
}
