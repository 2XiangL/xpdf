import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.MOCK_PROVIDER_PORT ?? 8790);
// Delay between streamed chunks. Raise it to prove that a long translation
// with regular data keeps streaming past the old accidental 30 s cap.
const CHUNK_DELAY_MS = Number(process.env.MOCK_PROVIDER_DELAY_MS ?? 50);
const LOG_FILE = fileURLToPath(new URL('./mock-provider.log', import.meta.url));
const CHUNKS = ['这是一个', '由本地', '模拟服务', '返回的', '流式翻译', '结果。', '\n\n', '它验证了', '主进程中的', '密钥注入', '与流式传输。'];

function log(entry) {
  appendFileSync(LOG_FILE, `${JSON.stringify(entry)}\n`);
}

function sse(res, payload, event) {
  if (event) res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => {
    body += chunk;
  });
  request.on('end', () => {
    log({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization ?? null,
      anthropicKey: request.headers['x-api-key'] ?? null,
      authorizationPresent: Boolean(request.headers.authorization || request.headers['x-api-key']),
      bodyPreview: body.slice(0, 300),
    });

    if (request.method === 'GET' && request.url?.endsWith('/models')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'mock-model' }, { id: 'mock-model-mini' }] }));
      return;
    }

    if (request.method === 'POST' && request.url?.includes('/chat/completions')) {
      if (!request.headers.authorization?.startsWith('Bearer ')) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'missing key' } }));
        return;
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      let index = 0;
      const timer = setInterval(() => {
        if (index >= CHUNKS.length) {
          clearInterval(timer);
          response.write('data: [DONE]\n\n');
          response.end();
          return;
        }
        sse(response, {
          id: 'mock',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { content: CHUNKS[index++] } }],
        });
      }, CHUNK_DELAY_MS);
      return;
    }

    if (request.method === 'POST' && request.url?.includes('/messages')) {
      if (!request.headers['x-api-key']) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'missing key' } }));
        return;
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      let index = 0;
      const timer = setInterval(() => {
        if (index >= CHUNKS.length) {
          clearInterval(timer);
          sse(response, { type: 'message_stop' }, 'message_stop');
          response.end();
          return;
        }
        sse(
          response,
          {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: CHUNKS[index++] },
          },
          'content_block_delta',
        );
      }, CHUNK_DELAY_MS);
      return;
    }

    if (request.method === 'POST' && request.url?.includes('/responses')) {
      if (!request.headers.authorization?.startsWith('Bearer ')) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'missing key' } }));
        return;
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      let index = 0;
      const timer = setInterval(() => {
        if (index >= CHUNKS.length) {
          clearInterval(timer);
          sse(response, { type: 'response.completed' }, 'response.completed');
          response.end();
          return;
        }
        sse(
          response,
          { type: 'response.output_text.delta', delta: CHUNKS[index++] },
          'response.output_text.delta',
        );
      }, CHUNK_DELAY_MS);
      return;
    }

    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock provider listening on http://127.0.0.1:${PORT}`);
});
