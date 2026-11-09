const assert = require('node:assert/strict');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('.create-action').waitFor();
    const test = async (name, run) => { await run(); console.log('PASS ' + name); };
    const event = async (type, dx = 0) => page.getByRole('button', { name: '课表工具', exact: true }).evaluate((button, { type, dx }) => {
      const box = button.getBoundingClientRect();
      button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, pointerType: 'touch', button: 0, clientX: box.x + box.width / 2 + dx, clientY: box.y + box.height / 2 }));
    }, { type, dx });
    const scale = () => page.getByRole('button', { name: '课表工具', exact: true }).evaluate(button => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(button).transform);
      return matrix.m11;
    });
    await test('short press visibly compresses and cancellation restores without action', async () => {
      await event('pointerdown'); await page.waitForTimeout(100);
      assert(await scale() < .98);
      await event('pointercancel'); await page.waitForTimeout(200);
      assert(Math.abs(await scale() - 1) < .001);
      assert.equal(await page.locator('.touch-ripple, .import-dialog').count(), 0);
      assert.equal(await page.locator('.schedule-tools-dialog').count(), 0);
    });
    await test('release rebounds once and has no retained animation', async () => {
      await event('pointerdown'); await page.waitForTimeout(160);
      await event('pointerup'); await page.waitForTimeout(180);
      assert(await scale() > 1.01);
      await page.waitForTimeout(360);
      assert(Math.abs(await scale() - 1) < .001);
      assert.equal(await page.locator('[data-spring-press], .touch-ripple').count(), 0);
    });
    await test('scroll intent and application blur dispose active presses', async () => {
      await event('pointerdown'); await event('pointermove', 30); await page.waitForTimeout(200);
      assert.equal(await page.locator('[data-spring-press], .touch-ripple').count(), 0);
      await event('pointerdown');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      assert.equal(await page.locator('[data-spring-press], .touch-ripple').count(), 0);
    });
    await test('rapid tab reversal settles at the final active tab without leaked animation', async () => {
      for (const name of ['今天', '成绩', '课表', '今天']) {
        await page.locator('.primary-navigation').getByRole('button', { name, exact: true }).evaluate(button => button.click());
        await page.waitForTimeout(65);
      }
      await page.waitForTimeout(700);
      const active = await page.locator('.primary-navigation .nav-item.active').boundingBox();
      const pill = await page.locator('.navigation-indicator').boundingBox();
      assert(Math.abs(active.x + active.width / 2 - pill.x - pill.width / 2) < 1);
      assert.equal(await page.locator('.navigation-indicator[data-moving]').count(), 0);
      assert.equal(await page.locator('.navigation-indicator').evaluate(el => el.getAnimations().length), 0);
    });
    await test('resizing cancels a running navigation spring', async () => {
      await page.locator('.primary-navigation').getByRole('button', { name: '课表', exact: true }).evaluate(button => button.click());
      await page.waitForTimeout(40);
      await page.setViewportSize({ width: 360, height: 800 }); await page.waitForTimeout(100);
      assert.equal(await page.locator('.navigation-indicator[data-moving]').count(), 0);
      const active = await page.locator('.primary-navigation .nav-item.active').boundingBox();
      const pill = await page.locator('.navigation-indicator').boundingBox();
      assert(Math.abs(active.x + active.width / 2 - pill.x - pill.width / 2) < 1);
    });
    await test('elastic sheet entry keeps data-entered and 200ms Escape exit', async () => {
      await page.locator('.create-action').evaluate(button => button.click());
      const dialog = page.locator('.course-editor-dialog');
      await dialog.waitFor();
      assert.equal(await dialog.evaluate(el => getComputedStyle(el).animationName), 'material-sheet-in');
      await page.waitForTimeout(600);
      assert.equal(await dialog.getAttribute('data-entered'), 'true');
      await page.keyboard.press('Escape'); await page.waitForTimeout(280);
      assert.equal(await dialog.count(), 0);
    });
    await test('system reduced motion skips button and sheet springs', async () => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await event('pointerdown'); await event('pointerup');
      assert.equal(await page.locator('[data-spring-press], .touch-ripple').count(), 0);
      await page.locator('.create-action').evaluate(button => button.click());
      await page.locator('.course-editor-dialog').waitFor();
      assert.equal(await page.locator('.course-editor-dialog').evaluate(el => getComputedStyle(el).animationName), 'none');
      await page.keyboard.press('Escape'); await page.waitForTimeout(100);
      assert.equal(await page.locator('.course-editor-dialog').count(), 0);
    });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
