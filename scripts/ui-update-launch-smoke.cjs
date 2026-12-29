// Exercise the real application shell with a local Android bridge and synthetic releases.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const { version } = require('../package.json');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1425';
const key = 'kezhi.updates.check.v1';

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: {width:320, height:660}, isMobile:true, hasTouch:true,
      userAgent:'Mozilla/5.0 (Linux; Android 14) Kezhi-test',
    });
    await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    await context.addInitScript(({key, version}) => {
      const scenario = sessionStorage.getItem('scenario') || 'new';
      if (scenario !== 'offline') {
        const recent = new Date().toISOString();
        localStorage.setItem(key, JSON.stringify({enabled:scenario !== 'disabled', lastSuccessAt:recent, lastAttemptAt:recent}));
      }
      window.calls = [];
      window.Notification = class {
        static permission = 'denied';
        static requestPermission() { window.calls.push('permission'); return Promise.resolve('denied'); }
      };
      let id = 0, progress = {state:'idle'};
      window.__TAURI_INTERNALS__ = {transformCallback:()=>++id, unregisterCallback:()=>{}, invoke:async (command,args) => {
        window.calls.push(command);
        switch (command) {
          case 'check_app_update': {
            if (scenario === 'offline') throw Error('离线');
            const v = scenario === 'current' ? version : '19.0.0';
            return {draft:false, prerelease:false, tag_name:'v'+v,
              html_url:'https://github.com/flame-ray/kezhi/releases/tag/v'+v, published_at:'2026-12-29T00:00:00Z',
              body:'# 课织\n\n- **自动获取考试**，查看考试时间、考场和座位。',
              assets:scenario === 'missing' ? [] : [{name:'Kezhi-'+v+'-arm64.apk',size:24000000}]};
          }
          case 'update_reminders': return {enabled:false,permitted:false};
          case 'start_app_update': progress={state:'downloading',downloaded:300,total:600};return;
          case 'read_app_update': return progress;
          case 'plugin:app|register_listener': window.backListener=args.handler; return;
          case 'load_schedule_snapshot': return null;
          case 'load_group_schedules': return {state:null,revision:0};
          case 'load_local_accounts':
          case 'plugin:notification|get_pending': return [];
          default: return;
        }
      }};
    }, {key, version});
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(e.message));
    const prompt = page.getByRole('dialog', {name:'发现新版本 19.0.0'});
    const count = cmd => page.evaluate(cmd => window.calls.filter(c => c === cmd).length, cmd);
    const reset = async scenario => {
      await page.evaluate(s => sessionStorage.setItem('scenario', s), scenario);
      await page.reload();
      await page.locator('.primary-navigation').waitFor();
    };
    await page.goto(base);
    await prompt.waitFor();
    assert.equal(await count('check_app_update'), 1);
    assert.equal(await count('permission'), 0);
    assert.equal(await count('start_app_update'), 0);
    assert.equal(await prompt.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    assert.equal(await prompt.locator('p').innerText(), '自动获取考试，查看考试时间、考场和座位。');
    await prompt.getByText('稍后再说').click();
    await prompt.waitFor({state:'hidden'});
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(250);
    assert.equal(await prompt.count(), 0);
    assert.equal(await count('check_app_update'), 1);
    await page.locator('.release-available-banner').waitFor();
    console.log('PASS instant check despite recent success, no notification permission, dismiss once per session');
    await reset('offline');
    await prompt.waitFor();
    await page.evaluate(() => window.backListener.onmessage({}));
    await prompt.waitFor({state:'hidden'});
    assert.equal(await count('return_to_home'),0);
    assert.equal(await count('start_app_update'),0);
    await reset('new');
    await prompt.getByText('一键更新').click();
    await page.getByRole('progressbar', {name:'更新下载进度'}).waitFor();
    assert.equal(await count('start_app_update'),1);
    assert.equal(await count('install_app_update'),0);
    console.log('PASS cached offline prompt on cold start, Android back dismisses, single download only on tap');
    for (const scenario of ['current','missing','disabled']) {
      await reset(scenario);
      await page.waitForTimeout(300);
      assert.equal(await count('check_app_update'),scenario==='disabled'?0:1);
      assert.equal(await page.locator('.release-prompt').count(),0);
      assert.equal(await count('start_app_update'),0);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS no prompt when installed, unavailable APK or opted out');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
