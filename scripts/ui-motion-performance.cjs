// Usage: bun run build, then node scripts/ui-motion-performance.cjs [dist directory].
// Run alone. Counts are deltas for the same gestures, not a device FPS estimate.
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = 'http://127.0.0.1:1427';
const dist = path.resolve(process.argv[2] || 'dist');
const data = JSON.parse(execFileSync('bun', ['-e', `
  import {demoCourses, defaultPresets} from './src/data/demo.ts';
  console.log(JSON.stringify({courses:demoCourses,presets:defaultPresets,activePresetId:'summer',
    termStartsOn:'2026-09-14',teachingStartsOn:'2026-09-17'}));
`], {encoding:'utf8'}));

(async () => {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      deviceScaleFactor:2,timezoneId:'Asia/Shanghai'});
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== base || !/^\/(assets\/[\w.-]+)?$/.test(url.pathname)) return route.abort();
      return route.fulfill({path:path.join(dist,url.pathname === '/' ? 'index.html' : url.pathname)});
    });
    await ctx.addInitScript(d => localStorage.setItem('kezhi.schedule.prototype.v2', JSON.stringify(d)), data);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-10-08T08:02:00+08:00'));
    await page.goto(base);
    const grid = page.locator('.active-page');
    const card = grid.locator('.course-card').filter({hasText:'大学英语'}).last();
    const sheet = page.locator('.course-detail-dialog');
    const wait = ms => page.waitForTimeout(ms);
    await card.waitFor();
    await wait(700);
    await cdp.send('Performance.enable');
    await cdp.send('Emulation.setCPUThrottlingRate', {rate:4});
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
    const result = {};
    async function measure(name, task) {
      await page.evaluate(() => {
        const frames = [];
        let last, id;
        function draw(t) {
          if (last != null) frames.push(t-last);
          last = t;
          id = requestAnimationFrame(draw);
        }
        id = requestAnimationFrame(draw);
        window.endFrames = () => {
          cancelAnimationFrame(id);
          frames.sort((a,b)=>a-b);
          return {frames:frames.length, over25ms:frames.filter(f=>f>25).length,
            p95ms:+frames[Math.floor(frames.length*.95)].toFixed(1),maxMs:+frames.at(-1).toFixed(1)};
        };
      });
      const before = await metrics();
      await task();
      const after = await metrics();
      const delta = key => after[key]-before[key];
      const ms = key => Math.round(1000*delta(key));
      result[name] = {layouts:delta('LayoutCount'), layoutMs:ms('LayoutDuration'),styles:delta('RecalcStyleCount'),
        styleMs:ms('RecalcStyleDuration'),scriptMs:ms('ScriptDuration'),taskMs:ms('TaskDuration'),
        ...await page.evaluate(()=>window.endFrames())};
    }
    const touch = (type,x,y) => cdp.send('Input.dispatchTouchEvent',{type,
      touchPoints:type==='touchEnd'?[]:[{x,y,radiusX:3,radiusY:3,force:1}]});
    async function drag(el,dx,dy) {
      const rect = await el.boundingBox();
      const x = rect.x + rect.width/2, y = rect.y + rect.height/2;
      await touch('touchStart',x,y);
      for(let i=1;i<=16;i++) await touch('touchMove',x+dx*i/16,y+dy*i/16);
      await wait(105);
      await touch('touchEnd');
      await wait(510);
    }
    await measure('open',async()=>{ await card.click(); await sheet.waitFor(); await wait(520); });
    await measure('drawer',async()=>{
      for(let i=0;i<2;i++) {
        await drag(sheet.locator('.detail-time'),0,-145);
        assert.equal(await sheet.getAttribute('data-detent'),'full');
        await drag(sheet.locator('.detail-list'),0,135);
        assert.equal(await sheet.getAttribute('data-detent'),'middle');
      }
    });
    await page.keyboard.press('Escape'); await wait(470);
    await measure('week',async()=>{
      const dates = grid.locator('.day-heading strong');
      const first = await dates.first().textContent();
      await drag(dates.nth(5),-215,0);
      assert.notEqual(await dates.first().textContent(),first);
      await drag(dates.nth(1),215,0);
      assert.equal(await dates.first().textContent(),first);
    });
    await measure('focus',async()=>{
      await drag(card,0,120);
      assert.equal(await page.locator('.app-shell').getAttribute('data-expanded'),'true');
      await page.locator('.calendar-expand').click();
      await wait(525);
    });
    await measure('navigation',async()=>{
      const tabs = page.locator('.primary-navigation .nav-item');
      const dx = (await tabs.nth(1).boundingBox()).x - (await tabs.first().boundingBox()).x;
      await drag(tabs.first(),dx,0);
      assert.equal(await tabs.nth(1).getAttribute('aria-current'),'page');
      await drag(tabs.nth(1),-dx,0);
      assert.equal(await tabs.first().getAttribute('aria-current'),'page');
    });
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify(result,null,2));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
