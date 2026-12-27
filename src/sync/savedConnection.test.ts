import { describe, expect, it } from 'vitest';
import { connectionKey, readRefreshedPortal, resolveSavedConnection } from './savedConnection';
import { parsePortalSchedule } from '../importing/portalScheduleAdapter';
import type { LocalAccountProfile } from '../domain/account';
import type { PortalPageSnapshot } from '../selection/selectionAssistant';

const account: LocalAccountProfile = { id:'one', schoolId:'custom-jw-example-edu-cn', loginName:'test-student', label:'测试', createdAt:'2026-11-07', loginUrl:'https://jw.example.edu.cn/login?entry=student', scheduleUrl:'https://jw.example.edu.cn/table?term=1#/week' };
const bound = { schoolId: account.schoolId, accountId: account.id };
const connection = resolveSavedConnection(bound, [account]);
const page = (weeks = '1-16周'): PortalPageSnapshot => ({pageUrl:'https://jw.example.edu.cn/table', title:'课表', headings:[],forms:[],links:[],resources:[],tables:[{headers:[],rows:[['节次','星期一','星期二'],['1-2',`大学英语\n教室 A301\n${weeks}`,'']]}]});
describe('saved timetable connection', () => {
  it('restores the chosen full website and route without guessing another account', () => {
    expect(connection.loginUrl).toBe(account.loginUrl);
    expect(connection.scheduleUrl).toBe(account.scheduleUrl);
    expect(() => resolveSavedConnection({...bound,accountId:'other'}, [account])).toThrow('绑定');
    expect(() => resolveSavedConnection({...bound,schoolId:'ndnu'}, [account])).toThrow('绑定');
  });
  it('recovers a known legacy bound school but never assigns it to a fresh/custom account', () => {
    expect(resolveSavedConnection({schoolId:'ndnu',accountId:'one'}, [{...account,schoolId:'ndnu',loginUrl:undefined,scheduleUrl:undefined}]).loginUrl).toContain('jwgl.ndnu.edu.cn');
    expect(() => resolveSavedConnection(bound, [{...account,loginUrl:undefined,scheduleUrl:undefined}])).toThrow('补充一次');
    expect(() => resolveSavedConnection({}, [])).toThrow('绑定');
  });
  it('rejects cross-site or userinfo URLs even if a storage adapter returns them', () => {
    expect(() => resolveSavedConnection(bound,[{...account,loginUrl:'https://other.example.edu.cn/login'}])).toThrow();
    expect(() => resolveSavedConnection(bound,[{...account,scheduleUrl:'https://user:secret@jw.example.edu.cn/table'}])).toThrow();
    expect(() => readRefreshedPortal({...page(),pageUrl:'https://other.example.edu.cn/table'},connection,[])).toThrow('不一致');
    expect(() => resolveSavedConnection(bound,[{...account,scheduleUrl:'not a url'}])).toThrow('网址无效');
    expect(() => readRefreshedPortal({...page(),pageUrl:'not a url'},connection,[])).toThrow('无法识别');
  });
  it('connection changes invalidate pending results including route query/hash edits', () => {
    expect(connectionKey(connection)).not.toBe(connectionKey({...connection,scheduleUrl:'https://jw.example.edu.cn/table?term=2#/week'}));
  });
  it('reads fresh explicit weeks and never treats an empty/partial read as deletion', () => {
    expect(readRefreshedPortal(page(),connection,[])[0].weeks).toHaveLength(16);
    expect(() => readRefreshedPortal({...page(),tables:[]},connection,[])).toThrow('没有读取');
    expect(() => readRefreshedPortal({...page(),warnings:['部分框架读取失败']},connection,[])).toThrow('无法完整识别');
  });
  it('reuses only exact previously confirmed missing-week records', () => {
    const raw = page('');
    const review = parsePortalSchedule(raw).weekReviews[0];
    expect(review).toBeDefined();
    const known = {...review.course,weeks:[2,4,6]};
    expect(readRefreshedPortal(raw,connection,[known])[0].weeks).toEqual([2,4,6]);
    expect(() => readRefreshedPortal(raw,connection,[])).toThrow('未注明周次');
    expect(() => readRefreshedPortal(raw,connection,[{...known,source:'local'}])).toThrow('未注明周次');
    expect(() => readRefreshedPortal(raw,connection,[known,{...known,id:'duplicate',weeks:[1,3,5]}])).toThrow('不同的历史周次');
    expect(readRefreshedPortal(raw,connection,[known,{...known,id:'duplicate',weeks:[6,4,2]}])[0].weeks).toEqual([2,4,6]);
  });
  it('rejects stale source keys, out-of-range weeks and conflicts with explicit parity', () => {
    const raw = page('单周');
    const known = {...parsePortalSchedule(raw).weekReviews[0].course,weeks:[5,3,1,1]};
    expect(readRefreshedPortal(raw,connection,[known])[0].weeks).toEqual([1,3,5]);
    for (const invalid of [{courseCode:'OTHER'}, {day:2 as const}, {weeks:[1,2]}, {weeks:[1,31]}]) {
      expect(() => readRefreshedPortal(raw,connection,[{...known,...invalid}])).toThrow('周次');
    }
  });
  it('does not reuse weeks from a different course code in the same time and room', () => {
    const old = parsePortalSchedule(page('课程编号：EN101')).weekReviews[0];
    expect(old.course.courseCode).toBe('EN101');
    expect(() => readRefreshedPortal(page('课程编号：EN102'),connection,[{...old.course,weeks:[1,2]}])).toThrow('周次');
  });
  it('rejects a partial timetable even when some of the periods are valid', () => {
    const raw = page();
    const table = raw.tables![0];
    table.rows.push(['3,5','数学\n1-8周','']);
    expect(() => readRefreshedPortal(raw,connection,[])).toThrow('无法完整识别');
    table.rows.pop();
    table.spans = [{row:1,column:1,rowSpan:2,colSpan:1}];
    expect(() => readRefreshedPortal(raw,connection,[])).toThrow('无法完整识别');
  });
});
