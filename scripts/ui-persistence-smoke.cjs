// Local synthetic data only. Simulates renderer termination with an unfinished native save.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 Android KezhiSynthetic'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await context.addInitScript(()=>{
   localStorage.setItem('kezhi.schedule.auto-refresh','false');
   localStorage.setItem('kezhi.updates.check.v1',JSON.stringify({enabled:false}));
   window.calls=[]; let callback=0;
   window.__TAURI_INTERNALS__={transformCallback:()=>++callback,unregisterCallback:()=>{},invoke:async(command,args)=>{
    window.calls.push({command,args});
    if(command==='load_schedule_snapshot'){
     if(window.delayLoad)await new Promise(resolve=>window.finishLoad=resolve);
     return JSON.parse(localStorage.getItem('__disk')||'null');
    }
    if(command==='save_schedule_snapshot'){
     if(window.holdSave)await new Promise(()=>{});
     if(window.failSave)throw new Error('合成磁盘忙');
     localStorage.setItem('__disk',JSON.stringify(args.snapshot)); return;
    }
    if(command==='load_group_schedules')return {state:null,revision:0};
    if(command==='configure_member_sync')return {scheduled:false};
    if(command==='sync_course_widget'||command.startsWith('plugin:app|'))return;
    if(command==='load_local_accounts')return [];
    throw new Error('Unexpected command '+command);
   }};
  });
  const page=await context.newPage(), errors=[]; page.on('pageerror',e=>errors.push(e.message)); page.setDefaultTimeout(12000);
  const disk=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('__disk')));
  const cache=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kezhi.schedule.prototype.v2')));
  await page.goto(base); await page.getByRole('button',{name:'一键更新课表'}).waitFor();
  await page.evaluate(async()=>{
   const {defaultPresets,demoCourses}=await import('/src/data/demo.ts');
   const course={...demoCourses[0],source:'school',sourceKey:'demo-source',weeks:[1,5],teacher:''};
   const courseExceptions=[{courseId:course.id,originalDate:'2026-10-13',kind:'cancel'}];
   localStorage.setItem('__disk',JSON.stringify({courses:[course],courseExceptions,presets:defaultPresets,activePresetId:'summer',schoolName:'本地课表',academicYear:2026,semester:1,studentGrade:1,termStartsOn:'2026-09-14',teachingStartsOn:'2026-09-14'}));
   localStorage.removeItem('kezhi.schedule.prototype.v2');
  });
  await page.reload(); await page.getByRole('button',{name:/调整作息/}).click();
  await page.evaluate(()=>window.holdSave=true);
  await page.locator('.preset-tabs button').filter({hasText:'冬'}).click();
  assert.equal((await cache()).activePresetId,'winter'); assert.equal((await disk()).activePresetId,'summer');
  await page.reload(); await page.waitForFunction(()=>JSON.parse(localStorage.getItem('__disk')).activePresetId==='winter');
  assert.match(await page.getByRole('button',{name:/调整作息/}).getAttribute('aria-label'),/冬/);
  console.log('PASS winter preset survives abrupt reload with native write unfinished');
  const edit = async () => {
   await page.locator('.active-page .course-card').first().click();
   await page.getByRole('button',{name:'编辑课程',exact:true}).click();
  };
  await edit();
  await page.getByRole('button',{name:'保存课程',exact:true}).click();
  const stored=(await cache()).courses[0];
  assert.deepEqual(stored.weeks,[1,5]);
  assert.equal(stored.source,'school'); assert.equal(stored.sourceKey,'demo-source'); assert.equal(stored.teacher,'');
  console.log('PASS course edit preserves nonconsecutive weeks, blank fields and official matching key');
  await page.reload(); await edit();
  await page.getByRole('button',{name:'删除课程',exact:true}).click();
  await page.getByRole('button',{name:'再次点击确认删除',exact:true}).click();
  assert.equal((await cache()).courseExceptions.length,0);
  await page.getByRole('button',{name:'撤销删除',exact:true}).click();
  assert.deepEqual((await cache()).courses,[stored]);
  await page.reload(); await page.locator('.active-page .course-card').first().waitFor();
  assert.deepEqual((await disk()).courses,[stored]);
  assert.deepEqual((await disk()).courseExceptions,[{courseId:stored.id,originalDate:'2026-10-13',kind:'cancel'}]);
  assert.equal((await disk()).activePresetId,'winter');
  console.log('PASS undo restores course and cancellation after restart, preserving timetable');
  await page.locator('.active-page .course-card').first().click();
  await page.getByRole('button',{name:'编辑课程',exact:true}).click();
  await page.getByRole('button',{name:'删除课程',exact:true}).click();
  await page.evaluate(()=>window.holdSave=true);
  await page.getByRole('button',{name:'再次点击确认删除',exact:true}).click();
  assert.equal((await cache()).courses.length,0); assert.equal((await disk()).courses.length,1);
  await page.reload(); await page.waitForFunction(()=>JSON.parse(localStorage.getItem('__disk')).courses.length===0);
  assert.equal(await page.locator('.course-card').count(),0);
  console.log('PASS deletion of last course survives restart without resurrection');
  await page.getByRole('button',{name:/调整作息/}).click();
  await page.evaluate(()=>window.failSave=true);
  await page.getByLabel('方案名称').fill('冬季自定义');
  await page.waitForSelector('.storage-notice');
  assert.match(await page.locator('.storage-notice').innerText(),/恢复副本/);
  await page.reload(); await page.getByRole('button',{name:/调整作息/}).click();
  assert.equal(await page.getByLabel('方案名称').inputValue(),'冬季自定义');
  await page.getByRole('button',{name:'完成',exact:true}).click();
  console.log('PASS custom preset edits survive SQLite failure and subsequent restart');
  const themeBefore=await page.locator('html').getAttribute('data-theme');
  await page.getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('button',{name:themeBefore==='light'?'深色':'浅色',exact:true}).click();
  const themeAfter=await page.locator('html').getAttribute('data-theme'); assert.notEqual(themeBefore,themeAfter);
  await page.reload(); await page.getByRole('button',{name:'一键更新课表'}).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'),themeAfter);
  console.log('PASS theme remains selected after restart');
  assert.deepEqual(errors,[]); await context.close();
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
