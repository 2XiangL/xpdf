import type { PDFDocumentProxy, PDFDocumentLoadingTask } from 'pdfjs-dist';
import { pdfjsWasmUrl } from '@/pdf/pdfjsAssets';
import { pdfjsLib } from '@/pdf/pdfjs';

interface LoadedDocument {
  document: PDFDocumentProxy;
  loadingTask: PDFDocumentLoadingTask;
  pageCount: number;
}

const loaded = new Map<string, LoadedDocument>();

export async function loadPdf(opened: {
  docId: string;
  bytes: ArrayBuffer;
}): Promise<LoadedDocument> {
  const existing = loaded.get(opened.docId);
  if (existing) return existing;
  const task = pdfjsLib.getDocument({
    data: opened.bytes.slice(0),
    wasmUrl: pdfjsWasmUrl(window.location.href),
  });
  const document = await task.promise;
  const entry: LoadedDocument = {
    document,
    loadingTask: task,
    pageCount: document.numPages,
  };
  loaded.set(opened.docId, entry);
  return entry;
}

export function getLoadedDocument(docId: string): PDFDocumentProxy | undefined {
  return loaded.get(docId)?.document;
}

export function forgetDocument(docId: string): void {
  const entry = loaded.get(docId);
  if (!entry) return;
  loaded.delete(docId);
  void entry.loadingTask.destroy();
}
