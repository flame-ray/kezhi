import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { ScheduleSnapshot } from '../domain/schedule';
import { defaultPresets } from '../data/demo';
import { occurrenceDateKey } from '../domain/courseExceptions';
import { downloadText } from '../exporting/scheduleExport';
import { ImportWizard, type ImportWizardHandle } from '../components/ImportWizard';
import { DialogSurface } from '../ui/DialogSurface';
import { Icon } from '../ui/Icon';
import { Presence } from '../ui/Motion';
import { getRuntimeCapabilities } from '../platform/runtime';
import type { useGroups } from './useGroups';
import { activityIcs, commonCourseCandidates, compareDay, createMember, decodeMemberShare, encodeMemberShare, findCommonSlots, memberDay, MEMBER_COLORS, minuteOf, timeOf, type MemberSchedule, type CommonSlot } from './groupSchedules';
import './groups.css';

type Controller = ReturnType<typeof useGroups>;
export interface GroupsHandle { goBack: () => void }
export const GroupsDialog = forwardRef<GroupsHandle, { controller: Controller; own: ScheduleSnapshot; onClose: () => void }>(function GroupsDialog({ controller, own, onClose }, ref) {
  const { state, ready, error, change, checkMember, syncing } = controller;
  const [groupId, setGroupId] = useState(''), [groupName, setGroupName] = useState('');
  const group = state.groups.find(g => g.id === groupId) ?? state.groups[0];
  const [selected, setSelected] = useState<string[]>([]), [includeMe, setIncludeMe] = useState(true);
  const [mode, setMode] = useState<'compare' | 'free' | 'manage'>('compare');
  const [date, setDate] = useState(() => occurrenceDateKey(new Date()));
  const [through, setThrough] = useState(date), [start, setStart] = useState('08:00'), [end, setEnd] = useState('22:00');
  const [duration, setDuration] = useState(60), [buffer, setBuffer] = useState(15), [minimum, setMinimum] = useState(0), [lunch, setLunch] = useState(true);
  const [draft, setDraft] = useState<MemberSchedule>(), [updating, setUpdating] = useState<string>();
  const [wizard, setWizard] = useState(false), [authorized, setAuthorized] = useState(false);
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [confirmDelete, setConfirmDelete] = useState('');
  const [activityTitle, setActivityTitle] = useState('一起学习');
  const file = useRef<HTMLInputElement>(null), wizardRef = useRef<ImportWizardHandle>(null), pending = useRef(false);
  const native = getRuntimeCapabilities().schoolLogin !== 'unavailable';
  const back = () => { if (wizard) wizardRef.current?.goBack(); else if (draft) setDraft(undefined); else onClose(); };
  useImperativeHandle(ref, () => ({ goBack: back }));
  useEffect(() => { setSelected(group?.members.map(m => m.id) ?? []); setConfirmDelete(''); }, [group?.id]);
  const self = useMemo(() => {
    if (!own.courses.length || !own.termStartsOn || !own.teachingStartsOn) return undefined;
    try { const m = createMember('我', own); return { ...m, id: 'self', color: '#536dce' }; } catch { return undefined; }
  }, [own]);
  const members = useMemo(() => [...(includeMe && self ? [self] : []), ...(group?.members.filter(m => selected.includes(m.id)) ?? [])], [includeMe, self, group, selected]);
  const names = (ids: string[]) => ids.map(id => members.find(m => m.id === id)?.name ?? '成员').join('、');
  const commonCourses = useMemo(() => commonCourseCandidates(members, date), [members, date]);
  const result = useMemo(() => {
    try {
      if (!members.length) return { slots: [], error: '请先选择至少一位成员' };
      const slots = mode === 'free'
        ? findCommonSlots(members, { from: date, through, start: minuteOf(start), end: minuteOf(end), duration, buffer, minimum: minimum || members.length, lunch, activities: state.activities })
        : compareDay(members, date, minuteOf(start), minuteOf(end), 0, false, state.activities);
      return { slots, error: '' };
    } catch (e) { return { slots: [], error: e instanceof Error ? e.message : '时间参数无效' }; }
  }, [members, mode, date, through, start, end, duration, buffer, minimum, lunch, state.activities]);
  const run = async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setMessage('');
    try { await work(); } catch (e) { setMessage(e instanceof Error ? e.message : '操作失败，未保存'); }
    finally { pending.current = false; setBusy(false); }
  };
  const replaceMember = (next: MemberSchedule) => change(value => ({ ...value, groups: value.groups.map(g => g.id === group?.id ? { ...g, members: g.members.map(m => m.id === next.id ? next : m) } : g) }));
  const receive = (next: MemberSchedule) => {
    const old = group?.members.find(m => m.id === updating);
    setDraft({ ...next, id: old?.id ?? next.id, name: old?.name ?? next.name, color: old?.color ?? MEMBER_COLORS[(group?.members.length ?? 0) % MEMBER_COLORS.length], previous: old?.snapshot, previousCoverage: old ? { from: old.from, through: old.through } : undefined });
    setWizard(false);
  };
  const createGroup = () => run(async () => {
    const id = crypto.randomUUID();
    await change(s => ({ ...s, groups: [...s.groups, { id, name: groupName.trim() || '我的小组', members: [] }] }));
    setGroupId(id); setGroupName('');
  });
  const saveDraft = () => run(async () => {
    if (!draft || !group) return;
    const target = draft;
    await change(s => ({ ...s, groups: s.groups.map(g => g.id === group.id ? { ...g, members: g.members.some(m => m.id === target.id) ? g.members.map(m => m.id === target.id ? target : m) : [...g.members, target] } : g) }));
    setSelected(ids => [...new Set([...ids, target.id])]); setDraft(undefined); setUpdating(undefined); setMessage('成员课表已独立保存，主课表未改变');
  });
  const makeActivity = (slot: CommonSlot) => run(async () => {
    const activity = { id: crypto.randomUUID(), title: activityTitle.trim() || '共同活动', date: slot.date, start: slot.start,
      end: Math.min(slot.end, slot.start + duration), participants: slot.free.map(id => members.find(m => m.id === id)!.name), participantIds: slot.free };
    await change(s => ({ ...s, activities: [...s.activities, activity] }));
    setMessage('活动已保存到本机；可在下方导出日历邀请，请好友自行确认');
  });

  return <>
    <DialogSurface className="groups-dialog" labelledBy="groups-title" onClose={onClose} onBack={back}>
      <header className="dialog-header"><div><span className="eyebrow">一起安排时间</span><h2 id="groups-title">多人课表</h2></div><button className="icon-button" onClick={back} aria-label={draft ? '返回多人课表' : '关闭多人课表'}><Icon name={draft ? 'chevron-left' : 'close'} /></button></header>
      <div className="dialog-body groups-body">
        {!ready && <p role="status">{error || '正在读取本机课表小组…'}</p>}
        {message && <p className="groups-notice" role="status">{message}</p>}
        {ready && draft ? <>
          <h3>{group?.members.some(m => m.id === draft.id) ? '确认更新成员课表' : '确认添加成员'}</h3>
          <p>共 {draft.snapshot.courses.length} 条课程。请核对该成员自己的日期和作息；文件导入不继承账号绑定。</p>
          <label>成员昵称<input maxLength={40} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
          <label>标识颜色<select value={draft.color} onChange={e => setDraft({ ...draft, color: e.target.value })}>{MEMBER_COLORS.map((c, i) => <option value={c} key={c}>{['蓝色', '青绿', '玫瑰', '金色', '紫色', '珊瑚'][i]}</option>)}</select></label>
          <div className="groups-fields"><label>第 1 周周一<input type="date" value={draft.snapshot.termStartsOn} onChange={e => setDraft({ ...draft, snapshot: { ...draft.snapshot, termStartsOn: e.target.value } })} /></label><label>正式开课日<input type="date" value={draft.snapshot.teachingStartsOn} onChange={e => setDraft({ ...draft, snapshot: { ...draft.snapshot, teachingStartsOn: e.target.value } })} /></label></div>
          <div className="groups-fields"><label>确认数据覆盖从<input type="date" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label><label>到（含当天）<input type="date" value={draft.through} onChange={e => setDraft({ ...draft, through: e.target.value })} /></label></div>
          <p className="groups-muted">覆盖范围内无课程才算空闲；范围外一律未知。请按实际学期确认，不要把不完整课表当作完整学期。</p>
          <details><summary>核对 / 调整成员作息时间</summary>
            <label>作息方案<select value={draft.snapshot.activePresetId} onChange={e => setDraft({ ...draft, snapshot: { ...draft.snapshot, activePresetId: e.target.value } })}>{draft.snapshot.presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {draft.snapshot.presets.find(p => p.id === draft.snapshot.activePresetId)?.periods.map(period => <div className="groups-fields" key={period.index}><span>第 {period.index} 节</span>{(['start', 'end'] as const).map(field => <input key={field} type="time" aria-label={`第${period.index}节${field === 'start' ? '开始' : '结束'}`} value={period[field]} onChange={e => setDraft({ ...draft, snapshot: { ...draft.snapshot, presets: draft.snapshot.presets.map(p => p.id !== draft.snapshot.activePresetId ? p : { ...p, periods: p.periods.map(t => t.index !== period.index ? t : { ...t, [field]: e.target.value }) }) } })} />)}</div>)}
          </details>
          {draft.binding && <p className="groups-notice">已绑定本机账号。密码只由现有系统保险库保存，不写入成员课表或分享文件。</p>}
          <div className="groups-actions"><button className="soft-button" onClick={() => setDraft(undefined)}>取消</button><button className="primary-button" disabled={busy} onClick={() => void saveDraft()}>确认保存</button></div>
        </> : ready && <>
          <div className="groups-fields"><label>课表小组<select value={group?.id ?? ''} onChange={e => setGroupId(e.target.value)}>{!state.groups.length && <option value="">请先创建小组</option>}{state.groups.map(g => <option key={g.id} value={g.id}>{g.name} · {g.members.length} 人</option>)}</select></label><label>新小组名称<input maxLength={40} value={groupName} placeholder="宿舍 / 学习小组" onChange={e => setGroupName(e.target.value)} /></label><button className="soft-button" disabled={busy || state.groups.length >= 20} onClick={() => void createGroup()}>创建小组</button></div>
          {group && <>
            <div className="groups-tabs" aria-label="多人课表视图">{(['compare', 'free', 'manage'] as const).map(tab => <button key={tab} aria-pressed={mode === tab} className={mode === tab ? 'active' : ''} onClick={() => setMode(tab)}>{({ compare: '课表对照', free: '找共同时间', manage: '成员管理' })[tab]}</button>)}</div>
            <div className="groups-members">
              {self && <label className="member-chip"><input type="checkbox" checked={includeMe} onChange={e => setIncludeMe(e.target.checked)} />我 · 主课表</label>}
              {group.members.map(m => <label key={m.id} className="member-chip" style={{ borderColor: m.color }}><input type="checkbox" checked={selected.includes(m.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, m.id] : ids.filter(id => id !== m.id))} />{m.name}</label>)}
              {!group.members.length && <p>还没有好友课表，请到“成员管理”添加。</p>}
            </div>
            {mode === 'manage' ? <>
              <div className="groups-actions"><button className="soft-button" disabled={busy || !groupName.trim()} onClick={() => void run(() => change(s => ({ ...s, groups: s.groups.map(g => g.id === group.id ? { ...g, name: groupName.trim() } : g) })))}>使用上方名称重命名小组</button><button className="soft-button" disabled={busy} onClick={() => {
                if (confirmDelete !== group.id) { setConfirmDelete(group.id); return; }
                void run(async () => { await change(s => ({ ...s, groups: s.groups.filter(g => g.id !== group.id) })); setConfirmDelete(''); setMessage('小组及其成员副本已移除；账号、主课表和已保存活动不受影响'); });
              }}>{confirmDelete === group.id ? '确认移除整个小组' : '移除小组'}</button></div>
              <section className="group-card"><h3>添加成员</h3><p>分享文件不需要账号；账号登录须由好友本人操作或取得其授权。</p>
                <div className="groups-actions"><button className="soft-button" disabled={busy || group.members.length >= 20} onClick={() => { setUpdating(undefined); file.current?.click(); }}><Icon name="upload" />导入分享文件</button>
                  <button className="soft-button" disabled={!self} onClick={() => self && downloadText(encodeMemberShare(self), '我的课表-分享.json', 'application/json')}>分享我的课表</button>
                  <button className="soft-button" disabled={!self} onClick={() => self && downloadText(encodeMemberShare(self, true), '我的忙闲时间.json', 'application/json')}>仅分享我的忙闲</button></div>
                <label className="groups-check"><input type="checkbox" checked={authorized} onChange={e => setAuthorized(e.target.checked)} />好友本人登录，或已授权我在本机保存账号和课表</label>
                <button className="primary-button" disabled={!native || !authorized || busy || group.members.length >= 20} onClick={() => { setUpdating(undefined); setWizard(true); }}>登录账号添加</button>
                {!native && <p className="groups-muted">账号登录需要 Android 或 Windows 原生版；浏览器预览可使用分享文件。</p>}
              </section>
              {group.members.map(m => <section key={m.id} className="group-card" style={{ borderInlineStart: `4px solid ${m.color}` }}><h3>{m.name}</h3><p>{m.snapshot.courses.length} 条课程 · {m.binding ? '已绑定账号' : '文件课表'}</p><p className="groups-muted">数据覆盖 {m.from} — {m.through}<br />更新于 {new Date(m.updatedAt).toLocaleString()}<br />最近检查：{m.checkedAt ? new Date(m.checkedAt).toLocaleString() : '未检查'}<br />最近成功：{m.successAt ? new Date(m.successAt).toLocaleString() : '暂无'}</p>
                {m.syncMessage && <p role="status">{m.syncMessage}</p>}
                <div className="groups-actions"><button className="soft-button" onClick={() => setDraft(m)}>编辑信息 / 作息</button><button className="soft-button" onClick={() => { setUpdating(m.id); file.current?.click(); }}>用文件更新</button><button className="soft-button" onClick={() => downloadText(encodeMemberShare(m), `成员课表-${m.id}.json`, 'application/json')}>分享</button>
                  {m.binding && <button className="soft-button" disabled={!authorized || !native || busy} onClick={() => { setUpdating(m.id); setWizard(true); }}>重新登录导入</button>}
                  {m.binding?.schoolId === 'ndnu' && <button className="soft-button" disabled={!!syncing || busy} onClick={() => void run(() => checkMember(m))}>{syncing === m.id ? '检查中…' : '立即检查'}</button>}
                  {m.previous && <button className="soft-button" disabled={busy} onClick={() => void run(async () => { await replaceMember({ ...m, snapshot: m.previous!, ...(m.previousCoverage ?? {}), previous: undefined, previousCoverage: undefined, daily: false, updatedAt: new Date().toISOString(), syncMessage: '已恢复更新前课表，并暂停自动检查' }); })}>撤销上次更新</button>}
                  <button className="soft-button" disabled={busy} onClick={() => {
                    if (confirmDelete !== m.id) { setConfirmDelete(m.id); return; }
                    void run(async () => { await change(s => ({ ...s, groups: s.groups.map(g => g.id === group.id ? { ...g, members: g.members.filter(x => x.id !== m.id) } : g) })); setConfirmDelete(''); setMessage('已移除此成员课表；原教务账号及系统保险库未删除'); });
                  }}>{confirmDelete === m.id ? '确认移除课表' : '移除成员'}</button></div>
                {m.binding?.schoolId === 'ndnu' && <label className="groups-check"><input type="checkbox" checked={m.daily} disabled={busy} onChange={e => void run(() => replaceMember({ ...m, daily: e.target.checked }))} />{getRuntimeCapabilities().platform === 'android' ? '每日后台自动登录并检查课表（测试）' : '应用内每日自动检查并更新'}</label>}
                {m.binding && <p className="groups-muted">{m.binding.schoolId !== 'ndnu' ? '该网站暂需重新登录导入更新。' : getRuntimeCapabilities().platform === 'android' ? '需先在登录页保存账号密码。使用独立加密凭据自动检查，省电限制可能延迟；验证码或登录失败时暂停并保留旧课表。关闭此开关可停止每日检查。' : 'Windows 当前需打开应用并保持登录会话有效。'} 异常或大量删课不会自动覆盖。</p>}
                {controller.backgroundError && <p role="alert" className="groups-muted">{controller.backgroundError}</p>}
              </section>)}
            </> : <>
              <div className="groups-fields"><label>{mode === 'free' ? '开始日期' : '查看日期'}<input type="date" value={date} onChange={e => { setDate(e.target.value); if (e.target.value > through) setThrough(e.target.value); }} /></label>{mode === 'free' && <label>结束日期<input type="date" value={through} onChange={e => setThrough(e.target.value)} /></label>}<label>每天从<input type="time" value={start} onChange={e => setStart(e.target.value)} /></label><label>到<input type="time" value={end} onChange={e => setEnd(e.target.value)} /></label></div>
              {mode === 'free' && <><div className="groups-fields"><label>活动时长（分钟）<input type="number" min={15} max={720} step={15} value={duration} onChange={e => setDuration(Number(e.target.value))} /></label><label>课前后缓冲（分钟）<input type="number" min={0} max={120} value={buffer} onChange={e => setBuffer(Number(e.target.value))} /></label><label>参与人数<select value={minimum} onChange={e => setMinimum(Number(e.target.value))}><option value={0}>全员</option>{members.map((_, i) => <option key={i} value={i + 1}>至少 {i + 1} 人</option>)}</select></label></div><label className="groups-check"><input type="checkbox" checked={lunch} onChange={e => setLunch(e.target.checked)} />避开午休 12:00—14:00</label><label>活动名称<input maxLength={80} value={activityTitle} onChange={e => setActivityTitle(e.target.value)} /></label></>}
              <p className="groups-muted">只根据已录入安排计算；未覆盖日期或缺失作息标为未知。相同时间有课不代表是同一门课。</p>
              {result.error && <p role="alert">{result.error}</p>}
              {mode === 'compare' && <div className="group-agendas">{members.map(m => {
                const day = memberDay(m, date);
                return <section className="group-card" key={m.id} style={{ borderTop: `4px solid ${m.color}` }}><h3>{m.name}</h3>{!day.known ? <p>数据未知，请补全该日期的课表 / 作息</p> : !day.slots.length ? <p>当天无已录入课程</p> : day.slots.map((s, i) => <div className="member-course" key={i}><strong>{timeOf(s.start)}—{timeOf(s.end)}</strong><span>{s.title}</span><small>{[s.location, s.teacher].filter(Boolean).join(' · ')}</small></div>)}</section>;
              })}</div>}
              <h3>{mode === 'free' ? '推荐可用时段' : '当天忙闲差异'}</h3>
              {mode === 'compare' && commonCourses.length > 0 && <section className="group-card"><h3>同名课程对照</h3>{commonCourses.map(c => <p key={c.title}><strong>{c.title}</strong> · {names(c.memberIds)}<br /><small>{c.matchingDetails ? '时间、教师和教室一致，可能是同一教学班' : '仅名称相同，不能认定为同一教学班'}</small></p>)}</section>}
              {!result.error && !result.slots.length && <p>没有符合条件的时段，可调整日期、参与人数或时长。</p>}
              {result.slots.slice(0, 150).map((s, i) => <section key={`${s.date}-${s.start}-${i}`} className={`group-slot ${s.free.length === members.length ? 'all-free' : ''}`}><div><strong>{mode === 'free' ? `${s.date} · ` : ''}{timeOf(s.start)}—{timeOf(s.end)}</strong><p>{s.free.length === members.length ? '全员空闲' : s.free.length ? `空闲：${names(s.free)}` : '没有已确认空闲的成员'}</p>{s.busy.length > 0 && <small>有课 / 占用：{names(s.busy)}</small>}{s.unknown.length > 0 && <small>数据未知：{names(s.unknown)}</small>}</div>{mode === 'free' && <button className="soft-button" disabled={busy} onClick={() => void makeActivity(s)}>安排 {duration} 分钟</button>}</section>)}
              {result.slots.length > 150 && <p>只展示前 150 个时段，请缩小日期范围。</p>}
              {state.activities.length > 0 && <><h3>已安排活动（本机）</h3>{state.activities.slice(-20).reverse().map(a => <section className="group-card" key={a.id}><strong>{a.title}</strong><p>{a.date} {timeOf(a.start)}—{timeOf(a.end)} · {a.participants.join('、')}</p><div className="groups-actions"><button className="soft-button" onClick={() => downloadText(activityIcs(a), `活动-${a.id}.ics`, 'text/calendar;charset=utf-8')}>导出日历邀请</button><button className="soft-button" disabled={busy} onClick={() => void run(() => change(s => ({ ...s, activities: s.activities.filter(x => x.id !== a.id) })))}>删除活动</button></div></section>)}</>}
            </>}
          </>}
        </>}
        <input ref={file} hidden type="file" accept=".json,application/json" onChange={e => {
          const selectedFile = e.target.files?.[0]; e.target.value = '';
          if (selectedFile) void run(async () => { if (selectedFile.size > 4 * 1024 * 1024) throw new Error('文件超过 4 MB'); receive(decodeMemberShare(await selectedFile.text())); });
        }} />
      </div>
    </DialogSurface>
    <Presence>{wizard && <ImportWizard ref={wizardRef} activeAccountId={group?.members.find(m => m.id === updating)?.binding?.accountId}
      onClose={() => setWizard(false)} onStartManual={() => { setWizard(false); setMessage('请先在主课表手动录入，再通过分享文件添加成员'); }}
      onStartCalendarImport={() => { setWizard(false); setMessage('请先把日历导入为课表，再导出课表分享文件添加成员'); }}
      onRestore={snapshot => { try { receive(createMember('新成员', snapshot)); } catch (e) { setMessage(String(e)); setWizard(false); } }}
      onImported={(school, account, courses, _keepLocal, term) => {
        const old = group?.members.find(m => m.id === updating);
        const next = createMember(old?.name || account.label || '新成员', { courses, presets: old?.snapshot.presets ?? defaultPresets, activePresetId: old?.snapshot.activePresetId ?? 'summer', ...term, schoolId: school.id, schoolName: school.name });
        next.binding = { schoolId: school.id, accountId: account.id, loginUrl: school.loginUrl! };
        next.successAt = next.updatedAt;
        receive(next);
      }} />}</Presence>
  </>;
});
