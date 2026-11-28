import { setTimeout as sleep } from 'node:timers/promises';
import { join, resolve } from 'node:path';
import { Cdp, launchChrome } from './cdp-client.mjs';

const APP_URL = process.env.XPDF_URL ?? 'http://localhost:5173';
const OUT_DIR = resolve(process.env.XPDF_SHOTS ?? '.screenshots');
const PORT = Number(process.env.XPDF_CDP_PORT ?? 9333);
const EXTERNAL = process.env.XPDF_CDP_EXTERNAL === '1';
const EXPECT_ERROR = process.env.XPDF_EXPECT_ERROR === '1';
const USER_DATA_DIR = resolve('.chrome-temp-cdp');

async function shot(cdp, name) {
  console.log('screenshot:', await cdp.screenshot(join(OUT_DIR, name)));
}

async function main() {
  let chrome = null;
  if (!EXTERNAL) {
    chrome = launchChrome({ port: PORT, userDataDir: USER_DATA_DIR });
  }

  try {
    const cdp = await Cdp.connect(PORT);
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
    await shot(cdp, '01-home.png');

    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent.includes('Reading with AI'));
      if (button) button.click();
      return Boolean(button);
    })()`);

    await cdp.waitFor("document.querySelector('[data-page-index] canvas')?.width > 0", 30000, 'reader canvas');
    await sleep(1200);
    await shot(cdp, '02-reader.png');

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
    await shot(cdp, '03-selection-toolbar.png');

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
    await shot(cdp, '04-translation-card.png');

    if (EXPECT_ERROR) {
      await cdp.waitFor(
        "document.querySelector('[data-testid=\"translation-card\"]')?.dataset.cardStatus === 'error'",
        30000,
        'translation error card',
      );
      await sleep(400);
      await shot(cdp, '05-translation-error.png');
    } else {
      await cdp.waitFor(
        "document.querySelector('[data-testid=\"translation-card\"]')?.dataset.cardStatus === 'complete'",
        30000,
        'translation complete',
      );
      await sleep(500);
      await shot(cdp, '05-translation-complete.png');

      await cdp.evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((element) => element.textContent.includes('固定到面板'));
        if (button) button.click();
        return Boolean(button);
      })()`);
      await sleep(800);
      await shot(cdp, '06-translation-pinned.png');
    }

    await cdp.send('Page.navigate', { url: `${APP_URL}/?route=settings&tab=ai` });
    await cdp.waitFor("document.body.innerText.includes('添加配置')", 20000, 'ai settings');
    await sleep(500);
    await shot(cdp, '07-settings-ai.png');

    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent.includes('添加配置'));
      if (button) button.click();
      return Boolean(button);
    })()`);
    await sleep(600);
    await shot(cdp, '07b-settings-ai-form.png');

    await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent.trim() === '通用');
      if (button) button.click();
      return Boolean(button);
    })()`);
    await sleep(600);
    await shot(cdp, '08-settings-general.png');

    await cdp.send('Page.navigate', { url: `${APP_URL}/?sample=sample-long` });
    await cdp.waitFor("document.querySelectorAll('[data-page-index]').length >= 3", 30000, 'long reader');
    await sleep(1500);
    await shot(cdp, '09-reader-long.png');

    if (cdp.consoleLines.length > 0) {
      console.log('--- console output ---');
      for (const line of cdp.consoleLines.slice(-40)) console.log(line);
    }
    cdp.close();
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
