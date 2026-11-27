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
    targetLanguage: request.targetLanguage,
    customInstructions: request.profile.customInstructions,
  });

  let received = false;
  try {
    for await (const delta of ai.streamText({
      profile: request.profile,
      messages,
      targetLanguage: request.targetLanguage,
      signal: request.signal,
    })) {
      received = true;
      yield delta;
    }
  } catch (error) {
    throw normalizeTranslationError(error, request.signal);
  }

  if (!received) {
    throw new AiError('empty', 'The provider returned no content');
  }
}
