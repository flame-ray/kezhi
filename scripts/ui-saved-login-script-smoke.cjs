// Execute the shipping native login/extraction scripts against local synthetic HTTPS pages.
// Every browser request is intercepted. No school, credentials, or enrollment endpoints are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'C:/Users/RayFl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const loginScript = fs.readFileSync('src-tauri/gen/android/app/src/main/assets/kezhi-saved-login.js', 'utf8');
const snapshotScript = fs.readFileSync('src-tauri/gen/android/app/src/main/assets/kezhi-schedule-snapshot.js', 'utf8');
const fakeCredential = { host:'school.example.test', username:'synthetic-student', password:'synthetic-password-only' };
(async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const context = await browser.newContext();
    let html = '', session = false, passwordRequests = 0;
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      assert.equal(url.hostname, 'school.example.test');
      if (url.pathname === '/read-timetable') {
        // Browser redirects remain intercepted (Playwright only routes the first request in an HTTP redirect chain).
        if (!session) return route.fulfill({contentType:'text/html; charset=utf-8',body:"<script>location.replace('/expired-login')</script>"});
        return route.fulfill({contentType:'text/html; charset=utf-8',body:'<title>合成课表</title><table><tr><td>节次</td><td>星期一</td></tr><tr><td>1-2</td><td>测试课程<br>1-16周<br>测试楼301</td></tr></table>'});
      }
      if (url.pathname === '/create-session') {
        passwordRequests++;
        assert.equal(route.request().method(),'POST');
        const fields = new URLSearchParams(route.request().postData());
        assert.equal(fields.get('username'),fakeCredential.username);
        assert.equal(fields.get('password'),fakeCredential.password);
        session = true;
        return route.fulfill({body:'ok'});
      }
      if (url.pathname === '/expired-login') {
        return route.fulfill({contentType:'text/html; charset=utf-8',body:`<form method="post"><input name="username"><input name="password" type="password"><button>登录</button></form><script>document.querySelector('form').onsubmit=async e=>{e.preventDefault();await fetch('/create-session',{method:'POST',body:new URLSearchParams(new FormData(e.target))});location.href='/read-timetable?term=2026#week';};</script>`});
      }
      return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    });
    const page = await context.newPage();
    const fixture = async body => {
      html = body + '<script>window.clicks=0;window.changes=0;document.addEventListener("submit",e=>e.preventDefault());document.addEventListener("click",()=>window.clicks++);document.addEventListener("input",()=>window.changes++);</script>';
      await page.goto('https://school.example.test/fixture');
    };
    const run = async (submit, credential=fakeCredential) => JSON.parse(await page.evaluate(({source,credential,submit}) => (0,eval)(source)(credential,submit),{source:loginScript,credential,submit}));
    const fields = () => page.locator('input').evaluateAll(nodes=>nodes.map(n=>n.value));
    const form = (button='登录', extra='', attrs='method="post"') => `<form ${attrs}><input name="username"><input name="password" type="password">${extra}<button>${button}</button></form>`;

    await fixture(form());
    assert.equal((await run(false)).state,'waiting'); assert.deepEqual(await fields(),['','']);
    assert.equal((await run(true)).state,'submitted'); assert.deepEqual(await fields(),[fakeCredential.username,fakeCredential.password]);
    assert.equal(await page.evaluate(()=>window.clicks),1); assert.equal(await page.evaluate(()=>window.changes),2);
    assert.equal((await run(true)).state,'waiting'); assert.equal(await page.evaluate(()=>window.clicks),1);
    console.log('PASS known POST login: probe exposes no values, submission fills framework events, exactly one click');

    for (const extra of ['<input name="captcha" placeholder="验证码">','<div id="geetest-box">请滑动验证</div>','<input autocomplete="one-time-code" name="otp">']) {
      await fixture(form('登录',extra)); assert.equal((await run(true)).state,'verification');
      assert.ok((await fields()).every(v=>v==='')); assert.equal(await page.evaluate(()=>window.clicks),0);
    }
    console.log('PASS CAPTCHA, slider and one-time-code challenges stop without filling or submitting');

    for (const [body,state] of [
      [form('确认选课'),'unknown'], [form('登录','','method="get"'),'unknown'],
      [form('登录','','method="post" action="https://other.example.test/login"'),'origin'],
      [form('登录','','method="post" action="https://user:secret@school.example.test/login"'),'origin'],
      [form('登录','<input type="password" name="second">'),'unknown'],
      ['<form method="post"><input name="username"><input type="password" autocomplete="new-password"><button>登录</button></form>','unknown'],
      ['<form method="post"><input name="username"><input type="password"><button disabled>登录</button></form>','unknown']
    ]) {
      await fixture(body); assert.equal((await run(true)).state,state);
      assert.ok((await fields()).every(v=>v==='')); assert.equal(await page.evaluate(()=>window.clicks),0);
    }
    await fixture(form()); assert.equal((await run(true,{...fakeCredential,host:'other.example.test'})).state,'origin');
    assert.deepEqual(await fields(),['','']);
    console.log('PASS enrollment action, GET, foreign action, URL credentials and ambiguous forms never receive secrets');

    await fixture('<input name="account"><input type="password"><button type="button">Login</button>');
    assert.equal((await run(true)).state,'submitted');
    console.log('PASS explicit script-only Login button');

    await page.goto('https://school.example.test/read-timetable?term=2026#week');
    await page.waitForURL('**/expired-login');
    assert.equal(new URL(page.url()).pathname,'/expired-login');
    assert.equal((await run(true)).state,'submitted');
    await page.waitForURL('**/read-timetable?term=2026#week');
    const live = JSON.parse(await page.evaluate(source => (0,eval)(source),snapshotScript));
    assert.equal(live.tables.length,1); assert.match(JSON.stringify(live.tables),/测试课程/);
    assert.equal(passwordRequests,1); assert.equal((await run(true)).state,'no-login');
    await page.reload(); assert.equal((await run(false)).state,'no-login'); assert.equal(passwordRequests,1);
    assert.equal(live.pageUrl,'https://school.example.test/read-timetable');
    console.log('PASS expired session -> saved login -> fresh timetable; valid session refresh requires no extra login');
    await context.close();
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
