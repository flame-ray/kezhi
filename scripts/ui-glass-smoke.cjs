// Visual/interaction regression for the Clear UI. All data is synthetic and
// requests are restricted to the local development server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
const out = 'tmp/ui-glass';

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const passed = [], errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, timezoneId: 'Asia/Shanghai' });
    await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    const settle = () => page.waitForTimeout(450);
    const shot = name => page.screenshot({ path: `${out}/${name}.png` });
    const test = async (name, fn) => { await fn(); passed.push(name); console.log('PASS ' + name); };
    const close = async () => { await page.keyboard.press('Escape'); await settle(); };
    const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Document overflow');
    const nav = name => page.locator('.primary-navigation').getByRole('button', { name, exact: true });
    const cdp = await context.newCDPSession(page);
    const touch = async (x, y, dx, dy, hold = 0) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      if (hold) await page.waitForTimeout(hold);
      if (dx || dy) for (let step = 1; step <= 10; step++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * step / 10, y: y + dy * step / 10 }] });
        await page.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await settle();
    };
    await page.goto(base); await settle();
    await test('empty state remains empty and actionable', async () => {
      assert.equal(await page.locator('.active-page .course-card').count(), 0);
      assert.equal(await page.locator('.sidebar .secondary').isVisible(), false);
      assert.equal(await page.locator('.sidebar .account-card').isVisible(), false);
      await page.getByRole('heading', { name: '导入你的第一张课表' }).waitFor();
      await noOverflow(); await shot('01-empty-light');
    });
    await page.evaluate(async () => {
      const { defaultPresets, demoCourses } = await import('/src/data/demo.ts');
      const monday = new Date(); monday.setHours(12, 0, 0, 0); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
      const date = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
      const courses = demoCourses.map((c, i) => ({ ...c, id: 'visual-' + i, weeks: Array.from({ length: 20 }, (_, w) => w + 1) }));
      localStorage.setItem('kezhi.schedule.prototype.v2', JSON.stringify({ courses, presets: defaultPresets, activePresetId: 'summer', termStartsOn: date, teachingStartsOn: date, studentGrade: 1 }));
    });
    await page.reload(); await settle();
    await test('seven columns, current date, and no blurred course surface', async () => {
      assert.equal(await page.locator('.active-page .day-heading').count(), 7);
      assert.equal(await page.locator('.active-page .day-heading[aria-current=date]').count(), 1);
      assert.equal(await page.locator('.active-page .day-heading').first().evaluate(el => getComputedStyle(el).backdropFilter), 'none');
      assert(await page.locator('.active-page .course-card').count() > 0);
      await noOverflow(); await shot('02-schedule-light');
    });
    await test('week swipe never opens add-course UI', async () => {
      const before = await page.locator('.week-date strong').innerText();
      const cell = await page.locator('.active-page .calendar-cell').last().evaluate(el => el.getAttribute('aria-label'));
      assert(cell);
      const box = await page.locator('.week-swipe-viewport').boundingBox();
      await touch(box.x + box.width - 25, box.y + 100, -210, 0);
      assert.notEqual(await page.locator('.week-date strong').innerText(), before);
      assert.equal(await page.locator('.course-range-picker, .course-editor-dialog').count(), 0);
      assert.equal(parseFloat(await page.locator('.week-swipe-track').evaluate(el => el.style.getPropertyValue('--week-drag'))), 0);
      await page.getByRole('button', { name: '本周', exact: true }).click(); await settle();
    });
    await test('long-press range arrows and editor remain available', async () => {
      // Calendar cells are independent grid buttons; pick an observed Sunday slot.
      const target = page.locator('.active-page .calendar-cell[aria-label^="周日"]').first();
      const b = await target.boundingBox(); assert(b);
      await touch(b.x + b.width / 2, b.y + b.height / 2, 0, 0, 950);
      await page.locator('.course-range-picker').waitFor();
      await page.getByRole('button', { name: '按选定时间添加课程', exact: true }).click(); await settle();
      await page.locator('.course-editor-dialog').waitFor();
      await shot('03-course-editor');
      await page.setViewportSize({ width: 390, height: 400 }); await settle();
      const footer = await page.locator('.course-editor-dialog .dialog-footer').boundingBox();
      assert(footer.y >= 0 && footer.y + footer.height <= 401, JSON.stringify(footer));
      await close(); await page.setViewportSize({ width: 390, height: 844 }); await settle();
    });
    await test('today navigation and moving indicator align', async () => {
      await nav('今天').click(); await settle();
      await page.locator('.agenda-glass-view').waitFor();
      const a = await nav('今天').boundingBox(), b = await page.locator('.navigation-indicator').boundingBox();
      assert(Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 1);
      await noOverflow(); await shot('04-today-light');
    });
    await test('settings theme and glass preference persist', async () => {
      await nav('设置').click(); await settle();
      await page.locator('.appearance-settings').waitFor();
      await page.getByRole('button', { name: '深色', exact: true }).click();
      await settle();
      await shot('05-settings-dark');
      await page.getByRole('button', { name: /简洁实色/ }).click();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.appearance), 'solid');
      assert.equal(await page.locator('.sidebar').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
      await close(); await nav('课表').click(); await settle(); await shot('06-schedule-dark-solid');
      await page.reload(); await settle();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.appearance), 'solid');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      await nav('设置').click(); await settle();
      await page.getByRole('button', { name: /通透玻璃/ }).click();
      await page.getByRole('button', { name: '浅色', exact: true }).click();
      await settle();
      await shot('07-settings-light'); await close();
    });
    await test('320px layout and import sheet stay in bounds', async () => {
      await page.setViewportSize({ width: 320, height: 740 }); await settle();
      await noOverflow();
      const toolbar = await page.locator('.calendar-toolbar').evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth }));
      assert(toolbar.scroll <= toolbar.client + 1, JSON.stringify(toolbar));
      await shot('08-schedule-320');
      await page.locator('.import-action').click(); await settle();
      assert.equal(await page.locator('input[type=url]').inputValue(), '');
      await shot('09-import-320');
      assert(await page.locator('.material-dialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await close();
    });
    await test('reduced motion and contrast preferences are respected', async () => {
      await page.emulateMedia({ reducedMotion: 'reduce', contrast: 'more' }); await settle();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.appearance), 'solid');
      await nav('今天').click();
      await page.waitForTimeout(50);
      assert.equal(await page.locator('.navigation-indicator').evaluate(el => el.getAnimations().length), 0);
      await page.emulateMedia({ reducedMotion: 'no-preference', contrast: 'no-preference' }); await settle();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.appearance), 'glass');
    });
    await test('desktop navigation, course details, and keyboard focus', async () => {
      await page.setViewportSize({ width: 1440, height: 960 }); await nav('课表').click(); await settle();
      assert.equal(await page.locator('.primary-navigation .mobile-nav-item').isVisible(), false);
      await page.locator('.active-page .course-card').first().click(); await settle();
      await noOverflow(); await shot('10-desktop-schedule');
      await page.locator('.create-action').click(); await settle();
      await page.keyboard.press('Tab');
      assert(await page.evaluate(() => !!document.activeElement.closest('.material-dialog')));
      await close();
      assert.equal(await page.locator('.material-dialog').count(), 0);
      assert.equal(await page.locator('.app-shell').evaluate(el => el.inert), false);
      assert.equal(await page.evaluate(() => document.activeElement.classList.contains('create-action')), true);
      await page.emulateMedia({ media: 'print' });
      assert.equal(await page.locator('.sidebar').isVisible(), false);
      assert.equal(await page.locator('.topbar').isVisible(), false);
      await page.emulateMedia({ media: 'screen' });
    });
    assert.deepEqual(errors, []);
    fs.writeFileSync(`${out}/results.json`, JSON.stringify({ passed, errors }, null, 2));
    console.log(JSON.stringify({ passed: passed.length, errors }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
