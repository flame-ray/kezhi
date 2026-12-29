// Synthetic data and mocked native bridge only. Never contacts a school or sends OS notifications.
const assert = require('node:assert/strict'), fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
const out = 'tmp/ui-student-life';
(async () => {
  fs.mkdirSync(out, { recursive:true });
  const browser = await chromium.launch({ headless:true });
  try {
    const context = await browser.newContext({ viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Asia/Shanghai',userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/145.0.0.0 Mobile Safari/537.36' });
    await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    await context.addInitScript(() => {
      if(localStorage.getItem('kezhi.schedule.auto-refresh')===null)localStorage.setItem('kezhi.schedule.auto-refresh','false');
      const RealDate = Date, time = Date.UTC(2026,8,Number(localStorage.getItem('__day') || 17),0);
      window.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [time])); } static now() { return time; } };
      window.calls = []; window.notices = []; window.pendingNotices = [];
      window.Notification = class { static permission = 'granted'; constructor(title, options) { const notice = {title,...options}; window.notices.push(notice); if(options.schedule) window.pendingNotices.push(notice); } };
      window.schoolRows = [{ kcmc:'高等数学',kch_id:'M101',xm:'示例教师',xqj:'4',jc:'1-2',zcd:'3-10周',cdmc:'C-C401',jxb_id:'math-1' }];
      let id = 0;
      window.__TAURI_INTERNALS__ = { transformCallback:()=>++id,unregisterCallback:()=>{},invoke:async(command,args)=>{
        window.calls.push({command,args});
        if(command === 'plugin:app|register_listener') { window.backListener=args.handler; return; }
        if(command === 'plugin:app|remove_listener') { return; }
        if(command === 'load_schedule_snapshot') return JSON.parse(localStorage.getItem('__nativeSchedule') || 'null');
        if(command === 'save_schedule_snapshot') { localStorage.setItem('__nativeSchedule',JSON.stringify(args.snapshot)); return; }
        if(command === 'load_group_schedules') return {state:null,revision:0};
        if(command === 'load_local_accounts') return JSON.parse(localStorage.getItem('__accounts') || 'null') || [{id:'synthetic',schoolId:'ndnu',loginName:'20260000000',label:'合成测试账号',createdAt:'2026-09-01T00:00:00.000Z',loginUrl:'https://jwgl.ndnu.edu.cn/jwglxt/xtgl/login_slogin.html'}];
        if(command === 'save_local_account') {localStorage.setItem('__accounts',JSON.stringify([args.account]));return;}
        if(command === 'check_app_update') return {draft:false,prerelease:false,tag_name:'v1.5.0',html_url:'https://github.com/flame-ray/kezhi/releases/tag/v1.5.0',published_at:'2026-11-04T00:00:00Z',body:'test',assets:[{name:'Kezhi-1.5.0-arm64.apk',size:23000000}]};
        if(command === 'login_credential_status') return {saved:false};
        if(command === 'open_school_login') return {reused:true,windowLabel:'mock-school-login'};
        if(command === 'hide_school_login') return;
        if(command === 'sync_course_widget' || command === 'sync_member_schedule_jobs') return;
        if(command === 'prepare_school_session') return {reused:true,windowLabel:'test'};
        if(command === 'school_login_status') return {authenticated:!window.loggedOut,windowOpen:false,sessionCookieCount:1};
        if(command === 'refresh_school_exams') {
          return {state:'ready', pageUrl:'https://jwgl.ndnu.edu.cn/example/exams', tables:[{
            headers:['课程名称','考试时间','考场名称','座位号'], rows:[['高等数学','2027-01-12 08:20-10:00','模拟考场','09']]
          }]};
        }
        if(command === 'fetch_school_schedule') { await new Promise(resolve=>setTimeout(resolve,300));if(window.fetchError) throw new Error(window.fetchError); return {rows:window.schoolRows}; }
        if(command === 'plugin:notification|get_pending') return window.pendingNotices;
        if(command === 'plugin:notification|cancel') { window.pendingNotices=window.pendingNotices.filter(n=>!args.notifications.includes(n.id));return; }
        if(command.startsWith('plugin:notification|')) return true;
        if(command === 'return_to_home') return;
        throw new Error('Unexpected mock command: '+command);
      }};
    });
    const page = await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message)); page.setDefaultTimeout(10000);
    const settle = () => page.waitForTimeout(650);
    const state = () => page.evaluate(()=>JSON.parse(localStorage.getItem('__nativeSchedule')));
    const back = async () => { await page.evaluate(()=>window.backListener.onmessage({}));await settle(); };
    const openTool = async name => {
      await page.getByRole('button',{name:'课表工具',exact:true}).click();
      await page.getByRole('dialog',{name:'课表工具',exact:true}).getByRole('button',{name}).click();
    };
    const refreshButton = () => page.getByRole('button',{name:'一键更新课表',exact:true});
    const mainnav = name => page.locator('.primary-navigation').getByRole('button',{name,exact:true});
    await page.goto(base); await settle();
    await page.evaluate(async()=>{
      const {defaultPresets}=await import('/src/data/demo.ts');
      const {parseZhengfangSchedule}=await import('/src/importing/zhengfangAdapter.ts');
      const {alignImportedWeeks}=await import('/src/domain/academicCalendar.ts');
      const rows=window.schoolRows.map(r=>({...r,cdmc:'C-C301'}));
      const courses=alignImportedWeeks(parseZhengfangSchedule(rows).courses,2).courses.map(c=>({...c,color:'rose',reminderMinutes:0}));
      const courseExceptions=[{courseId:courses[0].id,originalDate:'2026-09-24',kind:'move',targetDate:'2026-09-25',startPeriod:3,endPeriod:4,location:'合成调课教室'}];
      localStorage.setItem('__nativeSchedule',JSON.stringify({courses,courseExceptions,presets:defaultPresets,activePresetId:'summer',schoolId:'ndnu',schoolName:'测试学校',accountId:'synthetic',academicYear:2026,semester:1,studentGrade:1,termStartsOn:'2026-09-14',teachingStartsOn:'2026-09-17',reminderSettings:{enabled:true,defaultMinutes:15}}));
    });
    await page.reload(); await settle(); const courseId=(await state()).courses[0].id;
    await openTool('出门上课'); await settle();
    assert.match(await page.locator('.departure-card').innerText(),/20 分钟/);
    await page.screenshot({path:`${out}/01-departure.png`});
    await page.getByRole('button',{name:'查看教室位置',exact:true}).click();await settle();
    assert.equal(await page.locator('[data-testid=destination-highlight]').count(),1);
    await back();assert.equal(await page.locator('.departure-dialog').count(),1);await back();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='return_to_home').length),0);
    console.log('PASS real-date departure, map highlight and nested Android back');
    await page.locator('.active-page .course-card').first().click();await settle();
    await page.getByRole('button',{name:'添加这门课的作业'}).click();await settle();
    const editor=page.getByRole('dialog',{name:'添加作业',exact:true});
    assert.equal(await editor.getByLabel('关联课程').inputValue(),courseId);
    await editor.getByLabel('作业名称 *').fill('第三章练习');
    await editor.getByLabel('截止日期和时间 *').fill('2026-09-17T20:00');
    await editor.getByLabel('备注',{exact:true}).fill('纸质提交，带作业本');
    await page.screenshot({path:`${out}/02-assignment-editor.png`});
    await editor.getByRole('button',{name:'保存作业',exact:true}).click();await settle();await back();
    assert.equal((await state()).studentLife.assignments[0].title,'第三章练习');
    assert.equal(await page.evaluate(()=>window.pendingNotices.filter(n=>n.extra?.assignmentId).length),1);
    await mainnav('今天').click();await settle();assert.match(await page.locator('.swipe-page.active .due-assignments, .day-page.active-page .due-assignments, .due-assignments').first().innerText(),/作业当天截止/);
    await openTool(/^作业/);await settle();await page.getByRole('button',{name:'标记完成',exact:true}).click();await settle();
    assert.equal(await page.evaluate(()=>window.pendingNotices.filter(n=>n.extra?.assignmentId).length),0);
    await page.getByRole('button',{name:'已完成',exact:true}).click();await page.getByRole('button',{name:'重新打开'}).click();await settle();await back();
    await page.reload();await settle();assert.equal((await state()).studentLife.assignments.length,1);
    console.log('PASS course-linked assignment, Today deadline, completion cancels reminder and reload persistence');
    const check=async()=>{const button=refreshButton();await button.click();assert(await button.isDisabled(),'manual refresh prevents repeated requests');await settle();if(await page.locator('.updates-dialog').count())await back();};
    await check();await page.getByRole('heading',{name:'选择要保留的版本'}).waitFor();await settle();
    assert.match(await page.locator('.sync-dialog').innerText(),/C-C401/);assert.match(await page.locator('.sync-dialog').innerText(),/1、2、3/);
    await page.getByRole('button',{name:'稍后处理'}).click();await settle();
    assert.equal((await state()).courses[0].location,'C-C301');
    assert((await state()).studentLife.updates.pending);
    await page.reload();await settle();await openTool(/课表变更/);await settle();
    await page.screenshot({path:`${out}/03-update-inbox.png`});
    await page.getByRole('button',{name:'查看变更并确认'}).click();await settle();
    await page.locator('.version-choices label').first().click();await page.getByRole('button',{name:'应用选择'}).click();await settle();
    assert.equal((await state()).courses[0].location,'C-C301');
    assert.equal((await state()).studentLife.updates.history[0].items[0].choice,'local');await back();
    await check();await page.getByRole('heading',{name:'选择要保留的版本'}).waitFor();await settle();
    await page.getByRole('button',{name:'应用选择'}).click();await settle();
    const updated=await state();assert.equal(updated.courses[0].location,'C-C401');assert.equal(updated.courses[0].id,courseId);assert(updated.importBackup);assert.equal(updated.studentLife.assignments[0].courseId,courseId);
    console.log('PASS persistent deferred update, local/official choices, history, recovery point and stable course identity');
    // Exercise the actual four-step import UI after accepting a change whose
    // official parser ID differs from the preserved local ID. No school request
    // leaves the synthetic native bridge; the URL only selects its adapter.
    const officialId=await page.evaluate(async()=>{const {parseZhengfangSchedule}=await import('/src/importing/zhengfangAdapter.ts');return parseZhengfangSchedule(window.schoolRows).courses[0].id;});
    assert.notEqual(officialId,courseId);
    await openTool('导入课表');await settle();
    const wizard=page.locator('.import-dialog');
    await wizard.getByPlaceholder('https://学校教务系统登录网址').fill('https://jwgl.ndnu.edu.cn/jwglxt/xtgl/login_slogin.html');
    await wizard.getByRole('button',{name:'继续',exact:true}).click();await settle();
    try { await wizard.locator('.account-session-field select').selectOption('synthetic'); }
    catch (error) { await page.screenshot({path:`${out}/failure-reimport.png`}); console.error(await wizard.innerText()); throw error; }
    await wizard.getByRole('button',{name:'打开学校登录页',exact:true}).click();
    await wizard.getByRole('heading',{name:'确认教学日历',exact:true}).waitFor();await settle();
    assert.equal(await wizard.locator('.calendar-term-fields select').nth(1).inputValue(),'1');
    assert.equal(await wizard.getByLabel('第 1 周周一',{exact:true}).inputValue(),'2026-09-14');
    assert.equal(await wizard.getByLabel('正式上课日',{exact:true}).inputValue(),'2026-09-17');
    await wizard.getByRole('button',{name:'读取课表',exact:true}).click();
    await wizard.getByRole('button',{name:'确认导入',exact:true}).waitFor();await settle();
    const fetchExams=wizard.getByRole('checkbox',{name:/自动获取本学期考试/});
    await fetchExams.check();
    await page.screenshot({path:out+'/exam-import.png'});
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='refresh_school_exams').length),0);
    await wizard.getByRole('button',{name:'确认导入',exact:true}).click();await settle();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('__nativeSchedule')).exams?.[0]?.seat==='09');
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='refresh_school_exams').length),1);
    assert.equal(await page.evaluate(()=>localStorage.getItem('kezhi.schedule.auto-refresh')),'false');
    console.log('PASS confirmed timetable import fetches exams once even with daily timetable checks off');
    assert.equal(await wizard.count(),0);
    const reimported=await state();
    assert.deepEqual(reimported.courses,updated.courses);
    assert.deepEqual(reimported.studentLife.assignments,updated.studentLife.assignments);
    assert.equal(reimported.studentLife.assignments[0].courseId,courseId);
    assert.equal(reimported.courseExceptions.length,1);
    assert.deepEqual(reimported.courseExceptions,updated.courseExceptions);
    assert.deepEqual(reimported.studentLife.updates.history,updated.studentLife.updates.history);
    assert.equal(reimported.studentLife.updates.acknowledged,updated.studentLife.updates.acknowledged);
    assert.equal(reimported.studentLife.updates.pending,undefined);
    assert.deepEqual(reimported.importBackup,updated.importBackup);
    console.log('PASS real ImportWizard no-change reimport preserves local ID, assignment link, one-off move, custom reminder/color, history and recovery point');
    await page.evaluate(()=>window.schoolRows=[]);await check();await settle();
    assert.equal((await state()).courses.length,1);assert.match((await state()).studentLife.updates.error,/未读取到有效课程/);
    await openTool(/课表变更/);await settle();assert.match(await page.locator('.updates-dialog').innerText(),/不能据此确认/);await back();
    await page.evaluate(()=>window.fetchError='模拟网络失败');await check();await settle();assert.match((await state()).studentLife.updates.error,/模拟网络失败/);
    console.log('PASS empty official result and network error preserve courses and remain visible');
    await page.setViewportSize({width:320,height:740});
    await openTool(/^作业/);await settle();await page.getByRole('button',{name:/编辑作业：/}).click();await settle();
    assert(await page.locator('.assignment-editor').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.setViewportSize({width:320,height:400});await settle();
    const footer=await page.locator('.assignment-editor .dialog-footer').boundingBox();assert(footer.y>=0&&footer.y+footer.height<=401);
    await back();assert.equal(await page.locator('.assignments-dialog').count(),1);
    await page.setViewportSize({width:320,height:740});await settle();
    await page.getByRole('button',{name:/编辑作业：/}).click();await settle();await page.getByRole('button',{name:'删除作业',exact:true}).click();
    assert.equal((await state()).studentLife.assignments.length,1);
    await page.getByRole('button',{name:'确认删除作业'}).click();await settle();assert.equal((await state()).studentLife.assignments.length,0);await back();
    await page.screenshot({path:`${out}/04-main-320.png`});
    await page.getByRole('button',{name:'课表工具',exact:true}).click();await settle();
    const tools=await page.locator('.schedule-tools-list .schedule-tool-row').evaluateAll(rows=>rows.map(row=>row.getAttribute('aria-label')).sort());
    assert.deepEqual(tools,['导入课表','出门上课','作业','考试中心','多人课表','课表变更','作息与校历','课表分享卡片','导出与手机日历'].sort());
    for(const button of await page.locator('.schedule-tools-list .schedule-tool-row').all()) assert(await button.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'tool fits 320px');
    await back();
    await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('__nativeSchedule'));s.schoolId='custom-test';localStorage.setItem('__nativeSchedule',JSON.stringify(s));});
    await page.reload();await settle();await refreshButton().click();await settle();
    assert.equal(await page.locator('.updates-dialog').count(),1);
    await page.getByRole('button',{name:'管理学校连接',exact:true}).click();await settle();
    assert.equal(await page.locator('.import-dialog').count(),1);
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='fetch_school_schedule'||c.command==='prepare_school_session').length),0,'unsupported school must not use NDNU API');
    console.log('PASS visible one-click refresh, busy guard, narrow layout and unsupported-school guided import');
    await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('__nativeSchedule'));s.schoolId='ndnu';localStorage.setItem('__day','18');localStorage.setItem('__nativeSchedule',JSON.stringify(s));localStorage.setItem('kezhi.schedule.auto-refresh','true');});
    await page.reload();await page.waitForFunction(()=>window.calls.some(c=>c.command==='fetch_school_schedule'));await settle();
    assert.equal(await page.locator('.import-dialog').count(),0);
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='prepare_school_session'||c.command==='open_school_login').length),0);
    assert((await state()).lastSyncAt);
    console.log('PASS Android foreground refresh uses native read/secure-login path without opening browser');
    assert.deepEqual(errors,[]);console.log('PASS 320px / keyboard layout, editor back and explicit deletion confirmation; no JS errors');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
