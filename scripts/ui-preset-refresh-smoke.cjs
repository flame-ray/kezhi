// Real App with a synthetic native bridge. No school requests or real credentials.
// Covers daily auto-refresh racing with local edits, renderer restart and local midnight.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'C:/Users/RayFl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
const forbidden = ['submit_portal_request', 'probe_portal_clock', 'fetch_portal_resource', 'open_school_login', 'prepare_school_session'];

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const outcome of ['changes', 'unchanged', 'failure']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
        timezoneId: 'Asia/Shanghai', userAgent: 'Mozilla/5.0 Android KezhiSynthetic' });
      await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      await context.addInitScript(() => {
        localStorage.setItem('kezhi.schedule.auto-refresh', 'true');
        localStorage.setItem('kezhi.updates.check.v1', JSON.stringify({ enabled: false }));
        const RealDate = Date;
        const now = () => Number(localStorage.getItem('__presetRefreshNow') || RealDate.UTC(2026, 10, 9, 15, 58));
        window.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [now()])); } static now() { return now(); } };
        window.calls = [];
        window.fixture = { pageUrl: 'https://jw.example.edu.cn/table', title: '课表', headings: [], forms: [], links: [], resources: [],
          tables: [{ headers: [], rows: [['节次', '星期一', '星期二'], ['1-2', '大学英语\n教室 A301\n1-16周', ''], ['3-4', '', '高等数学\n教室 B301\n1-16周']] }] };
        let callback = 0;
        window.__TAURI_INTERNALS__ = { transformCallback: () => ++callback, unregisterCallback: () => {}, invoke: async (command, args) => {
          window.calls.push({ command, args });
          if (command === 'load_schedule_snapshot') return JSON.parse(localStorage.getItem('__presetRefreshDisk') || 'null');
          if (command === 'save_schedule_snapshot') { localStorage.setItem('__presetRefreshDisk', JSON.stringify(args.snapshot)); return; }
          if (command === 'load_local_accounts') return JSON.parse(localStorage.getItem('__presetRefreshAccounts') || '[]');
          if (command === 'login_credential_status') return { saved: true };
          if (command === 'load_group_schedules') return { state: null, revision: 0 };
          if (command === 'configure_member_sync') return { scheduled: false };
          if (command === 'sync_course_widget' || command.startsWith('plugin:app|')) return;
          if (command === 'plugin:notification|is_permission_granted') return true;
          if (command === 'plugin:notification|pending') return [];
          if (command === 'plugin:notification|cancel') return;
          if (command === 'refresh_saved_school_page') {
            localStorage.setItem('__presetRefreshCount', String(Number(localStorage.getItem('__presetRefreshCount') || 0) + 1));
            await new Promise(resolve => { window.finishRefresh = resolve; });
            if (window.refreshError) throw new Error(window.refreshError);
            return window.fixture;
          }
          throw new Error('Unexpected native command ' + command);
        } };
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(15000);
      const disk = () => page.evaluate(() => JSON.parse(localStorage.getItem('__presetRefreshDisk')));
      const requestCount = () => page.evaluate(() => Number(localStorage.getItem('__presetRefreshCount') || 0));
      const finishUnchangedRefresh = () => page.evaluate(() => {
        window.fixture.tables[0].rows[1][1] = '';
        window.fixture.tables[0].rows[2][2] = '高等数学\n教室 B301\n1-16周';
        window.finishRefresh();
      });
      const waitUntilIdle = () => page.waitForFunction(() => document.querySelector('[aria-label="一键更新课表"]')?.getAttribute('aria-busy') === 'false');
      const assertNoAutomaticRetry = async () => {
        await page.getByRole('button', { name: '一键更新课表', exact: true }).waitFor();
        // Startup's daily check is delayed by 1.8s. Also exercise foreground resume.
        await page.waitForTimeout(2300);
        await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
        await page.waitForTimeout(350);
        assert.equal(await page.evaluate(() => window.calls.filter(call => call.command === 'refresh_saved_school_page').length), 0);
        assert.equal(await page.getByRole('button', { name: '一键更新课表', exact: true }).isDisabled(), false);
      };
      const assertEdits = async () => {
        const snapshot = await disk();
        assert.equal(snapshot.activePresetId, 'winter');
        assert.equal(snapshot.presets.find(p => p.id === 'winter').periods[0].start, '08:00');
        assert.equal(snapshot.presets.find(p => p.id === 'summer').periods[0].start, '08:20');
        assert.equal(snapshot.courses.some(c => c.title === '大学英语'), false);
        assert.equal(snapshot.courses.filter(c => c.title === '高等数学').length, 1);
      };
      await page.goto(base);
      await page.getByRole('button', { name: '一键更新课表' }).waitFor();
      await page.evaluate(async () => {
        const { defaultPresets } = await import('/src/data/demo.ts');
        const { parsePortalSchedule } = await import('/src/importing/portalScheduleAdapter.ts');
        const { defaultSelectionAssistant } = await import('/src/selection/selectionAssistant.ts');
        const { defaultAutoGrabConfig } = await import('/src/selection/autoGrab.ts');
        const selectionAssistant = defaultSelectionAssistant('https://jw.example.edu.cn/selection');
        selectionAssistant.monitorEnabled = true;
        selectionAssistant.intervalSeconds = 10;
        selectionAssistant.targets = [{ id: 'old-target', courseCode: 'OLD001', courseName: '旧选课任务', priority: 1, status: 'watching' }];
        selectionAssistant.adapter = { id: 'old-adapter', origin: 'https://jw.example.edu.cn', portalUrl: selectionAssistant.portalUrl,
          pageTitle: '旧选课页面', systemHint: '未知系统', confidence: 1, learnedAt: new Date().toISOString(),
          monitorEndpoint: 'https://jw.example.edu.cn/selection/seats', entryUrl: selectionAssistant.portalUrl, evidence: [], candidates: [] };
        selectionAssistant.schedule = { status: 'scheduled', startsAt: new Date(Date.now() - 1000).toISOString(), preflightMinutes: 1 };
        selectionAssistant.autoGrab = { ...defaultAutoGrabConfig(), enabled: true, startsAt: new Date(Date.now() - 1000).toISOString(),
          template: { endpointUrl: 'https://jw.example.edu.cn/selection/submit', method: 'POST', bodyTemplate: 'course={courseCode}', contentType: 'application/x-www-form-urlencoded' } };
        localStorage.setItem('__presetRefreshAccounts', JSON.stringify([{ id: 'saved-one', schoolId: 'custom-jw-example-edu-cn',
          loginName: 'synthetic-student', label: '合成学校账号', createdAt: '2026-11-09', loginUrl: 'https://jw.example.edu.cn/login?entry=student',
          scheduleUrl: 'https://jw.example.edu.cn/table?term=1#/week' }]));
        localStorage.setItem('__presetRefreshDisk', JSON.stringify({ courses: parsePortalSchedule(window.fixture).courses, presets: defaultPresets,
          activePresetId: 'summer', schoolId: 'custom-jw-example-edu-cn', schoolName: '合成学校', accountId: 'saved-one', academicYear: 2026,
          semester: 1, studentGrade: 1, termStartsOn: '2026-09-14', teachingStartsOn: '2026-09-14', selectionAssistant }));
        localStorage.removeItem('kezhi.schedule.prototype.v2');
      });
      await page.reload();
      await page.waitForFunction(() => typeof window.finishRefresh === 'function');
      assert.equal(await page.getByRole('button', { name: '一键更新课表' }).isDisabled(), true);
      const request = await page.evaluate(() => window.calls.find(call => call.command === 'refresh_saved_school_page').args.request);
      assert.equal(request.accountId, 'saved-one');
      assert.equal(request.loginUrl, 'https://jw.example.edu.cn/login?entry=student');
      assert.equal(request.scheduleUrl, 'https://jw.example.edu.cn/table?term=1#/week');

      assert.equal(await requestCount(), 1);
      await page.getByRole('button', { name: '课表工具', exact: true }).click();
      await page.getByRole('dialog', { name: '课表工具', exact: true }).getByRole('button', { name: '作息与校历', exact: true }).click();
      await page.locator('.preset-tabs button').filter({ hasText: '冬季作息' }).click();
      await page.locator('.period-editor-row').first().getByLabel('开始', { exact: true }).fill('08:00');
      await page.getByRole('button', { name: '完成', exact: true }).click();
      await page.locator('.active-page .course-card').filter({ hasText: '大学英语' }).first().click();
      await page.getByRole('button', { name: '编辑课程', exact: true }).click();
      await page.getByRole('button', { name: '删除课程', exact: true }).click();
      await page.getByRole('button', { name: '再次点击确认删除', exact: true }).click();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('__presetRefreshDisk')).courses.length === 1);
      await assertEdits();
      await page.evaluate(outcome => {
        if (outcome === 'failure') window.refreshError = '合成网络失败';
        if (outcome === 'unchanged') window.fixture.tables[0].rows[1][1] = '';
        if (outcome === 'changes') window.fixture.tables[0].rows[2][2] = '高等数学\n教室 B302\n1-16周';
        window.finishRefresh();
      }, outcome);
      await waitUntilIdle();
      await assertEdits();
      const checked = await disk();
      if (outcome === 'failure') assert.match(checked.studentLife.updates.error, /合成网络失败/);
      else {
        assert(checked.lastSyncAt);
        assert.equal(Boolean(checked.studentLife.updates.pending), outcome === 'changes');
      }
      assert.equal(await page.locator('.import-dialog').count(), 0);
      assert.equal(await page.getByRole('button', { name: '选课', exact: true }).count(), 0);
      assert.equal(await page.evaluate(commands => window.calls.filter(call => commands.includes(call.command)).length, forbidden), 0);
      assert.equal(checked.selectionAssistant.autoGrab.enabled, true, 'historical data is retained without execution');
      await page.reload();
      await assertNoAutomaticRetry();
      assert.equal(await requestCount(), 1, 'success and failure both suppress same-day restart requests');
      await assertEdits();
      assert.equal(await page.locator('.active-page .course-card').filter({ hasText: '大学英语' }).count(), 0);
      await page.getByRole('button', { name: '课表工具', exact: true }).click();
      await page.getByRole('dialog', { name: '课表工具', exact: true }).getByRole('button', { name: '作息与校历', exact: true }).click();
      assert.equal(await page.locator('.preset-tabs button[aria-pressed="true"]').textContent(), '冬季作息');
      assert.equal(await page.locator('.period-editor-row').first().getByLabel('开始', { exact: true }).inputValue(), '08:00');
      await page.getByRole('button', { name: '完成', exact: true }).click();
      // Manual requests remain usable even after today's automatic success or failure.
      await page.getByRole('button', { name: '一键更新课表', exact: true }).click();
      await page.waitForFunction(() => typeof window.finishRefresh === 'function');
      assert.equal(await requestCount(), 2);
      await finishUnchangedRefresh();
      await waitUntilIdle();
      await assertEdits();
      // 23:58 -> 00:02 China time: only four minutes, and still the same UTC date.
      await page.evaluate(() => localStorage.setItem('__presetRefreshNow', String(Date.UTC(2026, 10, 9, 16, 2))));
      await page.reload();
      await page.waitForFunction(() => typeof window.finishRefresh === 'function');
      assert.equal(await requestCount(), 3, 'next local calendar date permits one automatic check');
      await finishUnchangedRefresh();
      await waitUntilIdle();
      await assertEdits();
      await page.reload();
      await assertNoAutomaticRetry();
      assert.equal(await requestCount(), 3, 'second startup on the new day does not refresh again');
      await assertEdits();
      assert.equal(await page.evaluate(commands => window.calls.filter(call => commands.includes(call.command)).length, forbidden), 0);
      assert.deepEqual(errors, []);
      console.log(`PASS daily auto-refresh ${outcome}: same-day restart/resume suppressed, manual allowed, local midnight allowed once; winter, edited period and deletion persist; old selection inactive`);
      await context.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
