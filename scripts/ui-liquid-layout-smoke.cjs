// Layout/material regression. Synthetic local data only; no school requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
const out = 'tmp/ui-liquid-layout';
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Shanghai' });
    await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.evaluate(async () => {
      const { defaultPresets, demoCourses } = await import('/src/data/demo.ts');
      localStorage.setItem('kezhi.schedule.prototype.v2', JSON.stringify({ courses: demoCourses, presets: defaultPresets, activePresetId: 'summer', termStartsOn: '2026-09-14', teachingStartsOn: '2026-09-17', studentGrade: 1 }));
    });
    await page.reload();
    await page.locator('.active-page .course-card').first().waitFor();
    for (const width of [320, 360, 390, 600, 768, 1024, 1120, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(180);
      const boxes = await page.evaluate(() => {
        const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
        return { toolbar: box('.calendar-toolbar'), left: box('.week-control'), week: box('.week-date'), right: box('.view-options'), overflow: document.documentElement.scrollWidth > innerWidth };
      });
      const { toolbar: t, left: l, week: w, right: r } = boxes;
      assert(Math.abs(w.x + w.w / 2 - t.x - t.w / 2) < 1, `${width}: week not horizontally centered`);
      assert(Math.abs(w.y + w.h / 2 - t.y - t.h / 2) < 1, `${width}: week not vertically centered`);
      assert(l.x + l.w <= w.x + .5 && w.x + w.w <= r.x + .5, `${width}: toolbar overlapping ${JSON.stringify(boxes)}`);
      assert(!boxes.overflow, `${width}: page overflow`);
      await page.screenshot({ path: `${out}/schedule-${width}.png` });
      console.log(`PASS week toolbar alignment ${width}px`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const glass = await page.evaluate(() => {
      const style = selector => { const s = getComputedStyle(document.querySelector(selector)); return { image: s.backgroundImage, shadow: s.boxShadow, filter: s.backdropFilter, background: s.backgroundColor }; };
      return { button: style('.import-action'), card: style('.active-page .course-card'), blank: style('.active-page .calendar-cell') };
    });
    assert.notEqual(glass.button.image, 'none'); assert.notEqual(glass.button.filter, 'none');
    assert.notEqual(glass.card.image, 'none'); assert.match(glass.card.background, /0\.73|\/ 0\.73/);
    assert.equal(glass.blank.filter, 'none');
    await page.locator('.primary-navigation').getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: /简洁实色/ }).click();
    await page.keyboard.press('Escape'); await page.waitForTimeout(250);
    assert.equal(await page.locator('.import-action').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
    assert.equal(await page.locator('.active-page .course-card').first().evaluate(el => getComputedStyle(el).backgroundImage), 'none');
    console.log('PASS glass controls/courses and solid fallback');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
