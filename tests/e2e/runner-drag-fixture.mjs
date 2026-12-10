import { ids } from './runner-navigation-fixture.mjs';
import { expect } from './runner-test-setup.mjs';

export async function hoverDrop(page, from, to, after) {
  const a = await from.boundingBox(), b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  const y = after ? b.y + b.height - 2 : b.y + 2;
  await page.mouse.move(b.x + 50, y, { steps: 12 });
  return { from: a, target: b, x: b.x + 50, y };
}

export async function expectDragCleared(page) {
  await expect(page.locator('.runner-drag-preview, .runner-drop-space, [data-drag-origin]')).toHaveCount(0);
  await expect(page.locator('.runner-row[style*="translateY"]')).toHaveCount(0);
  await expect(page.locator('.sidebar')).not.toHaveAttribute('data-tab-drag', /./);
}

async function observeRelease(page, list) {
  await list.evaluate(list => {
    window.__navigationRelease = new Promise(resolve => {
      window.addEventListener('pointerup', () => {
        const start = performance.now();
        const sample = () => ({
          ms: performance.now() - start,
          rows: [...list.querySelectorAll('.runner-row')].map(row => ({
            id: row.dataset.runnerId, y: row.getBoundingClientRect().top,
            layout: row.offsetTop, transform: getComputedStyle(row).transform,
          })),
        });
        const before = sample();
        const anchor = list.querySelector('.runner-drop-space')?.dataset.before;
        const frames = [];
        const tick = () => {
          frames.push(sample());
          if (frames.at(-1).ms < 350) requestAnimationFrame(tick);
          else resolve({ before, anchor, frames });
        };
        requestAnimationFrame(tick);
      }, { capture: true, once: true });
    });
  });
}

export async function observeSameListMove(page, list, from, to, label, info, settleBeforeRelease = false) {
  const rows = list.locator('.runner-row');
  const initial = await rows.evaluateAll(rows => rows.map(row => ({
    id: row.dataset.runnerId, y: row.getBoundingClientRect().top,
  })));
  const expected = initial.map(row => row.id);
  const [dragged] = expected.splice(from, 1);
  expected.splice(to, 0, dragged);
  const anchor = expected[to + 1] ?? '';
  await observeRelease(page, list);
  const a = await rows.nth(from).boundingBox(), b = await rows.nth(to).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, to > from ? b.y + b.height - 2 : b.y + 2);
  if (settleBeforeRelease) {
    await expect.poll(() => rows.nth(to).evaluate(row => row.getAnimations().length)).toBe(0);
  }
  await page.mouse.up();
  const observed = await page.evaluate(() => window.__navigationRelease);
  await info.attach(label, { body: JSON.stringify({ initial, expected, dragged, ...observed }),
    contentType: 'application/json' });
  expect(observed.anchor).toBe(anchor);
  expect(await ids(list)).toEqual(expected);
  await expectDragCleared(page);
  return { observed, initial, expected, dragged };
}
