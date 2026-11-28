import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

interface StreamEvent {
  type: 'chunk' | 'done' | 'error';
  chunk?: Uint8Array;
  status?: number;
  body?: string;
}

interface FakeRead {
  resolve: (result: { done: boolean; value?: Uint8Array }) => void;
  reject: (error: unknown) => void;
}

interface FakeReader {
  read: () => Promise<{ done: boolean; value?: Uint8Array }>;
  cancel: () => Promise<void>;
}

interface FakeResponse {
  ok: boolean;
  status: number;
  body: { getReader: () => FakeReader } | null;
  text: () => Promise<string>;
}

interface ProviderStreamOptions {
  fetchImpl: (url: string, init: RequestInit) => Promise<FakeResponse>;
  url: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
  emit: (event: StreamEvent) => void;
}

const require = createRequire(import.meta.url);
const { startProviderStream } = require('../electron/provider-stream.cjs') as {
  startProviderStream: (options: ProviderStreamOptions) => { completion: Promise<void> };
};

const encoder = new TextEncoder();

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function controllableBody() {
  const reads: FakeRead[] = [];
  const cancel = vi.fn(async () => undefined);
  const reader: FakeReader = {
    read: () =>
      new Promise<{ done: boolean; value?: Uint8Array }>((resolve, reject) => {
        reads.push({ resolve, reject });
      }),
    cancel,
  };
  return {
    reader,
    cancel,
    push(value: Uint8Array) {
      const next = reads.shift();
      if (!next) throw new Error('no pending read to resolve');
      next.resolve({ done: false, value });
    },
    finish() {
      const next = reads.shift();
      if (!next) throw new Error('no pending read to finish');
      next.resolve({ done: true });
    },
    fail(error: unknown) {
      const next = reads.shift();
      if (!next) throw new Error('no pending read to fail');
      next.reject(error);
    },
    pendingReads: () => reads.length,
  };
}

function okResponse(reader: FakeReader): FakeResponse {
  return {
    ok: true,
    status: 200,
    body: { getReader: () => reader },
    text: async () => '',
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function start(
  fetchImpl: ProviderStreamOptions['fetchImpl'],
  emits: StreamEvent[],
  signal = new AbortController().signal,
) {
  return startProviderStream({
    fetchImpl,
    url: 'http://127.0.0.1:8790/v1/chat/completions',
    headers: { authorization: 'Bearer test' },
    body: '{}',
    signal,
    emit: (event) => emits.push(event),
  });
}
describe('provider stream loop', () => {
  it('starts the request without waiting for the provider response', async () => {
    const response = deferred<FakeResponse>();
    const fetchImpl = vi.fn(() => response.promise);
    const emits: StreamEvent[] = [];

    const handle = start(fetchImpl, emits);

    // The call returned a completion handle instead of the response; the
    // provider has not answered yet and nothing has been emitted.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(typeof handle.completion.then).toBe('function');
    expect(emits).toEqual([]);

    let completed = false;
    void handle.completion.then(() => {
      completed = true;
    });
    await flush();
    expect(completed).toBe(false);

    response.resolve({
      ok: false,
      status: 500,
      body: null,
      text: async () => 'provider exploded',
    });
    await handle.completion;
    expect(emits).toEqual([
      { type: 'error', status: 500, body: 'provider exploded' },
    ]);
  });

  it('emits chunks while the response is still being read, then done', async () => {
    const response = deferred<FakeResponse>();
    const fetchImpl = vi.fn(() => response.promise);
    const emits: StreamEvent[] = [];
    const body = controllableBody();

    const handle = start(fetchImpl, emits);
    response.resolve(okResponse(body.reader));
    await flush();
    expect(emits).toEqual([]);

    body.push(encoder.encode('data: first'));
    await flush();
    // The first provider bytes are visible to the renderer while the response
    // is still in flight.
    expect(emits).toEqual([
      { type: 'chunk', chunk: encoder.encode('data: first') },
    ]);

    body.push(encoder.encode('data: second'));
    await flush();
    expect(emits.map((event) => event.type)).toEqual(['chunk', 'chunk']);

    body.finish();
    await handle.completion;
    expect(emits.map((event) => event.type)).toEqual(['chunk', 'chunk', 'done']);
  });
  it('reports a non-ok response with its status and body', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 401,
      body: null,
      text: async () => 'bad key',
    }) as FakeResponse);
    const emits: StreamEvent[] = [];

    await start(fetchImpl, emits).completion;

    expect(emits).toEqual([{ type: 'error', status: 401, body: 'bad key' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports an empty response body as an error', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: null,
      text: async () => '',
    }) as FakeResponse);
    const emits: StreamEvent[] = [];

    await start(fetchImpl, emits).completion;

    expect(emits).toEqual([
      {
        type: 'error',
        status: 502,
        body: 'The provider returned an empty response body',
      },
    ]);
  });

  it('stops reading and emits done when the request is cancelled', async () => {
    const controller = new AbortController();
    const response = deferred<FakeResponse>();
    const fetchImpl = vi.fn(() => response.promise);
    const emits: StreamEvent[] = [];
    const body = controllableBody();

    const handle = start(fetchImpl, emits, controller.signal);
    response.resolve(okResponse(body.reader));
    await flush();
    body.push(encoder.encode('partial'));
    await flush();
    expect(emits.map((event) => event.type)).toEqual(['chunk']);

    controller.abort();
    body.fail(new DOMException('Aborted', 'AbortError'));
    await handle.completion;

    expect(emits.map((event) => event.type)).toEqual(['chunk', 'done']);
    expect(body.cancel).toHaveBeenCalledTimes(1);
  });

  it('emits done without calling the provider when already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: null,
      text: async () => '',
    }) as FakeResponse);
    const emits: StreamEvent[] = [];

    await start(fetchImpl, emits, controller.signal).completion;

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(emits).toEqual([{ type: 'done' }]);
  });
});
