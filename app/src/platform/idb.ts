const DB_NAME = 'xpdf-demo';
const DB_VERSION = 1;
const STORE_NAME = 'documents';

export interface StoredDocumentBytes {
  title: string;
  bytes: ArrayBuffer;
}

let databasePromise: Promise<IDBDatabase> | null = null;

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB could not be opened'));
  });
  return databasePromise;
}

function runRequest<T>(
  mode: IDBTransactionMode,
  exec: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, mode);
        const request = exec(transaction.objectStore(STORE_NAME));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(request.error ?? new Error('IndexedDB request failed'));
      }),
  );
}

export async function putDocumentBytes(
  id: string,
  document: StoredDocumentBytes,
): Promise<void> {
  if (!hasIndexedDb()) return;
  await runRequest('readwrite', (store) => store.put(document, id));
}

export async function getDocumentBytes(
  id: string,
): Promise<StoredDocumentBytes | undefined> {
  if (!hasIndexedDb()) return undefined;
  return runRequest<StoredDocumentBytes | undefined>('readonly', (store) =>
    store.get(id),
  );
}

export async function deleteDocumentBytes(id: string): Promise<void> {
  if (!hasIndexedDb()) return;
  await runRequest('readwrite', (store) => store.delete(id));
}
