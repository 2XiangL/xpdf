// Builds the portable Windows distribution of XPDF.
//
//   node tools/package-portable.mjs            # folder + zip
//   node tools/package-portable.mjs --no-zip   # folder only
//
// Output (gitignored):
//   release/XPDF-<version>-win-x64/        runnable app directory
//   release/XPDF-<version>-win-x64.zip     the distribution file to hand out
//
// The Electron runtime is copied from node_modules/electron, the renderer from
// dist/ (run `pnpm build` first), and electron/main.cjs + preload.cjs next to it.
// electron/main.cjs needs only Electron and node built-ins, so the package
// carries no node_modules. There is no installer and no code signing in this
// first cut: it is a portable folder you unzip and run.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
const version = packageJson.version ?? '0.0.0';
const wantZip = !process.argv.includes('--no-zip');

const rendererDist = path.join(appRoot, 'dist');
const electronDist = path.dirname(require('electron'));
const releaseRoot = path.join(appRoot, 'release');
const stageName = `XPDF-${version}-win-x64`;
const stageDir = path.join(releaseRoot, stageName);
const zipPath = path.join(releaseRoot, `${stageName}.zip`);

function fail(message) {
  console.error(`[package] ${message}`);
  process.exit(1);
}

function megabytes(target) {
  const walk = (entry) => {
    const stats = statSync(entry);
    if (!stats.isDirectory()) return stats.size;
    return require('node:fs')
      .readdirSync(entry)
      .reduce((sum, child) => sum + walk(path.join(entry, child)), 0);
  };
  return `${(walk(target) / 1024 / 1024).toFixed(0)} MB`;
}

if (!existsSync(path.join(rendererDist, 'index.html'))) {
  fail('renderer build missing — run `pnpm build` first');
}
if (!existsSync(path.join(electronDist, 'electron.exe'))) {
  fail('Electron runtime missing from node_modules — run `pnpm install` first');
}

console.log(`[package] staging ${stageName}`);
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

// 1. the runtime
cpSync(electronDist, stageDir, { recursive: true });
// No app in this folder: drop the fallback app so a bad package fails loudly.
rmSync(path.join(stageDir, 'resources', 'default_app.asar'), { force: true });

// 2. the app payload
const appDir = path.join(stageDir, 'resources', 'app');
mkdirSync(path.join(appDir, 'electron'), { recursive: true });
writeFileSync(
  path.join(appDir, 'package.json'),
  `${JSON.stringify(
    {
      name: 'xpdf',
      productName: 'XPDF',
      version,
      description: 'AI-first PDF reader with select-to-translate',
      main: 'electron/main.cjs',
      private: true,
    },
    null,
    2,
  )}\n`,
);
cpSync(path.join(appRoot, 'electron'), path.join(appDir, 'electron'), { recursive: true });
cpSync(rendererDist, path.join(appDir, 'dist'), { recursive: true });

// 3. rename the launcher
renameSync(path.join(stageDir, 'electron.exe'), path.join(stageDir, 'XPDF.exe'));

// 4. readme + fallback launcher for hosts that block Chromium's sandbox
writeFileSync(
  path.join(stageDir, 'README-PORTABLE.txt'),
  [
    `XPDF ${version} — portable Windows build (x64)`,
    '',
    'Run XPDF.exe.',
    '',
    "If no window appears (the process exits immediately), this machine blocks",
    'Chromium\'s sandbox. Run XPDF-no-sandbox.cmd instead: it starts the same app',
    'with --no-sandbox --disable-gpu.',
    '',
    'Where things live',
    '- Everything is self-contained in this folder. Deleting the folder removes the app.',
    '- Settings, provider profiles, encrypted API keys and recents live in',
    '  %APPDATA%\\XPDF. Set XPDF_USER_DATA=<dir> to use another profile folder.',
    '- Bundled sample PDFs: resources\\app\\dist\\samples — they are also listed on the',
    '  Home screen, so translate works without opening a file.',
    '- AI features need a provider profile: Settings -> AI -> add a profile, paste a',
    '  key, Test connection, Save. Nothing leaves the machine until you translate.',
    '',
    'Not in this build',
    '- No installer, no Start-menu entry, no code signing (SmartScreen will warn).',
    '- Default Electron icon.',
    '',
  ].join('\r\n'),
);
writeFileSync(
  path.join(stageDir, 'XPDF-no-sandbox.cmd'),
  [
    '@echo off',
    "rem Fallback launcher for machines where Chromium's sandbox cannot start.",
    'start "" "%~dp0XPDF.exe" --no-sandbox --disable-gpu',
    '',
  ].join('\r\n'),
);

console.log(`[package] folder ready: ${stageDir} (${megabytes(stageDir)})`);

if (wantZip) {
  rmSync(zipPath, { force: true });
  const tar = spawnSync(
    'tar',
    ['-a', '-c', '-f', zipPath, '-C', releaseRoot, stageName],
    { stdio: 'inherit' },
  );
  if (tar.status !== 0) fail(`archiving failed (tar exit ${tar.status})`);
  console.log(`[package] distribution file: ${zipPath} (${megabytes(zipPath)})`);
}

console.log('[package] done');
