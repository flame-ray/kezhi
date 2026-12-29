import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { importExamPreference } from '../exams/examSyncSettings';
import type { LocalAccountProfile } from "../domain/account";
import { alignImportedWeeks, inferStudentGrade, suggestAcademicCalendar } from "../domain/academicCalendar";
import type { CourseMeeting, ScheduleSnapshot, StudentGrade } from "../domain/schedule";
import { normalizeTeachingStartKey, normalizeTermStartKey } from "../domain/termDate";
import { createLocalAccount, loadLocalAccounts, updateLocalAccount } from "../importing/accountStore";
import { parseScheduleBackup } from "../importing/backupImport";
import { resolveSchoolLoginUrl, schoolCatalog, type SchoolDefinition } from "../importing/schoolCatalog";
import { parseZhengfangSchedule, type ScheduleAdapterResult } from "../importing/zhengfangAdapter";
import { parsePortalSchedule } from "../importing/portalScheduleAdapter";
import { resolvePortalWeekReview, type PortalWeekReview, type PortalWeekDecision } from "../importing/portalWeekReview";
import { PortalWeekReviewPanel } from "./PortalWeekReviewPanel";
import { deleteLoginCredential, fetchSchoolSchedule, getLoginCredentialStatus, getSchoolLoginStatus, hideSchoolLogin, openSchoolLogin, readPortalPageSnapshot, saveLoginCredential } from "../platform/tauriBridge";
import { getRuntimeCapabilities } from "../platform/runtime";
import { Icon } from "../ui/Icon";
import { DialogSurface } from "../ui/DialogSurface";
import { MotionRegion } from "../ui/Motion";
import "./import-connection.css";

interface ImportWizardProps {
  activeAccountId?: string;
  initialTerm?: { academicYear: number; semester: 1 | 2; studentGrade: StudentGrade; termStartsOn: string; teachingStartsOn: string };
  onImported: (
    school: SchoolDefinition,
    account: LocalAccountProfile,
    courses: CourseMeeting[],
    keepLocal: boolean,
    term: { academicYear: number; semester: 1 | 2; studentGrade: StudentGrade; termStartsOn: string; teachingStartsOn: string },
    autoExams: boolean,
  ) => void;
  onRestore: (snapshot: ScheduleSnapshot) => void;
  onStartCalendarImport: () => void;
  onStartManual: () => void;
  onClose: () => void;
}

type LoginState = "idle" | "saving" | "opening" | "checking" | "connected";

const initialSchool = schoolCatalog.find((item) => item.id === "zf-generic") ?? schoolCatalog[schoolCatalog.length - 1];

export function ImportWizard({ activeAccountId, initialTerm, onImported, onRestore, onStartCalendarImport, onStartManual, onClose }: ImportWizardProps) {
  const [step, setStep] = useState(1);
  const [schoolUrl, setSchoolUrl] = useState("");
  const [urlError, setUrlError] = useState<string>();
  const [school, setSchool] = useState<SchoolDefinition>(initialSchool);
  const [accounts, setAccounts] = useState<LocalAccountProfile[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [selectedAccountId, setSelectedAccountId] = useState(activeAccountId ?? "new");
  const [accountLabel, setAccountLabel] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [rememberPassword, setRememberPassword] = useState(true);
  const [credentialSaved, setCredentialSaved] = useState(false);
  const [credentialChecking, setCredentialChecking] = useState(false);
  const [editingPassword, setEditingPassword] = useState(false);
  const credentialQuery = useRef(0);
  const loginRequestInFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [activeAccount, setActiveAccount] = useState<LocalAccountProfile>();
  const [loginState, setLoginState] = useState<LoginState>("idle");
  const [loginError, setLoginError] = useState<string>();
  const initialAcademicYear = useMemo(() => {
    const today = new Date();
    return initialTerm?.academicYear ?? (today.getMonth() >= 6 ? today.getFullYear() : today.getFullYear() - 1);
  }, []);
  const [academicYear, setAcademicYear] = useState(initialAcademicYear);
  const [semester, setSemester] = useState<1 | 2>(initialTerm?.semester ?? 1);
  const initialCalendar = useMemo(() => suggestAcademicCalendar({ schoolId: initialSchool.id, academicYear: initialAcademicYear, semester: 1, studentGrade: 1 }), [initialAcademicYear]);
  const [studentGrade, setStudentGrade] = useState<StudentGrade>(initialTerm?.studentGrade ?? initialCalendar.studentGrade);
  const [termStartsOn, setTermStartsOn] = useState(initialTerm?.termStartsOn ?? initialCalendar.termStartsOn);
  const [teachingStartsOn, setTeachingStartsOn] = useState(initialTerm?.teachingStartsOn ?? initialCalendar.teachingStartsOn);
  const [analyzing, setAnalyzing] = useState(false);
  const [readError, setReadError] = useState<string>();
  const [connectionWarning, setConnectionWarning] = useState<string>();
  const [adapterResult, setAdapterResult] = useState<ScheduleAdapterResult>();
  const [weekReviews, setWeekReviews] = useState<PortalWeekReview[]>([]);
  const [weekDecisions, setWeekDecisions] = useState<Record<string, PortalWeekDecision>>({});
  const reviewed = useMemo(() => {
    const courses = [...(adapterResult?.courses ?? [])];
    let unresolved = 0, skipped = 0;
    for (const review of weekReviews) {
      const decision = weekDecisions[review.course.id];
      if (decision?.skip) { skipped++; continue; }
      const course = resolvePortalWeekReview(review, decision?.text ?? "");
      if (course) courses.push(course); else unresolved++;
    }
    return { courses, unresolved, skipped };
  }, [adapterResult, weekReviews, weekDecisions]);
  const [weekOffsetApplied, setWeekOffsetApplied] = useState(0);
  const [keepLocal, setKeepLocal] = useState(true);
  const [autoExams, setAutoExams] = useState(true);
  const [restoreError, setRestoreError] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  const capabilities = getRuntimeCapabilities();
  const schoolSupported = capabilities.schoolLogin !== "unavailable";
  const loginCapable = schoolSupported;
  const loginPurpose = school.id === "ndnu" ? "schedule" as const : "schedule-page" as const;
  const embeddedLogin = capabilities.schoolLogin === "embedded-window";
  const manualImportFlow = !loginCapable;
  const wizardSteps = manualImportFlow
    ? ["填写网址", "保存账号", "导入课表"]
    : ["填写网址", "安全登录", "读取课表", "确认导入"];
  const schoolAccounts = useMemo(() => accounts.filter((account) => account.schoolId === school.id), [accounts, school.id]);
  const accountLoginName = activeAccount?.loginName
    || schoolAccounts.find((account) => account.id === selectedAccountId)?.loginName
    || loginName;
  const calendarRecommendation = useMemo(() => suggestAcademicCalendar({
    schoolId: school.id,
    academicYear,
    semester,
    loginName: accountLoginName,
    studentGrade,
  }), [accountLoginName, academicYear, school.id, semester, studentGrade]);

  const goBack = useCallback(() => {
    if (step > 1) setStep((current) => Math.max(1, current - 1));
    else onClose();
  }, [onClose, step]);


  const applyCalendarSuggestion = (nextYear: number, nextSemester: 1 | 2, nextGrade: StudentGrade, schoolId = school.id) => {
    const suggestion = suggestAcademicCalendar({ schoolId, academicYear: nextYear, semester: nextSemester, studentGrade: nextGrade });
    setStudentGrade(suggestion.studentGrade);
    setTermStartsOn(suggestion.termStartsOn);
    setTeachingStartsOn(suggestion.teachingStartsOn);
  };

  const applyAccountCalendar = (account: LocalAccountProfile) => {
    if (initialTerm && account.id === activeAccountId) return;
    applyCalendarSuggestion(academicYear, semester, inferStudentGrade(academicYear, account.loginName) ?? studentGrade, account.schoolId);
  };

  const chooseSavedConnection = (account: LocalAccountProfile, advance = true) => {
    const savedSchool = account.loginUrl ? resolveSchoolLoginUrl(account.loginUrl) : undefined;
    setSelectedAccountId(account.id);
    setActiveAccount(undefined);
    setLoginName(account.loginName);
    setAccountLabel(account.label);
    setPassword("");
    setEditingPassword(false);
    setLoginState("idle");
    setLoginError(undefined);
    if (savedSchool?.id === account.schoolId) {
      setSchool(savedSchool);
      setSchoolUrl(savedSchool.loginUrl!);
      setUrlError(undefined);
      if (advance) { applyAccountCalendar(account); setStep(2); }
    } else {
      setSchool(schoolCatalog.find(item => item.id === account.schoolId) ?? initialSchool);
      setSchoolUrl("");
      setUrlError("这个旧账号还没有保存网站，请补充一次登录网址；账号和已存密码会继续保留。");
      setStep(1);
    }
  };

  useEffect(() => {
    let cancelled = false;
    loadLocalAccounts()
      .then((storedAccounts) => {
        if (!cancelled) {
          setAccounts(storedAccounts);
          const saved = storedAccounts.find(account => account.id === activeAccountId)
            ?? (storedAccounts.length === 1 ? storedAccounts[0] : undefined);
          if (saved) chooseSavedConnection(saved, false);
        }
      })
      .catch((error) => {
        if (!cancelled) setLoginError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setAccountsLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const generation = ++credentialQuery.current;
    setPassword("");
    setEditingPassword(false);
    if (!loginCapable || selectedAccountId === "new") {
      setCredentialSaved(false);
      setCredentialChecking(false);
      return;
    }
    let cancelled = false;
    setCredentialChecking(true);
    getLoginCredentialStatus({ schoolId: school.id, accountId: selectedAccountId })
      .then((status) => { if (!cancelled && generation === credentialQuery.current) setCredentialSaved(status.saved); })
      .catch((error) => { if (!cancelled && generation === credentialQuery.current) setLoginError(error instanceof Error ? error.message : String(error)); })
      .finally(() => { if (!cancelled && generation === credentialQuery.current) setCredentialChecking(false); });
    return () => { cancelled = true; };
  }, [loginCapable, school.id, selectedAccountId]);

  useEffect(() => {
    if (!embeddedLogin || loginState !== "opening" || !activeAccount) return;
    let cancelled = false;
    let checking = false;
    const request = { schoolId: school.id, accountId: activeAccount.id, loginUrl: school.loginUrl, purpose: loginPurpose };
    const pollStatus = async () => {
      if (checking) return;
      checking = true;
      try {
        const status = await getSchoolLoginStatus(request);
        if (cancelled) return;
        if (status.authenticated) {
          setLoginError(undefined);
          setLoginState("connected");
          await hideSchoolLogin(request);
          if (!cancelled) setStep(3);
        } else if (!status.windowOpen) {
          setLoginState("idle");
          setLoginError("登录页已关闭，请重新打开并完成登录。");
        }
      } catch (error) {
        if (!cancelled) {
          setLoginState("idle");
          setLoginError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        checking = false;
      }
    };
    const firstCheck = window.setTimeout(() => void pollStatus(), 650);
    const interval = window.setInterval(() => void pollStatus(), 650);
    return () => {
      cancelled = true;
      window.clearTimeout(firstCheck);
      window.clearInterval(interval);
    };
  }, [activeAccount, embeddedLogin, loginState, school.id, school.loginUrl, loginPurpose]);

  const continueFromSchoolUrl = () => {
    const nextSchool = resolveSchoolLoginUrl(schoolUrl);
    if (!nextSchool) {
      setUrlError("请输入有效的 HTTPS 教务系统网址");
      return;
    }
    setUrlError(undefined);
    const matchingAccount = accounts.find(account => account.id === selectedAccountId && account.schoolId === nextSchool.id);
    if (nextSchool.loginUrl !== school.loginUrl) {
      setActiveAccount(undefined);
      setLoginState("idle");
      setLoginError(undefined);
    }
    if (!matchingAccount && nextSchool.id !== school.id) {
      setSelectedAccountId("new");
      setAccountLabel("");
      setLoginName("");
      setPassword("");
      setCredentialSaved(false);
      setActiveAccount(undefined);
      setLoginState("idle");
      setLoginError(undefined);
    }
    setSchool(nextSchool);
    setSchoolUrl(nextSchool.loginUrl ?? schoolUrl.trim());
    if (!(matchingAccount?.id === activeAccountId && initialTerm)) applyCalendarSuggestion(academicYear, semester, studentGrade, nextSchool.id);
    setStep(2);
  };

  const resolveAccount = async (): Promise<LocalAccountProfile> => {
    const existing = accounts.find((account) => account.id === selectedAccountId && account.schoolId === school.id);
    if (existing) {
      const updated = await updateLocalAccount({ ...existing, loginName: existing.loginName || loginName.trim(), loginUrl: school.loginUrl });
      setAccounts(current => current.map(account => account.id === updated.id ? updated : account));
      return updated;
    }
    const created = await createLocalAccount(
      school.id,
      loginName,
      accountLabel || `账号 ${schoolAccounts.length + 1}`,
      { loginUrl: school.loginUrl },
    );
    setAccounts((current) => [...current, created]);
    setSelectedAccountId(created.id);
    return created;
  };

  const launchLogin = async () => {
    if (loginRequestInFlight.current) return;
    setLoginError(undefined);
    if (!loginCapable) {
      setLoginError(
        "当前环境无法隔离学校登录会话，请使用 Windows 或 Android 原生版。",
      );
      return;
    }
    loginRequestInFlight.current = true;
    setLoginState("saving");
    try {
      if (password && !accountLoginName.trim()) throw new Error("保存密码时请填写对应账号；也可以清空密码，直接进入学校网页登录。");
      const account = await resolveAccount();
      if (!mounted.current) return;
      setActiveAccount(account);
      applyAccountCalendar(account);
      if (rememberPassword && password) {
        await saveLoginCredential({ schoolId: school.id, accountId: account.id, username: account.loginName, password });
        credentialQuery.current++;
        setCredentialChecking(false);
        setCredentialSaved(true);
        setEditingPassword(false);
        setPassword("");
      } else if (!rememberPassword && credentialSaved) {
        await deleteLoginCredential({ schoolId: school.id, accountId: account.id });
        credentialQuery.current++;
        setCredentialChecking(false);
        setCredentialSaved(false);
      }
      if (!mounted.current) return;
      await openSchoolLogin({ schoolId: school.id, accountId: account.id, loginUrl: school.loginUrl, purpose: loginPurpose });
      if (mounted.current) setLoginState("opening");
    } catch (error) {
      if (mounted.current) { setLoginState("idle"); setLoginError(error instanceof Error ? error.message : String(error)); }
    } finally { loginRequestInFlight.current = false; }
  };

  const removeSavedCredential = async () => {
    if (selectedAccountId === "new") return;
    setLoginError(undefined);
    try {
      await deleteLoginCredential({ schoolId: school.id, accountId: selectedAccountId });
      credentialQuery.current++;
      setCredentialChecking(false);
      setCredentialSaved(false);
      setPassword("");
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : String(error));
    }
  };

  const saveAccountOnly = async () => {
    setLoginError(undefined);
    try {
      const account = await resolveAccount();
      setActiveAccount(account);
      applyAccountCalendar(account);
      setStep(3);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : String(error));
    }
  };

  const checkLogin = async () => {
    if (!activeAccount) return;
    setLoginError(undefined);
    setLoginState("checking");
    try {
      const status = await getSchoolLoginStatus({ schoolId: school.id, accountId: activeAccount.id, loginUrl: school.loginUrl, purpose: loginPurpose });
      if (!status.windowOpen) {
        setLoginState("idle");
        setLoginError("登录窗口已关闭。请重新打开，完成登录后再检查。");
        return;
      }
      if (!status.authenticated) {
        setLoginState("opening");
        setLoginError(loginPurpose === "schedule-page" ? "请先在浏览器中登录并打开课表页，再点击导入或返回检查；仅打开学校首页还不能读取课表。" : "尚未检测到有效登录会话。请在学校页面完成登录，再返回这里检查。");
        return;
      }
      setLoginError(undefined);
      setLoginState("connected");
      await hideSchoolLogin({ schoolId: school.id, accountId: activeAccount.id, loginUrl: school.loginUrl, purpose: loginPurpose });
      if (embeddedLogin) setStep(3);
    } catch (error) {
      setLoginState("opening");
      setLoginError(error instanceof Error ? error.message : String(error));
    }
  };

  const restoreBackup = async (file?: File) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setRestoreError("备份文件不能超过 5 MB");
      return;
    }
    try {
      const snapshot = parseScheduleBackup(await file.text());
      onRestore(snapshot);
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : "无法读取备份文件");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const readSchedule = async () => {
    if (!activeAccount) return;
    setAnalyzing(true);
    setReadError(undefined);
    setConnectionWarning(undefined);
    try {
      let result: ScheduleAdapterResult;
      let pending: PortalWeekReview[] = [];
      let scheduleUrl: string | undefined;
      if (school.id === "ndnu") {
        const payload = await fetchSchoolSchedule({ schoolId: school.id, accountId: activeAccount.id, loginUrl: school.loginUrl, purpose: "schedule", academicYear, semester });
        result = parseZhengfangSchedule(payload.rows);
      } else {
        const request = { schoolId: school.id, accountId: activeAccount.id, loginUrl: school.loginUrl, purpose: loginPurpose };
        const snapshot = await readPortalPageSnapshot(request);
        const generic = parsePortalSchedule(snapshot);
        pending = generic.weekReviews;
        result = { courses: generic.courses, sourceRows: generic.sourceRows, warnings: generic.warnings };
        // The parser snapshot intentionally omits query/hash. The actual browser URL
        // preserves the selected term and SPA route for the next one-click refresh.
        const status = await getSchoolLoginStatus(request);
        scheduleUrl = status.currentUrl || snapshot.pageUrl;
      }
      if (result.courses.length === 0 && pending.length === 0) throw new Error(school.id === "ndnu" ? "该学期没有读取到有效课程，请确认学年和学期" : result.warnings.join("；") || "当前网页没有识别到课表。请返回上一步，重新打开浏览器并进入实际课表页面。");
      const aligned = alignImportedWeeks(result.courses, calendarRecommendation.importWeekOffset);
      if (scheduleUrl) {
        try {
          const saved = await updateLocalAccount({ ...activeAccount, loginUrl: school.loginUrl, scheduleUrl });
          setActiveAccount(saved);
          setAccounts(current => current.map(account => account.id === saved.id ? saved : account));
        } catch {
          setConnectionWarning("课程可以继续导入，但该课表页面网址未能保存；下次刷新可能需要在学校页面重新选择课表。");
        }
      }
      setWeekOffsetApplied(aligned.appliedOffset);
      setAdapterResult({ ...result, courses: aligned.courses });
      setWeekReviews(pending);
      setWeekDecisions({});
      if (embeddedLogin) {
        setAutoExams(importExamPreference({ schoolId: school.id, accountId: activeAccount.id, academicYear, semester }));
      }
      setStep(4);
    } catch (error) {
      setReadError(error instanceof Error ? error.message : String(error));
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <DialogSurface className="import-dialog" labelledBy="import-title" onClose={onClose} onBack={goBack}>
        <header className="dialog-header import-header">
          <div><span className="eyebrow">导入教务课表</span><h2 id="import-title">{["连接你的学校", "登录与账号", manualImportFlow ? "选择导入方式" : "确认教学日历", "确认你的课表"][step - 1]}</h2><p className="dialog-description">第 {step} 步，共 {wizardSteps.length} 步 · {wizardSteps[step - 1]}</p></div>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><Icon name="close" /></button>
        </header>
        <div className="wizard-steps" style={{ gridTemplateColumns: `repeat(${wizardSteps.length}, 1fr)` }}>{wizardSteps.map((label, index) => <div className={`${step === index + 1 ? "active" : ""} ${step > index + 1 ? "done" : ""}`} key={label}><i>{step > index + 1 ? <Icon name="check" /> : index + 1}</i><span>{label}</span></div>)}</div>

        <MotionRegion className="wizard-body" motionKey={step}>
          {step === 1 && <div className="url-entry-stage">
            {accounts.length > 0 && <section className="saved-connections" aria-label="已保存的学校账号"><div className="saved-connections-heading"><strong>继续使用已保存连接</strong><small>网站、账号和本机密码会自动复用</small></div>{accounts.map(account => <button type="button" className={`saved-connection ${selectedAccountId === account.id ? "selected" : ""}`} key={account.id} onClick={() => chooseSavedConnection(account)}><Icon name="school" /><span><strong>{account.label}{account.id === activeAccountId && <b>当前课表</b>}</strong><small>{account.loginUrl ? new URL(account.loginUrl).host : "尚未保存网站 · 补充一次即可"}</small><small>{account.loginName || "使用学校网页中保存的账号"}</small></span><Icon name="chevron-right" /></button>)}</section>}
            <label className={`school-url-field ${urlError ? "invalid" : ""}`}>
              <span className="school-url-box"><Icon name="shield" /><input aria-label="学校登录网址" type="url" inputMode="url" enterKeyHint="go" value={schoolUrl} disabled={accountsLoading} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(event) => { setSchoolUrl(event.target.value); setUrlError(undefined); }} onKeyDown={(event) => { if (event.key === "Enter") continueFromSchoolUrl(); }} placeholder="https://学校教务系统登录网址" /></span>
              <small>{accountsLoading ? "正在读取本机连接…" : "首次填写网站，登录时自动保存；之后不用重复输入"}</small>
            </label>
            {urlError && <div className="form-error url-error"><Icon name="warning" />{urlError}</div>}
            <button type="button" className="calendar-import-shortcut" onClick={onStartCalendarImport}><Icon name="calendar" /><span><strong>从日历文件导入</strong><small>支持 Outlook、Google Calendar 和手机日历导出的 ICS</small></span><Icon name="chevron-right" /></button>
          </div>}

          {step === 2 && <div className="login-stage">
            <div className="browser-preview"><div className="browser-bar"><i/><i/><i/><span><Icon name="shield" />{school.domain ?? "学校官方教务网站"}</span></div><div className="browser-content"><span className="large-school-icon"><Icon name="school" /></span><h3>{school.name}</h3><p>{loginState === "connected" ? "官方登录会话已建立，已保存凭据仍由系统保险库保护。" : loginState === "opening" || loginState === "checking" ? embeddedLogin ? "请在学校页面确认已填充信息，然后点击登录。" : "请在独立窗口确认已填充信息并登录，再返回课织检查状态。" : loginCapable ? embeddedLogin ? "将打开应用内学校官方登录页，并自动填充已保存账号密码。" : "登录将在独立的内置浏览器窗口中进行，并自动填充已保存凭据。" : "保存账号后，可以继续从备份导入或手动添加课程。"}</p>{loginState === "connected" && <span className="connected-badge"><Icon name="check" />已安全连接</span>}</div></div>
            <div className="login-side">
              <label className="account-session-field"><span>本地账号</span><select value={selectedAccountId} disabled={loginState !== "idle"} onChange={(event) => { const account = schoolAccounts.find(item => item.id === event.target.value); if (account?.loginUrl) chooseSavedConnection(account); else { setSelectedAccountId(event.target.value); setActiveAccount(undefined); setLoginName(account?.loginName ?? ""); setAccountLabel(account?.label ?? ""); setLoginError(undefined); } }}>{schoolAccounts.map((account) => <option value={account.id} key={account.id}>{account.label}</option>)}<option value="new">＋ 新账号</option></select></label>
              {selectedAccountId !== "new" && <div className="saved-account-name">已保存账号：{schoolAccounts.find((account) => account.id === selectedAccountId)?.loginName || "旧版账号未记录学号"}</div>}
              <div className="connection-summary"><span><Icon name="shield" /><strong>登录网站</strong></span><small>{school.loginUrl}</small>{credentialSaved && <p><Icon name="check" />账号密码已加密保存，无需重新输入</p>}</div>
              {(selectedAccountId === "new" || !schoolAccounts.find(account => account.id === selectedAccountId)?.loginName) && <label className="account-session-field"><span>学号 / 登录账号（选填）</span><input value={loginName} disabled={loginState !== "idle"} maxLength={80} autoCapitalize="none" autoCorrect="off" onChange={(event) => setLoginName(event.target.value)} placeholder="可直接在学校网页输入" /><small>留空也能打开登录页；需要保存密码时再填写账号</small></label>}
              {selectedAccountId === "new" && <label className="account-session-field"><span>账号备注</span><input value={accountLabel} disabled={loginState !== "idle"} maxLength={40} onChange={(event) => setAccountLabel(event.target.value)} placeholder={`账号 ${schoolAccounts.length + 1}`} /><small>例如“主账号”或“辅修账号”</small></label>}
              {loginCapable && (!credentialSaved || editingPassword) && <label className="account-session-field credential-password-field"><span>{credentialSaved ? "更换登录密码" : "登录密码"}</span><input type="password" value={password} disabled={loginState !== "idle" || credentialChecking} maxLength={256} autoComplete="current-password" onChange={(event) => { setPassword(event.target.value); setRememberPassword(true); }} placeholder={credentialChecking ? "正在检查本机密码…" : credentialSaved ? "留空保持原密码" : "首次输入，之后可直接更新课表"} /><small>需要自动重登时，请在这里保存一次。仅在学校网页输入的密码不会自动记录。</small></label>}
              {loginCapable && <div className="credential-actions"><label><input type="checkbox" checked={rememberPassword} disabled={loginState !== "idle"} onChange={(event) => setRememberPassword(event.target.checked)} /><span><strong>保存账号密码，供下次登录和刷新使用</strong><small>{credentialSaved ? "已保存 · 不必再次填写" : "首次保存后可直接使用"}</small></span></label>{credentialSaved && <div className="connection-credential-buttons"><button type="button" disabled={loginState !== "idle"} onClick={() => { setEditingPassword(value => !value); setPassword(""); }}>{editingPassword ? "取消更换" : "更换密码"}</button><button type="button" disabled={loginState !== "idle"} onClick={() => void removeSavedCredential()}>删除已保存密码</button></div>}</div>}
              <div className="security-copy"><Icon name="shield" /><div><strong>记住连接，下次直接更新</strong><span>登录网站和成功读取的课表页面会与账号一起保存。密码保存在系统保险库，刷新时由本机使用。网站要求验证码或额外验证时才需要你处理；其他时候无需重复输入网站、账号或密码。</span></div></div>
              {!loginCapable && <div className="runtime-warning"><Icon name="warning" />当前环境暂不读取学校登录会话，保存后仍可继续导入</div>}
              {loginError && <div className="form-error login-error"><Icon name="warning" />{loginError}</div>}
            </div>
          </div>}

          {step === 3 && manualImportFlow && <div className="android-import-stage"><span className="analyze-orbit"><Icon name="upload" /></span><h3>账号已保存，继续导入课表</h3><p>可导入 ICS 日历、恢复课织 JSON 备份，或直接手动添加课程。</p><input ref={fileInput} className="hidden-file-input" type="file" accept="application/json,.json" onChange={(event) => void restoreBackup(event.target.files?.[0])} /><div className="android-import-actions"><button className="restore-backup-button calendar-file-button" onClick={onStartCalendarImport}><Icon name="calendar" /><span><strong>导入 ICS 日历</strong><small>自动识别日期、周次和节次</small></span><Icon name="chevron-right" /></button><button className="restore-backup-button" onClick={() => fileInput.current?.click()}><Icon name="upload" /><span><strong>从课织备份恢复</strong><small>选择此前导出的 JSON 文件</small></span><Icon name="chevron-right" /></button><button className="restore-backup-button manual-import-button" onClick={onStartManual}><Icon name="plus" /><span><strong>手动添加课程</strong><small>从第一门课程开始创建本地课表</small></span><Icon name="chevron-right" /></button></div>{restoreError && <div className="form-error restore-error"><Icon name="warning" />{restoreError}</div>}</div>}
          {step === 3 && !manualImportFlow && <div className="analyze-stage">
            <span className={`analyze-orbit ${analyzing ? "running" : ""}`}><Icon name="calendar" /></span>
            <h3>{analyzing ? "正在读取学校课表…" : "确认你的教学日历"}</h3>
            <p>{analyzing ? "正在通过本机登录会话读取课程、周次、教师和教室。" : "课织会按学号识别年级，也允许你覆盖所有日期。"}</p>
            <div className="term-fields calendar-term-fields">
              <label><span>学年</span><input type="number" min={2000} max={2100} value={academicYear} disabled={analyzing} onChange={(event) => {
                const value = Number(event.target.value);
                const inferred = inferStudentGrade(value, accountLoginName) ?? studentGrade;
                setAcademicYear(value);
                applyCalendarSuggestion(value, semester, inferred);
              }} /></label>
              <label><span>学期</span><select value={semester} disabled={analyzing} onChange={(event) => {
                const value = Number(event.target.value) as 1 | 2;
                setSemester(value);
                applyCalendarSuggestion(academicYear, value, studentGrade);
              }}><option value={1}>第一学期</option><option value={2}>第二学期</option></select></label>
              <label><span>当前年级</span><select value={studentGrade} disabled={analyzing} onChange={(event) => applyCalendarSuggestion(academicYear, semester, Number(event.target.value) as StudentGrade)}>
                <option value={1}>大一</option><option value={2}>大二</option><option value={3}>大三</option><option value={4}>大四</option><option value={5}>大五 / 五年制</option>
              </select></label>
              <label><span>第 1 周周一</span><input type="date" value={termStartsOn} disabled={analyzing} onChange={(event) => {
                const value = normalizeTermStartKey(event.target.value);
                setTermStartsOn(value);
                setTeachingStartsOn((current) => normalizeTeachingStartKey(current, value));
              }} /></label>
              <label><span>正式上课日</span><input type="date" value={teachingStartsOn} disabled={analyzing} onChange={(event) => setTeachingStartsOn(normalizeTeachingStartKey(event.target.value, termStartsOn))} /></label>
            </div>
            <div className="calendar-recommendation">
              <Icon name="today" />
              <span><strong>{calendarRecommendation.source === "official" ? "学校校历建议" : "日期建议"}</strong><small>{inferStudentGrade(academicYear, accountLoginName) === studentGrade ? "已根据学号识别年级 · " : ""}{calendarRecommendation.description}</small></span>
              <button type="button" disabled={analyzing} onClick={() => applyCalendarSuggestion(academicYear, semester, studentGrade)}>恢复建议</button>
            </div>
            <div className="analysis-checks"><span><Icon name="check" />官方域名已校验</span><span><Icon name="check" />日期可稍后修改</span><span className={analyzing ? "checking" : "pending"}><Icon name="refresh" />{analyzing ? "正在解析" : "等待读取"}</span></div>
            {readError && <div className="form-error read-error"><Icon name="warning" />{readError}</div>}
          </div>}

          {step === 4 && adapterResult && <div className="import-review">
            {connectionWarning && <div className="review-warning" role="status"><Icon name="warning" /><span>{connectionWarning}</span></div>}
            <div className="review-summary"><span><strong>{reviewed.courses.length}</strong><small>可导入记录</small></span><span><strong>{reviewed.unresolved}</strong><small>待补充周次</small></span><span><strong>{reviewed.skipped}</strong><small>手动跳过</small></span></div>
            <div className="review-success"><Icon name="check" /><div><strong>已读取课程，请核对后导入</strong><span>共检查 {adapterResult.sourceRows} 行学校记录{weekOffsetApplied > 0 ? `，按大一校历将周次前移 ${weekOffsetApplied} 周` : ""}。不确定的周次必须补充或明确跳过。</span></div></div>
            {adapterResult.warnings.length > 0 && <div className="review-warning"><Icon name="warning" /><div><strong>解析提醒</strong>{adapterResult.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div></div>}
            <PortalWeekReviewPanel reviews={weekReviews} decisions={weekDecisions} onChange={(id, decision) => setWeekDecisions(current => ({ ...current, [id]: decision }))} />
            {reviewed.courses.length > 0 && <details className="portal-import-preview"><summary>核对将导入的 {reviewed.courses.length} 条课程</summary>{reviewed.courses.map(course => <article key={course.id}><strong>{course.title}</strong><small>周{"一二三四五六日"[course.day - 1]} · 第 {course.startPeriod}–{course.endPeriod} 节 · {course.location}</small><small>第 {course.weeks.join("、")} 周</small></article>)}</details>}
            {embeddedLogin && <label className="import-option">
              <input type="checkbox" checked={autoExams} onChange={event => setAutoExams(event.target.checked)} />
              <span><strong>自动获取本学期考试</strong>
                <small>导入后用当前学校账号查询考试时间、考场和座位。以后每天打开应用时检查一次，可在考试中心关闭。</small>
              </span>
            </label>}
            <label className="import-option"><input type="checkbox" checked={keepLocal} onChange={(event) => setKeepLocal(event.target.checked)} /><span><strong>保留本地课程</strong><small>关闭后将使用本次读取的学校课表替换当前课程</small></span></label>
          </div>}
        </MotionRegion>

        <footer className="dialog-footer wizard-footer">
          <button className="cancel-button" onClick={goBack}>{step > 1 ? "上一步" : "取消"}</button>
          {step === 1 && <button className="primary-button" disabled={accountsLoading || !schoolUrl.trim()} onClick={continueFromSchoolUrl}>继续<Icon name="arrow-right" /></button>}
          {step === 2 && loginState === "idle" && (loginCapable
            ? <button className="primary-button" disabled={accountsLoading || credentialChecking} onClick={() => void launchLogin()}>{accountsLoading || credentialChecking ? "正在读取本机连接…" : credentialSaved && !password ? "使用已保存账号登录" : password && rememberPassword ? "保存连接并登录" : "打开学校登录页"}</button>
            : <button className="primary-button" disabled={accountsLoading || (selectedAccountId === "new" && !loginName.trim())} onClick={() => void saveAccountOnly()}>{accountsLoading ? "正在读取账号…" : "保存并继续"}</button>)}
          {step === 2 && loginState === "saving" && <button className="primary-button" disabled aria-busy="true">正在保存并连接…</button>}
          {step === 2 && (loginState === "opening" || loginState === "checking") && <div className="footer-actions"><button className="soft-button" disabled={loginState === "checking"} onClick={() => void launchLogin()}>重新打开</button><button className="primary-button" disabled={loginState === "checking"} onClick={() => void checkLogin()}>{loginState === "checking" ? "正在检查…" : "我已完成登录"}</button></div>}
          {step === 2 && loginState === "connected" && <button className="primary-button" onClick={() => setStep(3)}>继续<Icon name="arrow-right" /></button>}
          {step === 3 && manualImportFlow && <button className="primary-button" onClick={onStartManual}>手动添加课程<Icon name="arrow-right" /></button>}
          {step === 3 && !manualImportFlow && activeAccount && <button className="primary-button" disabled={analyzing || academicYear < 2000 || academicYear > 2100} onClick={() => void readSchedule()}>{analyzing ? "读取中…" : "读取课表"}</button>}
          {step === 4 && activeAccount && adapterResult && <button className="primary-button" disabled={reviewed.unresolved > 0 || !reviewed.courses.length} onClick={() => { if (!reviewed.unresolved && reviewed.courses.length) onImported(school, activeAccount, reviewed.courses, keepLocal, { academicYear, semester, studentGrade, termStartsOn, teachingStartsOn }, embeddedLogin && autoExams); }}>{reviewed.unresolved ? `还有 ${reviewed.unresolved} 条待确认` : "确认导入"}</button>}
        </footer>
    </DialogSurface>
  );
}
