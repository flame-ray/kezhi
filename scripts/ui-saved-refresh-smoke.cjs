// Full application flow, local fixtures only. The native command is mocked; native scripts have a separate test.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.KEZHI_PLAYWRIGHT_PATH||'C:/Users/RayFl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base=process.env.KEZHI_UI_URL||'http://127.0.0.1:1421';
(async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Asia/Shanghai',userAgent:'Mozilla/5.0 Android KezhiSynthetic'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    await context.addInitScript(()=>{
      if(localStorage.getItem('kezhi.schedule.auto-refresh')===null)localStorage.setItem('kezhi.schedule.auto-refresh','false');
      localStorage.setItem('kezhi.updates.check.v1',JSON.stringify({enabled:false}));
      const RealDate=Date;
      const now=()=>Number(localStorage.getItem('__savedRefreshNow')||RealDate.UTC(2026,10,9,15,58));
      window.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[now()]));}static now(){return now();}};
      window.calls=[];
      window.fixture={pageUrl:'https://jw.example.edu.cn/table',title:'课表',headings:[],forms:[],links:[],resources:[],tables:[{headers:[],rows:[['节次','星期一','星期二'],['1-2','大学英语\n教室 A301\n1-16周','']]}]};
      let cb=0;
      window.__TAURI_INTERNALS__={transformCallback:()=>++cb,unregisterCallback:()=>{},invoke:async(command,args)=>{
        window.calls.push({command,args});
        if(command==='load_schedule_snapshot')return JSON.parse(localStorage.getItem('__schedule')||'null');
        if(command==='save_schedule_snapshot'){localStorage.setItem('__schedule',JSON.stringify(args.snapshot));return;}
        if(command==='load_local_accounts')return JSON.parse(localStorage.getItem('__accounts')||'[]');
        if(command==='login_credential_status')return {saved:true};
        if(command==='load_group_schedules')return {state:null,revision:0};
        if(command==='configure_member_sync')return {scheduled:false};
        if(command==='sync_course_widget')return;
        if(command.startsWith('plugin:app|'))return;
        if(command==='refresh_saved_school_page'){
          localStorage.setItem('__savedRefreshCount',String(Number(localStorage.getItem('__savedRefreshCount')||0)+1));
          if(window.holdRefresh)await new Promise(resolve=>window.finishRefresh=resolve);
          await new Promise(resolve=>setTimeout(resolve,300));
          if(window.refreshError)throw new Error(window.refreshError);
          return window.fixture;
        }
        throw new Error('Unexpected native command '+command);
      }};
    });
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000);
    const settle=()=>page.waitForTimeout(650);
    const requestCount=()=>page.evaluate(()=>Number(localStorage.getItem('__savedRefreshCount')||0));
    const assertNoAutomaticRequest=async()=>{
      await page.getByRole('button',{name:'一键更新课表',exact:true}).waitFor();
      await page.waitForTimeout(2300);
      await page.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));});
      await page.waitForTimeout(350);
      assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='refresh_saved_school_page').length),0);
    };
    await page.goto(base);
    await page.evaluate(async()=>{
      const {defaultPresets}=await import('/src/data/demo.ts');
      const {parsePortalSchedule}=await import('/src/importing/portalScheduleAdapter.ts');
      localStorage.setItem('__accounts',JSON.stringify([{id:'saved-one',schoolId:'custom-jw-example-edu-cn',loginName:'test-user',label:'已保存学校',createdAt:'2026-11-07',loginUrl:'https://jw.example.edu.cn/login?entry=student',scheduleUrl:'https://jw.example.edu.cn/table?term=1#/week'}]));
      localStorage.setItem('__schedule',JSON.stringify({courses:parsePortalSchedule(window.fixture).courses,presets:defaultPresets,activePresetId:'summer',schoolId:'custom-jw-example-edu-cn',accountId:'saved-one',academicYear:2026,semester:1,studentGrade:1,termStartsOn:'2026-09-14',teachingStartsOn:'2026-09-14'}));
    });
    await page.reload();await settle();
    const refresh=page.getByRole('button',{name:'一键更新课表'});
    await refresh.click();assert(await refresh.isDisabled());
    await page.waitForFunction(()=>!!JSON.parse(localStorage.getItem('__schedule')).lastSyncAt);await settle();
    assert.equal(await page.locator('.import-dialog').count(),0);
    const request=await page.evaluate(()=>window.calls.find(c=>c.command==='refresh_saved_school_page').args.request);
    assert.equal(request.loginUrl,'https://jw.example.edu.cn/login?entry=student');assert.equal(request.scheduleUrl,'https://jw.example.edu.cn/table?term=1#/week');assert.equal(request.accountId,'saved-one');
    assert(!('password' in request));assert.equal(await page.locator('input[type=password]').count(),0);
    console.log('PASS one click after restart uses saved URL/account/page, busy guard, fresh check, no login fields');
    await page.evaluate(()=>window.fixture.tables[0].rows[1][1]='大学英语\n教室 A302\n1-16周');
    await refresh.click();await page.waitForSelector('.sync-dialog');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('__schedule')).courses[0].location),'教室 A301');
    await page.getByRole('button',{name:'稍后处理',exact:true}).click();await settle();
    console.log('PASS refreshed changes are reviewed; old course stays until confirmation');
    await page.evaluate(()=>window.refreshError='学校要求验证码，请打开已保存连接完成验证');
    await refresh.click();await page.waitForSelector('.updates-dialog');
    assert.equal(await page.locator('.import-dialog').count(),0);assert.match(await page.locator('.school-connection-card').innerText(),/jw.example.edu.cn/);
    assert.match(await page.locator('.updates-dialog').innerText(),/验证码/);
    await page.getByRole('button',{name:'管理学校连接',exact:true}).click();await page.waitForSelector('.import-dialog');
    assert.equal(await page.getByRole('textbox',{name:'学校登录网址'}).inputValue(),'https://jw.example.edu.cn/login?entry=student');
    console.log('PASS verification failure keeps data and saved connection; retry never resets website/account');
    await page.evaluate(()=>localStorage.setItem('kezhi.schedule.auto-refresh','true'));
    // A failure still records today's attempt, even without a successful-check timestamp.
    await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('__schedule'));delete s.lastSyncAt;localStorage.setItem('__schedule',JSON.stringify(s));});await page.reload();
    await assertNoAutomaticRequest();
    assert.equal(await requestCount(),3);
    assert.equal(await page.locator('.import-dialog').count(),0);
    await refresh.click();await page.waitForFunction(()=>document.querySelector('[aria-label="一键更新课表"]')?.getAttribute('aria-busy')==='false');await settle();
    assert.equal(await requestCount(),4,'manual refresh bypasses today\'s automatic limit');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('__schedule')).courses[0].location),'教室 A301');
    console.log('PASS failed check suppresses same-day startup/resume, while manual one-click refresh remains available');
    // The local day changes after only four minutes; a rolling 24-hour/UTC gate would fail.
    await page.evaluate(()=>localStorage.setItem('__savedRefreshNow',String(Date.UTC(2026,10,9,16,2))));await page.reload();
    await page.waitForFunction(()=>window.calls.some(c=>c.command==='refresh_saved_school_page'));await settle();
    assert.equal(await requestCount(),5);
    assert.equal(await page.locator('.import-dialog').count(),0);
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='open_school_login'||c.command==='fetch_school_schedule').length),0);
    console.log('PASS next local day automatically refreshes a generic saved school without NDNU-only API');
    await page.reload();await assertNoAutomaticRequest();assert.equal(await requestCount(),5);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('__schedule')).courses[0].location),'教室 A301');
    console.log('PASS successful daily check survives restart without another request or course overwrite');
    assert.deepEqual(errors,[]);
    await context.close();
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
