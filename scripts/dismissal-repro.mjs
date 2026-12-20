// A dismissed conflict row coming back — requirements.md §15 row 12, PF-2.
// Seeds a device and a peer whose title write races it, dismisses the one
// conflict row, then reloads while still on `#/conflicts`. Prints PF-2's
// `dismissal` lines from the perf log and exits non-zero while the row is back.
//
//   NODE_PATH=/home/nam/.npm/_npx/e41f203b7505f1fb/node_modules node scripts/dismissal-repro.mjs

import { BASE_URL, buildIfNeeded, peerLog, playwright, seedInto, startPreview } from './lib/harness.mjs';

const PERF_FILE = 'checklist:folder:checklist.5eed0001.perf.jsonl';
const peer = peerLog();

/** What `hidden()` in App.svelte does on the way out: the perf log lands in the folder. */
async function perfLines(page) {
  // The reload's own hide already wrote one, without anything after the reload in it.
  await page.evaluate((key) => {
    localStorage.removeItem(key);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  }, PERF_FILE);
  await page.waitForFunction((key) => localStorage.getItem(key) !== null, PERF_FILE);
  const text = await page.evaluate((key) => localStorage.getItem(key), PERF_FILE);
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((line) => line.k === 'dismissal');
}

await buildIfNeeded({ force: true });
const server = await startPreview();
const browser = await playwright().chromium.launch();
let back = true;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await seedInto(context);
  await context.addInitScript(
    ([name, text]) => {
      if (localStorage.getItem(`checklist:folder:${name}`) !== null) return;
      localStorage.setItem(`checklist:folder:${name}`, text);
      localStorage.setItem('checklist.perflog', '1');
    },
    [peer.name, peer.text],
  );
  const page = await context.newPage();

  await page.goto(`${BASE_URL}#/conflicts`);
  await page.waitForSelector('[data-testid="conflict-row"]', { timeout: 10_000 });
  await page.locator('[data-testid="conflict-dismiss"]').first().click();
  await page.waitForSelector('[data-testid="conflicts-empty"]');
  console.log('dismissed the row; reloading on #/conflicts');

  await page.reload();
  await page.waitForSelector('[data-testid="conflicts-page"]');
  // Long enough for the first cycle to have read the peer, which is what re-derives the row.
  await page.waitForTimeout(2_000);
  back = (await page.locator('[data-testid="conflict-row"]').count()) > 0;
  console.log(back ? 'the dismissed row is BACK' : 'the row stayed dismissed');

  for (const line of await perfLines(page)) console.log(JSON.stringify(line));
} finally {
  await browser.close();
  await server.stop();
}
process.exit(back ? 1 : 0);
