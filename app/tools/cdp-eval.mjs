import { setTimeout as sleep } from 'node:timers/promises';

const PORT = Number(process.env.XPDF_CDP_PORT ?? 9334);

async function findPage() {
  const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const targets = await response.json();
  return targets.find((target) => target.type === 'page');
}

const page = await findPage();
if (!page) throw new Error('no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let nextId = 0;
const pending = new Map();
const consoleLines = [];
ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
    return;
  }
  if (message.method === 'Log.entryAdded') {
    consoleLines.push(
      `[log:${message.params.entry?.level ?? 'info'}] ${message.params.entry?.text ?? ''}`,
    );
  }
  if (message.method === 'Runtime.consoleAPICalled') {
    consoleLines.push(
      `[${message.params.type}] ` +
        (message.params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' '),
    );
  }
  if (message.method === 'Runtime.exceptionThrown') {
    consoleLines.push(`[exception] ${message.params.exceptionDetails?.text}`);
  }
});

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    return `EXCEPTION: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`;
  }
  return result.result?.value;
}

await send('Runtime.enable');
await send('Log.enable');
const steps = JSON.parse(process.argv[2] ?? '[]');
for (const step of steps) {
  if (typeof step === 'string') {
    console.log('eval:', step.slice(0, 120));
    console.log(await evaluate(step));
  } else if (step && typeof step === 'object' && step.wait) {
    await sleep(step.wait);
  }
}
if (consoleLines.length > 0) {
  console.log('--- console ---');
  for (const line of consoleLines.slice(-40)) console.log(line);
}
ws.close();
