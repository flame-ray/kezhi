// Run against the local Vite server. No user files, credentials, or network services.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
const output = 'tmp/ui-background';

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const fixture = path.resolve(output, 'loop-fixture.mp4');
  if (!fs.existsSync(fixture)) execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=#334466:s=320x480:r=12', '-t', '1.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixture]);
  const browser = await chromium.launch({ headless: true });
  const passed = [], errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === base || url.protocol === 'blob:' || url.protocol === 'data:' ? route.continue() : route.abort();
    });
    await context.addInitScript(() => {
      window.__backgroundUrls = new Set();
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = blob => { const url = create(blob); window.__backgroundUrls.add(url); return url; };
      URL.revokeObjectURL = url => { window.__backgroundUrls.delete(url); revoke(url); };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    const test = async (name, fn) => { await fn(); passed.push(name); console.log('PASS ' + name); };
    const panel = page.locator('.background-settings');
    const open = async () => {
      await page.locator('.primary-navigation').getByRole('button', { name: '设置', exact: true }).click();
      await panel.waitFor();
      await page.waitForFunction(() => !document.querySelector('.background-settings .background-actions button')?.disabled);
    };
    const saved = () => page.waitForFunction(() => !/正在检查|正在保存/.test(document.querySelector('.background-save-status')?.textContent ?? ''));
    const db = () => page.evaluate(async () => (await import('/src/backgrounds/backgroundStore.ts')).loadBackground());
    const changeRange = async (name, value) => {
      await panel.getByRole('slider', { name }).evaluate((element, next) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, String(next));
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      }, value);
      await saved();
    };
    await page.goto(base);
    await open();
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 800;
      const ctx = canvas.getContext('2d'); const gradient = ctx.createLinearGradient(0, 0, 480, 800);
      gradient.addColorStop(0, '#b185cb'); gradient.addColorStop(.5, '#8fc8e6'); gradient.addColorStop(1, '#efbd90');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, 480, 800); ctx.fillStyle = '#ffffff66'; ctx.beginPath(); ctx.arc(350, 240, 130, 0, Math.PI * 2); ctx.fill();
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await test('photo imports locally and uses exactly two managed URLs', async () => {
      await panel.locator('input[type=file]').setInputFiles({ name: 'synthetic-wallpaper.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
      await page.waitForFunction(() => document.documentElement.dataset.background === 'custom'); await saved();
      assert.equal(await page.locator('.app-background img').count(), 1);
      assert.equal(await page.evaluate(() => window.__backgroundUrls.size), 2);
      assert.equal((await db()).asset.name, 'synthetic-wallpaper.png');
      await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${output}/01-settings-photo.png` });
    });
    await test('slider preview persists and rapid choices preserve every setting', async () => {
      await changeRange('背景柔光遮罩', .42);
      await changeRange('背景虚化', 7);
      await panel.getByRole('button', { name: '完整', exact: true }).click();
      await saved();
      const snapshot = await db();
      assert.equal(snapshot.settings.dim, .42); assert.equal(snapshot.settings.blur, 7); assert.equal(snapshot.settings.fit, 'contain');
      assert.equal(await page.locator('.app-background img').evaluate(el => getComputedStyle(el).objectFit), 'contain');
      await page.reload(); await open();
      assert.equal(await panel.getByRole('slider', { name: '背景虚化', exact: true }).inputValue(), '7');
      assert.equal(await page.evaluate(() => window.__backgroundUrls.size), 2);
    });
    await test('invalid media fails without replacing the current photo', async () => {
      await panel.locator('input[type=file]').setInputFiles({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a media file') });
      await panel.getByRole('alert').waitFor(); await saved();
      assert.equal((await db()).asset.name, 'synthetic-wallpaper.png');
      assert.equal(await page.evaluate(() => window.__backgroundUrls.size), 2);
    });
    await test('video loops silently and settings preview never adds a second decoder', async () => {
      await panel.locator('input[type=file]').setInputFiles(fixture);
      await page.waitForFunction(() => document.querySelector('.app-background video')?.currentTime > 0); await saved();
      assert.equal(await page.locator('video').count(), 1);
      assert(await page.locator('video').evaluate(el => el.loop && el.muted && el.playsInline && !el.paused));
      assert.equal(await page.evaluate(() => window.__backgroundUrls.size), 2);
      await page.waitForTimeout(1600);
      assert(await page.locator('video').evaluate(el => !el.ended && !el.paused && el.currentTime < el.duration));
      assert.equal((await db()).asset.kind, 'video');
    });
    await test('motion off and system reduced motion both show the static cover', async () => {
      const toggle = panel.getByRole('switch', { name: /循环播放/ });
      await toggle.uncheck(); await saved();
      assert(await page.locator('video').evaluate(el => el.paused));
      assert.equal(await page.locator('video').evaluate(el => getComputedStyle(el).opacity), '0');
      await toggle.check(); await saved();
      await page.waitForFunction(() => !document.querySelector('.app-background video').paused);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => document.querySelector('.app-background video').paused);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForFunction(() => !document.querySelector('.app-background video').paused);
    });
    await test('visibility events pause playback and resume it on return', async () => {
      await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
      await page.waitForFunction(() => document.querySelector('.app-background video').paused);
      await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
      await page.waitForFunction(() => !document.querySelector('.app-background video').paused);
    });
    await test('autoplay failure exposes a recoverable retry instead of claiming success', async () => {
      await page.evaluate(() => { window.__realPlay = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException('Test autoplay denied', 'NotAllowedError')); });
      await panel.getByRole('switch', { name: /循环播放/ }).uncheck(); await saved();
      await panel.getByRole('switch', { name: /循环播放/ }).check(); await saved();
      await page.locator('.background-playback-notice').waitFor();
      assert(await page.locator('video').evaluate(el => el.paused));
      await page.evaluate(() => { HTMLMediaElement.prototype.play = window.__realPlay; });
      await panel.getByRole('button', { name: '重试播放', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('.app-background video').paused);
      await page.locator('.background-playback-notice').waitFor({ state: 'hidden' });
    });
    await test('clear is confirmed, persistent, and releases all Blob URLs', async () => {
      await panel.getByRole('button', { name: '恢复默认', exact: true }).click();
      assert.equal((await db()).asset.kind, 'video');
      await panel.getByRole('button', { name: '确认恢复', exact: true }).click(); await saved();
      await page.waitForFunction(() => document.documentElement.dataset.background === 'default');
      assert.equal((await db()).asset, undefined);
      assert.equal(await page.evaluate(() => window.__backgroundUrls.size), 0);
      await page.reload();
      await page.waitForFunction(() => document.documentElement.dataset.background === 'default');
      assert.equal(await page.locator('.app-background').count(), 0);
    });
    await test('custom photo remains legible across light, dark, and narrow course layouts', async () => {
      await page.evaluate(async png => {
        const { defaultPresets, demoCourses } = await import('/src/data/demo.ts');
        const monday = new Date(); monday.setHours(12, 0, 0, 0); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
        const date = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
        const courses = demoCourses.map((course, index) => ({ ...course, id: `background-fixture-${index}`, weeks: Array.from({ length: 20 }, (_, week) => week + 1) }));
        localStorage.setItem('kezhi.schedule.prototype.v2', JSON.stringify({ courses, presets: defaultPresets, activePresetId: 'summer', termStartsOn: date, teachingStartsOn: date, studentGrade: 1 }));
        const { prepareBackground } = await import('/src/backgrounds/backgroundMedia.ts');
        const { saveBackground } = await import('/src/backgrounds/backgroundStore.ts');
        const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
        const asset = await prepareBackground(new File([blob], 'synthetic-wallpaper.png', { type: 'image/png' }));
        await saveBackground({ asset, settings: { dim: .25, blur: 0, fit: 'cover', motion: true, surfaceOpacity: .58 }, updatedAt: Date.now() });
      }, png);
      await page.reload();
      await page.waitForFunction(() => document.documentElement.dataset.background === 'custom');
      await page.waitForTimeout(500);
      assert(await page.locator('.active-page .course-card').count() > 0);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: `${output}/02-schedule-photo-light-390.png` });
      await page.evaluate(() => { localStorage.setItem('kezhi.appearance.theme', 'dark'); });
      await page.reload(); await page.waitForFunction(() => document.documentElement.dataset.background === 'custom'); await page.waitForTimeout(500);
      await page.screenshot({ path: `${output}/03-schedule-photo-dark-390.png` });
      await page.setViewportSize({ width: 320, height: 780 }); await page.waitForTimeout(500);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: `${output}/04-schedule-photo-dark-320.png` });
      await page.evaluate(() => { localStorage.setItem('kezhi.appearance.theme', 'light'); });
      await page.reload(); await page.waitForFunction(() => document.documentElement.dataset.background === 'custom'); await page.waitForTimeout(500);
      await page.screenshot({ path: `${output}/05-schedule-photo-light-320.png` });
    });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed, errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
