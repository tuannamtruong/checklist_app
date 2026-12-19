/**
 * Where the frames go. The app is fast on the seeded twelve rows and the
 * complaint is that it is *sometimes* choppy, which is a sentence about a
 * bigger tree and a longer log than any other script here builds — so this one
 * builds them and then watches the main thread while the app is used.
 *
 * It measures rather than asserts: every number is printed with the budget it
 * is being read against, and a regression is a number that moved. The four
 * things it watches are the four the app does on the main thread — the first
 * paint, a keystroke, the sync cycle, and a scroll — and `longtask` is the one
 * signal that covers all of them, because a task over 50ms is a frame nobody
 * got.
 *
 * Usage:
 *   NODE_PATH=/home/nam/.npm/_npx/e41f203b7505f1fb/node_modules node scripts/perf.mjs
 *   ... --rows 2000   how many rows to seed (default 800)
 *   ... --profile     sample the boot and name what it spent the time in
 *   ... --headed      watch it happen
 *   ... --android     the phone: a slow fake folder bridge, 4x CPU throttle, a
 *                     390x844 viewport, and the drawer tapped during a cycle —
 *                     test.md §3.6
 */

import { BASE_URL, buildIfNeeded, playwright, startPreview } from './lib/harness.mjs';

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const rows = Number(args[args.indexOf('--rows') + 1]) || 800;
/** Sample the boot and print where the time actually went, rather than that it went. */
const profiling = args.includes('--profile');
const android = args.includes('--android');

const DEVICE = '5eed0001';

/**
 * A tree of `rows` rows in folders of twenty, written as the device file the
 * app reads at startup — the same shape `harness.seedLog` writes, at a size a
 * person reaches after a year rather than in a demo.
 */
function bigLog(count, device = DEVICE, prefix = '') {
  const start = Date.UTC(2026, 0, 1, 9, 0, 0);
  const lines = [];
  let counter = 0;
  const emit = (fields) => {
    counter += 1;
    lines.push(JSON.stringify({ ...fields, c: counter, at: start + counter * 1000 }));
  };

  let folder = null;
  for (let i = 0; i < count; i += 1) {
    if (i % 20 === 0) {
      folder = `n_${prefix}f${String(i).padStart(6, '0')}`;
      emit({ op: 'create', id: folder, parent: 'root', kind: 'folder', order: `a${i}` });
      emit({ op: 'set', id: folder, title: `Folder ${i / 20 + 1}` });
    }
    const id = `n_${prefix}r${String(i).padStart(6, '0')}`;
    emit({ op: 'create', id, parent: folder, kind: 'task', order: `a${i % 20}` });
    emit({ op: 'set', id, title: `Row ${i + 1} of the long tree` });
    // Every tenth row is edited again, which is what a log looks like after a
    // while and what compaction exists for.
    if (i % 10 === 0) emit({ op: 'set', id, title: `Row ${i + 1} of the long tree, edited` });
  }
  const note = `n_${prefix}note01`;
  emit({ op: 'create', id: note, parent: 'root', kind: 'note', order: `zz${prefix}` });
  emit({ op: 'set', id: note, title: 'A note at the end' });
  emit({ op: 'set', id: note, body: 'Something to type into.' });

  const header = JSON.stringify({ v: 1, dev: device, clock: { [device]: counter } });
  return { ops: counter, text: [header, ...lines].join('\n') + '\n' };
}

/**
 * Self time per function, out of a CPU profile: the sampler hits a node, and a
 * node's self time is the deltas of the samples that hit it. Aggregated by
 * name and site rather than by node, because a hot function is called from
 * several places and the sum is the thing worth reading.
 */
function selfTimes(profile) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const total = new Map();
  for (let i = 0; i < profile.samples.length; i += 1) {
    const node = byId.get(profile.samples[i]);
    if (node === undefined) continue;
    const frame = node.callFrame;
    const site = frame.url ? `${frame.url.split('/').pop()}:${frame.lineNumber + 1}` : '';
    const key = `${frame.functionName || '(anonymous)'} ${site}`.trim();
    total.set(key, (total.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
  }
  return [...total].sort((a, b) => b[1] - a[1]);
}

/**
 * `window.AndroidFolder` and `AndroidFolderChannel` over an in-memory map, the
 * way `MainActivity` injects them. Every answer is posted after a delay that
 * grows with the files in the folder — a provider's shape — and the work is
 * serialised as on the one executor. `__lists` counts the cycles.
 */
const FAKE_ANDROID = (seed) => {
  const files = new Map(Object.entries(seed).map(([name, content]) => [name, { content, modified: 1 }]));
  let clock = 2;
  let busyUntil = 0;
  const cost = () => 20 + 3 * files.size;
  const answer = ({ id, m, name, content }) => {
    if (m === 'list') {
      window.__lists += 1;
      const value = [...files].map(([n, f]) => ({ name: n, size: f.content.length, modified: f.modified }));
      return { id, ok: true, value };
    }
    if (m === 'read') return { id, ok: true, value: files.get(name)?.content ?? null };
    if (m === 'write') {
      files.set(name, { content, modified: clock++ });
      return { id, ok: true, value: null };
    }
    files.delete(name);
    return { id, ok: true, value: null };
  };
  const channel = {
    onmessage: null,
    postMessage(data) {
      const reply = JSON.stringify(answer(JSON.parse(data)));
      const now = performance.now();
      busyUntil = Math.max(busyUntil, now) + cost();
      setTimeout(() => channel.onmessage?.({ data: reply }), busyUntil - now);
    },
  };
  window.__lists = 0;
  window.AndroidFolderChannel = channel;
  window.AndroidFolder = {
    hasFolder: () => true,
    folderName: () => 'Checklist',
    pickFolder: () => {},
    request: () => {},
  };
};

/** Long tasks, collected in the page and read back per phase. */
const OBSERVE = () => {
  const seen = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) seen.push(Math.round(entry.duration));
  }).observe({ entryTypes: ['longtask'] });
  Object.defineProperty(window, '__long', { value: seen });
};

function report(label, durations, budget) {
  const worst = durations.length === 0 ? 0 : Math.max(...durations);
  const total = durations.reduce((sum, one) => sum + one, 0);
  const verdict = worst <= budget ? 'ok  ' : 'SLOW';
  console.log(
    `${verdict} ${label}: ${durations.length} long tasks, worst ${worst}ms, ${total}ms total (budget ${budget}ms)`,
  );
  return worst <= budget;
}

async function main() {
  const log = bigLog(rows);
  console.log(`seeding ${rows} rows, ${log.ops} ops, ${(log.text.length / 1024).toFixed(0)}KiB`);

  // A profile of the minified bundle names everything `ko` — harness.mjs.
  await buildIfNeeded({ force: true, minify: !profiling });
  const server = await startPreview();
  const { chromium } = playwright();
  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({
    viewport: android ? { width: 390, height: 844 } : { width: 1280, height: 900 },
  });
  if (android) {
    // The phone's folder: this device's log, two peers — one as large as the
    // PC's 3 MB log — and a hundred picture names nothing draws.
    const seed = {
      [`checklist.${DEVICE}.ops.jsonl`]: log.text,
      'checklist.5eed0002.ops.jsonl': bigLog(rows * 2, '5eed0002', 'p').text,
      'checklist.5eed0003.ops.jsonl': bigLog(40, '5eed0003', 'q').text,
    };
    for (let i = 0; i < 100; i += 1) seed[`pictures/${String(i).padStart(32, '0')}.webp`] = '';
    await context.addInitScript((device) => localStorage.setItem('checklist.device', device), DEVICE);
    await context.addInitScript(FAKE_ANDROID, seed);
  } else {
    await context.addInitScript(
      ([device, text]) => {
        const file = `checklist:folder:checklist.${device}.ops.jsonl`;
        if (localStorage.getItem(file) !== null) return;
        localStorage.setItem('checklist.device', device);
        localStorage.setItem(file, text);
      },
      [DEVICE, log.text],
    );
  }
  await context.addInitScript(OBSERVE);
  const page = await context.newPage();
  if (android) {
    const throttle = await context.newCDPSession(page);
    await throttle.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }

  const drain = async () => {
    const seen = await page.evaluate(() => {
      const out = [...window.__long];
      window.__long.length = 0;
      return out;
    });
    return seen;
  };

  const cdp = profiling ? await context.newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  }

  /**
   * One phase: run it, say what its long tasks were, and — when profiling —
   * name the functions the phase spent itself in. The profiler is started and
   * stopped around each one rather than once around the run, because "where
   * did the boot go" and "where did a keystroke go" are different questions
   * with different answers.
   */
  const phase = async (label, budget, run) => {
    await drain();
    if (cdp) await cdp.send('Profiler.start');
    await run();
    const long = await drain();
    const ok = report(label, long, budget);
    if (cdp) {
      const { profile } = await cdp.send('Profiler.stop');
      for (const [name, ms] of selfTimes(profile).slice(0, 8)) {
        if (ms >= 10) console.log(`       ${ms.toFixed(0).padStart(5)}ms  ${name}`);
      }
    }
    return ok;
  };

  let passed = true;
  try {
    if (android) {
      passed = await phone(page, phase);
      return;
    }

    // --- the first paint, which is decode + fold + resolve + render ---------
    let booted = 0;
    passed =
      (await phase('boot', 400, async () => {
        const from = Date.now();
        await page.goto(BASE_URL);
        await page.waitForSelector('[data-testid="row"]');
        booted = Date.now() - from;
      })) && passed;
    console.log(`     first row on screen after ${booted}ms`);

    // --- a keystroke in a row title ----------------------------------------
    // T-2's draft means the store is not touched per key, so this is the cost
    // of Svelte's own re-render and nothing else.
    passed =
      (await phase('typing in a title', 50, async () => {
        await page.locator('[data-testid="title"]').first().click();
        await page.keyboard.type('a change to the title', { delay: 25 });
      })) && passed;

    // --- a keystroke in a note body ----------------------------------------
    // K-7 stages the body into the store on a 1s pause, which re-folds the tree
    // and re-renders every row on screen. That is the one keystroke in the
    // application that costs a whole tree.
    await page.goto(`${BASE_URL}#/n/n_note01`);
    await page.waitForSelector('[data-testid="note-body"]');
    passed =
      (await phase('typing in a note body', 50, async () => {
        await page.locator('[data-testid="note-body"]').click();
        await page.keyboard.type('typing into a body for a while', { delay: 40 });
        await page.waitForTimeout(1500);
      })) && passed;

    // --- the sync cycles, which are S-19's +5s, +15s and +60s after an edit -
    // Every peer file read, every op re-folded, the tree resolved again. They
    // are on a timer, so they are the hitches that arrive while nothing is
    // being done at all — which is what "sometimes" means. Long enough to catch
    // the second one as well as the first, because a cost paid once per edit
    // and a cost paid once per cycle look identical over a single cycle.
    passed =
      (await phase('two idle sync cycles', 50, () => page.waitForTimeout(20_000))) && passed;

    // --- scrolling the list ------------------------------------------------
    await page.goto(BASE_URL);
    await page.waitForSelector('[data-testid="row"]');
    passed =
      (await phase('scrolling', 50, async () => {
        for (let i = 0; i < 20; i += 1) {
          await page.mouse.wheel(0, 400);
          await page.waitForTimeout(50);
        }
      })) && passed;

    const counted = await page.locator('[data-testid="row"]').count();
    console.log(`     ${counted} rows rendered`);
  } finally {
    await browser.close();
    await server.stop();
  }
  if (!passed) process.exitCode = 1;
}

/**
 * The two moments the drawer froze on the phone: right after an edit, when the
 * +5 s cycle starts, and right after a resume.
 */
async function phone(page, phase) {
  await page.goto(BASE_URL);
  await page.waitForSelector('[data-testid="row"]', { timeout: 60_000 });
  // The startup cycle folds both peers in and draws their rows once; that is
  // the first sync, not the freeze this measures, so it is let finish first.
  await page.waitForFunction(() => window.__lists > 0, null, { timeout: 60_000 });
  await page.locator('[data-syncing="false"]').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  let passed = true;

  const tapDrawer = async () => {
    const ms = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const sidebar = document.querySelector('[data-testid="sidebar"]');
          const start = performance.now();
          const done = () => resolve(Math.round(performance.now() - start));
          new MutationObserver((_, observer) => {
            if (sidebar.dataset.open === 'true') {
              observer.disconnect();
              done();
            }
          }).observe(sidebar, { attributes: true });
          document.querySelector('[data-testid="drawer-button"]').click();
        }),
    );
    const verdict = ms <= 100 ? 'ok  ' : 'SLOW';
    console.log(`${verdict} tap to drawer open: ${ms}ms (budget 100ms)`);
    await page.locator('[data-testid="drawer-backdrop"]').click({ position: { x: 380, y: 400 } });
    return ms <= 100;
  };

  passed =
    (await phase('edit, then a cycle with the drawer tapped', 50, async () => {
      await page.locator('[data-testid="title"]').first().click();
      await page.keyboard.type(' edited');
      await page.keyboard.press('Escape');
      await page.locator('[data-syncing="true"]').waitFor({ timeout: 10_000 }).catch(() => {});
      passed = (await tapDrawer()) && passed;
      await page.locator('[data-syncing="false"]').waitFor({ timeout: 30_000 }).catch(() => {});
    })) && passed;

  let ran = 0;
  passed = (await phase('a resume', 50, async () => {
    await page.waitForTimeout(1000);
    const before = await page.evaluate(() => window.__lists);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    passed = (await tapDrawer()) && passed;
    await page.waitForTimeout(3000);
    ran = (await page.evaluate(() => window.__lists)) - before;
  })) && passed;
  console.log(`${ran === 1 ? 'ok  ' : 'SLOW'} cycles on one resume: ${ran} (budget 1)`);
  return passed && ran === 1;
}

main().catch((error) => {
  console.error('perf failed:', error);
  process.exit(1);
});
