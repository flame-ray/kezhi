// Actual app UI; local fixtures and synthetic bridge only. No school/network actions.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.KEZHI_PLAYWRIGHT_PATH||'C:/Users/RayFl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base=process.env.KEZHI_UI_URL||'http://127.0.0.1:1421';
const out='tmp/ui-minimal-redesign';
(async()=>{
 fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({headless:true});
 try {
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Asia/Shanghai'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===base||/^(blob|data):/.test(r.request().url())?r.continue():r.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message)); page.setDefaultTimeout(12000);
  await page.goto(base);
  const picture=await page.evaluate(async()=>{
   const {defaultPresets,demoCourses}=await import('/src/data/demo.ts');
   localStorage.setItem('kezhi.schedule.prototype.v2',JSON.stringify({courses:demoCourses,presets:defaultPresets,activePresetId:'summer',termStartsOn:'2026-09-14',teachingStartsOn:'2026-09-17'}));
   localStorage.setItem('kezhi.appearance.theme','light');
   const c=document.createElement('canvas');c.width=780;c.height=1688;const x=c.getContext('2d');
   const sky=x.createLinearGradient(0,0,780,1688);sky.addColorStop(0,'#799bb6');sky.addColorStop(.4,'#d7dfdf');sky.addColorStop(.65,'#e9b98e');sky.addColorStop(1,'#6d8994');x.fillStyle=sky;x.fillRect(0,0,780,1688);
   x.fillStyle='#f4e4c7';x.beginPath();x.arc(560,460,115,0,Math.PI*2);x.fill();
   x.fillStyle='#62858d';x.beginPath();x.moveTo(0,1030);x.bezierCurveTo(150,830,410,1310,780,980);x.lineTo(780,1688);x.lineTo(0,1688);x.fill();
   x.fillStyle='#315362';x.beginPath();x.moveTo(0,1380);x.bezierCurveTo(300,1160,480,1530,780,1280);x.lineTo(780,1688);x.lineTo(0,1688);x.fill();
   return c.toDataURL('image/png').split(',')[1];
  });await page.reload();
  assert.equal(await page.locator('.primary-navigation .nav-item').count(),4);
  assert.equal(await page.getByRole('button',{name:'选课',exact:true}).count(),0);
  assert.equal(await page.locator('.student-life-launches').count(),0);
  await page.getByRole('button',{name:'一键更新课表'}).waitFor();
  await page.screenshot({path:out+'/01-default.png'});
  await page.getByRole('button',{name:'课表工具',exact:true}).click();
  await page.getByRole('dialog',{name:'课表工具',exact:true}).waitFor();
  for(const name of ['导入课表','出门上课','作业','考试中心','多人课表','课表变更','作息与校历','导出与手机日历'])assert(await page.getByRole('button',{name,exact:true}).isVisible(),name);
  await page.waitForTimeout(550);await page.screenshot({path:out+'/02-tools.png'});
  await page.getByRole('button',{name:'作息与校历',exact:true}).click();await page.getByRole('button',{name:'完成',exact:true}).click();
  console.log('PASS four destinations, no selection entry, compact tools retain all schedule actions');
  await page.locator('.primary-navigation').getByRole('button',{name:'设置',exact:true}).click();
  await page.locator('input[type=file][aria-label="选择背景图片或视频"]').setInputFiles({name:'synthetic-landscape.png',mimeType:'image/png',buffer:Buffer.from(picture,'base64')});
  await page.waitForFunction(()=>document.documentElement.dataset.background==='custom');
  await page.getByRole('button',{name:/简洁实色/}).click();
  await page.getByRole('button',{name:'完成',exact:true}).click();await page.waitForTimeout(400);
  const surfaces=await page.evaluate(()=>{
   const css=s=>{const c=getComputedStyle(document.querySelector(s));return {background:c.backgroundColor,image:c.backgroundImage,filter:c.backdropFilter}};
   return {shell:css('.app-shell'),panel:css('.calendar-panel'),grid:css('.calendar-grid'),cell:css('.calendar-cell'),nav:css('.sidebar')};
  });
  assert.equal(surfaces.shell.background,'rgba(0, 0, 0, 0)');assert.equal(surfaces.shell.image,'none');assert.match(surfaces.panel.background,/0\.58\)/);assert.equal(surfaces.nav.filter,'none');
  await page.screenshot({path:out+'/03-solid-wallpaper.png'});
  console.log('PASS solid material keeps wallpaper visible through shell and panel; no blur',JSON.stringify(surfaces));
  await page.locator('.primary-navigation').getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('button',{name:/通透玻璃/}).click();
  await page.getByRole('slider',{name:'界面透光程度'}).fill('0.62');await page.getByRole('slider',{name:'界面透光程度'}).press('Tab');
  await page.waitForTimeout(350);await page.getByRole('button',{name:'完成',exact:true}).click();await page.waitForTimeout(450);
  assert.match(await page.locator('.sidebar').evaluate(e=>getComputedStyle(e).backdropFilter),/blur/);
  assert.equal(await page.locator('.course-card').first().evaluate(e=>getComputedStyle(e).backdropFilter),'none');
  await page.screenshot({path:out+'/04-glass-wallpaper.png'});
  await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.background==='custom');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--background-surface-opacity').trim()),'0.38');
  for(const width of [320,390,430,1280]) {
   await page.setViewportSize({width,height:width>760?900:844});await page.waitForTimeout(100);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`overflow at ${width}`);
   const center=await page.locator('.week-date').boundingBox(),bar=await page.locator('.calendar-toolbar').boundingBox();
   assert(Math.abs(center.x+center.width/2-bar.x-bar.width/2)<2,`week center ${width}`);
  }
  await page.setViewportSize({width:390,height:844});
  await page.locator('.primary-navigation').getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('button',{name:'深色',exact:true}).click();await page.waitForTimeout(550);await page.screenshot({path:out+'/05-settings-dark.png'});
  await page.getByRole('button',{name:'完成',exact:true}).click();await page.waitForTimeout(650);await page.screenshot({path:out+'/06-dark.png'});
  await page.locator('.primary-navigation').getByRole('button',{name:'今天',exact:true}).click();await page.waitForTimeout(500);await page.screenshot({path:out+'/07-today.png'});
  console.log('PASS wallpaper opacity persists, glass chrome without per-course blur, centered week at 320/390/430/1280');
  assert.deepEqual(errors,[]);await context.close();
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
