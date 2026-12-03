import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

let browser;
const url = new URL('../../dist/index.html', import.meta.url).href;

before(async () => {
  browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
});

after(async () => {
  await browser?.close();
});

async function assertLayout(page, width, label) {
  const metrics = await page.evaluate(() => {
    const visible = element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
    const selectors = '.day, .daytype, .hero > div, .exercise-name, .exercise-dose, .exercise-card, .visual, .body-card, .dialog-body, .game-input-row';
    return {
      pageWidth: document.documentElement.scrollWidth,
      pageOverflowRules: [document.documentElement, document.body].map(e => getComputedStyle(e).overflowX),
      overflow: [...document.querySelectorAll(selectors)]
        .filter(e => visible(e) && e.clientWidth && e.scrollWidth > e.clientWidth + 1)
        .map(e => `${e.className || e.tagName}: ${e.scrollWidth} > ${e.clientWidth}`),
      dialogs: [...document.querySelectorAll('dialog[open]')].map(e => {
        const box = e.getBoundingClientRect();
        return { left: box.left, right: box.right, width: e.clientWidth, scroll: e.scrollWidth };
      }),
    };
  });
  // Compare against the requested viewport: mobile innerWidth can itself grow with overflow.
  assert.ok(metrics.pageWidth <= width, `${label}: document ${metrics.pageWidth}px > viewport ${width}px`);
  assert.ok(metrics.pageOverflowRules.every(rule => rule !== 'hidden' && rule !== 'clip'), `${label}: page overflow must not be hidden`);
  assert.deepEqual(metrics.overflow, [], `${label}: overflowing content`);
  for (const dialog of metrics.dialogs) {
    assert.ok(dialog.left >= 0 && dialog.right <= width + 1, `${label}: dialog outside viewport`);
    assert.ok(dialog.scroll <= dialog.width + 1, `${label}: horizontal scrolling inside dialog`);
  }
}

async function increaseText(page, factor) {
  // Approximate a user's text-size preference without changing the viewport or scaling SVGs.
  await page.evaluate(factor => {
    const elements = [...document.querySelectorAll('body *')]
      .filter(e => e instanceof HTMLElement && e.childNodes.length && [...e.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim()));
    const fresh = elements.filter(e => !e.dataset.textScaled);
    const sizes = fresh.map(e => parseFloat(getComputedStyle(e).fontSize));
    fresh.forEach((e, i) => { e.style.fontSize = `${sizes[i] * factor}px`; e.dataset.textScaled = 'true'; });
  }, factor);
}

const cases = [
  ...[320, 360, 390, 430, 768, 844, 1280].map(width => ({ width, scale: 1 })),
  { width: 320, scale: 1.25 },
  { width: 390, scale: 1.25 },
];

for (const { width, scale } of cases) {
  test(`layout at ${width}px${scale > 1 ? ', 125% text' : ''}`, { timeout: 30000 }, async () => {
    const context = await browser.newContext({
      viewport: { width, height: width === 844 ? 390 : 844 },
      isMobile: width <= 844,
      hasTouch: width <= 844,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(url);
      for (const view of ['today', 'library', 'game', 'progress', 'method']) {
        await page.locator(`.nav [data-view="${view}"]`).click();
        if (scale > 1) await increaseText(page, scale);
        await assertLayout(page, width, view);
        if (view === 'game') {
          await page.locator('#game-content [data-start^="cool-game-"]').click();
          if (scale > 1) await increaseText(page, scale);
          await assertLayout(page, width, 'cool-down timer');
          await page.locator('[data-action="coach-detail"]').click();
          if (scale > 1) await increaseText(page, scale);
          await assertLayout(page, width, 'stretch details');
          await page.locator('#exercise-dialog .dialog-head [data-close]').click();
          await page.locator('#coach-dialog [data-close]').click();
        }
        if (view === 'today' && scale === 1) {
          for (let day = 0; day < 7; day++) {
            await page.locator('.day').nth(day).click();
            await assertLayout(page, width, `calendar day ${day + 1}`);
          }
        }
        if (scale > 1) await page.reload();
      }

      await page.locator('.toptools [data-action="settings"]').click();
      for (let i = 0; i < 6; i++) await page.locator('#add-game').click();
      if (scale > 1) await increaseText(page, scale);
      await assertLayout(page, width, 'settings with seven games');
      await page.locator('#settings-dialog .dialog-head [data-close]').click();
      if (scale > 1) await page.reload();

      await page.locator('.nav [data-view="library"]').click();
      await page.locator('#exercise-grid [data-exercise="rotation"]').click();
      if (scale > 1) await increaseText(page, scale);
      await assertLayout(page, width, 'exercise details');
      await page.locator('#exercise-dialog .dialog-head [data-close]').click();
      if (scale > 1) await page.reload();

      await page.locator('.nav [data-view="today"]').click();
      await page.locator('#hero [data-start]').click();
      if (scale > 1) await increaseText(page, scale);
      await assertLayout(page, width, 'workout timer');
      await page.locator('#coach-dialog [data-close]').click();
      assert.deepEqual(errors, [], 'No JavaScript runtime errors');
    } finally {
      await context.close();
    }
  });
}

test('calendar cool-down adapts to pain and game timer exports a persisted completion', async () => {
  const context = await browser.newContext({ viewport: {width: 390, height: 844} });
  try {
    const page = await context.newPage();
    await page.goto(url);
    await page.locator('.day').nth(2).click();
    await page.locator('[data-ready="pain"]').click();
    await page.locator('#cool-zones summary').click();
    await page.locator('[data-cool-zone="calf"]').check();
    assert.equal(await page.locator('#blocks [data-highlight="stretchcalf"]').count(), 0);
    assert.ok(await page.locator('#blocks [data-highlight="cool-shoulder"]').isVisible());
    await assertLayout(page, 390, 'affected-zone controls');

    await page.locator('.nav [data-view="game"]').click();
    await page.locator('#game-selector').selectOption({index: 0});
    const block = page.locator('#game-content .block');
    const first = block.locator('[data-check]').first();
    const key = await first.getAttribute('data-check');
    assert.match(key, /\|cool-game-20:00\|0\|cool-quad$/);
    await page.clock.install();
    await block.locator('[data-start]').click();
    await page.locator('[data-action="coach-toggle"]').click();
    await page.clock.fastForward(30000);
    assert.equal(await page.locator('#coach-time').textContent(), '0:00');
    await page.locator('[data-action="coach-next"]').click();
    assert.match(await page.locator('.coach-dose').textContent(), /Левая/);
    assert.equal(await page.locator('#coach-time').textContent(), '0:30');
    await page.locator('[data-action="coach-next"]').click();
    await page.locator('#coach-dialog [data-close]').click();

    await page.reload();
    await page.locator('.nav [data-view="game"]').click();
    await page.locator('#game-selector').selectOption({index: 0});
    assert.ok(await block.locator('[data-check]').first().isChecked());
    await page.locator('.nav [data-view="progress"]').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('[data-action="export"]').click();
    const download = await downloadPromise;
    const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.equal(exported.done[key], true);
  } finally {
    await context.close();
  }
});
