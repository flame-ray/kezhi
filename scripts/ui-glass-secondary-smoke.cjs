// Local-only visual regression for secondary pages. Never submits school requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.KEZHI_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.KEZHI_UI_URL || 'http://127.0.0.1:1421';
const out = path.resolve('tmp/ui-glass-secondary');
fs.mkdirSync(out, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai' });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-10-19T02:00:00Z'));
    await page.goto(base);
    await page.evaluate(async () => {
      const { defaultPresets } = await import('/src/data/demo.ts');
      localStorage.setItem('kezhi.schedule.prototype.v2', JSON.stringify({
        courses: [], presets: defaultPresets, activePresetId: 'summer',
        termStartsOn: '2026-09-14', teachingStartsOn: '2026-09-17',
        grades: [
          { id: 'ui-grade-1', courseCode: 'MATH101', courseName: '高等数学（一）', academicYear: 2026, semester: 1, score: '94', credits: 4, source: 'manual', updatedAt: '2026-10-19T02:00:00Z' },
          { id: 'ui-grade-2', courseCode: 'CHEM102', courseName: '无机化学实验与基础实践', academicYear: 2026, semester: 1, score: '59', credits: 2, source: 'manual', updatedAt: '2026-10-19T02:00:00Z' },
          { id: 'ui-grade-3', courseCode: 'ENG101', courseName: '大学英语（一）', academicYear: 2026, semester: 1, score: '待公布', credits: 3, source: 'manual', updatedAt: '2026-10-19T02:00:00Z' },
        ],
        exams: [{ id: 'ui-exam-1', title: '高等数学期中考试', date: '2026-10-22', startTime: '09:00', endTime: '11:00', location: '教学楼 A-301', seat: '18', note: '请携带学生证与考试用品', reminderMinutes: [30], studyTasks: [{ id: 'ui-task-1', title: '复习函数与极限', done: false }] }],
      }));
    });
    await page.reload();
    const nav = page.getByRole('navigation', { name: '主导航' });
    const settle = () => page.waitForTimeout(360);
    const verify = async (selector, name) => {
      const dimensions = await page.locator(selector).evaluate(el => ({ width: el.clientWidth, scrollWidth: el.scrollWidth, documentWidth: document.documentElement.scrollWidth, viewport: innerWidth }));
      assert(dimensions.scrollWidth <= dimensions.width + 1, `${name}: horizontal content overflow ${JSON.stringify(dimensions)}`);
      assert(dimensions.documentWidth <= dimensions.viewport + 1, `${name}: document overflow`);
    };

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
        const suffix = `${width}-${theme}`;
        await nav.getByRole('button', { name: '成绩', exact: true }).click();
        await settle();
        await page.locator('.grade-row').first().waitFor();
        await verify('.grades-page', `grades-${suffix}`);
        assert.equal(await page.locator('.grade-row').count(), 3);
        const score = await page.locator('.grade-summary-grid article strong').first().evaluate(el => getComputedStyle(el).color);
        assert.notEqual(score, 'rgba(0, 0, 0, 0)');
        await page.screenshot({ path: path.join(out, `grades-${suffix}.png`) });
        await nav.getByRole('button', { name: '选课', exact: true }).click();
        await settle();
        await verify('.selection-page', `selection-${suffix}`);
        await page.getByPlaceholder('课程编号', { exact: true }).fill('VERY-LONG-COURSE-CODE-123456789');
        await page.getByPlaceholder('课程名称', { exact: true }).fill('高等数学与现代科学计算基础');
        await page.getByRole('button', { name: '添加候选课程', exact: true }).click();
        await verify('.selection-page', `selection-target-${suffix}`);
        await page.locator('.selection-page').evaluate(el => el.scrollTop = 0);
        await settle();
        await page.screenshot({ path: path.join(out, `selection-${suffix}.png`) });
        await page.locator('.selection-autograb-card').scrollIntoViewIfNeeded();
        await verify('.selection-autograb-card', `autograb-${suffix}`);
        await page.screenshot({ path: path.join(out, `selection-config-${suffix}.png`) });
        assert(await page.getByRole('button', { name: '部署自动抢课', exact: true }).count(), 'automatic selection action must remain present');

        await nav.getByRole('button', { name: '今天', exact: true }).click();
        await settle();
        await page.getByRole('button', { name: '考试中心', exact: true }).click();
        await settle();
        await verify('.exams-page', `exams-${suffix}`);
        await page.locator('.exam-card').first().waitFor();
        await page.screenshot({ path: path.join(out, `exams-${suffix}.png`) });

        await nav.getByRole('button', { name: '课表', exact: true }).click();
        await settle();
        await page.getByRole('button', { name: '多人', exact: true }).click();
        await settle();
        if (await page.getByText('请先创建小组', { exact: true }).count()) {
          await page.getByLabel('新小组名称', { exact: true }).fill('视觉测试小组');
          await page.getByRole('button', { name: '创建小组', exact: true }).click();
        }
        await page.getByRole('button', { name: '成员管理', exact: true }).click();
        await settle();
        assert.equal(await page.locator('.groups-tabs .active').textContent(), '成员管理');
        await verify('.groups-body', `groups-${suffix}`);
        await page.screenshot({ path: path.join(out, `groups-${suffix}.png`) });
        const tabs = await page.locator('.groups-tabs').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, surface: getComputedStyle(document.documentElement).getPropertyValue('--surface-soft').trim() }));
        assert.notEqual(tabs.background, 'rgba(83, 109, 206, 0.08)', 'late groups stylesheet must not override shared surface');
        await page.getByRole('button', { name: '关闭多人课表', exact: true }).click();
        await settle();
        console.log(`PASS ${suffix}: grades, selection, exams, groups fit without horizontal overflow`);
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS secondary visual smoke; automatic selection actions preserved and no page errors');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
