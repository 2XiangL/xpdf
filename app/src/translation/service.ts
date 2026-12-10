import type {
  AiClient,
  AiErrorKind,
  AiProfile,
  ContextMode,
  TargetLanguage,
} from '@/platform/types';
import { AiError } from '@/platform/types';
import {
  mapHttpError,
  NetworkError,
  ProviderHttpError,
  TimeoutError,
} from '@/providers/errors';
import { buildTranslationMessages, MAX_SELECTION_CHARS } from './prompt';

export interface TranslationRequest {
  profile: AiProfile | null;
  targetLanguage: TargetLanguage;
  contextMode: ContextMode;
  title: string;
  selection: string;
  paragraph: string | null;
  signal: AbortSignal;
}

export function assertSelectionWithinLimit(selection: string): void {
  if (selection.length > MAX_SELECTION_CHARS) {
    throw new AiError(
      'too-long',
      `Selection exceeds ${MAX_SELECTION_CHARS} characters`,
    );
  }
}

export function normalizeTranslationError(
  error: unknown,
  signal: AbortSignal,
): AiError {
  if (signal.aborted) {
    return new AiError('cancelled', 'Translation cancelled');
  }
  if (error instanceof AiError) return error;
  if (error instanceof ProviderHttpError) {
    return mapHttpError(error.status, error.body);
  }
  if (error instanceof TimeoutError) {
    return new AiError('timeout', error.message);
  }
  if (error instanceof NetworkError) {
    return new AiError('connection', error.message);
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new AiError('cancelled', 'Translation cancelled');
  }
  return new AiError(
    'protocol',
    error instanceof Error ? error.message : 'Unknown translation error',
  );
}

export function isConfigError(kind: AiErrorKind): boolean {
  return kind === 'not-configured' || kind === 'auth' || kind === 'model';
}

const IDLE_TIMEOUT_MS = 30_000;
const TOTAL_TIMEOUT_MS = 120_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function* translateSelection(
  request: TranslationRequest,
  ai: AiClient,
): AsyncGenerator<string, void, undefined> {
  if (!request.profile) {
    throw new AiError('not-configured', 'No active AI profile');
  }
  assertSelectionWithinLimit(request.selection);

  const messages = buildTranslationMessages({
    title: request.title,
    selection: request.selection,
    paragraph: request.paragraph,
    contextMode: request.contextMode,
    modelKind: request.profile.modelKind,
    targetLanguage: request.targetLanguage,
    customInstructions: request.profile.customInstructions,
  });

  // This generator owns the provider exchange: when translation stops for any
  // reason (completion, idle or total timeout, error, or an abandoned consumer)
  // the provider request is aborted so the transport closes its reader and any
  // pending await settles instead of leaking until the provider finishes.
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  if (request.signal.aborted) controller.abort();
  else request.signal.addEventListener('abort', forwardAbort, { once: true });

  const iterator = ai
    .streamText({
      profile: request.profile,
      messages,
      targetLanguage: request.targetLanguage,
      signal: controller.signal,
    })
    [Symbol.asyncIterator]();

  let received = false;
  let completed = false;
  const startedAt = Date.now();
  try {
    for (;;) {
      if (Date.now() - startedAt > TOTAL_TIMEOUT_MS) {
        throw new TimeoutError('The translation request exceeded its time limit');
      }
      const next = await withTimeout(
        iterator.next(),
        IDLE_TIMEOUT_MS,
        'The provider stopped responding',
      );
      if (next.done) {
        completed = true;
        break;
      }
      received = true;
      yield next.value;
    }
  } catch (error) {
    throw normalizeTranslationError(error, request.signal);
  } finally {
    request.signal.removeEventListener('abort', forwardAbort);
    if (!completed) controller.abort();
    const returned = iterator.return?.();
    if (returned) await returned.catch(() => undefined);
  }

  if (!received) {
    throw new AiError('empty', 'The provider returned no content');
  }
}
