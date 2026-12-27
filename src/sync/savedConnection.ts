import type { LocalAccountProfile } from '../domain/account';
import { normalizeWeeks } from '../domain/courseWeeks';
import type { CourseMeeting, ScheduleSnapshot } from '../domain/schedule';
import { loadLocalAccounts, updateLocalAccount } from '../importing/accountStore';
import { resolveSchoolLoginUrl, schoolCatalog } from '../importing/schoolCatalog';
import { parsePortalSchedule } from '../importing/portalScheduleAdapter';
import type { PortalPageSnapshot } from '../selection/selectionAssistant';

export interface SavedSchoolConnection { account: LocalAccountProfile; loginUrl: string; scheduleUrl?: string }

/** Recover only a previously bound known school; a fresh install never gets a default website. */
export function resolveSavedConnection(snapshot: Pick<ScheduleSnapshot, 'schoolId' | 'accountId'>, accounts: LocalAccountProfile[]): SavedSchoolConnection {
  const account = accounts.find(a => a.id === snapshot.accountId && a.schoolId === snapshot.schoolId);
  if (!account) throw new Error('这张课表还没有绑定本机账号。请在“管理学校连接”中保存一次，之后可直接刷新。');
  const loginUrl = account.loginUrl || schoolCatalog.find(s => s.id === account.schoolId)?.loginUrl;
  const school = loginUrl ? resolveSchoolLoginUrl(loginUrl) : undefined;
  if (!school?.loginUrl || school.id !== account.schoolId) throw new Error('旧账号尚未保存学校网址，请在“管理学校连接”中补充一次；账号和原密码会保留。');
  let scheduleUrl: string | undefined;
  if (account.scheduleUrl) {
    let page: URL;
    try { page = new URL(account.scheduleUrl); }
    catch { throw new Error('已保存的课表页网址无效，请在“管理学校连接”中重新绑定课表页面。'); }
    if (page.origin !== new URL(school.loginUrl).origin || page.username || page.password) throw new Error('已保存的课表页与登录网站不一致，请重新绑定课表页面。');
    scheduleUrl = page.href;
  }
  return { account, loginUrl: school.loginUrl, scheduleUrl };
}

export async function loadSavedConnection(snapshot: Pick<ScheduleSnapshot, 'schoolId' | 'accountId'>): Promise<SavedSchoolConnection> {
  const connection = resolveSavedConnection(snapshot, await loadLocalAccounts());
  if (!connection.account.loginUrl) connection.account = await updateLocalAccount({ ...connection.account, loginUrl: connection.loginUrl });
  return connection;
}

export function connectionKey(connection: SavedSchoolConnection): string {
  return JSON.stringify([connection.account.id, connection.account.schoolId, connection.loginUrl, connection.scheduleUrl ?? '']);
}

/** Missing website weeks may reuse an exact previously confirmed course, never a guessed semester. */
export function readRefreshedPortal(page: PortalPageSnapshot, connection: SavedSchoolConnection, existing: CourseMeeting[]): CourseMeeting[] {
  let url: URL;
  try { url = new URL(page.pageUrl); }
  catch { throw new Error('无法识别学校课表页面网址，请重新打开课表页；原课表未修改。'); }
  if (url.origin !== new URL(connection.loginUrl).origin || url.username || url.password) throw new Error('读取页面与已保存学校不一致，已保留原课表。');
  const result = parsePortalSchedule(page);
  if (result.warnings.length) throw new Error('部分官网课程无法完整识别，请重新打开课表页核对；原课表未修改。');
  const courses = [...result.courses];
  for (const review of result.weekReviews) {
    const target = review.course;
    const matches = existing.filter(course => course.source === 'school' && target.sourceKey && course.sourceKey === target.sourceKey
      && course.courseCode === target.courseCode && course.title === target.title && course.teacher === target.teacher
      && course.location === target.location && course.day === target.day
      && course.startPeriod === target.startPeriod && course.endPeriod === target.endPeriod);
    if (!matches.length) throw new Error('官网有新课程未注明周次，请在学校连接中重新读取并确认一次；没有为你猜测周次。');
    const weekSets = matches.map(course => normalizeWeeks(course.weeks));
    const weeks = weekSets[0];
    if (!weeks.length || matches.some((course, index) => weekSets[index].length !== new Set(course.weeks).size)
      || (review.parity && weeks.some(week => week % 2 !== (review.parity === 'odd' ? 1 : 0)))) {
      throw new Error('本地周次无效或与官网单双周不符，请重新读取并确认；原课表未修改。');
    }
    if (weekSets.some(set => set.join(',') !== weeks.join(','))) throw new Error('官网课程缺少周次，且本地存在不同的历史周次，请重新读取并确认；原课表未修改。');
    courses.push({ ...target, weeks });
  }
  if (!courses.length) throw new Error('本次页面没有读取到有效课程，请检查是否进入了课表页面；原课表未修改。');
  return courses;
}
