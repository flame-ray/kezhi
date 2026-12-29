import { stableHash } from '../importing/schoolSchedule';
import type { PortalPageSnapshot } from '../selection/selectionAssistant';
import { examError, parseExams, type ExamRecord } from './exams';

type ExamPage = Pick<PortalPageSnapshot, 'pageUrl' | 'tables'> & { state: 'ready' | 'empty' };
export interface SchoolTerm { schoolId: string; accountId: string; academicYear: number; semester: 1 | 2 }
const clean = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim();
const key = (value: string) => clean(value).replace(/[\s：:*]/g, '');
const fingerprint = (parts: unknown[]) => stableHash(JSON.stringify(parts)).toString(36);

export function examScope(term: SchoolTerm) {
  return fingerprint([term.schoolId, term.accountId, term.academicYear, term.semester]);
}

export function schoolExamUrl(input: string, loginUrl: string): string {
  if (!input.trim()) return '';
  let url: URL;
  try { url = new URL(input.trim()); }
  catch { throw new Error('请输入完整的 HTTPS 考试页网址'); }
  if (url.protocol !== 'https:' || url.origin !== new URL(loginUrl).origin || url.username || url.password || url.href.length > 1900)
    throw new Error('考试页必须与已保存的学校登录网址同源');
  let decoded: string;
  try { decoded = decodeURIComponent(url.href); }
  catch { throw new Error('网址编码无效，请复制完整的考试页网址'); }
  if (/(?:[?&#;]|^)(?:access_token|token|password|code|session(?:id)?|ticket|authorization|jsessionid|sid|id_token|refresh_token|auth|pwd|passwd)=/i.test(decoded))
    throw new Error('请去掉临时登录凭据，再保存考试页网址');
  return url.href;
}

function matchesTerm(year: string, semester: string, term: SchoolTerm) {
  for (const label of [year, semester]) {
    const range = key(label).match(/(20\d{2})(?:[-~至/](20\d{2}))?/);
    if (range && (Number(range[1]) !== term.academicYear ||
        (range[2] && Number(range[2]) !== term.academicYear + 1))) return false;
  }
  if (!semester) return true;
  const value = key(semester).replace(/^20\d{2}(?:[-~至/]20\d{2})?(?:学年)?[-/年]?/, '').replace(/^\((.+)\)$/, '$1');
  if (!value) return true;
  if (/^(?:第)?(?:一|1|秋季?)(?:学期)?$|^3$/.test(value)) return term.semester === 1;
  if (/^(?:第)?(?:二|2|春季?)(?:学期)?$|^12$/.test(value)) return term.semester === 2;
  return false;
}

function schoolRevision(exam: ExamRecord) {
  return fingerprint([exam.title, exam.date, exam.startTime, exam.endTime, exam.location, exam.seat]);
}

export function parseSchoolExams(page: ExamPage, term: SchoolTerm, loginUrl: string) {
  if (!page || !page.pageUrl || !schoolExamUrl(page.pageUrl, loginUrl)) throw new Error('学校未返回有效的考试页面');
  const exams: ExamRecord[] = [];
  let skipped = 0;
  if (page.state === 'empty') return { exams, skipped };
  if (page.state !== 'ready' || !Array.isArray(page.tables)) throw new Error('未找到考试安排，原记录已保留');
  const prefix = 'school-exam-' + examScope(term) + '-';
  const reasons = new Set<string>();
  function skip(reason: string) {
    reasons.add(reason);
    skipped++;
  }
  for (const table of page.tables) {
    const headers = table.headers.map(key);
    for (const row of table.rows) {
      const field = (regex: RegExp) => clean(row[headers.findIndex(h=>regex.test(h))] ?? '');
      const combined = field(/^学年学期$/);
      if (!matchesTerm(field(/^学年$/) || combined, field(/^学期$/) || combined, term)) {
        skip('考试学年或学期与当前课表不匹配'); continue;
      }
      const title = field(/^(课程名称|课程名|科目名称|考试课程|考试科目|科目)$/);
      if (!title) { skip('未识别到考试科目'); continue; }
      const time = [field(/^(考试日期|日期)$/),field(/^(考试时间|考试时段|考试起止时间)$/),
        field(/^(开考时间|考试开始时间|开始时间)$/),field(/^(考试结束时间|结束时间)$/)].join(' ');
      const dates = [...time.matchAll(/(20\d\d)\s*[-./年]\s*(\d{1,2})\s*[-./月]\s*(\d{1,2})日?/g)]
        .map(m=>m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'));
      const times = [...time.matchAll(/(?:^|[^\d])(\d{1,2})\s*:\s*(\d{2})(?::\d{2})?(?!\d)/g)]
        .map(m=>m[1].padStart(2,'0')+':'+m[2]);
      // Never manufacture a date or duration for entries still marked pending.
      if (!dates.length) { skip('未识别到完整的考试日期'); continue; }
      if (new Set(dates).size !== 1) { skip('同一条考试记录包含多个日期'); continue; }
      if (dates[0] < term.academicYear+'-08-01' || dates[0] >= (term.academicYear+1)+'-09-01') {
        skip('考试日期不在当前学年内'); continue;
      }
      if (times.length !== 2) { skip(times.length < 2 ? '考试起止时间不完整' : '考试起止时间不明确'); continue; }
      const code = field(/^(课程代码|课程编号|课程号)$/);
      const type = field(/^(考试性质|考试类型|考试类别|考试场次)$/);
      const room = field(/^(考场|考场名称|考试地点|考试教室|教室名称|地点)$/);
      const campus = field(/^(校区|校区名称)$/);
      const seat = field(/^(座位|座号|座位号)$/).replace(/号(?:座位)?$/,'');
      const record: ExamRecord = {
        id:prefix+fingerprint([code,key(title),type]), title, date:dates[0], startTime:times[0], endTime:times[1],
        location: campus && !room.includes(campus) ? [campus,room].filter(Boolean).join(' · ') : room,
        seat, note:'', reminderMinutes:[1440,30],
      };
      const invalid = examError(record);
      if (invalid) { skip(invalid); continue; }
      record.schoolRevision = schoolRevision(record);
      const duplicate = exams.find(e => e.id===record.id && e.date===record.date && e.startTime===record.startTime);
      if (!duplicate) exams.push(record);
      else if (duplicate.schoolRevision !== record.schoolRevision) skipped++;
    }
  }
  if (!exams.length) {
    const reason = [...reasons].join('；') || '未找到可读取的个人考试记录';
    throw new Error(reason + '。已保留现有记录');
  }
  // Distinguish multiple sittings of the same course instead of overwriting them.
  const ids = exams.map(e=>e.id);
  for (const e of exams) if (ids.indexOf(e.id)!==ids.lastIndexOf(e.id)) {
    e.id += '-' + fingerprint([e.date,e.startTime,e.endTime]);
  }
  return { exams:parseExams(exams), skipped };
}

export function reconcileSchoolExams(existing: ExamRecord[], incoming: ExamRecord[]) {
  const exams = [...existing];
  let added=0, updated=0, protectedCount=0;
  for (const item of incoming) {
    const index=exams.findIndex(e=>e.id===item.id);
    const sameTime=exams.some(e=>e.id!==item.id && key(e.title)===key(item.title) &&
      e.date===item.date && e.startTime===item.startTime);
    if (sameTime) { protectedCount++; continue; }
    if (index<0) { exams.push(item); added++; continue; }
    const old=exams[index];
    if (old.schoolRevision===item.schoolRevision) continue;
    if (!old.schoolRevision || schoolRevision(old)!==old.schoolRevision) { protectedCount++; continue; }
    const next={...old, ...item, location:item.location || old.location, seat:item.seat || old.seat,
      note:old.note, reminderMinutes:old.reminderMinutes, studyTasks:old.studyTasks};
    next.schoolRevision=schoolRevision(next);
    if (next.schoolRevision!==old.schoolRevision) { exams[index]=next; updated++; }
  }
  return {exams:parseExams(exams), added, updated, protectedCount};
}
