import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { examScope, type SchoolTerm } from './schoolExams';
import { importExamPreference, readExamSettings, recordExamCheck, saveExamUrl, setExamPreference } from './examSyncSettings';

const term: SchoolTerm = { schoolId: 'demo', accountId: 'first', academicYear: 2026, semester: 1 };
const scope = examScope(term);

describe('考试同步偏好与记录', () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('新导入默认开启，保留原来单独关闭的设置', () => {
    expect(importExamPreference(term)).toBe(true);
    localStorage.setItem('kezhi.exam.sync.' + scope + '.auto', 'false');
    expect(importExamPreference(term)).toBe(false);
    setExamPreference(scope, true);
    expect(readExamSettings(scope, false).enabled).toBe(true);
  });

  it('切换学期或账号时不带入其他考试页、检查记录和开关', () => {
    setExamPreference(scope, false);
    saveExamUrl(scope, 'https://school.example/my-exams');
    const lastCheck = recordExamCheck(scope, '新增 2 场');
    expect(readExamSettings(scope)).toEqual({ enabled: false, url: 'https://school.example/my-exams', lastCheck });
    expect(lastCheck).toContain('新增 2 场');
    for (const other of [{...term, accountId:'second'}, {...term, semester:2 as const}, {...term, academicYear:2027}]) {
      expect(readExamSettings(examScope(other))).toEqual({ enabled:true, url:'', lastCheck:'' });
    }
  });

  it('存储无法读取时暂停自动访问，检查记录写入失败不丢弃同步结果', () => {
    vi.stubGlobal('localStorage', {getItem() {throw Error();}, setItem() {throw Error();}});
    expect(importExamPreference(term)).toBe(false);
    expect(recordExamCheck(scope, '已核对 1 场考试')).toContain('已核对 1 场考试');
  });
});
