// Local synthetic pixels only; verifies adaptive contrast without changing the saved slider.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1423';
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await context.route('**/*', route => /^(blob|data):/.test(route.request().url()) || new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '浅色', exact: true }).click();
    const png = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d');ctx.fillStyle='#000';ctx.fillRect(0,0,32,32);return canvas.toDataURL('image/png').split(',')[1]; });
    await page.locator('input[type=file][aria-label="选择背景图片或视频"]').setInputFiles({name:'dark.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.waitForFunction(() => document.documentElement.dataset.backgroundDark === 'true');
    await page.getByRole('slider', {name:'界面透光程度'}).fill('0.7');
    await page.getByRole('slider', {name:'界面透光程度'}).press('Tab');
    await page.getByRole('button', {name:'完成',exact:true}).click();
    await page.waitForTimeout(500);
    const panel = await page.locator('.calendar-panel').evaluate(e => getComputedStyle(e).backgroundColor);
    assert.match(panel, /0\.72\)/);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--background-surface-opacity').trim()), '0.30000000000000004');
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.backgroundDark === 'true');
    assert.match(await page.locator('.calendar-panel').evaluate(e => getComputedStyle(e).backgroundColor), /0\.72\)/);
    assert.deepEqual(errors, []);
    console.log('PASS dark photo adjusts light theme contrast; saved transparency persists after reload');
    await context.close();
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
