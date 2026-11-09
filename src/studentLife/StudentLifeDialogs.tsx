import { useEffect, useMemo, useState } from 'react';
import type { CourseMeeting, TimetablePreset } from '../domain/schedule';
import type { ResolvedAcademicCalendar } from '../domain/academicCalendar';
import { DialogSurface } from '../ui/DialogSurface';
import { Icon } from '../ui/Icon';
import { assignmentDue, assignmentState, nextDeparture, parseAssignments, type Assignment, type SyncUpdates } from './studentLife';
import { resolveCampusPlace } from '../campus/campusMap';

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const update = () => { if (!document.hidden) setNow(new Date()); }; const id = window.setInterval(update, 30000); document.addEventListener('visibilitychange', update); return () => { clearInterval(id); document.removeEventListener('visibilitychange', update); }; }, []);
  return now;
}
function Heading({ id, title, caption, close }: { id: string; title: string; caption: string; close: () => void }) {
  return <header className="dialog-header"><div><span className="eyebrow">你的学习安排</span><h2 id={id}>{title}</h2><p>{caption}</p></div><button className="icon-button" aria-label={`关闭${title}`} onClick={close}><Icon name="close" /></button></header>;
}
export function DepartureDialog({ courses, preset, calendar, tasks, schoolId, onLocation, onAssignments, onClose }: {
  courses: CourseMeeting[]; preset: TimetablePreset; calendar: ResolvedAcademicCalendar; tasks: Assignment[]; schoolId?: string;
  onLocation: (c: CourseMeeting) => void; onAssignments: () => void; onClose: () => void;
}) {
  const now = useNow();
  const departures = useMemo(() => nextDeparture(courses, preset, calendar, now), [courses, preset, calendar, now]);
  return <DialogSurface className="student-life-dialog departure-dialog" labelledBy="departure-title" onClose={onClose}>
    <Heading id="departure-title" title="出门上课" caption="按当前真实日期查找，不受正在浏览的周次影响" close={onClose} />
    <div className="student-life-body">
      {departures.length > 1 && <p className="life-warning" role="status">有多门同时进行或同一时间开始的课程，请确认实际要去的课堂。</p>}
      {!departures.length && <div className="life-empty"><Icon name="today" /><h3>暂时没有可出发的课程</h3><p>请检查课程、开学日期及作息。停课和非本周课程不会算入。</p></div>}
      {departures.map(({ course, start, end }) => {
        const minutes = Math.ceil((start.getTime() - now.getTime()) / 60000);
        const linked = tasks.filter(t => !t.completedAt && (t.courseId === (course.occurrence?.courseId ?? course.id)));
        const place = schoolId === 'ndnu' ? resolveCampusPlace(course.location) : undefined;
        return <article className={`departure-card color-${course.color}`} key={course.id}>
          <span className="eyebrow">{minutes <= 0 ? '正在上课' : minutes < 60 ? `还有 ${minutes} 分钟上课` : `下一节 · ${start.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}`}</span>
          <h3>{course.title}</h3><p className="departure-time">{start.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}–{end.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}</p>
          <p><Icon name="location" />{course.location || '教室待定'}{place ? ` · ${place.name}` : ''}</p>
          <p>{course.teacher || '教师待定'} · 第 {course.startPeriod}–{course.endPeriod} 节</p>
          {course.note && <p className="life-note">{course.note}</p>}
          <div className="life-actions"><button className="primary-button" disabled={!course.location} onClick={() => onLocation(course)}><Icon name="location" />查看教室位置</button>{linked.length > 0 && <button className="soft-button" onClick={onAssignments}>待办作业 {linked.length}</button>}</div>
        </article>;
      })}
      <p className="life-note">不使用定位权限，也不估算步行时间。地图仅对已收录校园提供楼栋高亮；其他学校不会套用错误地图。</p>
    </div><footer className="dialog-footer"><button className="primary-button" onClick={onClose}>知道了</button></footer>
  </DialogSurface>;
}
export function AssignmentsDialog({ tasks, onEdit, onToggle, onClose }: { tasks: Assignment[]; onEdit: (task?: Assignment) => void; onToggle: (id: string) => void; onClose: () => void }) {
  const [filter, setFilter] = useState<'pending'|'done'|'all'>('pending');
  const now = useNow();
  const items = tasks.filter(t => filter === 'all' || (filter === 'done' ? !!t.completedAt : !t.completedAt)).sort((a,b) => a.dueAt.localeCompare(b.dueAt));
  return <DialogSurface className="student-life-dialog assignments-dialog" labelledBy="assignments-title" onClose={onClose}>
    <Heading id="assignments-title" title="作业与截止日期" caption={`${tasks.filter(t => !t.completedAt).length} 项待完成 · 保存在本机`} close={onClose} />
    <div className="student-life-body"><div className="life-actions life-filter" role="group" aria-label="作业筛选">{(['pending','done','all'] as const).map(f => <button className="soft-button" key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{{pending:'待完成',done:'已完成',all:'全部'}[f]}</button>)}</div>
      {!items.length && <p className="life-empty">这里还没有作业。可以直接添加，也可以从课程详情添加。</p>}
      {items.map(t => <article className={`assignment-card state-${assignmentState(t, now)}`} key={t.id}>
        <div><span className="eyebrow">{t.courseTitle || '独立任务'}{assignmentState(t, now) === 'overdue' ? ' · 已逾期' : t.completedAt ? ' · 已完成' : ''}</span><h3>{t.title}</h3><p>{t.dueAt.replace('T',' ')} 截止</p>{t.note && <p className="life-note">{t.note}</p>}</div>
        <div className="life-actions"><button className="soft-button" onClick={() => onEdit(t)} aria-label={`编辑作业：${t.title}`}>编辑</button><button className="primary-button" onClick={() => onToggle(t.id)}>{t.completedAt ? '重新打开' : '标记完成'}</button></div>
      </article>)}
    </div><footer className="dialog-footer"><span>完成后会取消该作业的待发提醒</span><button className="primary-button" onClick={() => onEdit()}><Icon name="plus" />添加作业</button></footer>
  </DialogSurface>;
}
export function AssignmentEditor({ task, course, courses, remindersEnabled, onSave, onDelete, onClose }: {
  task?: Assignment; course?: CourseMeeting; courses: CourseMeeting[]; remindersEnabled: boolean;
  onSave: (task: Assignment) => void; onDelete: (id: string) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState<Assignment>(() => task ?? { id: crypto.randomUUID(), title: '', courseId: course?.occurrence?.courseId ?? course?.id, courseTitle: course?.title ?? '', dueAt: '', note: '', reminderMinutes: 60 });
  const [error, setError] = useState(''), [confirmDelete, setConfirmDelete] = useState(false);
  const linked = courses.some(c => c.id === draft.courseId);
  return <DialogSurface className="student-life-dialog assignment-editor" labelledBy="assignment-editor-title" onClose={onClose}>
    <Heading id="assignment-editor-title" title={task ? '编辑作业' : '添加作业'} caption="截止时间采用本机时区；不会向学校提交任何内容" close={onClose} />
    <form className="student-life-form" onSubmit={e => { e.preventDefault(); try { const [valid] = parseAssignments([draft]); onSave(valid); } catch (cause) { setError(String(cause instanceof Error ? cause.message : cause)); } }}>
      <div className="student-life-body">
        <label className="field"><span>作业名称 *</span><input required maxLength={120} value={draft.title} onChange={e => setDraft(d => ({ ...d, title: e.target.value }))} placeholder="例如：高数第三章习题" /></label>
        <label className="field"><span>关联课程</span><select value={draft.courseId ?? ''} onChange={e => { const c = courses.find(c => c.id === e.target.value); setDraft(d => ({ ...d, courseId: c?.id, courseTitle: c?.title ?? '' })); }}><option value="">独立任务</option>{draft.courseId && !linked && <option value={draft.courseId}>{draft.courseTitle}（原课程已移除）</option>}{courses.map(c => <option key={c.id} value={c.id}>{c.title} · 周{'一二三四五六日'[c.day - 1]} {c.startPeriod}–{c.endPeriod}节</option>)}</select></label>
        <label className="field"><span>截止日期和时间 *</span><input required type="datetime-local" value={draft.dueAt} onChange={e => setDraft(d => ({ ...d, dueAt: e.target.value }))} /></label>
        <label className="field"><span>提醒</span><select value={draft.reminderMinutes} onChange={e => setDraft(d => ({ ...d, reminderMinutes: Number(e.target.value) }))}><option value={0}>不提醒</option><option value={15}>提前 15 分钟</option><option value={60}>提前 1 小时</option><option value={1440}>提前 1 天</option></select></label>
        <p className="life-note">{remindersEnabled ? '提醒遵循系统通知权限和省电设置；网页预览不发送系统提醒。' : '提醒总开关尚未开启，可在设置中开启课程提醒并授予系统通知权限。'} 已经过了提醒时间的作业不会补发通知。</p>
        <label className="field"><span>备注</span><textarea rows={3} maxLength={4000} value={draft.note} onChange={e => setDraft(d => ({ ...d, note: e.target.value }))} placeholder="要求、提交方式、需要携带的材料" /></label>
        {error && <p role="alert" className="life-warning">{error}</p>}
        {confirmDelete && <div className="life-warning"><p>确认删除这项作业？此操作会取消它的待发提醒。</p><div className="life-actions"><button type="button" className="soft-button" onClick={() => setConfirmDelete(false)}>保留</button><button type="button" className="danger-button" onClick={() => task && onDelete(task.id)}>确认删除作业</button></div></div>}
      </div><footer className="dialog-footer">{task && <button type="button" className="soft-button" onClick={() => setConfirmDelete(true)}>删除作业</button>}<button type="submit" className="primary-button">保存作业</button></footer>
    </form>
  </DialogSurface>;
}
export function UpdatesDialog({ connection, autoRefresh, onAutoRefresh, updates, count, syncing, onCheck, onReview, onClose }: { connection?: React.ReactNode; autoRefresh: boolean; onAutoRefresh: (value: boolean) => void; updates?: SyncUpdates; count: number; syncing: boolean; onCheck: () => void; onReview: () => void; onClose: () => void }) {
  return <DialogSurface className="student-life-dialog updates-dialog" labelledBy="updates-title" onClose={onClose}>
    <Heading id="updates-title" title="课表变更通知" caption="保存检查结果，不会静默覆盖本地课程" close={onClose} />
    <div className="student-life-body">
      {connection}
      <label className="switch-field"><input type="checkbox" checked={autoRefresh} onChange={e => onAutoRefresh(e.target.checked)} /><span>每天自动检查一次</span></label>
      <p className="life-note">每天首次在前台使用时检查，按本机日期计算。当天无论成功或失败，重新打开都不会再次自动登录；不同账号和学期分别记录。手动检查随时可用，也会记作当天已检查。Android 使用本机保存的网站、账号密码和课表页面连接；验证码等仍需人工处理。关闭应用不保证检查，发现差异仍需确认。</p>
      <p className="life-note">{updates?.checkedAt ? `最近检查：${new Date(updates.checkedAt).toLocaleString('zh-CN')}` : '尚无成功检查记录'}</p>
      {updates?.error && <p className="life-warning" role="alert">{updates.error}<br />旧课表仍保留，不能据此确认课表已是最新。</p>}
      {count > 0 ? <article className="assignment-card"><h3>{count} 项变化待确认</h3><p>逐项比较教室、时间、周次及教师，选择学校版本或保留本地。</p><button className="primary-button" onClick={onReview}>查看变更并确认</button></article> : <p className="life-empty">暂无待确认的变更</p>}
      <h3>处理记录</h3>{!updates?.history.length && <p className="life-note">处理变更后会保留最近 20 次记录。</p>}
      {updates?.history.map(r => <details className="assignment-card" key={r.id}><summary>{new Date(r.at).toLocaleString('zh-CN')} · {r.items.length} 项</summary>{r.items.map((i,n) => <div className="life-change" key={n}><strong>{i.title} · {i.choice === 'official' ? '采用教务版本' : '保留本地'}</strong><p>之前：{i.before}</p><p>教务：{i.after}</p></div>)}</details>)}
      <p className="life-note">检查依赖已有学校适配器和有效登录。验证码、过期会话及手机后台限制可能中断检查；不同学校不保证自动获取。</p>
    </div><footer className="dialog-footer"><button className="soft-button" onClick={onClose}>关闭</button><button className="primary-button" disabled={syncing} onClick={onCheck}>{syncing ? '检查中…' : '立即检查官网'}</button></footer>
  </DialogSurface>;
}

export function DueAssignments({ tasks, date, onOpen }: { tasks: Assignment[]; date: string; onOpen: () => void }) {
  const items = tasks.filter(t => !t.completedAt && t.dueAt.slice(0,10) === date).sort((a,b)=>assignmentDue(a.dueAt).getTime()-assignmentDue(b.dueAt).getTime());
  if (!items.length) return null;
  return <button className="due-assignments" onClick={onOpen}><Icon name="book" /><span><strong>{items.length} 项作业当天截止</strong><small>{items.slice(0,2).map(t => `${t.dueAt.slice(11)} ${t.title}`).join(' · ')}{items.length > 2 ? '…' : ''}</small></span><Icon name="chevron-right" /></button>;
}
