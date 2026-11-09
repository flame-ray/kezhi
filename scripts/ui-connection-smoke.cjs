// Isolated ImportWizard regressions. Synthetic accounts and native replies only; no school network.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'C:/Users/RayFl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
const loginUrl = 'https://jw.example.edu.cn/login?entry=student';
const scheduleUrl = 'https://jw.example.edu.cn/timetable?year=2025&term=2#/my-schedule';
const account = {id:'saved-account',schoolId:'custom-jw-example-edu-cn',loginName:'synthetic-user',label:'我的学校账号',createdAt:'2026-01-01T00:00:00.000Z',loginUrl,scheduleUrl};
const term = {academicYear:2025,semester:2,studentGrade:2,termStartsOn:'2026-02-16',teachingStartsOn:'2026-02-18'};
(async()=>{
  const browser = await chromium.launch({headless:true});
  const errors=[];
  try {
    const open = async (seed={}) => {
      const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 14) KezhiSynthetic'});
      await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
      await context.addInitScript(({seed,loginUrl,scheduleUrl})=>{
        if(!localStorage.getItem('__accounts')) localStorage.setItem('__accounts',JSON.stringify(seed.accounts||[]));
        if(!localStorage.getItem('__vault')) localStorage.setItem('__vault',JSON.stringify(seed.saved||{}));
        window.calls=[];window.schoolOpened=false;window.importResult=undefined;
        const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
        const page={pageUrl:'https://jw.example.edu.cn/timetable',title:'我的课表',headings:[],forms:[],links:[],resources:[],tables:[{headers:['节次','周一','周二'],rows:[['1-2','大学英语\n教室 A301\n1-16周','']]}]};
        window.__TAURI_INTERNALS__={invoke:async(command,args)=>{
          window.calls.push({command,args});
          if(command==='load_local_accounts') return JSON.parse(localStorage.getItem('__accounts'));
          if(command==='save_local_account') {const all=JSON.parse(localStorage.getItem('__accounts'));const index=all.findIndex(a=>a.id===args.account.id);if(index<0)all.push(args.account);else all[index]=args.account;localStorage.setItem('__accounts',JSON.stringify(all));return;}
          if(command==='login_credential_status') {const saved=!!JSON.parse(localStorage.getItem('__vault'))[args.request.accountId];await delay(seed.statusDelay||0);return {saved};}
          if(command==='save_login_credential') {await delay(seed.saveDelay||0);const vault=JSON.parse(localStorage.getItem('__vault'));vault[args.request.accountId]=true;localStorage.setItem('__vault',JSON.stringify(vault));return;}
          if(command==='delete_login_credential') {const vault=JSON.parse(localStorage.getItem('__vault'));delete vault[args.request.accountId];localStorage.setItem('__vault',JSON.stringify(vault));return;}
          if(command==='open_school_login') {window.schoolOpened=true;return {reused:false,windowLabel:'synthetic'};}
          if(command==='school_login_status') return {windowOpen:window.schoolOpened,authenticated:window.schoolOpened,currentUrl:scheduleUrl,pageSnapshot:JSON.stringify(page),sessionCookieCount:1};
          if(command==='hide_school_login') return;
          throw new Error('Unexpected native command '+command);
        }};
      },{seed,loginUrl,scheduleUrl});
      const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
      const mount=async()=>{
        await page.goto(base+'/scripts/ui-fixtures.html');
        await page.evaluate(async({active,term})=>{
          const {createElement:h,StrictMode}=(await import('/node_modules/.vite/deps/react.js')).default;
          const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
          const {ImportWizard}=await import('/src/components/ImportWizard.tsx');
          const container=document.createElement('div');document.body.append(container);const root=createRoot(container);
          root.render(h(StrictMode,null,h(ImportWizard,{activeAccountId:active,initialTerm:term,onClose:()=>root.unmount(),onRestore:()=>{},onStartManual:()=>{},onStartCalendarImport:()=>{},onImported:(school,account,courses,keepLocal,term)=>{window.importResult={school,account,courses,keepLocal,term};}})));
        },{active:seed.active,term:seed.term});
        await page.getByRole('textbox',{name:'学校登录网址'}).waitFor();
        await page.waitForFunction(()=>!document.querySelector('input[aria-label="学校登录网址"]').disabled);
      };
      await mount();return {context,page,mount};
    };
    const settle=page=>page.waitForTimeout(500);

    // First setup is empty. Slow vault save must finish before the login watcher starts.
    {
      const {context,page}=await open({saveDelay:1100,statusDelay:1900});
      assert.equal(await page.getByRole('textbox',{name:'学校登录网址'}).inputValue(),'');
      await page.getByRole('textbox',{name:'学校登录网址'}).fill(loginUrl);
      await page.getByRole('button',{name:'继续',exact:true}).click();await settle(page);
      await page.getByLabel('学号 / 登录账号（选填）').fill('synthetic-user');
      await page.getByLabel('账号备注').fill('首次连接');
      await page.getByLabel('登录密码').fill('test-only-vault-password');
      await page.getByRole('button',{name:'保存连接并登录',exact:true}).click();
      await page.getByRole('button',{name:'正在保存并连接…'}).waitFor();
      await page.waitForTimeout(850);
      assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='school_login_status').length),0);
      await page.getByRole('button',{name:'读取课表',exact:true}).waitFor();
      await page.waitForTimeout(900);
      await page.getByRole('button',{name:'上一步',exact:true}).click();await settle(page);
      assert.equal(await page.getByText('账号密码已加密保存，无需重新输入',{exact:true}).count(),1);
      assert.equal(await page.locator('input[type=password]').count(),0);
      const saved=await page.evaluate(()=>({all:JSON.parse(localStorage.getItem('__accounts')),calls:window.calls}));
      assert.equal(saved.all.length,1);assert.equal(saved.all[0].loginUrl,loginUrl);
      const secrets=saved.calls.filter(c=>c.command==='save_login_credential');assert.equal(secrets.length,1);assert.equal(secrets[0].args.request.password,'test-only-vault-password');
      assert.ok(!JSON.stringify(saved.all).includes('test-only-vault-password'));
      await context.close();console.log('PASS fresh empty website, saved URL/account/vault and slow-save/stale-status race');
    }
    // Existing connection is a single selection with no password input. Term/query/hash survive reimport.
    {
      const {context,page,mount}=await open({accounts:[account],saved:{[account.id]:true},active:account.id,term});
      assert.equal(await page.getByRole('textbox',{name:'学校登录网址'}).inputValue(),loginUrl);
      await page.getByRole('button',{name:/我的学校账号/}).click();await settle(page);
      assert.equal(await page.locator('input[type=password]').count(),0);
      await page.getByRole('button',{name:'使用已保存账号登录',exact:true}).click();
      await page.getByRole('button',{name:'读取课表',exact:true}).waitFor();
      assert.equal(await page.getByLabel('学年',{exact:true}).inputValue(),'2025');
      assert.equal(await page.getByRole('combobox',{name:/^学期/}).inputValue(),'2');
      assert.equal(await page.getByLabel('正式上课日',{exact:true}).inputValue(),'2026-02-18');
      await page.getByRole('button',{name:'读取课表',exact:true}).click();
      await page.getByRole('button',{name:'确认导入',exact:true}).click();
      const result=await page.evaluate(()=>({result:window.importResult,accounts:JSON.parse(localStorage.getItem('__accounts')),calls:window.calls}));
      assert.equal(result.accounts.length,1);assert.equal(result.accounts[0].id,account.id);assert.equal(result.accounts[0].scheduleUrl,scheduleUrl);
      assert.deepEqual(result.result.term,term);assert.equal(result.result.courses.length,1);
      assert.equal(result.calls.filter(c=>c.command==='save_login_credential').length,0);
      await mount();assert.equal(await page.getByRole('textbox',{name:'学校登录网址'}).inputValue(),loginUrl);
      await page.getByRole('button',{name:/我的学校账号/}).click();await settle(page);
      assert.equal(await page.locator('input[type=password]').count(),0);
      await page.setViewportSize({width:320,height:650});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
      await context.close();console.log('PASS saved connection after restart, no duplicate account/password, preserved calendar and query/hash route');
    }
    // A legacy account gets a website attached in place, keeping its vault key.
    {
      const legacy={...account};delete legacy.loginUrl;delete legacy.scheduleUrl;
      const {context,page}=await open({accounts:[legacy],saved:{[legacy.id]:true},active:legacy.id,term});
      await page.getByRole('textbox',{name:'学校登录网址'}).fill(loginUrl);
      await page.getByRole('button',{name:'继续',exact:true}).click();await settle(page);
      assert.equal(await page.getByRole('combobox',{name:/^本地账号/}).inputValue(),legacy.id);
      await page.getByRole('button',{name:'使用已保存账号登录',exact:true}).click();
      await page.getByRole('button',{name:'读取课表',exact:true}).waitFor();
      const all=await page.evaluate(()=>JSON.parse(localStorage.getItem('__accounts')));
      assert.equal(all.length,1);assert.equal(all[0].id,legacy.id);assert.equal(all[0].loginUrl,loginUrl);
      await context.close();console.log('PASS old account supplements URL once without changing account ID or vault key');
    }
    // Choosing another school cannot reuse the selected student's credentials.
    {
      const {context,page}=await open({accounts:[account],saved:{[account.id]:true},active:account.id,term});
      await page.getByRole('textbox',{name:'学校登录网址'}).fill('https://another.example.edu.cn/login');
      await page.getByRole('button',{name:'继续',exact:true}).click();await settle(page);
      assert.equal(await page.getByRole('combobox',{name:/^本地账号/}).inputValue(),'new');
      assert.equal(await page.getByLabel('学号 / 登录账号（选填）').inputValue(),'');
      assert.equal(await page.getByLabel('登录密码').inputValue(),'');
      assert.equal(await page.getByText('账号密码已加密保存，无需重新输入',{exact:true}).count(),0);
      await context.close();console.log('PASS changing school clears selected credential and never opens another school automatically');
    }
    assert.deepEqual(errors,[]);console.log('PASS all connection wizard scenarios without JavaScript errors');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
