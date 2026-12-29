import type { SchoolExamSync } from "../exams/useSchoolExams";
import { useMemo, useState } from 'react';
import { useMinuteClock } from '../ui/useMinuteClock';
import { examEnd, examStart, examState, filterExams, type ExamFilter, type ExamRecord } from '../exams/exams';
import { Icon } from '../ui/Icon';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { exportExamCalendar } from '../platform/examCalendar';
import { studyProgress } from '../exams/studyTasks';
import './native-stats.css';

const filters: { value: ExamFilter; label: string }[] = [
  { value: 'upcoming', label: '待考试' },
  { value: 'study', label: '待复习' },
  { value: 'past', label: '已结束' },
  { value: 'all', label: '全部' },
];

function ExamRow({ exam, current, now, onEdit }: {
  exam: ExamRecord; current: boolean; now: Date; onEdit: (exam: ExamRecord) => void;
}) {
  const progress = studyProgress(exam.studyTasks);
  const day = examStart(exam);
  return (
    <button className="exam-card stats-row" data-current={current} data-finished={examEnd(exam) <= now} onClick={() => onEdit(exam)}>
      <time className="stats-date" dateTime={exam.date}>{day.getDate()}<small>周{'日一二三四五六'[day.getDay()]}</small></time>
      <span className="stats-copy">
        <span className="stats-subject"><strong>{exam.title}</strong><span>{examState(exam, now)}</span></span>
        <span className="stats-time">{exam.startTime}–{exam.endTime}{exam.schoolRevision && ' · 教务'}</span>
        <span>{exam.location || '考场待定'}{exam.seat ? ` · ${exam.seat} 号座位` : ''}</span>
        {exam.note && <span className="stats-memo">{exam.note}</span>}
        {progress.total > 0 && (
          <span className="stats-review">
            <small>复习 {progress.completed} / {progress.total}{progress.completed === progress.total ? ' · 已全部完成' : ''}</small>
            <span className="stats-track" role="progressbar" aria-label={`${exam.title}复习进度`} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.completed}>
              <i style={{ transform: `scaleX(${progress.fraction})` }} />
            </span>
          </span>
        )}
      </span>
      <Icon name="chevron-right" />
    </button>
  );
}

function ExamSyncCard({ sync }: { sync: SchoolExamSync }) {
  const [input,setInput] = useState(sync.url);
  const linked = Boolean(sync.scope);
  const lastCheck = sync.status ? sync.lastCheck.split(' · ', 1)[0] : sync.lastCheck;
  return <section className="stats-glass exam-sync-card" aria-label="教务考试同步">
    <div className="exam-sync-heading">
      <div><strong>教务考试</strong><small>{linked ? sync.enabled ? '每天自动检查' : '手动检查' : '连接学校后读取考试安排'}</small></div>
      <button type="button" className="stats-tool stats-primary" disabled={sync.blocked || sync.busy} onClick={()=>sync.run()}>
        <Icon name="refresh" />{sync.busy ? '同步中' : linked ? '同步考试' : '连接学校'}
      </button>
    </div>
    {sync.status && <p role="status">{sync.status}</p>}
    {linked && !sync.busy && lastCheck && <small className="exam-check-time">上次检查 {lastCheck}</small>}
    {linked && <div className="exam-sync-options">
      <button type="button" className="exam-open-page" disabled={sync.blocked || sync.busy} onClick={sync.openBrowser}>
        <Icon name="school" />打开教务页
      </button>
      <small>自动同步失败时，打开学校的考试列表，再点「读取当前考试页」。</small>
    </div>}
    {linked && <details>
      <summary>同步设置</summary>
      <label className="switch-field"><input type="checkbox" checked={sync.enabled} disabled={sync.busy} onChange={e=>sync.toggle(e.target.checked)} /><span>每天自动同步考试</span></label>
      <p>在前台每天查询一次，不受课表自动刷新开关影响。手动添加的考试会保留。</p>
      <label>考试页网址（可选）<input type="url" autoComplete="off" value={input} maxLength={1900}
        onChange={e=>setInput(e.target.value)} placeholder="留空自动查找考试安排" /></label>
      <p>通常留空即可。需要指定个人考试查询页时，再填写与登录页同一网站的网址。</p>
      <button type="button" className="stats-link" disabled={sync.blocked || sync.busy} onClick={()=>sync.run(input)}>保存并同步</button>
    </details>}
  </section>;
}

export function ExamsPage({ examSync, exams, onEdit, onBack, onSettings, deleted, onUndo, onImport, onToast }: {
  examSync?: SchoolExamSync; exams: ExamRecord[]; onEdit: (exam?: ExamRecord) => void; onBack: () => void; onSettings: () => void; deleted?: ExamRecord; onUndo: () => void;
  onImport: () => void; onToast: (message: string) => void;
}) {
  const [filter, setFilter] = useState<ExamFilter>('upcoming');
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const now = useMinuteClock();
  const upcoming = useMemo(() => filterExams(exams, 'upcoming', '', now), [exams, now]);
  const next = upcoming[0];
  const filtered = useMemo(() => filterExams(exams, filter, query, now), [exams, filter, query, now]);
  const months = useMemo(() => {
    const groups = new Map<string, ExamRecord[]>();
    for (const exam of filtered) {
      const key = exam.date.slice(0, 7);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)?.push(exam);
    }
    return [...groups];
  }, [filtered]);

  async function exportCalendar() {
    setExporting(true);
    try {
      const saved = await exportExamCalendar(filtered);
      onToast(saved ? '已导出考试日历，可用日历应用打开' : '已取消导出');
    } catch (error) {
      onToast(typeof error === 'string' ? error : error instanceof Error ? error.message : '导出失败，请重试');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="view-stage stats-stage" key="exams">
      <section className="stats-page exams-page" aria-label="考试中心">
        <div className="stats-layout">
          <div className="stats-column">
            <header className="stats-header">
              <div className="stats-headline">
                <h2>考试中心</h2>
                <button className="stats-tool" onClick={onBack}><Icon name="chevron-left" />返回今天</button>
                <button className="stats-tool stats-circle" aria-label="提醒设置" title="提醒设置" onClick={onSettings}><Icon name="bell" /></button>
              </div>
              {upcoming.length > 0 && (
                <>
                  <div className="stats-figure" data-long={upcoming.length >= 100}><AnimatedNumber value={upcoming.length} /><small>场待考</small></div>
                  <p className="stats-statement">{next.title}</p>
                  <p className="stats-note">{examState(next, now)} · {Number(next.date.slice(5, 7))} 月 {Number(next.date.slice(8))} 日 {next.startTime}–{next.endTime}</p>
                </>
              )}
            </header>
            {examSync?.available && <ExamSyncCard key={examSync.scope} sync={examSync} />}
            {deleted && (
              <div className="stats-glass stats-undo" role="status">
                <span>已删除「{deleted.title}」</span>
                <button className="stats-link" onClick={onUndo}>撤销删除</button>
              </div>
            )}
            <div className="stats-actions">
              <button className="stats-tool" aria-label="导入考试 ICS" onClick={onImport}><Icon name="upload" />导入 ICS</button>
              <button className="stats-tool stats-primary" onClick={() => onEdit()}><Icon name="plus" />添加考试</button>
            </div>
          </div>
          <div className="stats-column">
            <div className="stats-segments">
              {/* One native control for keyboard and assistive technology, direct segment selection for touch. */}
              <select aria-label="考试筛选" value={filter} onChange={event => setFilter(event.target.value as ExamFilter)}>
                {filters.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <i aria-hidden="true" style={{ transform: `translateX(${filters.findIndex(item => item.value === filter) * 100}%)` }} />
              {filters.map(item => (
                <span key={item.value} aria-hidden="true" data-active={item.value === filter} onClick={() => setFilter(item.value)}>{item.label}</span>
              ))}
            </div>
            <div className="stats-tools">
              <div className="stats-search stats-glass">
                <Icon name="search" />
                <input aria-label="搜索考试" placeholder="搜索考试或考场" value={query} onChange={event => setQuery(event.target.value)} />
                {query && <button aria-label="清空搜索" onClick={() => setQuery('')}><Icon name="close" /></button>}
              </div>
              <button className="stats-tool stats-circle" aria-label={exporting ? '正在导出…' : `导出所列 ${filtered.length} 场`} title={`导出所列 ${filtered.length} 场`} disabled={exporting || !filtered.length} onClick={exportCalendar}><Icon name="download" /></button>
            </div>
            {filter === 'study' && filtered.length > 0 && <p className="stats-note">{filtered.length} 场考试还有复习任务待完成</p>}
            <div className="exam-list" key={filter}>
              {!filtered.length && (
                <div className="stats-glass stats-empty">
                  <Icon name={query.trim() ? 'search' : 'calendar'} />
                  <h3>{query.trim() ? '没有匹配的考试' : filter === 'study' ? '当前没有待复习任务' : filter === 'past' ? '还没有已结束的考试' : exams.length ? '暂无待考的科目' : '这里还没有考试'}</h3>
                  {query.trim() ? <button className="stats-link" onClick={() => setQuery('')}>清空搜索</button>
                    : filter === 'study' ? <p>在“待考试”中打开一场考试，就能添加复习任务。</p>
                    : filter === 'past' ? <p>考试结束后会自动归入这里。</p>
                    : exams.length ? <button className="stats-link" onClick={() => setFilter('all')}>查看全部考试</button>
                    : <p>录入日期、考场与座位号，考试也会出现在“今天”。</p>}
                </div>
              )}
              {months.map(([month, items]) => (
                <section className="stats-group" key={month}>
                  <h3>{month.slice(0, 4)} 年 {Number(month.slice(5))} 月</h3>
                  <div className="stats-glass stats-list">
                    {items.map(exam => <ExamRow key={exam.id} exam={exam} current={exam.id === next?.id} now={now} onEdit={onEdit} />)}
                  </div>
                </section>
              ))}
            </div>
          </div>
          <footer className="stats-note stats-privacy"><Icon name="shield" />考试仅存本机，导出 JSON 备份时会一并保存。</footer>
        </div>
      </section>
    </div>
  );
}
