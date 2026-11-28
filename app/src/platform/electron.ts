import type {
  AiClient,
  AiProfile,
  AiStreamRequest,
  DemoControls,
  DocSource,
  ElectronBridge,
  OpenedDocument,
  OpenedDocumentPayload,
  Platform,
  RecentDocument,
  SecretsAdapter,
  StorageAdapter,
  StoredValue,
  StreamEvent,
  WindowControls,
} from './types';
import { AiError } from './types';
import { mapHttpError, NetworkError } from '@/providers/errors';
import { adapterFor } from '@/providers/protocols';
import { presetById } from '@/providers/presets';
import { getDocumentBytes, hasIndexedDb, putDocumentBytes } from './idb';
import { SAMPLE_DOCUMENTS } from './samples';

declare global {
  interface Window {
    xpdfHost?: ElectronBridge;
  }
}

const KEY_PLACEHOLDER = '@@XPDF_API_KEY@@';

type QueueItem<T> =
  | { kind: 'value'; value: T }
  | { kind: 'error'; error: Error }
  | { kind: 'done' };

class AsyncQueue<T> {
  private items: QueueItem<T>[] = [];
  private waiters: Array<() => void> = [];
  private closed = false;

  push(value: T): void {
    if (this.closed) return;
    this.items.push({ kind: 'value', value });
    this.wake();
  }

  fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.items.push({ kind: 'error', error });
    this.wake();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.items.push({ kind: 'done' });
    this.wake();
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) waiter();
  }

  async *iterate(): AsyncGenerator<T, void, undefined> {
    for (;;) {
      while (this.items.length === 0) {
        await new Promise<void>((resolve) => this.waiters.push(resolve));
      }
      const item = this.items.shift();
      if (!item) continue;
      if (item.kind === 'error') throw item.error;
      if (item.kind === 'done') return;
      yield item.value;
    }
  }
}

const streamRouters = new WeakMap<
  ElectronBridge,
  Map<string, (event: StreamEvent) => void>
>();

function ensureStreamRouter(host: ElectronBridge): Map<string, (event: StreamEvent) => void> {
  const existing = streamRouters.get(host);
  if (existing) return existing;
  const router = new Map<string, (event: StreamEvent) => void>();
  host.onStreamEvent((event) => {
    router.get(event.requestId)?.(event);
  });
  streamRouters.set(host, router);
  return router;
}

function toError(status: number | undefined, body: string | undefined): Error {
  if (!status) {
    return new NetworkError(body || 'Could not reach the provider');
  }
  return mapHttpError(status, body ?? '');
}

function toOpenedDocument(payload: OpenedDocumentPayload): OpenedDocument {
  const bytes = (() => {
    const view = payload.bytes;
    if (view instanceof Uint8Array) {
      return view.slice().buffer;
    }
    return view;
  })();
  const source: DocSource = {
    kind: 'file',
    fileName: payload.fileName,
    ...(payload.path ? { path: payload.path } : {}),
  };
  return { docId: payload.docId, title: payload.title, bytes, source };
}

function createElectronAiClient(host: ElectronBridge): AiClient {
  const router = ensureStreamRouter(host);

  return {
    async *streamText(request: AiStreamRequest): AsyncGenerator<string, void, undefined> {
      const adapter = adapterFor(request.profile.protocol);
      const built = adapter.buildRequest(
        request.profile,
        KEY_PLACEHOLDER,
        request.messages,
      );
      const requestId = crypto.randomUUID();
      const queue = new AsyncQueue<Uint8Array>();

      router.set(requestId, (event) => {
        if (event.type === 'chunk') queue.push(event.chunk);
        else if (event.type === 'done') queue.close();
        else queue.fail(toError(event.status, event.body));
      });

      const onAbort = () => {
        void host.streamCancel(requestId);
        queue.close();
      };
      request.signal.addEventListener('abort', onAbort, { once: true });

      try {
        // Stream start is fire-and-forget: consume deltas as bridge events
        // arrive instead of waiting for the host to acknowledge the request.
        // A rejected start fails the queue so it keeps the same error
        // classification as every other transport failure.
        host
          .streamStart({
            requestId,
            url: built.url,
            headers: built.headers,
            body: built.body ?? '',
            profileId: request.profile.id,
            allowEmptyKey: presetById(request.profile.presetId)?.keyOptional ?? false,
          })
          .catch((error: unknown) => {
            queue.fail(error instanceof Error ? error : new Error(String(error)));
          });
        for await (const delta of adapter.parseDeltas(queue.iterate())) {
          if (request.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          yield delta;
        }
      } finally {
        request.signal.removeEventListener('abort', onAbort);
        router.delete(requestId);
      }
    },

    async listModels(profile: AiProfile): Promise<string[]> {
      const adapter = adapterFor(profile.protocol);
      const request = adapter.buildModelListRequest(profile, KEY_PLACEHOLDER);
      const result = await host.listModels({
        url: request.url,
        headers: request.headers,
        profileId: profile.id,
        allowEmptyKey: presetById(profile.presetId)?.keyOptional ?? false,
      });
      if (!result.ok) throw toError(result.status, result.body);
      try {
        return adapter.parseModelList(JSON.parse(result.body));
      } catch {
        throw new AiError('protocol', 'Could not parse the model list');
      }
    },

    async testConnection(profile: AiProfile) {
      const adapter = adapterFor(profile.protocol);
      const request = adapter.buildRequest(profile, KEY_PLACEHOLDER, [
        { role: 'system', content: 'You are a translation engine.' },
        { role: 'user', content: 'Hello' },
      ]);
      const result = await host.testConnection({
        url: request.url,
        headers: request.headers,
        body: request.body ?? '',
        profileId: profile.id,
        allowEmptyKey: presetById(profile.presetId)?.keyOptional ?? false,
      });
      if (!result.ok) throw toError(result.status, result.body);
      return {
        latencyMs: result.latencyMs ?? 0,
        model: profile.model,
      };
    },
  };
}

function createStorage(host: ElectronBridge): StorageAdapter {
  return {
    async get<T>(key: string): Promise<StoredValue<T> | undefined> {
      const stored = await host.storageGet(key);
      return stored as StoredValue<T> | undefined;
    },
    async set<T>(key: string, value: StoredValue<T>): Promise<void> {
      await host.storageSet(key, value as StoredValue<unknown>);
    },
    async remove(key: string): Promise<void> {
      await host.storageRemove(key);
    },
  };
}

function createSecrets(host: ElectronBridge): SecretsAdapter {
  return {
    setKey: (profileId, apiKey) => host.secretsSet(profileId, apiKey),
    hint: (profileId) => host.secretsHint(profileId),
    clear: (profileId) => host.secretsClear(profileId),
  };
}

function createWindowControls(host: ElectronBridge): WindowControls {
  return {
    minimize: () => host.windowMinimize(),
    toggleMaximize: () => host.windowToggleMaximize(),
    close: () => host.windowClose(),
  };
}

const demoControls: DemoControls = {
  available: false,
  getState: () => 'normal',
  setState: () => undefined,
};

async function fetchSampleDocument(sampleId: string): Promise<OpenedDocument> {
  const sample = SAMPLE_DOCUMENTS.find((entry) => entry.id === sampleId);
  if (!sample) throw new Error(`Unknown sample: ${sampleId}`);
  const response = await fetch(`${import.meta.env.BASE_URL}samples/${sample.fileName}`);
  if (!response.ok) throw new Error(`Sample document missing: ${sample.fileName}`);
  const bytes = await response.arrayBuffer();
  return {
    docId: `sample:${sample.id}`,
    title: sample.title,
    bytes,
    source: { kind: 'sample', sampleId: sample.id },
  };
}

export function createElectronPlatform(host: ElectronBridge): Platform {
  return {
    kind: 'electron',
    samples: SAMPLE_DOCUMENTS,

    async openDocumentDialog(): Promise<OpenedDocument | null> {
      const payload = await host.openDocument();
      return payload ? toOpenedDocument(payload) : null;
    },

    async openDroppedFile(file: File): Promise<OpenedDocument> {
      if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
        throw new Error('Only PDF files can be opened');
      }
      const bytes = await file.arrayBuffer();
      const docId = `file:${crypto.randomUUID()}`;
      if (hasIndexedDb()) {
        await putDocumentBytes(docId, {
          title: file.name.replace(/\.pdf$/i, '') || file.name,
          bytes: bytes.slice(0),
        });
      }
      return {
        docId,
        title: file.name.replace(/\.pdf$/i, '') || file.name,
        bytes,
        source: { kind: 'file', fileName: file.name },
      };
    },

    openSample: fetchSampleDocument,

    async reopenRecent(recent: RecentDocument): Promise<OpenedDocument | null> {
      if (recent.source.kind === 'sample') {
        try {
          return await fetchSampleDocument(recent.source.sampleId);
        } catch {
          return null;
        }
      }
      if (recent.source.path) {
        const payload = await host.reopenFile(recent);
        return payload ? toOpenedDocument(payload) : null;
      }
      const stored = await getDocumentBytes(recent.docId);
      if (!stored) return null;
      return {
        docId: recent.docId,
        title: stored.title,
        bytes: stored.bytes.slice(0),
        source: recent.source,
      };
    },

    storage: createStorage(host),
    secrets: createSecrets(host),
    window: createWindowControls(host),
    ai: createElectronAiClient(host),
    demo: demoControls,
  };
}
