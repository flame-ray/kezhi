const assert=require('node:assert/strict');
const {chromium}=require(process.env.KEZHI_PLAYWRIGHT_PATH||'playwright');
const base=process.env.KEZHI_UI_URL||'http://127.0.0.1:1422';
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 Android Kezhi-test'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await context.addInitScript(()=>{
   window.calls=[];let callback=0;
   window.__TAURI_INTERNALS__={transformCallback:()=>++callback,unregisterCallback:()=>{},invoke:async(command,args)=>{
    if(command==='load_schedule_snapshot')return JSON.parse(localStorage.getItem('__disk')||'null');
    if(command==='save_schedule_snapshot'){localStorage.setItem('__disk',JSON.stringify(args.snapshot));return;}
    if(command==='export_share_card'){window.calls.push(args);return args.share?{shared:true}:{saved:window.calls.length>1};}
    if(command==='load_group_schedules')return {state:null,revision:0};
    if(command==='load_local_accounts')return [];
    if(command==='plugin:app|register_listener'){window.backListener=args.handler;return;}
    if(command==='plugin:app|remove_listener')return;
    if(command==='return_to_home'){window.wentHome=true;return;}
    if(command.startsWith('plugin:app|'))return;
    return null;
   }};
  });
  const page=await context.newPage(), errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);await page.evaluate(async()=>{const {defaultPresets,demoCourses}=await import('/src/data/demo.ts');localStorage.setItem('__disk',JSON.stringify({courses:demoCourses,presets:defaultPresets,activePresetId:'summer',termStartsOn:'2026-09-14',teachingStartsOn:'2026-09-17'}));localStorage.setItem('kezhi.schedule.auto-refresh','false');});
  await page.reload();await page.getByRole('button',{name:'课表工具'}).click();await page.getByRole('button',{name:'课表分享卡片',exact:true}).click();
  await page.getByRole('dialog',{name:'分享你的课表'}).waitFor();
  assert.equal(await page.getByText('显示姓名').locator('input').isChecked(),false);
  assert.equal(await page.getByText('显示教师').locator('input').isChecked(),false);
  assert.equal(await page.getByText('显示教室').locator('input').isChecked(),false);
  await page.locator('.share-card-controls select').selectOption('day');await page.getByLabel('分享日期').fill('2026-09-17');
  await page.getByLabel('卡片配色').selectOption('night');
  await page.waitForFunction(()=>{const c=document.querySelector('.share-card-preview canvas');return c && Array.from(c.getContext('2d').getImageData(0,0,1,1).data).join(',')==='18,24,32,255';});
  await page.getByText('显示姓名').locator('input').check();await page.getByLabel('分享姓名').fill('测试同学');await page.getByText('显示教室').locator('input').check();
  await page.locator('.share-card-dialog').screenshot({path:'tmp/share-card-dialog.png'});
  await page.getByRole('button',{name:'保存图片',exact:true}).click();await page.getByText('已取消保存').waitFor();
  assert(await page.getByRole('button',{name:'保存图片',exact:true}).isEnabled());
  await page.getByRole('button',{name:'保存图片',exact:true}).click();await page.getByText('图片已保存').waitFor();
  await page.getByRole('button',{name:'分享图片',exact:true}).click();await page.waitForFunction(()=>window.calls.length===3);
  const calls=await page.evaluate(()=>window.calls);assert.deepEqual(calls.map(c=>c.share),[false,false,true]);
  for(const call of calls) assert(Buffer.from(call.content,'base64').subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
  await page.waitForFunction(()=>!!window.backListener);
  await page.evaluate(()=>window.backListener.onmessage({}));
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.share-card-dialog').count(),0);
  assert.equal(await page.evaluate(()=>!!window.wentHome),false);
  assert.deepEqual(errors,[]);console.log('PASS share card actual UI, privacy defaults, day selection, PNG bridge, cancellation retry and share');
  await context.close();
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
