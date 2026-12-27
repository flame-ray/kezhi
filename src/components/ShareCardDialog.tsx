import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { dateForCourse, type ResolvedAcademicCalendar } from '../domain/academicCalendar';
import type { ScheduleSnapshot, TimetablePreset } from '../domain/schedule';
import { drawShareCard, shareDays, type ShareOptions } from '../exporting/shareCard';
import { getRuntimeCapabilities } from '../platform/runtime';
import { DialogSurface } from '../ui/DialogSurface';
import { Icon } from '../ui/Icon';
import './share-card.css';

function dateKey(date: Date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
export function ShareCardDialog({ snapshot, preset, calendar, week, onClose }: { snapshot: ScheduleSnapshot; preset: TimetablePreset; calendar: ResolvedAcademicCalendar; week: number; onClose: () => void }) {
  const [options,setOptions]=useState<ShareOptions>({mode:'week',date:dateKey(dateForCourse(calendar,week,1)),showName:false,name:'',showTeacher:false,showLocation:false,theme:'blue'});
  const [error,setError]=useState(''); const [message,setMessage]=useState(''); const [busy,setBusy]=useState(false); const canvas=useRef<HTMLCanvasElement>(null);
  const days=useMemo(()=> { try { return shareDays(snapshot,calendar,options); } catch { return []; } },[snapshot,calendar,options]);
  useEffect(()=> { try { if (!days.length) throw new Error('请选择有效日期'); if(canvas.current) drawShareCard(canvas.current,days,preset,options); setError(''); } catch(e) { setError(e instanceof Error ? e.message : String(e)); } },[days,preset,options]);
  const change=(patch:Partial<ShareOptions>)=>setOptions(current=>({...current,...patch}));
  const run=async(share:boolean)=>{
    if(busy || error || !canvas.current) return; setBusy(true); setMessage('');
    try {
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.current!.toBlob(value=>value ? resolve(value) : reject(new Error('图片生成失败')), 'image/png'));
      if(getRuntimeCapabilities().platform==='android') {
        const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('图片读取失败'));reader.readAsDataURL(blob);});
        const result=await invoke<{saved?:boolean;shared?:boolean}>('export_share_card',{content:data,share});
        if(!share) setMessage(result.saved ? '图片已保存' : '已取消保存');
      } else if(share && navigator.share && navigator.canShare?.({files:[new File([blob],'kezhi.png',{type:'image/png'})]})) {
        await navigator.share({files:[new File([blob],'kezhi.png',{type:'image/png'})],title:'课表'});
      } else {
        const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='Kezhi-课表.png';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
        if(share) setMessage('当前设备不支持直接分享，已尝试下载图片');
      }
    } catch(e) { if (!(e instanceof DOMException && e.name==='AbortError')) setMessage(e instanceof Error?e.message:String(e)); }
    finally {setBusy(false);}
  };
  return <DialogSurface className="share-card-dialog" labelledBy="share-card-title" onClose={onClose}>
    <header className="dialog-header"><div><span className="eyebrow">分享卡片</span><h2 id="share-card-title">分享你的课表</h2></div><button className="icon-button" aria-label="关闭分享卡片" onClick={onClose}><Icon name="close" /></button></header>
    <div className="share-card-body">
      <div className="share-card-controls"><label>范围<select value={options.mode} onChange={e=>change({mode:e.target.value as ShareOptions['mode']})}><option value="week">一周</option><option value="day">一天</option></select></label><label>日期<input aria-label="分享日期" type="date" value={options.date} onChange={e=>change({date:e.target.value})} /></label></div>
      <label className="share-card-theme">卡片配色<select aria-label="卡片配色" value={options.theme} onChange={e=>change({theme:e.target.value as ShareOptions['theme']})}><option value="blue">天空蓝</option><option value="rose">樱花粉</option><option value="sage">森林绿</option><option value="night">深夜色</option></select></label>
      <div className="share-card-toggles"><label><input type="checkbox" checked={options.showName} onChange={e=>change({showName:e.target.checked})} />显示姓名</label><label><input type="checkbox" checked={options.showTeacher} onChange={e=>change({showTeacher:e.target.checked})} />显示教师</label><label><input type="checkbox" checked={options.showLocation} onChange={e=>change({showLocation:e.target.checked})} />显示教室</label></div>
      {options.showName && <label className="share-card-name">姓名<input aria-label="分享姓名" maxLength={30} value={options.name} onChange={e=>change({name:e.target.value})} placeholder="输入希望显示的名字" /></label>}
      <p>仅包含实际上课的课程；姓名、教师和教室默认隐藏。图片在本机生成。</p>
      <div className="share-card-preview"><canvas ref={canvas} aria-label="课表分享卡片预览" /></div>
      {(error || message) && <p role="status">{error || message}</p>}
    </div>
    <footer className="dialog-footer"><button className="soft-button" disabled={busy || !!error} onClick={()=>void run(false)}>保存图片</button><button className="primary-button" disabled={busy || !!error} onClick={()=>void run(true)}>{busy?'正在准备…':'分享图片'}</button></footer>
  </DialogSurface>;
}
