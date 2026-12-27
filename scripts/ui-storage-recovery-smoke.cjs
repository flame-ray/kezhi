// Synthetic local data only. Confirms the recovery UI requires an explicit choice.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1427';
(async () => {
 const browser = await chromium.launch({headless:true});
 try {
  const makeContext = async mode => {
   const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 Android Kezhi-test'});
   await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
   await context.addInitScript(mode => {
   if (!localStorage.getItem('__recovery_fixture')) { localStorage.setItem('__recovery_fixture','1'); localStorage.setItem('kezhi.schedule.prototype.v2','{broken'); }
   localStorage.setItem('kezhi.schedule.auto-refresh','false');
   if (mode === 'backup-fails') {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) { if (key.includes('.corrupt-backup.')) throw Error('synthetic quota'); return setItem.call(this,key,value); };
   }
   let callback=0; window.__TAURI_INTERNALS__={transformCallback:()=>++callback,unregisterCallback:()=>{},invoke:async(command,args)=>{
    if(command==='load_schedule_snapshot'){if(mode === 'empty-sqlite')return null; const {defaultPresets,demoCourses}=await import('/src/data/demo.ts'); return {courses:[demoCourses[0]],presets:defaultPresets,activePresetId:'winter',persistenceRevision:30};}
    if(command==='save_schedule_snapshot')throw Error('unexpected write');
    if(command==='load_group_schedules')return {state:null,revision:0};
    if(command==='load_local_accounts')return [];
    if(command.startsWith('plugin:app|'))return;
    return null;
   }};
   }, mode);
   return context;
  };
  const context = await makeContext('valid');
  const page=await context.newPage(), errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);
  await page.getByRole('button',{name:'从数据库恢复…'}).click();
  await page.getByText(/尚未写入数据库的修改可能不会出现/).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('kezhi.schedule.prototype.v2')),'{broken');
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('.corrupt-backup.')).length),0);
  await page.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'确认备份并恢复'}).count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem('kezhi.schedule.prototype.v2')),'{broken');
  await page.getByRole('button',{name:'从数据库恢复…'}).click();
  await page.getByRole('button',{name:'确认备份并恢复'}).click();
  await page.getByRole('button',{name:/调整作息/}).waitFor();
  assert.match(await page.getByRole('button',{name:/调整作息/}).getAttribute('aria-label'),/冬/);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('kezhi.schedule.prototype.v2')).courses.length),1);
  const backups=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('.corrupt-backup.')).map(k=>localStorage.getItem(k)));
  assert.deepEqual(backups,['{broken']);
  await page.reload(); await page.getByRole('button',{name:/调整作息/}).waitFor();
  assert.match(await page.getByRole('button',{name:/调整作息/}).getAttribute('aria-label'),/冬/);
  assert.deepEqual(errors,[]); console.log('PASS cancel and explicit SQLite recovery keeps corrupt backup and persists after restart');
  await context.close();
  for (const mode of ['empty-sqlite','backup-fails']) {
   const failingContext=await makeContext(mode), failingPage=await failingContext.newPage();
   await failingPage.goto(base); await failingPage.getByRole('button',{name:'从数据库恢复…'}).click();
   await failingPage.getByRole('button',{name:'确认备份并恢复'}).click();
   await failingPage.getByText(/无法从数据库恢复/).waitFor();
   assert.equal(await failingPage.evaluate(()=>localStorage.getItem('kezhi.schedule.prototype.v2')),'{broken');
   assert.equal(await failingPage.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('.corrupt-backup.')).length),0);
   assert.equal(await failingPage.getByRole('button',{name:/调整作息/}).count(),0);
   await failingContext.close(); console.log(`PASS ${mode} never overwrites the damaged record`);
  }
 } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
