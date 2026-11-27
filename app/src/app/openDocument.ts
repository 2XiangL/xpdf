import type { OpenedDocument } from '@/platform/types';
import { loadPdf } from '@/reader/documents';
import { useReaderStore } from '@/reader/store';
import { useRecentsStore } from '@/recents/store';
import { useAppStore } from './store';

async function makeThumbnail(document_: Awaited<ReturnType<typeof loadPdf>>['document']): Promise<string | null> {
  try {
    const page = await document_.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = 140 / base.width;
    const viewport = page.getViewport({ scale });
    const canvas = window.document.createElement('canvas');
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    const context = canvas.getContext('2d');
    if (!context) return null;
    await page.render({
      canvas,
      viewport,
      transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
    }).promise;
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return null;
  }
}

export async function openDocument(
  document: OpenedDocument,
  options?: { startPage?: number },
): Promise<void> {
  const loaded = await loadPdf(document);
  useReaderStore.getState().openTab({
    docId: document.docId,
    title: document.title,
    pageCount: loaded.pageCount,
    startPage: options?.startPage ?? 1,
  });
  useRecentsStore.getState().remember(document);
  useAppStore.getState().navigate('reader');

  const thumbnail = await makeThumbnail(loaded.document);
  if (thumbnail) {
    useRecentsStore.getState().setThumbnail(document.docId, thumbnail);
  }
}
