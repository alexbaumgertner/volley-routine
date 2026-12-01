import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

let browser;
let server;
let url;

before(async () => {
  const html = await readFile(new URL('../../dist/index.html', import.meta.url));
  server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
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
    const sizes = elements.map(e => parseFloat(getComputedStyle(e).fontSize));
    elements.forEach((e, i) => { e.style.fontSize = `${sizes[i] * factor}px`; });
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
