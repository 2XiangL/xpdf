import { spawn } from 'node:child_process';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { dirname, join, resolve } from 'node:path';

const APP_URL = process.env.XPDF_URL ?? 'http://localhost:5173';
const OUT_DIR = resolve(process.env.XPDF_SHOTS ?? '.screenshots');
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];
const CHROME = process.env.CHROME_PATH ?? CHROME_CANDIDATES.find((path) => existsSync(path));
if (!CHROME) throw new Error('Chrome or Edge not found');
const PORT = Number(process.env.XPDF_CDP_PORT ?? 9333);
const EXTERNAL = process.env.XPDF_CDP_EXTERNAL === '1';
const EXPECT_ERROR = process.env.XPDF_EXPECT_ERROR === '1';
const USER_DATA_DIR = resolve('.chrome-temp-cdp');

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.consoleLines = [];
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
        return;
      }
      if (message.method === 'Runtime.consoleAPICalled') {
        const text = (message.params.args ?? [])
          .map((arg) => arg.value ?? arg.description ?? '')
          .join(' ');
        this.consoleLines.push(`[${message.params.type}] ${text}`);
      }
      if (message.method === 'Runtime.exceptionThrown') {
        this.consoleLines.push(
          `[exception] ${message.params.exceptionDetails?.exception?.description ?? 'unknown'}`,
        );
      }
      for (const handler of this.handlers.get(message.method) ?? []) {
        handler(message.params);
      }
    });
  }

  send(method, params = {}) {
    return new Promise((resolvePromise, rejectPromise) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, handler) {
    const existing = this.handlers.get(method) ?? [];
    existing.push(handler);
    this.handlers.set(method, existing);
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
    }
    return result.result?.value;
  }

  async waitFor(expression, timeoutMs = 20000, label = expression) {
    const startedAt = Date.now();
    let lastError = null;
    while (Date.now() - startedAt < timeoutMs) {
      try {
        const value = await this.evaluate(expression);
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(150);
    }
    throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
  }

  async screenshot(name) {
    const result = await this.send('Page.captureScreenshot', { format: 'png' });
    const path = join(OUT_DIR, name);
    writeFileSync(path, Buffer.from(result.data, 'base64'));
    console.log(`screenshot: ${path}`);
  }
}

async function waitForDevtools() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 20000) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // devtools not ready yet
    }
    await sleep(200);
  }
  throw new Error('Chrome DevTools did not become ready');
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  let chrome = null;
  if (!EXTERNAL) {
    chrome = spawn(
      CHROME,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        `--remote-debugging-port=${PORT}`,
        `--user-data-dir=${USER_DATA_DIR}`,
        'about:blank',
      ],
      { stdio: 'ignore', detached: false },
    );
  }

  try {
    const wsUrl = await waitForDevtools();
    const ws = new WebSocket(wsUrl);
    await new Promise((resolvePromise, rejectPromise) => {
      ws.addEventListener('open', resolvePromise, { once: true });
      ws.addEventListener('error', rejectPromise, { once: true });
    });
    const cdp = new Cdp(ws);
    cdp.on('Runtime.exceptionThrown', (params) => {
      console.error('page exception:', params.exceptionDetails?.text);
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url: `${APP_URL}/` });
    await cdp.waitFor("document.body && document.body.innerText.includes('打开 PDF')", 20000, 'home');
    const hostMode = await cdp.evaluate(`(() => {
      if (window.xpdfHost) return 'electron';
      const preferences = {
        version: 1,
        data: {
          uiLanguage: 'zh-CN',
          targetLanguage: 'zh-CN',
          contextMode: 'paragraph',
          activeProfileId: 'demo-profile',
          profiles: [
            {
              id: 'demo-profile',
              name: 'DeepSeek',
              presetId: 'deepseek',
              protocol: 'openai-chat',
              baseUrl: 'https://api.deepseek.com/v1',
              model: 'deepseek-chat',
              customInstructions: '',
              createdAt: 0,
              updatedAt: 0,
            },
          ],
        },
      };
      window.localStorage.setItem('xpdf.preferences', JSON.stringify(preferences));
      window.location.reload();
      return 'browser';
    })()`);
    console.log('host mode:', hostMode);
    await cdp.waitFor("document.body && document.body.innerText.includes('AI 已就绪')", 20000, 'configured home');
    await sleep(700);
    await cdp.screenshot('01-home.png');

    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent.includes('Reading with AI'));
      if (button) button.click();
      return Boolean(button);
    })()`);

    await cdp.waitFor("document.querySelector('[data-page-index] canvas')?.width > 0", 30000, 'reader canvas');
    await sleep(1200);
    await cdp.screenshot('02-reader.png');

    const selected = await cdp.evaluate(`(() => {
      const page = document.querySelector('[data-page-index]');
      if (!page) return 'no-page';
      const spans = [...page.querySelectorAll('.textLayer span')];
      const span = spans.find((element) => (element.textContent ?? '').trim().length > 40);
      if (!span || !span.firstChild) return 'no-span';
      const text = span.textContent;
      const range = document.createRange();
      range.setStart(span.firstChild, 0);
      range.setEnd(span.firstChild, Math.min(text.length, 60));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const scroll = page.closest('.overflow-auto') ?? document.body;
      scroll.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      return text.slice(0, 60);
    })()`);
    console.log('selected text:', selected);

    await cdp.waitFor(
      "[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === '翻译')",
      15000,
      'mini toolbar',
    );
    await cdp.screenshot('03-selection-toolbar.png');

    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent.trim() === '翻译');
      if (button) button.click();
      return Boolean(button);
    })()`);

    await cdp.waitFor(
      "Boolean(document.querySelector('[data-testid=\"translation-card\"]'))",
      15000,
      'translation card',
    );
    await sleep(500);
    await cdp.screenshot('04-translation-card.png');

    if (EXPECT_ERROR) {
      await cdp.waitFor(
        "document.querySelector('[data-testid=\"translation-card\"]')?.dataset.cardStatus === 'error'",
        30000,
        'translation error card',
      );
      await sleep(400);
      await cdp.screenshot('05-translation-error.png');
    } else {
      await cdp.waitFor(
        "document.querySelector('[data-testid=\"translation-card\"]')?.dataset.cardStatus === 'complete'",
        30000,
        'translation complete',
      );
      await sleep(500);
      await cdp.screenshot('05-translation-complete.png');

      await cdp.evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((element) => element.textContent.includes('固定到面板'));
        if (button) button.click();
        return Boolean(button);
      })()`);
      await sleep(800);
      await cdp.screenshot('06-translation-pinned.png');
    }

    await cdp.send('Page.navigate', { url: `${APP_URL}/?route=settings&tab=ai` });
    await cdp.waitFor("document.body.innerText.includes('添加配置')", 20000, 'ai settings');
    await sleep(500);
    await cdp.screenshot('07-settings-ai.png');

    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent.includes('添加配置'));
      if (button) button.click();
      return Boolean(button);
    })()`);
    await sleep(600);
    await cdp.screenshot('07b-settings-ai-form.png');

    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent.trim() === '通用');
      if (button) button.click();
      return Boolean(button);
    })()`);
    await sleep(600);
    await cdp.screenshot('08-settings-general.png');

    await cdp.send('Page.navigate', { url: `${APP_URL}/?sample=sample-long` });
    await cdp.waitFor("document.querySelectorAll('[data-page-index]').length >= 3", 30000, 'long reader');
    await sleep(1500);
    await cdp.screenshot('09-reader-long.png');

    if (cdp.consoleLines.length > 0) {
      console.log('--- console output ---');
      for (const line of cdp.consoleLines.slice(-40)) console.log(line);
    }
    ws.close();
  } finally {
    if (chrome) {
      chrome.kill();
      await sleep(400);
      try {
        process.kill(chrome.pid);
      } catch {
        // already gone
      }
    }
  }
  console.log('done');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
