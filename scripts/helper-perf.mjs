// PF-3 end to end: the Windows helper answers the page's writes, and the perf log
// gets a `helper` line out of each answer's Server-Timing. `serve.py` runs here
// under python3, from a copy beside a copy of `dist/` as `web/`, over a scratch
// folder; touching the copy mid-run is what a bundle update does to a helper
// that keeps running, so the lines after it must say `stale`. Prints the lines
// and exits non-zero when one of them is missing.
//
//   NODE_PATH=/home/nam/.npm/_npx/e41f203b7505f1fb/node_modules node scripts/helper-perf.mjs

import { spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE_URL, PORT, ROOT_DIR, buildIfNeeded, playwright } from './lib/harness.mjs';

const DEVICE = '4e1fe700';
const TITLE = 'Written through the helper';

await buildIfNeeded({ force: true });
const dir = mkdtempSync(join(tmpdir(), 'helper-perf-'));
const serve = join(dir, 'serve.py');
const folder = join(dir, 'folder');
copyFileSync(join(ROOT_DIR, 'packaging', 'windows', 'serve.py'), serve);
// A copy, not a link: serve.py resolves every path and refuses one outside `web/`.
cpSync(join(ROOT_DIR, 'dist'), join(dir, 'web'), { recursive: true });
mkdirSync(folder);

const helper = spawn('python3', [serve, '--folder', folder, '--port', String(PORT), '--no-browser'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve, reject) => {
  helper.stdout.on('data', (chunk) => String(chunk).includes('checklist:') && resolve());
  helper.on('exit', (code) => reject(new Error(`serve.py exited with ${code}`)));
});

const browser = await playwright().chromium.launch();
let lines = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript((device) => {
    localStorage.setItem('checklist.device', device);
    localStorage.setItem('checklist.perflog', '1');
  }, DEVICE);
  const page = await context.newPage();
  await page.goto(BASE_URL);
  await page.waitForSelector('[data-testid="tree"]', { state: 'attached' }); // an empty tree has no height
  const own = join(folder, `checklist.${DEVICE}.ops.jsonl`);
  // D-5 names the device on its first write, so the file appears without an edit.
  for (let i = 0; i < 50 && !existsSync(own); i++) await page.waitForTimeout(100);

  // A bundle update, as far as the running helper can tell.
  const later = new Date(Date.now() + 60_000);
  utimesSync(serve, later, later);

  const line = page.locator('[data-testid="page-header"] [data-testid="quick-add"]:visible');
  await line.fill(TITLE);
  await line.press('Enter');
  for (let i = 0; i < 50 && !readFileSync(own, 'utf8').includes(TITLE); i++) await page.waitForTimeout(100);

  // What App.svelte's `hidden()` does on the way out: the perf log lands in the folder.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  const perf = join(folder, `checklist.${DEVICE}.perf.jsonl`);
  for (let i = 0; i < 50 && !existsSync(perf); i++) await page.waitForTimeout(100);
  lines = readFileSync(perf, 'utf8')
    .trim()
    .split('\n')
    .map((text) => JSON.parse(text))
    .filter((entry) => entry.k === 'helper');
} finally {
  await browser.close();
  helper.kill();
}

for (const entry of lines) console.log(JSON.stringify(entry));
const checks = [
  ['the info answer names the code', lines.some((e) => e.n === '/folder/info' && e.helper && !e.stale)],
  ['a write says how its rename went', lines.some((e) => e.n.endsWith('.ops.jsonl') && e.tries === 1 && 'replace' in e)],
  ['a write after the update says stale', lines.some((e) => e.n.endsWith('.ops.jsonl') && e.stale)],
];
for (const [name, ok] of checks) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
console.log(`scratch folder: ${dir}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
