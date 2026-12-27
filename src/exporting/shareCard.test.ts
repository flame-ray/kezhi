import { describe, expect, it, vi } from 'vitest';
import { drawShareCard, shareDays, type ShareOptions } from './shareCard';
import { defaultPresets, demoCourses } from '../data/demo';
import type { ScheduleSnapshot } from '../domain/schedule';

const calendar = {weekOneStartsOn:new Date(2026,8,14,12),teachingStartsOn:new Date(2026,8,17,12)};
const course={...demoCourses[0],id:'one',title:'数学',teacher:'张老师',location:'A301',day:4 as const,weeks:[1]};
const snapshot:ScheduleSnapshot={courses:[course],presets:defaultPresets,activePresetId:'winter'};
const options:ShareOptions={mode:'day',date:'2026-09-17',showName:false,name:'小明',showTeacher:false,showLocation:false};
describe('share card',()=>{
  it('uses actual occurrences, excludes pre-teaching and cancellations, and chooses Monday for weekly cards',()=>{
    expect(shareDays(snapshot,calendar,options)[0].courses).toHaveLength(1);
    expect(shareDays(snapshot,calendar,{...options,date:'2026-09-16'})[0].courses).toHaveLength(0);
    expect(shareDays({...snapshot,courseExceptions:[{courseId:'one',originalDate:'2026-09-17',kind:'cancel'}]},calendar,options)[0].courses).toHaveLength(0);
    const week=shareDays(snapshot,calendar,{...options,mode:'week'});expect(week).toHaveLength(7);expect(week[0].date.getDate()).toBe(14);
  });
  it('rejects invalid dates instead of silently selecting another day',()=>expect(()=>shareDays(snapshot,calendar,{...options,date:'2026-02-30'})).toThrow());
  it('does not render private fields unless explicitly enabled',()=>{
    const fillText=vi.fn(); const ctx={font:'',fillStyle:'',fillRect:vi.fn(),beginPath:vi.fn(),roundRect:vi.fn(),fill:vi.fn(),fillText,measureText:(value:string)=>({width:value.length*20})};
    const canvas={getContext:()=>ctx,width:0,height:0} as unknown as HTMLCanvasElement;
    drawShareCard(canvas,shareDays(snapshot,calendar,options),defaultPresets[1],options);
    let rendered=fillText.mock.calls.map(call=>call[0]).join(' ');expect(rendered).toContain('数学');expect(rendered).not.toContain('张老师');expect(rendered).not.toContain('A301');expect(rendered).not.toContain('小明');
    fillText.mockClear(); const included={...options,showName:true,showTeacher:true,showLocation:true};drawShareCard(canvas,shareDays(snapshot,calendar,included),defaultPresets[1],included);
    rendered=fillText.mock.calls.map(call=>call[0]).join(' ');expect(rendered).toContain('张老师');expect(rendered).toContain('A301');expect(rendered).toContain('小明');
  });
  it('uses the chosen palette and wraps long course and location text without dropping characters',()=>{
    const text: string[]=[]; const backgrounds: string[]=[];
    const ctx={font:'',fillStyle:'',fillRect(){ backgrounds.push(this.fillStyle); },beginPath(){},roundRect(){},fill(){},fillText(value:string){text.push(value);},measureText:(value:string)=>({width:Array.from(value).length*24})};
    const canvas={getContext:()=>ctx,width:0,height:0} as unknown as HTMLCanvasElement;
    const title='长课程名称'.repeat(9), location='教学楼位置'.repeat(9);
    const long={...snapshot,courses:[{...course,title,location}]};
    const selected={...options,theme:'night' as const,showLocation:true};
    drawShareCard(canvas,shareDays(long,calendar,selected),defaultPresets[1],selected);
    expect(backgrounds[0]).toBe('#121820');
    expect(text.filter(part=>title.includes(part) && part.length>3).join('')).toBe(title);
    expect(text.filter(part=>location.includes(part) && part.length>3).join('')).toBe(location);
    expect(text.join(' ')).toContain('2026 年');
  });
});
