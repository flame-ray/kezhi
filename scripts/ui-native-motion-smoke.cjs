const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1420';
const out = 'tmp/native-final';

(async () => {
  fs.mkdirSync(out, {recursive:true});
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Asia/Shanghai'});
    await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.setDefaultTimeout(5500);
    const shot = async name => {
      await page.waitForTimeout(510);
      await page.screenshot({path:out+'/'+name+'.png'});
    };
    const btn = name => page.getByRole('button',{name,exact:true});
    const touch = async (type,x,y) => cdp.send('Input.dispatchTouchEvent',{
      type,touchPoints:type === 'touchEnd' || type === 'touchCancel' ? [] : [{x,y,radiusX:2,radiusY:2,force:1}]
    });
    const drag = async (element,dx,dy,cancel=false) => {
      const rect = await element.boundingBox();
      const x = rect.x + rect.width/2, y = rect.y + rect.height/2;
      await touch('touchStart',x,y);
      for(let i=1; i<=8; ++i) { await touch('touchMove',x+dx*i/8,y+dy*i/8); await page.waitForTimeout(17); }
      // Release after the final drag sample, with no residual fling.
      await page.waitForTimeout(120);
      await touch(cancel?'touchCancel':'touchEnd');
    };
    await page.clock.setFixedTime(new Date('2026-10-08T08:02:00+08:00'));
    await page.goto(base);
    await btn('导入教务课表').waitFor();
    await shot('empty');
    await page.evaluate(async () => {
      const {defaultPresets,demoCourses} = await import('/src/data/demo.ts');
      localStorage.setItem('kezhi.schedule.prototype.v2',JSON.stringify({
        courses:demoCourses,presets:defaultPresets,activePresetId:'summer',
        termStartsOn:'2026-09-14',teachingStartsOn:'2026-09-17'
      }));
      localStorage.setItem('kezhi.appearance.theme','light');
    });
    await page.reload();
    const counter = page.locator('.course-countdown');
    await counter.waitFor();
    await shot('home');
    assert.match(await counter.textContent(),/18分钟/);
    await page.clock.setFixedTime(new Date('2026-10-08T08:03:00+08:00'));
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(()=>document.querySelector('.countdown-value').textContent.includes('17分钟'));
    assert(await page.locator('.roller-current').evaluateAll(els=>els.some(el=>el.getAnimations().length>0)));
    const expand = btn('展开周课表');
    const box = await expand.boundingBox();
    await touch('touchStart', box.x+16,box.y+22);
    await page.locator('.touch-light').waitFor({state:'attached'});
    const pos = () => page.locator('.touch-light').evaluate(el=>el.style.getPropertyValue('--light-x'));
    const first = await pos();
    await touch('touchMove', box.x+22,box.y+22);
    await page.waitForTimeout(60);
    assert.notEqual(await pos(),first);
    await touch('touchEnd');
    await page.locator('.touch-light').waitFor({state:'detached'});
    await btn('显示倒计时').waitFor();
    await shot('expanded');
    assert((await page.locator('.hero-fold').boundingBox()).height < 1);
    await btn('显示倒计时').click();
    await page.waitForTimeout(440);
    const card = page.locator('.active-page .course-card').filter({hasText:'大学英语'}).last();
    await drag(card,-141,3);
    await page.waitForFunction(()=>document.querySelector('.week-date strong').textContent.includes('5'));
    assert(await page.locator('.week-date strong').evaluate(el=>el.getAnimations().length>0));
    assert(await page.locator('.active-page').evaluate(el=>el.getAnimations({subtree:true}).some(a=>a.id==='date-wave')));
    assert(await page.locator('.active-page').evaluate(el=>el.getAnimations({subtree:true}).some(a=>a.id==='course-wave')));
    assert.equal(await page.locator('[role=dialog],.course-draft-slot').count(),0);
    await btn('本周').tap();
    await page.waitForTimeout(390);
    const tap = async el => {
      const b = await el.boundingBox();
      await touch('touchStart', b.x+b.width/2, b.y+b.height/2);
      await page.waitForTimeout(74);
      await touch('touchEnd');
    };
    await tap(card);
    const dialog = page.locator('.course-detail-dialog');
    const handle = dialog.locator('.sheet-handle');
    const detent = () => dialog.getAttribute('data-detent');
    const height = async () => (await dialog.boundingBox()).height;
    await handle.waitFor();
    await shot('details');
    assert(await dialog.locator('.reminder-row').evaluate(el=>el.getBoundingClientRect().bottom <= el.closest('[role=dialog]').getBoundingClientRect().bottom));
    assert.equal(await detent(),'middle');
    const mid = await height();
    await drag(handle,1,-142);
    await shot('details-full');
    assert.equal(await detent(),'full');
    assert(await height() > mid + 100);
    assert(await dialog.locator('.detail-week-map').isVisible());
    await drag(handle,0,138,true);
    await page.waitForTimeout(400);
    assert.equal(await detent(),'full');
    await drag(handle,0,130);
    await page.waitForTimeout(400);
    assert.equal(await detent(),'middle');
    await drag(handle,0,130);
    await shot('details-peek');
    assert.equal(await detent(),'peek');
    assert(await height() < mid - 150);
    assert(!await dialog.locator('.detail-shortcuts').isVisible());
    await tap(handle);
    await page.waitForTimeout(440);
    assert.equal(await detent(),'middle');
    await handle.press('ArrowUp');
    await page.waitForTimeout(440);
    assert.equal(await detent(),'full');
    await tap(handle);
    await page.waitForTimeout(420);
    await drag(handle,0,106);
    await dialog.waitFor({state:'detached'});
    console.log('PASS rolling minute, pointer light, hero fold, card swipe, week flip and course sheet drag/cancel/keyboard/dismiss');
    await page.setViewportSize({width:320,height:640});
    await shot('small');
    assert(await page.locator('.calendar-toolbar').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await page.emulateMedia({reducedMotion:'reduce'});
    await tap(counter);
    await handle.waitFor();
    await tap(handle);
    assert.equal(await detent(),'full');
    assert.equal(await dialog.evaluate(e=>e.getAnimations().length),0);
    await shot('small-detail');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    await btn('下一周').click();
    assert.equal(await page.locator('.week-date strong').evaluate(el=>el.getAnimations().length),0);
    assert.equal(await page.locator('.touch-light').count(),0);
    await btn('本周').click();
    await page.setViewportSize({width:1280,height:900});
    await shot('desktop-home');
    assert.deepEqual(errors,[]);
    console.log('PASS reduced motion and responsive sizes');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
