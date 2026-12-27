import { useLayoutEffect, useRef } from 'react';
import { formatWeekRange } from '../domain/scheduleEngine';
import { MAX_ACADEMIC_WEEK, MIN_ACADEMIC_WEEK, type WeekView } from '../domain/schedule';
import { Icon } from '../ui/Icon';
import { reducedMotion } from '../ui/Motion';

export function WeekToolbar({ week, current, view, presetName, onChange, onCalendar, expanded, onExpand }: {
  week: number; current: number; view: WeekView; presetName: string;
  onChange: (week: number) => void; onCalendar: () => void; expanded: boolean; onExpand?: () => void;
}) {
  const last = useRef(week);
  const number = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = number.current;
    const from = last.current;
    last.current = week;
    if (!node || !node.animate || from === week || reducedMotion()) return;
    const sign = week > from ? 1 : -1;
    const outgoing = node.previousElementSibling as HTMLElement;
    outgoing.dataset.week = '第 ' + from + ' 周';
    const down = outgoing.animate([
      { transform: 'rotateX(0)', opacity: 1 },
      { transform: 'rotateX(' + sign * -88 + 'deg)', opacity: .15 },
    ], { duration: 115, easing: 'ease-in' });
    const up = node.animate([
      { transform: 'rotateX(' + sign * 88 + 'deg)', opacity: .2 },
      { transform: 'rotateX(' + sign * -9 + 'deg)', opacity: 1, offset: .68 },
      { transform: 'rotateX(0)', opacity: 1 },
    ], { duration: 225, delay: 108, fill: 'backwards', easing: 'ease-out' });
    return () => { down.cancel(); up.cancel(); };
  }, [week]);
  return <section className="calendar-toolbar" aria-label="选择教学周">
    <div className="week-control">
      <button className="today-button" onClick={() => onChange(current)}>本周</button>
    </div>
    <div className="week-turn">
      <button className="icon-button" onClick={() => onChange(week - 1)} disabled={week <= MIN_ACADEMIC_WEEK} aria-label="上一周"><Icon name="chevron-left" /></button>
      <button className="week-date" onClick={onCalendar} aria-label="调整第1周日期" title={formatWeekRange(view)}>
        <span className="week-outgoing" aria-hidden="true" />
        <strong ref={number}>第 {week} 周</strong>
      </button>
      <button className="icon-button" onClick={() => onChange(week + 1)} disabled={week >= MAX_ACADEMIC_WEEK} aria-label="下一周"><Icon name="chevron-right" /></button>
    </div>
    <div className="view-options">
      <button className="preset-button" aria-label={'调整作息 · ' + presetName} title={presetName} onClick={onCalendar}><Icon name="clock" /></button>
      {onExpand && <button className="icon-button calendar-expand" aria-label={expanded ? "显示倒计时" : "展开周课表"} title={expanded ? "退出全屏" : "全屏课表"} aria-pressed={expanded} onClick={onExpand}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d={expanded ? 'M3 9h6V3m6 18v-6h6M9 9 3 3m12 12 6 6' : 'M9 3H3v6m18 6v6h-6M3 3l7 7m4 4 7 7'} />
        </svg>
      </button>}
    </div>
  </section>;
}

/** Atmospheric landscape on the default canvas only. Custom backgrounds own the scene. */
export function MorningSky() {
  return <div className="morning-sky" aria-hidden="true">
    <i className="sky-sun" />
    <svg viewBox="0 0 540 146" preserveAspectRatio="none">
      <path fill="var(--ridge-back)" d="M0 47Q53 53 97 47T194 43C250 48 283 32 326 37S397 23 443 26S495 9 540 14V146H0Z" />
      <path fill="var(--ridge-mid)" d="M0 56C76 42 123 75 215 53S324 50 371 49S468 23 540 33V146H0Z"/>
      <path fill="var(--ridge-front)" d="M0 65Q38 52 84 63T189 66Q248 51 321 60C418 72 489 39 540 42V146H0Z"/>
    </svg>
  </div>;
}
