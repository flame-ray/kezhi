const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1420';
const out = 'tmp/focus-211';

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
    const settle = () => page.waitForTimeout(475);
    const app = page.locator('.app-shell');
    const grid = page.locator('.active-page');
    const scroll = grid.locator('.calendar-scroll');
    const card = grid.locator('.course-card').filter({hasText:'大学英语'}).last();
    const expanded = async () => (await app.getAttribute('data-expanded')) === 'true';
    const sheet = page.locator('.course-detail-dialog');
    const state = () => sheet.getAttribute('data-detent');
    const move = async (el, dy, expected, cancel = false) => {
      await drag(el, 1, dy, cancel);
      await settle();
      assert.equal(await state(), expected, el + ' dragged by ' + dy);
    };
    await settle();
    await drag(card,1,34); await settle();
    assert(!await expanded());
    assert.equal(await sheet.count(),0);
    await drag(card,0,115,true); await settle();
    assert(!await expanded());
    await drag(card,0,-135); await settle();
    assert(await scroll.evaluate(e=>e.scrollTop > 30),'native scroll down the timetable');
    await drag(grid,0,205); await settle();
    assert(!await expanded(),'returning to the start is not a pull');
    await scroll.evaluate(e=>{e.scrollTop=0});
    await settle();
    const box=await card.boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2;
    await touch('touchStart',x,y);
    for(let step=1;step<=7;step++) { await touch('touchMove',x+2,y+step*15); await page.waitForTimeout(21); }
    await shot('armed');
    assert.equal(await page.locator('.schedule-view-stage').getAttribute('data-pulling'),'ready');
    await touch('touchEnd');
    await shot('fullscreen');
    assert(await expanded());
    assert(!await page.locator('.sidebar').isVisible());
    assert(!await page.locator('.topbar').isVisible());
    assert.equal(await sheet.count(),0);
    const last=await grid.locator('.period-label').last().boundingBox();
    assert(last.y+last.height <= 845,JSON.stringify(last));
    assert.equal(await page.locator('.course-range-picker').count(),0);
    console.log('PASS native scroll, interrupted pulls, follow-through and all eleven periods in focus');
    await card.click();
    await sheet.waitFor();
    assert(await sheet.evaluate(el => el.getAnimations().some(a => a.id === 'course-morph')), 'course tile morph begins');
    await settle();
    const info = sheet.locator('.detail-time');
    const location = sheet.locator('.detail-location-button');
    // The sheet moves as a single layer. Interrupt the upward snap with
    // a second gesture before it has completed, then verify the resting size.
    const firstHeight = (await sheet.boundingBox()).height;
    const start = await info.boundingBox();
    const origin = start.y + start.height/2;
    await touch('touchStart',140,origin);
    const heights = [];
    for(let i=1;i<=8;++i) {
      await touch('touchMove',140,origin-i*15);
      if (i>=3) heights.push(await sheet.evaluate(e=>e.offsetHeight));
    }
    assert.equal(new Set(heights).size,1,'drag must not relayout the sheet on each move');
    await touch('touchEnd');
    await page.waitForFunction(()=>document.querySelector('.course-detail-dialog').getAnimations().some(a=>a.id==='sheet-snap'));
    const live = await info.boundingBox();
    const pivot = live.y+live.height/2;
    await touch('touchStart',140,pivot);
    for(let i=1;i<=7;i++) await touch('touchMove',140,pivot+i*16);
    await touch('touchEnd');
    await settle();
    assert.equal(await state(),'middle');
    assert.equal(await sheet.getAttribute('data-dragging'),null);
    assert(Math.abs((await sheet.boundingBox()).height-firstHeight)<1);
    console.log('PASS fixed layout while moving and immediate spring reversal');
    await move(info,-127,'full');
    await move(sheet.locator('.detail-list'),124,'full',true);
    await move(sheet.locator('.detail-list'),136,'middle');
    await move(sheet.locator('.detail-shortcuts button').first(),122,'peek');
    assert.equal(await page.getByRole('dialog').count(),1);
    await move(location,-130,'middle');
    assert.equal(await page.getByRole('dialog').count(),1);
    await move(info,-125,'full');
    await shot('drawer');
    assert(await sheet.evaluate(el=>getComputedStyle(el).position==='relative' && getComputedStyle(el).overflow==='hidden'),'tint stays clipped to the sheet after the opening animation');
    assert(await sheet.evaluate(el=>parseFloat(getComputedStyle(el,'::before').width)>=el.clientWidth-1),'course tint spans the sheet');
    assert(await sheet.evaluate(el => el.getAnimations().every(a=>a.id!=='course-morph')));
    await page.keyboard.press('Escape');await settle();
    assert(await expanded());
    await page.keyboard.press('Escape');await settle();
    assert(!await expanded());
    assert(await page.locator('.sidebar').isVisible());
    console.log('PASS direct drag on heading, details and buttons without accidental opens, cancellation and nested back');
    await page.setViewportSize({width:320,height:610}); await settle();
    await card.click();await settle();
    await move(info,-120,'full');
    const summary=sheet.locator('.course-summary');
    await drag(summary,0,-118);await settle();
    assert(await summary.evaluate(e=>e.scrollTop>15),'expanded content scrolls');
    await drag(summary,0,150);await settle();
    assert.equal(await state(),'full','scrolled list has priority');
    await summary.evaluate(e=>{e.scrollTop=0});await settle();
    await move(info,100,'middle');
    await page.keyboard.press('Escape');await settle();
    await page.emulateMedia({reducedMotion:'reduce'});
    await drag(grid.locator('.day-heading').first(),0,101);await settle();
    assert(await expanded());
    assert.equal(await page.locator('.calendar-panel').evaluate(e=>e.getAnimations().length),0);
    await drag(grid,0,-140);await settle();
    assert(await scroll.evaluate(e=>e.scrollTop>15));
    await btn('显示倒计时').click();
    assert(!await expanded());
    await card.click();await sheet.waitFor();
    assert(!await sheet.evaluate(el=>el.getAnimations().some(a=>a.id==='course-morph')));
    await page.keyboard.press('Escape');await sheet.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('PASS native overflow in tall sheet, small-screen scrolling, reduced motion and exit button');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
