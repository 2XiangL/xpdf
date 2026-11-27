import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const distDir = path.dirname(electronPath);
const versionFile = path.join(distDir, 'version');
const version = existsSync(versionFile)
  ? readFileSync(versionFile, 'utf8').trim()
  : 'unknown';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheRoot = path.join(appRoot, '.electron-bin');
const binaryName = process.platform === 'win32' ? 'electron.exe' : 'electron';
const binaryPath = path.join(cacheRoot, version, binaryName);

if (!existsSync(binaryPath)) {
  // Some sandboxed hosts reject executing the Electron binary from
  // node_modules; a copy under a plain directory avoids that restriction and
  // is reused across launches.
  try {
    for (const entry of readdirSync(cacheRoot)) {
      if (entry !== version) {
        rmSync(path.join(cacheRoot, entry), { recursive: true, force: true });
      }
    }
  } catch {
    // Cache directory does not exist yet.
  }
  mkdirSync(path.join(cacheRoot, version), { recursive: true });
  cpSync(distDir, path.join(cacheRoot, version), { recursive: true });
}

const appArgs = process.argv.slice(2);
const baseEnv = { ...process.env };
delete baseEnv.ELECTRON_RUN_AS_NODE;
if (!baseEnv.XPDF_USER_DATA) {
  baseEnv.XPDF_USER_DATA = path.join(appRoot, '.electron-userdata');
}

const CRASH_CODES = new Set([2147483651, -2147483645, -1073741819, 3221225477]);

function run(extraArgs) {
  return new Promise((resolvePromise) => {
    const startedAt = Date.now();
    const child = spawn(binaryPath, [...appArgs, ...extraArgs], {
      stdio: 'inherit',
      env: baseEnv,
    });
    child.on('close', (code) => {
      resolvePromise({ code: code ?? 0, durationMs: Date.now() - startedAt });
    });
  });
}

const first = await run([]);
const crashedDuringStartup =
  first.durationMs < 20000 && CRASH_CODES.has(first.code);

if (crashedDuringStartup) {
  console.warn(
    '[xpdf] Electron crashed during startup without a sandbox fallback; retrying with --no-sandbox (this host appears to restrict Chromium sandbox initialization).',
  );
  const second = await run(['--no-sandbox', '--disable-gpu']);
  process.exit(second.code);
}

process.exit(first.code);
