const assert = require('node:assert/strict');
const {chromium} = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1420';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, isMobile:true, hasTouch:true});
    page.setDefaultTimeout(4500);
    await page.route('**/*', r=>new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base);
    const tabs = page.locator('.primary-navigation .nav-item');
    await tabs.first().waitFor();
    const label = () => page.locator('.primary-navigation [aria-current="page"]').getAttribute('aria-label');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type,x,y) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints:x == null ? [] : [{x,y,force:1}]});
    const drag = async (first,last) => {
      const a = await tabs.nth(first).boundingBox(), b = await tabs.nth(last).boundingBox();
      const start = a.x+a.width/2, end = b.x+b.width/2, y = a.y+a.height/2;
      await touch('touchStart',start,y);
      for(let i=1;i<=9;i++) {
        await touch('touchMove',start+(end-start)*i/9,y);
        await page.waitForTimeout(16);
      }
      assert.equal(await page.locator('[data-preview]').count(),1);
    };
    await page.evaluate(()=>{
      window.commits=[];
      document.querySelector('.primary-navigation').addEventListener('click',e=>{
        window.commits.push(e.target.closest('button')?.getAttribute('aria-label'));
      });
    });
    await drag(0,2);
    assert.equal(await label(),'课表');
    assert.equal(await tabs.nth(2).getAttribute('data-preview'),'true');
    await touch('touchEnd'); await page.waitForTimeout(420);
    assert.equal(await label(),'成绩');
    assert.deepEqual(await page.evaluate(()=>window.commits),['成绩']);
    await drag(2,0); await touch('touchCancel'); await page.waitForTimeout(400);
    assert.equal(await label(),'成绩');
    await drag(2,3); await touch('touchEnd'); await page.waitForTimeout(400);
    assert.equal(await page.locator('[role=dialog]').count(),0);
    assert.equal(await label(),'成绩');
    await drag(2,1); await page.evaluate(()=>window.dispatchEvent(new Event('blur'))); await touch('touchEnd');
    assert.equal(await label(),'成绩');
    assert.equal(await page.locator('[data-preview],[data-scrubbing],[data-moving]').count(),0);
    await page.emulateMedia({reducedMotion:'reduce'});
    await drag(2,1); await touch('touchEnd'); await page.waitForTimeout(120);
    assert.equal(await label(),'今天');
    assert.equal(await page.locator('.navigation-indicator').evaluate(e=>e.getAnimations().length),0);
    await tabs.nth(0).press('Enter');
    assert.equal(await label(),'课表');
    await tabs.nth(3).click(); await page.locator('.settings-dialog').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS drag preview, one commit, cancellation, separate settings, blur, reduced motion, keyboard');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
