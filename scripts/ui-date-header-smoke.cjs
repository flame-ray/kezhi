// Keep real scroll clipping and the wallpaper visible in every week preview.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1420';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Asia/Shanghai'});
    await page.route('**/*',r=>new URL(r.request().url()).origin===base || r.request().url().startsWith("blob:") ? r.continue() : r.abort());
    await page.clock.setFixedTime(new Date('2026-12-27T18:56:00+08:00'));
    await page.goto(base);
    await page.evaluate(async()=>{
      const {saveBackground} = await import('/src/backgrounds/backgroundStore.ts');
      const canvas = document.createElement('canvas');
      canvas.width=390; canvas.height=844;
      const ctx=canvas.getContext('2d');
      const colors=ctx.createLinearGradient(0,0,390,844);
      colors.addColorStop(0,'#eea355'); colors.addColorStop(.5,'#bb89b3'); colors.addColorStop(1,'#335e94');
      ctx.fillStyle=colors;
      ctx.fillRect(0,0,390,844);
      ctx.fillStyle='#ffffff50';
      ctx.beginPath(); ctx.arc(280,322,142,0,2*Math.PI); ctx.fill();
      const photo=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'));
      await saveBackground({settings:{surfaceOpacity:.56,dim:0,blur:0},updatedAt:Date.now(),
        asset:{kind:'image',name:'sample.jpg',blob:photo,poster:photo,mime:'image/jpeg',width:390,height:844}});
      localStorage.setItem('kezhi.appearance.palette','blue');
      const {defaultPresets,demoCourses} = await import('/src/data/demo.ts');
      localStorage.setItem('kezhi.schedule.prototype.v2',JSON.stringify({
        courses:demoCourses,presets:defaultPresets,activePresetId:'summer',
        termStartsOn:'2026-08-31',teachingStartsOn:'2026-09-01'
      }));
    });
    const button = name=>page.getByRole('button',{name,exact:true});
    const dates = page.locator('.active-page .calendar-dates');
    const scroll = page.locator('.active-page .calendar-scroll');
    const settle = () => page.waitForTimeout(460);
    const check = async () => {
      const state = await page.locator('.week-page').evaluateAll(pages=>pages.map(p=>{
        const header = p.querySelector('.calendar-dates');
        const body = p.querySelector('.calendar-scroll');
        const items = [...header.children];
        const cells = [...body.querySelectorAll('.period-label,.calendar-cell')];
        return {
          count:items.length,
          transparent:[header,...items].every(item=>getComputedStyle(item).backgroundColor==='rgba(0, 0, 0, 0)'),
          aligned:items.every((item,i)=>{
            const a=item.getBoundingClientRect(),b=cells.find(el=>Number(el.style.gridColumnStart)===i+1).getBoundingClientRect();
            return Math.abs(a.left-b.left)<.6 && Math.abs(a.width-b.width)<.6;
          }),
          clipped:Math.abs(body.getBoundingClientRect().top-header.getBoundingClientRect().bottom)<.6 &&
            getComputedStyle(body).overflowY==='auto',
        };
      }));
      assert.equal(state.length,3);
      for(const s of state) assert.deepEqual(s,{count:8,transparent:true,aligned:true,clipped:true});
    };
    for (const [theme,appearance,width] of [['light','glass',390],['dark','glass',320],['light','solid',390],['dark','solid',900]]) {
      await page.setViewportSize({width,height:844});
      await page.evaluate(({theme,appearance})=>{
        localStorage.setItem('kezhi.appearance.theme',theme);
        localStorage.setItem('kezhi.appearance.material',appearance);
      },{theme,appearance});
      await page.reload();
      await page.locator('html[data-background="custom"][data-theme="'+theme+'"][data-appearance="'+appearance+'"] .calendar-dates').first().waitFor();
      await dates.waitFor();
      await settle();
      const current = dates.locator('[aria-current=date] strong');
      assert.equal(await current.textContent(),'12/27');
      assert.notEqual(await current.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
      await scroll.evaluate(s=>{s.scrollTop=0});
      const start = await dates.boundingBox();
      await scroll.evaluate(s=>{s.scrollTop=51});
      await settle();
      assert(await scroll.evaluate(s=>s.scrollTop>30));
      assert.equal((await dates.boundingBox()).y,start.y);
      await check();
      await button('下一周').click();
      await settle();
      assert.deepEqual(await dates.locator('strong').allTextContents(),['12/28','12/29','12/30','12/31','1/1','1/2','1/3']);
      await check();
      await page.screenshot({path:'tmp/date-header-'+theme+'-'+appearance+'.png'});
      console.log('PASS',theme,appearance,width,'scrolled dates, highlighted today, year boundary and adjacent pages');
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
