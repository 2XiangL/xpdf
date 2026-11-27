import { AiError } from '@/platform/types';

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string) {
    super(`Provider responded with HTTP ${status}`);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.body = body;
  }
}

export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

export class TimeoutError extends Error {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function extractProviderMessage(body: string): string | null {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      const error = record.error;
      if (typeof error === 'object' && error !== null) {
        const message = (error as Record<string, unknown>).message;
        if (typeof message === 'string') return message.slice(0, 500);
      }
      if (typeof error === 'string') return error.slice(0, 500);
      if (typeof record.message === 'string') return record.message.slice(0, 500);
    }
  } catch {
    // Not JSON; fall through and return a trimmed body.
  }
  return body.replace(/\s+/g, ' ').trim().slice(0, 500) || null;
}

export function mapHttpError(status: number, body: string): AiError {
  const detail = extractProviderMessage(body) ?? undefined;
  if (status === 401 || status === 403) {
    return new AiError('auth', `Authentication failed (${status})`, { status, detail });
  }
  if (status === 404) {
    return new AiError('model', `Model not found (${status})`, { status, detail });
  }
  if (status === 413) {
    return new AiError('too-long', `Request too large (${status})`, { status, detail });
  }
  if (status === 429) {
    return new AiError('rate-limit', 'Rate limited', { status, detail });
  }
  if (status === 400) {
    const kind = /model|not found|does not exist/i.test(body) ? 'model' : 'provider';
    return new AiError(kind, detail ?? 'Bad request', { status, detail });
  }
  if (status >= 500) {
    return new AiError('provider', `Provider error (${status})`, { status, detail });
  }
  return new AiError('provider', `Unexpected provider response (${status})`, { status, detail });
}
