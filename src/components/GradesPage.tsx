import { useMemo, useRef, useState } from "react";
import { gradeDistribution, gradeOutcome, mergeGrades, parseGradeCsv, summarizeGrades, type GradeRecord } from "../grades/gradeCenter";
import { Icon } from "../ui/Icon";
import { AnimatedNumber } from "../ui/AnimatedNumber";
import "./native-stats.css";

function termName(key: string) {
  const [year, semester] = key.split("-");
  return `${year}–${Number(year) + 1} · 第${semester === "1" ? "一" : "二"}学期`;
}

interface GradesPageProps {
  records: GradeRecord[];
  defaultYear: number;
  defaultSemester: 1 | 2;
  onChange: (records: GradeRecord[]) => void;
  onEdit: (record?: GradeRecord) => void;
  onToast: (message: string) => void;
}

export function GradesPage({ records, defaultYear, defaultSemester, onChange, onEdit, onToast }: GradesPageProps) {
  const [term, setTerm] = useState("all");
  const [query, setQuery] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const terms = useMemo(() => {
    const values = new Set(records.map((record) => `${record.academicYear}-${record.semester}`));
    values.add(`${defaultYear}-${defaultSemester}`);
    return [...values].sort().reverse();
  }, [defaultSemester, defaultYear, records]);
  const selectedTerm = terms.includes(term) ? term : "all";
  const filtered = useMemo(() => records.filter((record) => {
    const matchesTerm = selectedTerm === "all" || `${record.academicYear}-${record.semester}` === selectedTerm;
    const keyword = query.trim().toLowerCase();
    return matchesTerm && (!keyword || `${record.courseName} ${record.courseCode} ${record.category ?? ""}`.toLowerCase().includes(keyword));
  }), [query, records, selectedTerm]);
  const summary = useMemo(() => summarizeGrades(filtered), [filtered]);
  const distribution = useMemo(() => gradeDistribution(filtered), [filtered]);
  const byTerm = useMemo(() => {
    const groups = new Map<string, GradeRecord[]>();
    for (const record of filtered) {
      const key = `${record.academicYear}-${record.semester}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)?.push(record);
    }
    return groups;
  }, [filtered]);
  const maxBucket = Math.max(1, ...distribution.map((bucket) => bucket.count));

  const importCsv = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 3 * 1024 * 1024) throw new Error("成绩文件不能超过 3 MB");
      const imported = parseGradeCsv(await file.text(), defaultYear, defaultSemester);
      onChange(mergeGrades(records, imported));
      onToast(`已导入 ${imported.length} 条成绩记录`);
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  return (
    <div className="view-stage stats-stage" key="grades">
      <section className="stats-page grades-page" aria-label="成绩中心">
        <div className="stats-layout">
          <div className="stats-column">
            <header className="stats-header">
              <div className="stats-headline">
                <h2>成绩中心</h2>
                {records.length > 0 && (
                  <label className="stats-tool stats-term">
                    <Icon name="calendar" />
                    <span>{selectedTerm === "all" ? "全部学期" : termName(selectedTerm).replace(/–\d{4}/, "")}</span>
                    <Icon name="chevron-right" />
                    <select aria-label="学期筛选" value={selectedTerm} onChange={event => setTerm(event.target.value)}>
                      <option value="all">全部学期</option>
                      {terms.map(value => <option key={value} value={value}>{termName(value)}</option>)}
                    </select>
                  </label>
                )}
              </div>
              {records.length > 0 && (
                <>
                  <div className="stats-figure">
                    {summary.averageScore === undefined
                      ? <><AnimatedNumber value={summary.completedCount} /><small>门</small></>
                      : <><AnimatedNumber value={summary.averageScore} decimals={1} /><small>分</small></>}
                  </div>
                  <p className="stats-statement">{summary.averageScore === undefined ? "已公布成绩" : "加权平均分"}</p>
                  <p className="stats-note">已通过 {summary.passedCount} 门 · 未通过 {summary.failedCount} 门 · 待公布 {summary.courseCount - summary.completedCount} 门</p>
                </>
              )}
            </header>

            {!records.length && (
              <section className="stats-glass stats-empty">
                <Icon name="chart" />
                <h3>还没有成绩记录</h3>
                <p>录入第一门成绩，或导入包含课程名称、成绩和学分的 CSV 文件。</p>
              </section>
            )}

            {records.length > 0 && (
              <article className="stats-glass stats-chart">
                <div className="stats-chart-title"><h3>成绩分布</h3><span>已公布 {summary.completedCount} 门</span></div>
                <div className="stats-bars">
                  {distribution.map(bucket => (
                    <div key={bucket.label}>
                      <span>{bucket.label}</span>
                      <span className="stats-track">
                        <i style={{ transform: `scaleX(${bucket.count / maxBucket})` }} />
                      </span>
                      <strong>{bucket.count}</strong>
                    </div>
                  ))}
                </div>
                <dl className="stats-stamps">
                  <div><dt>平均绩点</dt><dd>{summary.gpa ?? "—"}</dd></div>
                  <div><dt>已获学分</dt><dd>{summary.earnedCredits} <small>/ {summary.attemptedCredits}</small></dd></div>
                  <div><dt>通过率</dt><dd>{summary.passRate === undefined ? "—" : `${summary.passRate}%`}</dd></div>
                </dl>
              </article>
            )}

            <div className="stats-actions">
              <input ref={fileInput} hidden type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={event => void importCsv(event.target.files?.[0])} />
              <button className="stats-tool" onClick={() => fileInput.current?.click()}><Icon name="upload" />导入 CSV</button>
              <button className="stats-tool stats-primary" onClick={() => onEdit()}><Icon name="plus" />录入成绩</button>
            </div>
          </div>
          {records.length > 0 && (
            <div className="stats-column">
              <div className="stats-search stats-glass">
                <Icon name="search" />
                <input aria-label="搜索课程" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索课程" />
                {query && <button aria-label="清空搜索" onClick={() => setQuery("")}><Icon name="close" /></button>}
              </div>
              {!filtered.length && (
                <div className="stats-glass stats-empty">
                  <h3>没有匹配的成绩</h3>
                  <button className="stats-link" onClick={() => { setTerm("all"); setQuery(""); }}>查看全部成绩</button>
                </div>
              )}
              {terms.map(key => {
                const group = byTerm.get(key);
                if (!group) return null;
                return (
                  <section key={key} className="stats-group">
                    <h3>{termName(key)}</h3>
                    <div className="stats-glass stats-list">
                      {group.map(record => {
                        const { status } = gradeOutcome(record.score);
                        return (
                          <button className="grade-row stats-row" key={record.id} onClick={() => onEdit(record)}>
                            <Icon name={status === "pending" ? "clock" : status === "failed" ? "warning" : "book"} />
                            <span className="stats-copy">
                              <strong>{record.courseName}</strong>
                              <span>{[record.courseCode, `${record.credits} 学分`, record.category].filter(Boolean).join(" · ")}</span>
                            </span>
                            <span className="stats-score">{record.score}</span>
                            <Icon name="chevron-right" />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
          <footer className="stats-note stats-privacy"><Icon name="shield" />成绩仅存本机，绩点优先使用学校公布值。</footer>
        </div>
      </section>
    </div>
  );
}
