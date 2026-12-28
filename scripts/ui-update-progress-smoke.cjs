// Local UI with synthetic IPC. No network requests or real installation.
const assert = require('node:assert/strict');
const { homedir } = require('node:os');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || homedir() + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1426';
const ready = { state: 'ready', downloaded: 400, total: 400, version: '99.0.0' };
const errors = [];

async function fixture(browser, android) {
  const page = await browser.newPage(android
    ? { viewport: { width: 320, height: 760 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 Android Synthetic' }
    : { userAgent: 'Mozilla/5.0 Windows Synthetic' });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.addInitScript(() => {
    window.calls = [];
    window.updateState = { state: 'idle', downloaded: 0, total: 0 };
    window.fakeVisible = true;
    Object.defineProperty(document, 'visibilityState', { get: () => window.fakeVisible ? 'visible' : 'hidden' });
    window.setVisible = value => {
      window.fakeVisible = value;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      window.calls.push(command);
      switch (command) {
        case 'read_app_update':
          if (window.holdRead) {
            window.holdRead = false;
            return new Promise(resolve => { window.finishRead = resolve; });
          }
          return window.updateState;
        case 'start_app_update':
          window.updateState = { state: 'downloading', downloaded: 100, total: 400 };
          return;
        case 'cancel_app_update':
          window.updateState = { state: 'cancelled', downloaded: 0, total: 0 };
          return;
        case 'open_update_install_settings': return;
        case 'install_app_update':
          return { status: window.allowInstall ? 'installer_opened' : 'permission_required' };
        case 'plugin:opener|open_url':
          window.openedUrl = args.url;
          return;
        default: throw Error('Unexpected ' + command);
      }
    } };
  });
  await page.goto(base + '/scripts/ui-fixtures.html');
  await page.evaluate(async android => {
    const { createElement: h, StrictMode } = (await import('/node_modules/.vite/deps/react.js')).default;
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
    const { UpdateNotice } = await import('/src/components/UpdateNotice.tsx');
    const { UpdateDialog } = await import('/src/components/UpdateDialog.tsx');
    const { Presence } = await import('/src/ui/Motion.tsx');
    const apk = { name: 'Kezhi-99.0.0-arm64.apk', size: 400 };
    const mount = document.createElement('div');
    document.body.append(mount);
    const root = createRoot(mount);
    let key = 0;
    const show = child => root.render(h(StrictMode, null, h(Presence, null, child)));
    window.mountDialog = (assets = [apk], mode = 'details') => {
      const release = { version: '99.0.0', notes: '测试说明', publishedAt: '2026-11-10T00:00:00Z', assets };
      const releaseCheck = {
        newRelease: release, available: android, enabled: android, setEnabled: () => {}, checking: false,
        checkNow: async () => release,
      };
      const open = (install = false) => show(h(UpdateDialog, {
        key: ++key, releaseCheck: mode === 'check' ? {...releaseCheck, newRelease:undefined} : releaseCheck,
        startImmediately: install, onClose: () => show(null)
      }));
      if (mode === 'notice') {
        show(h('main',{className:'main-area'},h(UpdateNotice, {
          key: ++key, release, onInstall: () => open(true), onDetails: () => open()
        })));
      } else open();
    };
    window.mountDialog();
  }, android);
  await page.getByText('发现新版本 99.0.0').waitFor();
  return page;
}

async function androidUpdates(browser) {
  const page = await fixture(browser, true);
  const button = name => page.getByRole('button', { name, exact: true });
  const calls = command => page.evaluate(cmd => window.calls.filter(entry => entry === cmd).length, command);
  const setProgress = state => page.evaluate(value => { window.updateState = value; }, state);
  const holdNextRead = async () => {
    await page.evaluate(() => { window.holdRead = true; });
    await page.waitForFunction(() => !window.holdRead);
  };
  const bar = page.getByRole('progressbar');
  assert.equal(await button('前往下载页').count(), 0);
  await button('一键更新').click();
  await page.getByText('正在下载更新').waitFor();
  assert.equal(await bar.getAttribute('value'), '25');
  await setProgress({ state: 'downloading', downloaded: 100, total: 0 });
  await page.locator('progress:not([value])').waitFor();
  await setProgress({ state: 'error', downloaded: 100, total: 400, error: '下载连接中断，请检查网络后重新下载' });
  await page.getByText('下载连接中断，请检查网络后重新下载').waitFor();
  await button('重新下载').click();
  await page.getByText('正在下载更新').waitFor();
  assert.equal(await calls('start_app_update'), 2);

  // A pre-cancel response arrives after the cancellation has been confirmed.
  await holdNextRead();
  await button('取消下载').click();
  await page.getByText('下载已取消').waitFor();
  await page.evaluate(value => window.finishRead(value), ready);
  await page.waitForTimeout(600);
  assert.equal(await page.getByText('下载已取消').count(), 1);
  await button('重新下载').click();
  await setProgress({ state: 'verifying', downloaded: 400, total: 400 });
  await page.getByText('正在校验安装包…').waitFor();
  assert.equal(await bar.getAttribute('value'), null);
  console.log('PASS known and unknown download sizes, network retry and cancellation with delayed IPC');

  // Even a stale ready response must not trigger installation on resume.
  await holdNextRead();
  const reads = await calls('read_app_update');
  await page.evaluate(value => { window.setVisible(false); window.finishRead(value); }, ready);
  await page.waitForTimeout(650);
  assert.equal(await calls('read_app_update'), reads);
  assert.equal(await calls('install_app_update'), 0);
  await page.evaluate(() => { window.holdRead = true; window.setVisible(true); });
  await page.waitForFunction(() => !window.holdRead);
  assert.equal(await calls('install_app_update'), 0);
  await page.evaluate(value => { window.updateState = value; window.finishRead(value); }, ready);
  await button('打开安装权限设置').waitFor();
  assert.equal(await calls('install_app_update'), 1);
  await button('打开安装权限设置').click();
  assert.equal(await calls('open_update_install_settings'), 1);
  await page.evaluate(() => { window.allowInstall = true; });
  await button('安装更新').click();
  await button('打开安装权限设置').waitFor({ state: 'detached' });
  assert.equal(await calls('install_app_update'), 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  console.log('PASS background pause, fresh foreground verification and explicit permission retry');

  await setProgress({ ...ready, state: 'error', error: '安装包已丢失或不完整，请重新下载' });
  await page.getByText('安装包已丢失或不完整，请重新下载').waitFor();
  assert.equal(await button('安装更新').count(), 0);
  await button('重新下载').click();
  await page.getByText('正在下载更新').waitFor();
  await holdNextRead();
  await button('关闭更新').click();
  await page.evaluate(value => { window.updateState = value; window.finishRead(value); }, ready);
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.evaluate(() => window.mountDialog());
  await button('安装更新').waitFor();
  await page.waitForTimeout(600);
  assert.equal(await calls('cancel_app_update'), 1, 'closing the dialog must not cancel a download');
  assert.equal(await calls('install_app_update'), 2, 'neither closing nor reopening should start installation');

  await page.evaluate(() => {
    window.updateState = { state: 'idle', downloaded: 0, total: 0 };
    window.mountDialog([{ name: 'Kezhi-99.0.0.exe', size: 400 }]);
  });
  await page.getByText('此版本暂无适用的 Android 安装包，请稍后重新检查。').waitFor();
  assert.equal(await button(/^(一键更新|重新下载|安装更新)$/).count(), 0);
  await page.close();
  console.log('PASS missing cache, dismissal during IPC, reopening and releases without an APK');
}

async function oneTap(browser) {
  const page = await fixture(browser,true);
  const calls = cmd => page.evaluate(k=>window.calls.filter(x=>x===k).length,cmd);
  const notice = () => page.evaluate(()=>window.mountDialog(undefined,'notice'));
  await notice();
  await page.getByRole('button',{name:'稍后提醒'}).click();
  assert.equal(await page.locator('.release-available-banner').count(),0);
  await notice();
  await page.getByText('查看更新内容').click();
  await page.getByRole('button',{name:'一键更新'}).waitFor();
  assert.equal(await calls('start_app_update'),0);
  await notice();
  const banner=page.locator('.release-available-banner');
  await banner.waitFor();
  assert(await banner.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await banner.getByText('一键更新').click();
  await page.getByText('正在下载更新').waitFor();
  await page.evaluate(value=>{window.allowInstall=true; window.updateState=value;},ready);
  await page.waitForFunction(()=>window.calls.includes('install_app_update'));
  assert.equal(await calls('start_app_update'),1);
  assert.equal(await calls('install_app_update'),1);
  assert.equal(await calls('plugin:opener|open_url'),0);
  await page.evaluate(()=>{window.updateState={state:'idle',downloaded:0,total:0}; window.mountDialog(undefined,'check');});
  await page.getByRole('button',{name:'一键更新'}).click();
  await page.getByText('正在下载更新').waitFor();
  assert.equal(await calls('start_app_update'),2);
  await page.close();
  console.log('PASS update prompt, dismissal, details, one-tap check/download and single installer launch');
}

async function windowsUpdates(browser) {
  const page = await fixture(browser, false);
  await page.getByRole('button', { name: '前往下载页' }).click();
  assert.equal(await page.evaluate(() => window.openedUrl), 'https://github.com/flame-ray/kezhi/releases');
  assert.deepEqual(await page.evaluate(() => window.calls), ['plugin:opener|open_url']);
  await page.close();
  console.log('PASS Windows uses only the manual release page');
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    await androidUpdates(browser);
    await oneTap(browser);
    await windowsUpdates(browser);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
