// Attaches to an already-running Chrome DevTools target and evaluates steps.
//
//   node tools/cdp-eval.mjs '[
//     "document.title",
//     { "screenshot": "shot.png" },
//     { "wait": 500 }
//   ]'
//
// Env: XPDF_CDP_PORT (default 9334), XPDF_SHOTS (screenshot directory).
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Cdp } from './cdp-client.mjs';

const PORT = Number(process.env.XPDF_CDP_PORT ?? 9334);
const OUT_DIR = process.env.XPDF_SHOTS ?? '.screenshots';

const cdp = await Cdp.connect(PORT);
await cdp.send('Runtime.enable');
await cdp.send('Log.enable');
await cdp.send('Page.enable');
cdp.on('Log.entryAdded', (params) => {
  cdp.consoleLines.push(
    `[log:${params.entry?.level ?? 'info'}] ${params.entry?.text ?? ''}`,
  );
});

const steps = JSON.parse(process.argv[2] ?? '[]');
for (const step of steps) {
  if (typeof step === 'string') {
    console.log('eval:', step.slice(0, 120));
    try {
      console.log(await cdp.evaluate(step));
    } catch (error) {
      console.log('EXCEPTION:', error.message);
    }
  } else if (step && typeof step === 'object' && step.screenshot) {
    console.log('screenshot:', await cdp.screenshot(join(OUT_DIR, step.screenshot)));
  } else if (step && typeof step === 'object' && step.wait) {
    await sleep(step.wait);
  }
}
if (cdp.consoleLines.length > 0) {
  console.log('--- console ---');
  for (const line of cdp.consoleLines.slice(-40)) console.log(line);
}
cdp.close();