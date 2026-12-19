// Two tabs on one origin: an edit in each, then a reload of the second —
// requirements.md §15 deviation 8. Prints what the shared device file holds at
// each step and exits non-zero while the first tab's edit is lost.
//
//   NODE_PATH=/home/nam/.npm/_npx/e41f203b7505f1fb/node_modules node scripts/two-tabs.mjs

import { BASE_URL, buildIfNeeded, playwright, seedInto, startPreview } from './lib/harness.mjs';

const FILE = 'checklist:folder:checklist.5eed0001.ops.jsonl';
const A = 'Task A from tab 1';
const B = 'Task B from tab 2';

const file = (page) => page.evaluate((key) => localStorage.getItem(key) ?? '', FILE);
const titles = (page) =>
  page.locator('[data-testid="row"] [data-testid="title"]').evaluateAll((els) => els.map((e) => e.value));
const lineOf = (text, title) => text.split('\n').find((line) => line.includes(title)) ?? '(absent)';

async function add(page, title) {
  const line = page.locator('[data-testid="page-header"] [data-testid="quick-add"]:visible');
  await line.fill(title);
  await line.press('Enter');
  await page.waitForFunction(([key, t]) => (localStorage.getItem(key) ?? '').includes(t), [FILE, title]);
}

await buildIfNeeded();
const server = await startPreview();
const browser = await playwright().chromium.launch();
let lost = true;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await seedInto(context);
  const [tab1, tab2] = [await context.newPage(), await context.newPage()];
  for (const tab of [tab1, tab2]) {
    await tab.goto(BASE_URL);
    await tab.waitForSelector('[data-testid="tree"]');
  }

  await add(tab1, A);
  console.log(`after tab 1 writes  A: ${lineOf(await file(tab1), A)}`);
  await add(tab2, B);
  const text = await file(tab2);
  console.log(`after tab 2 writes  A: ${lineOf(text, A)}`);
  console.log(`                    B: ${lineOf(text, B)}`);

  await tab2.reload();
  await tab2.waitForSelector('[data-testid="tree"]');
  const shown = await titles(tab2);
  lost = !shown.includes(A);
  console.log(`tab 2 after reload shows A: ${!lost}, B: ${shown.includes(B)}`);
} finally {
  await browser.close();
  await server.stop();
}
process.exit(lost ? 1 : 0);
