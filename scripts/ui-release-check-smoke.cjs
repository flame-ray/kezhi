// Isolated hook harness: synthetic release metadata, no external network or installers.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'C:/Users/RayFl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1425';
(async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const open = async platform => {
      const context = await browser.newContext({userAgent:platform === 'android' ? 'Mozilla/5.0 Android Kezhi-test' : 'Mozilla/5.0 Windows Kezhi-test'});
      await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
      await context.addInitScript(platform => {
        const RealDate = Date;
        window.checkNowTime = Date.UTC(2026,10,4,12);
        window.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [window.checkNowTime])); } static now() { return window.checkNowTime; } };
        window.checkCalls = 0; window.fakeVisible = true;
        window.Notification = class {
          static get permission(){return window.permission||'denied';}
          static async requestPermission(){return this.permission;}
        };
        Object.defineProperty(document,'visibilityState',{get:() => window.fakeVisible ? 'visible' : 'hidden',configurable:true});
        window.fakeRelease = {draft:false,prerelease:false,tag_name:'v19.0.0',html_url:'https://github.com/flame-ray/kezhi/releases/tag/v19.0.0',published_at:'2026-11-04T00:00:00Z',body:'synthetic notes',assets:[{name:'Kezhi-19.0.0-arm64.apk',size:23000000}]};
        if(platform !== 'web') window.__TAURI_INTERNALS__ = {invoke:async (command,args) => {
          if(command==='plugin:notification|is_permission_granted')return true;
          if(command==='update_reminders'){
            if(platform!=='android')throw Error('non-Android notification request');
            if(args.action==='enable')window.optedIn=true;
            if(args.action==='disable')window.optedIn=false;
            const opened=!!window.pendingAlert;
            window.pendingAlert=false;
            return {enabled:!!window.optedIn,permitted:true,opened,latest:opened?window.fakeRelease:undefined};
          }
          if(command !== 'check_app_update') throw new Error('Unexpected command '+command);
          window.checkCalls++;
          if(window.checkDeferred) return new Promise(resolve=>window.resolveCheck=resolve);
          if(window.checkFails) throw new Error('合成网络失败');
          return window.fakeRelease;
        }};
      },platform);
      const page = await context.newPage();
      const mount = async () => {
        await page.goto(base+'/scripts/ui-fixtures.html');
        await page.evaluate(async()=>{
          const {createElement: h, useEffect}=(await import('/node_modules/.vite/deps/react.js')).default;
          const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
          const {useReleaseCheck}=await import('/src/updates/useReleaseCheck.ts');
          function Harness(){ const state=useReleaseCheck(()=>{window.detailsOpened=(window.detailsOpened||0)+1;}); useEffect(()=>{window.releaseCheck=state;}); return h('div',null,'release check harness'); }
          const container=document.createElement('div');document.body.append(container);createRoot(container).render(h(Harness));
        });
        await page.waitForFunction(()=>!!window.releaseCheck);
      };
      await mount();
      return {page,context,mount};
    };
    const {page,context,mount}=await open('android');
    await page.waitForFunction(()=>window.checkCalls===1 && !window.releaseCheck.checking && window.releaseCheck.newRelease);
    assert.equal(await page.evaluate(()=>window.releaseCheck.newRelease.version),'19.0.0');
    const foreground=async()=>{await page.evaluate(()=>{window.fakeVisible=false;document.dispatchEvent(new Event('visibilitychange'));window.fakeVisible=true;document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(100);};
    await foreground();assert.equal(await page.evaluate(()=>window.checkCalls),1);
    await page.evaluate(()=>{window.checkNowTime+=3600000;window.checkFails=true;});await foreground();
    assert.equal(await page.evaluate(()=>window.checkCalls),2);assert.match(await page.evaluate(()=>window.releaseCheck.error),/合成网络失败/);
    await foreground();assert.equal(await page.evaluate(()=>window.checkCalls),2);
    await page.evaluate(()=>{window.checkNowTime+=900000;window.checkFails=false;});await foreground();
    assert.equal(await page.evaluate(()=>window.checkCalls),3);assert.equal(await page.evaluate(()=>window.releaseCheck.error),undefined);
    await page.evaluate(()=>window.releaseCheck.reminders.toggle(true));
    await page.waitForFunction(()=>window.releaseCheck.reminders.error?.includes('允许课织'));
    assert.equal(await page.evaluate(()=>window.releaseCheck.reminders.enabled),false);
    await page.evaluate(()=>{window.permission='granted';window.releaseCheck.reminders.toggle(true);});
    await page.waitForFunction(()=>window.releaseCheck.reminders.enabled,null,{timeout:3000});
    await page.evaluate(()=>{
      window.pendingAlert=true;
      window.fakeRelease={...window.fakeRelease,tag_name:'v20.0.1',html_url:'https://github.com/flame-ray/kezhi/releases/tag/v20.0.1'};
      window.dispatchEvent(new Event('kezhi-update-open'));
    });
    await page.waitForFunction(()=>window.detailsOpened===1 && window.releaseCheck.newRelease?.version==='20.0.1');
    assert.equal(await page.evaluate(()=>window.checkCalls),3);
    await page.evaluate(()=>window.releaseCheck.reminders.toggle(false));
    await page.waitForFunction(()=>!window.releaseCheck.reminders.enabled);
    console.log('PASS same-day recheck, cooldown, notification opt-in and tap opens cached update without download');
    await page.evaluate(()=>window.releaseCheck.setEnabled(false));await page.waitForTimeout(50);await mount();await page.waitForTimeout(2800);
    assert.equal(await page.evaluate(()=>window.checkCalls),0);assert.equal(await page.evaluate(()=>window.releaseCheck.enabled),false);
    await page.evaluate(()=>window.releaseCheck.checkNow());assert.equal(await page.evaluate(()=>window.checkCalls),1);
    await page.evaluate(()=>{window.releaseCheck.setEnabled(true);window.checkNowTime+=86400000;window.checkDeferred=true;});await page.waitForTimeout(50);await foreground();
    await page.waitForFunction(()=>typeof window.resolveCheck==='function');
    await page.evaluate(()=>{window.releaseCheck.setEnabled(false);window.resolveCheck({...window.fakeRelease,tag_name:'v99.0.0',html_url:'https://github.com/flame-ray/kezhi/releases/tag/v99.0.0'});});await page.waitForTimeout(100);
    assert.equal(await page.evaluate(()=>window.releaseCheck.newRelease.version),'19.0.0');
    console.log('PASS opt-out survives restart, manual check bypasses opt-out/cooldown, obsolete results ignored');
    await context.close();
    for(const platform of ['windows','web']) {
      const target=await open(platform);await target.page.waitForTimeout(2800);
      assert.equal(await target.page.evaluate(()=>window.checkCalls),0);assert.equal(await target.page.evaluate(()=>window.releaseCheck.available),false);
      if(platform==='windows') {await target.page.evaluate(()=>window.releaseCheck.checkNow());assert.equal(await target.page.evaluate(()=>window.checkCalls),1);}
      await target.context.close();
    }
    console.log('PASS Windows/Web never automatically check; Windows manual check remains available');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
