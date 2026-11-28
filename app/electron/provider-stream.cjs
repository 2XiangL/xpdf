'use strict';

/**
 * One provider HTTP exchange, reported to the renderer as it happens.
 *
 * The stream loop is deliberately separate from Electron IPC so it can be
 * driven by a fake fetch in unit tests. It never throws for provider or
 * transport failures: HTTP failures, an empty body and network errors all
 * arrive as error events, and cancellation ends the exchange with a single
 * done event (the renderer has already abandoned the request).
 *
 * `startProviderStream` returns a completion handle immediately; the request
 * starts without waiting for the provider response, which is what makes
 * desktop streaming incremental instead of one buffered burst.
 */

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

async function runProviderStream({ fetchImpl, url, headers, body, signal, emit }) {
  if (signal?.aborted) {
    emit({ type: 'done' });
    return;
  }
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body,
      signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      emit({ type: 'error', status: response.status, body: text });
      return;
    }
    if (!response.body) {
      emit({
        type: 'error',
        status: 502,
        body: 'The provider returned an empty response body',
      });
      return;
    }
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || signal?.aborted) break;
        if (value) emit({ type: 'chunk', chunk: value });
      }
    } finally {
      // Release the provider connection when the reader was abandoned early.
      if (signal?.aborted) {
        try {
          await reader.cancel();
        } catch {
          // The body may already be closed; nothing else to release.
        }
      }
    }
    emit({ type: 'done' });
  } catch (error) {
    if (signal?.aborted) emit({ type: 'done' });
    else emit({ type: 'error', status: 0, body: describeError(error) });
  }
}

function startProviderStream(options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    completion: runProviderStream({ ...options, fetchImpl }),
  };
}

module.exports = { startProviderStream, runProviderStream };
