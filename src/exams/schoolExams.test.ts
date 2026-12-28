import { describe, expect, it } from 'vitest';
import { parseExams } from './exams';
import { parseSchoolExams, reconcileSchoolExams, schoolExamUrl, type SchoolTerm } from './schoolExams';

const term: SchoolTerm = { schoolId:'demo', accountId:'local', academicYear:2026, semester:1 };
const login = 'https://school.example/login';
const pageUrl = 'https://school.example/exams';
const headers = ['课程名称', '考试时间', '考场名称', '座位号', '学年学期'];
const row = ['大学英语（一）', '2027年1月5日（周二）８：２０～10:20', 'B301', '09号', '2026-2027学年第1学期'];
function read(rows = [row], labels = headers, scope = term) {
  return parseSchoolExams({state:'ready',pageUrl,tables:[{headers:labels,rows}]},scope,login);
}

describe('教务考试', () => {
  it('只允许保存同源且不携带登录信息的考试页', () => {
    expect(schoolExamUrl(' ',login)).toBe('');
    expect(schoolExamUrl(pageUrl+'?gnmkdm=123',login)).toBe(pageUrl+'?gnmkdm=123');
    for (const input of ['http://school.example/', 'https://school.example.evil/', 'https://a@school.example/', pageUrl+'?%74oken=x',pageUrl+';jsessionid=x',pageUrl+'#login?ticket=x',pageUrl+'?abc=%FF']) {
      expect(()=>schoolExamUrl(input,login)).toThrow();
    }
    expect(()=>parseSchoolExams({pageUrl:'https://foreign.example/',state:'empty'},term,login)).toThrow();
  });
  it('解析跨年的全角日期时间，忽略重复行和其他学期', () => {
    const result=read([row,row,[...row.slice(0,4),'2026-2027-2'],[...row.slice(0,4),'2025-2026-1']]);
    expect(result.exams).toHaveLength(1);
    expect(result.skipped).toBe(2);
    expect(result.exams[0]).toMatchObject({date:'2027-01-05',startTime:'08:20',endTime:'10:20',seat:'09',location:'B301'});
    expect(read([row],headers,{...term,accountId:'friend'}).exams[0].id).not.toBe(result.exams[0].id);
  });
  it('支持分列的校区、地点、起止时间和第二学期代码', () => {
    const result=read([['大学数学','2027/6/1','8:00:00','09:45:00','南校区','C202','12']],
      ['科目','日期','开考时间','结束时间','校区','地点','学期'],{...term,semester:2});
    expect(result.exams[0]).toMatchObject({date:'2027-06-01',startTime:'08:00',endTime:'09:45',location:'南校区 · C202'});
  });
  it('多个场次可独立更新，重复同步不新建', () => {
    const second=[row[0],'2027-1-8 12:00-14:05',...row.slice(2)];
    const old=read([row,second]).exams;
    const changed=read([[...second.slice(0,2),'D205','20'],row]).exams;
    const merged=reconcileSchoolExams(old,changed);
    expect(merged).toMatchObject({added:0,updated:1});
    expect(merged.exams[1].seat).toBe('20');
    expect(reconcileSchoolExams(merged.exams,changed)).toMatchObject({added:0,updated:0});
  });
  it('时间不完整、跨日、日期无效或学年不符时不补造信息', () => {
    const invalid=['待定','2027-2-30 8:00-09:20','2027-1-5 08:00','2027-1-5 21:30-2027-1-6 23:00','2025-1-1 08:00-10:00','2026-10-1 9:00-08:00'];
    expect(()=>read(invalid.map(time=>['课程',time]))).toThrow(/完整/);
    const old=read().exams;
    const empty=parseSchoolExams({pageUrl,state:'empty'},term,login);
    expect(reconcileSchoolExams(old,empty.exams).exams).toEqual(old);
  });
  it('保留复习任务和提醒，只更新没有本地改动的校方数据', () => {
    const original = read().exams[0];
    const extras = {note:'提前出门',reminderMinutes:[60],studyTasks:[{id:'1',title:'复习',done:true}]};
    const saved = parseExams(JSON.parse(JSON.stringify([{...original,...extras}])));
    const changed = read([[row[0],'2027-1-7 8:30-10:30','D205','19']]).exams;
    const result = reconcileSchoolExams(saved,changed);
    expect(result).toMatchObject({added:0,updated:1,protectedCount:0});
    expect(result.exams[0]).toMatchObject({...extras,date:'2027-01-07',seat:'19',location:'D205'});
    const edited=[{...original,location:'本地修改'}];
    expect(reconcileSchoolExams(edited,changed)).toMatchObject({updated:0,protectedCount:1,exams:edited});
    const manual=[{...original,id:'manual',schoolRevision:undefined}];
    expect(reconcileSchoolExams(manual,[original])).toMatchObject({added:0,protectedCount:1});
  });
});
