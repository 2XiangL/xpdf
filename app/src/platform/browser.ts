import { demoControls } from '@/ai/demo';
import { createMockAiClient } from '@/ai/mockClient';
import { getDocumentBytes, hasIndexedDb, putDocumentBytes } from './idb';
import { SAMPLE_DOCUMENTS } from './samples';
import type {
  OpenedDocument,
  Platform,
  RecentDocument,
  SecretsAdapter,
  StorageAdapter,
  StoredValue,
} from './types';

const STORAGE_PREFIX = 'xpdf.';

function createStorage(): StorageAdapter {
  return {
    async get<T>(key: string): Promise<StoredValue<T> | undefined> {
      try {
        const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
        if (!raw) return undefined;
        return JSON.parse(raw) as StoredValue<T>;
      } catch {
        return undefined;
      }
    },
    async set<T>(key: string, value: StoredValue<T>): Promise<void> {
      try {
        window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
      } catch {
        // Storage may be unavailable (private mode); the app degrades to session state.
      }
    },
    async remove(key: string): Promise<void> {
      try {
        window.localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
      } catch {
        // ignore
      }
    },
  };
}

function createSecrets(): SecretsAdapter {
  const storageKey = (profileId: string) => `${STORAGE_PREFIX}secret.${profileId}`;
  return {
    async setKey(profileId, apiKey) {
      window.sessionStorage.setItem(storageKey(profileId), apiKey);
    },
    async hint(profileId) {
      const key = window.sessionStorage.getItem(storageKey(profileId));
      if (!key) return null;
      return `••••${key.slice(-4)}`;
    },
    async clear(profileId) {
      window.sessionStorage.removeItem(storageKey(profileId));
    },
  };
}

function pickPdfFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);
    const cleanup = () => {
      input.remove();
    };
    input.addEventListener(
      'change',
      () => {
        const file = input.files?.[0] ?? null;
        cleanup();
        resolve(file);
      },
      { once: true },
    );
    input.addEventListener(
      'cancel',
      () => {
        cleanup();
        resolve(null);
      },
      { once: true },
    );
    input.click();
  });
}

function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '') || fileName;
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

async function openLocalFile(file: File): Promise<OpenedDocument> {
  if (!isPdfFile(file)) {
    throw new Error('Only PDF files can be opened');
  }
  const bytes = await file.arrayBuffer();
  const docId = `file:${crypto.randomUUID()}`;
  const title = titleFromFileName(file.name);
  if (hasIndexedDb()) {
    await putDocumentBytes(docId, { title, bytes: bytes.slice(0) });
  }
  return { docId, title, bytes, source: { kind: 'file', fileName: file.name } };
}

async function openSampleDocument(sampleId: string): Promise<OpenedDocument> {
  const sample = SAMPLE_DOCUMENTS.find((entry) => entry.id === sampleId);
  if (!sample) throw new Error(`Unknown sample: ${sampleId}`);
  const response = await fetch(`${import.meta.env.BASE_URL}samples/${sample.fileName}`);
  if (!response.ok) {
    throw new Error(`Sample document missing: ${sample.fileName}`);
  }
  const bytes = await response.arrayBuffer();
  return {
    docId: `sample:${sample.id}`,
    title: sample.title,
    bytes,
    source: { kind: 'sample', sampleId: sample.id },
  };
}

export function createBrowserPlatform(): Platform {
  const ai = createMockAiClient();

  return {
    kind: 'browser',
    samples: SAMPLE_DOCUMENTS,
    async openDocumentDialog() {
      const file = await pickPdfFile();
      if (!file) return null;
      return openLocalFile(file);
    },
    openDroppedFile: openLocalFile,
    openSample: openSampleDocument,
    async reopenRecent(recent: RecentDocument): Promise<OpenedDocument | null> {
      if (recent.source.kind === 'sample') {
        try {
          return await openSampleDocument(recent.source.sampleId);
        } catch {
          return null;
        }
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
    storage: createStorage(),
    secrets: createSecrets(),
    window: {
      minimize: () => undefined,
      toggleMaximize: () => undefined,
      close: () => undefined,
    },
    ai,
    demo: demoControls,
  };
}
