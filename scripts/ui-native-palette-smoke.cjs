const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1420';
const out = 'tmp/ui-native-palette';

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai' });
    await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date('2026-10-08T08:02:00+08:00'));
    await page.goto(base);
    await page.evaluate(async () => {
      const { defaultPresets, demoCourses } = await import('/src/data/demo.ts');
      localStorage.setItem('kezhi.schedule.prototype.v2', JSON.stringify({
        courses: demoCourses, presets: defaultPresets, activePresetId: 'summer',
        termStartsOn: '2026-09-14', teachingStartsOn: '2026-09-17',
      }));
      localStorage.setItem('kezhi.appearance.theme', 'light');
      localStorage.setItem('kezhi.appearance.palette', 'blue');
    });
    await page.reload();
    const button = name => page.getByRole('button', { name, exact: true });
    const close = async () => {
      await page.keyboard.press('Escape');
      await page.locator('.material-dialog').waitFor({ state: 'detached' });
    };
    const palette = () => page.locator('html').getAttribute('data-palette');
    const screenshot = async name => {
      await page.waitForTimeout(500);
      await page.screenshot({ path: out + '/' + name + '.png' });
    };
    const original = await page.locator('.active-page .course-card').first().evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(await palette(), 'blue');
    await button('设置').click();
    await button('晨雾琥珀').click();
    await screenshot('settings');
    await close();
    await page.reload();
    assert.equal(await palette(), 'amber');
    await screenshot('light');
    assert.equal(await page.locator('.active-page .course-card').first().evaluate(el => getComputedStyle(el).backgroundColor), original);
    assert.match(await page.locator('.course-countdown').textContent(), /18分钟/);
    await button('设置').click();
    await button('深色').click();
    await close();
    await page.reload();
    await page.locator('.active-page .course-card').first().waitFor();
    await screenshot('dark');
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      const week = await page.locator('.week-date').boundingBox();
      const left = await page.locator('.week-control').boundingBox();
      assert(Math.abs(week.x + week.width / 2 - width / 2) < 2 && left.x + left.width <= week.x + 1, JSON.stringify({ width, week, left }));
      await button('设置').click();
      await button('晨雾琥珀').scrollIntoViewIfNeeded();
      assert(await page.locator('.palette-switch').evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
      await close();
    }
    await button('设置').click();
    await button('清透蓝').click();
    await page.reload();
    assert.equal(await palette(), 'blue');
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.deepEqual(errors, []);
    console.log('PASS palette persists across reload, preserves course colors, theme, small layouts and week alignment');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
