import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ScheduleSnapshot } from '../domain/schedule';
import type { SnapshotUpdate } from '../persistence/snapshotPersistence';
import { getRuntimeCapabilities } from '../platform/runtime';
import { fetchSchoolExams } from '../platform/tauriBridge';
import { DailySchoolCheck } from '../sync/dailySchoolCheck';
import { connectionKey, loadSavedConnection } from '../sync/savedConnection';
import { examScope, parseSchoolExams, reconcileSchoolExams, schoolExamUrl } from './schoolExams';

function boundTerm({schoolId,accountId,academicYear,semester}:ScheduleSnapshot) {
  return schoolId && accountId && academicYear && semester ? {schoolId,accountId,academicYear,semester} : undefined;
}

function readSetting(key: string) {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}

export function useSchoolExams({snapshotRef,setSnapshot,ready,blocked,autoScheduleRefresh,today,onConnect,notify}:{
  snapshotRef: RefObject<ScheduleSnapshot>;
  setSnapshot:(update:SnapshotUpdate<ScheduleSnapshot>)=>void;
  ready:boolean; blocked:boolean; autoScheduleRefresh:boolean; today:Date;
  onConnect:()=>void; notify:(text:string)=>void;
}) {
  const term=boundTerm(snapshotRef.current);
  const scope=term ? examScope(term) : '';
  const available=getRuntimeCapabilities().platform==='android';
  const storageKey='kezhi.exam.sync.'+scope;
  const config=()=>({url:readSetting(storageKey+'.url'),auto:readSetting(storageKey+'.auto')});
  const [settings,setSettings]=useState(config);
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const inFlight=useRef(false);
  const [daily]=useState(()=>new DailySchoolCheck(()=>localStorage));
  const enabled=settings.auto ? settings.auto==='true' : autoScheduleRefresh;
  useEffect(()=>{ setSettings(config()); setStatus(''); },[scope]);

  function current() {
    const active=boundTerm(snapshotRef.current);
    return active && examScope(active)===scope;
  }
  function toggle(value:boolean) {
    try {
      localStorage.setItem(storageKey+'.auto',String(value));
      setSettings({...settings,auto:String(value)});
    } catch { setStatus('保存失败，请检查本机存储空间'); }
  }
  async function sync(manual:boolean, input=settings.url) {
    if (!available || !ready || blocked || inFlight.current) return;
    if (!term) { if (manual) onConnect(); return; }
    if (!current() || (!manual && (!enabled || document.visibilityState!=='visible'))) return;
    if (!manual && !daily.begin('exam:'+scope)) return;
    inFlight.current=true;
    setBusy(true);
    try {
      const connection=await loadSavedConnection(term);
      if (!current()) return;
      const url=schoolExamUrl(input,connection.loginUrl);
      if (manual && url!==settings.url) {
        localStorage.setItem(storageKey+'.url',url);
        setSettings(old=>({...old,url}));
      }
      if (manual) daily.begin('exam:'+scope,{manual:true});
      setStatus('正在读取学校考试安排…');
      const original=snapshotRef.current.exams;
      const page=await fetchSchoolExams(term,url || undefined);
      if (!current()) return;
      const connectionAfter=await loadSavedConnection(term);
      if (!current()) return;
      if (connectionKey(connectionAfter)!==connectionKey(connection)) throw new Error('学校连接已改变，请重新同步');
      const parsed=parseSchoolExams(page,term,connection.loginUrl);
      if (JSON.stringify(original)!==JSON.stringify(snapshotRef.current.exams))
        throw new Error('本地考试刚刚有修改，请重新同步');
      const merged=reconcileSchoolExams(original ?? [],parsed.exams);
      const {added,updated,protectedCount}=merged;
      if (added || updated) {
        setSnapshot(previous=>{
          const bound=boundTerm(previous);
          if (!bound || examScope(bound)!==scope || JSON.stringify(previous.exams)!==JSON.stringify(original)) return previous;
          return {...previous,exams:merged.exams};
        });
        notify('教务考试 · 新增 '+added+' 场，更新 '+updated+' 场');
      }
      const summary=page.state==='empty' ? '学校暂未公布考试，原记录已保留'
        : added || updated ? '新增 '+added+' 场，更新 '+updated+' 场' : '已核对 '+parsed.exams.length+' 场考试';
      setStatus([summary,parsed.skipped ? parsed.skipped+' 条未导入，请核对学期和时间' : '',
        protectedCount ? '保留 '+protectedCount+' 条本地记录' : ''].filter(Boolean).join(' · '));
    } catch (error) {
      if (current()) setStatus((error instanceof Error ? error.message : String(error)).slice(0,180));
    } finally { inFlight.current=false; setBusy(false); }
  }
  useEffect(()=>{
    if (!available || !scope || !enabled || !ready || blocked) return;
    // Give the existing foreground timetable check priority on launch and resume.
    let timer:number;
    const queue=()=>{
      window.clearTimeout(timer);
      if (document.visibilityState==='visible') timer=window.setTimeout(()=>void sync(false),5000);
    };
    queue();
    document.addEventListener('visibilitychange',queue);
    return ()=>{ window.clearTimeout(timer); document.removeEventListener('visibilitychange',queue); };
  },[available,scope,enabled,ready,blocked,today,settings.url]);

  return {available,scope,enabled,toggle,blocked,busy,status,url:settings.url,run:(url?:string)=>void sync(true,url)};
}
export type SchoolExamSync = ReturnType<typeof useSchoolExams>;
