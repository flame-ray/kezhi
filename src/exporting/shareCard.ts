import type { CourseMeeting, ScheduleSnapshot, TimetablePreset } from '../domain/schedule';
import { coursesForAcademicDate } from '../domain/dayAgenda';
import { resolveCourseOccurrences } from '../domain/courseExceptions';
import type { ResolvedAcademicCalendar } from '../domain/academicCalendar';

export type ShareTheme = 'blue' | 'rose' | 'sage' | 'night';
export interface ShareOptions { mode: 'day' | 'week'; date: string; showName: boolean; name: string; showTeacher: boolean; showLocation: boolean; theme?: ShareTheme }
const palettes = {
  blue: { background:'#f0f4fb', card:'#ffffff', label:'#71809a', title:'#19233a', strip:'#eaf1ff', accent:'#315dae', muted:'#63718a', text:'#212c42', empty:'#8391a6' },
  rose: { background:'#fcf1f2', card:'#ffffff', label:'#9b707c', title:'#482633', strip:'#fbe9ee', accent:'#a3395f', muted:'#80616a', text:'#422a33', empty:'#9e7d86' },
  sage: { background:'#edf5ef', card:'#ffffff', label:'#688675', title:'#203d31', strip:'#e2f2e7', accent:'#306f50', muted:'#5d7968', text:'#254436', empty:'#799485' },
  night: { background:'#121820', card:'#202a36', label:'#b0bed1', title:'#f3f7ff', strip:'#30425a', accent:'#b4d0ff', muted:'#c0cede', text:'#f3f7ff', empty:'#bdcbdb' },
} as const;
export interface ShareDay { date: Date; courses: CourseMeeting[] }
export function shareDays(snapshot: ScheduleSnapshot, calendar: ResolvedAcademicCalendar, options: ShareOptions): ShareDay[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(options.date);
  if (!match) throw new Error('请选择有效日期');
  const selected = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  if (selected.getFullYear() !== Number(match[1]) || selected.getMonth() !== Number(match[2])-1 || selected.getDate() !== Number(match[3])) throw new Error('请选择有效日期');
  const first = new Date(selected);
  if (options.mode === 'week') first.setDate(first.getDate() - (first.getDay()+6)%7);
  const effective = resolveCourseOccurrences(snapshot.courses, snapshot.courseExceptions, calendar);
  return Array.from({length: options.mode === 'week' ? 7 : 1}, (_, index) => {
    const date = new Date(first); date.setDate(first.getDate()+index);
    return { date, courses: coursesForAcademicDate(effective, calendar, date).filter(course => course.status !== 'cancelled') };
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const rows: string[] = []; let line = '';
  for (const char of Array.from(text)) {
    if (line && ctx.measureText(line + char).width > width) { rows.push(line); line = ''; }
    line += char;
  }
  if (line) rows.push(line);
  return rows.length ? rows : [''];
}
export function drawShareCard(canvas: HTMLCanvasElement, days: ShareDay[], preset: TimetablePreset, options: ShareOptions): void {
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('设备不支持生成图片');
  const palette = palettes[options.theme ?? 'blue'] ?? palettes.blue;
  const width = 1080; ctx.font = '600 34px sans-serif';
  const titleLines = (course: CourseMeeting) => { ctx.font = '600 34px sans-serif'; return wrap(ctx, course.title, 670); };
  const meta = (course: CourseMeeting) => [options.showLocation && course.location, options.showTeacher && course.teacher].filter(Boolean).join(' · ');
  const detailLines = (course: CourseMeeting) => { ctx.font = '400 24px sans-serif'; const info = meta(course); return info ? wrap(ctx, info, 670) : []; };
  const rowHeight = (course: CourseMeeting) => Math.max(96, titleLines(course).length*46 + detailLines(course).length*34 + 26);
  const heights = days.map(day => 72 + (day.courses.length ? day.courses.reduce((total,c) => total + rowHeight(c),0) : 70));
  const height = 250 + heights.reduce((a,b)=>a+b,0) + 80;
  if (height > 16000) throw new Error('这一周课程太多，图片过长，请选择单日分享');
  canvas.width=width; canvas.height=height;
  ctx.fillStyle=palette.background; ctx.fillRect(0,0,width,height);
  ctx.fillStyle=palette.card; ctx.beginPath(); ctx.roundRect(34,34,width-68,height-68,42); ctx.fill();
  ctx.fillStyle=palette.label; ctx.font='500 25px sans-serif'; ctx.fillText('课织  /  KEZHI',78,98);
  ctx.fillStyle=palette.title; ctx.font='700 58px sans-serif'; ctx.fillText(options.mode === 'week' ? '一周课表' : '每日课表',78,175);
  if(options.showName && options.name.trim()) { ctx.font='500 27px sans-serif'; ctx.fillStyle=palette.muted; ctx.fillText(options.name.trim().slice(0,30), 78, 220); }
  let y=250;
  for(const day of days) {
    ctx.fillStyle=palette.strip; ctx.beginPath(); ctx.roundRect(70,y,width-140,54,18); ctx.fill();
    ctx.fillStyle=palette.accent; ctx.font='600 25px sans-serif'; ctx.fillText(`${day.date.getFullYear()} 年 ${day.date.getMonth()+1} 月 ${day.date.getDate()} 日 · 周${'日一二三四五六'[day.date.getDay()]}`,90,y+36); y+=72;
    if(!day.courses.length) { ctx.font='400 25px sans-serif';ctx.fillStyle=palette.empty;ctx.fillText('这天没有课程',95,y+38);y+=70; continue; }
    for(const course of day.courses) {
      const lines=titleLines(course); const details=detailLines(course); const heightForRow=rowHeight(course);
      const start=preset.periods.find(p=>p.index===course.startPeriod)?.start ?? `第${course.startPeriod}节`;
      const end=preset.periods.find(p=>p.index===course.endPeriod)?.end;
      ctx.fillStyle=palette.accent; ctx.font='600 28px sans-serif';ctx.fillText(start,95,y+40);
      if(end){ctx.fillStyle=palette.muted;ctx.font='400 22px sans-serif';ctx.fillText(end,95,y+72);}
      ctx.fillStyle=palette.text;ctx.font='600 34px sans-serif';lines.forEach((line,i)=>ctx.fillText(line,245,y+40+i*46));
      if(details.length){ctx.fillStyle=palette.muted;ctx.font='400 24px sans-serif'; details.forEach((line,i)=>ctx.fillText(line,245,y+40+lines.length*46+i*34));}
      y+=heightForRow;
    }
  }
}
