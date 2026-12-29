import { invoke } from "@tauri-apps/api/core";
import type { LocalAccountProfile } from "../domain/account";
import type { ScheduleSnapshot } from "../domain/schedule";
import type { PortalPageSnapshot } from "../selection/selectionAssistant";
export { isTauriRuntime } from "./runtime";

export interface SchoolLoginRequest {
  schoolId: string;
  accountId: string;
  loginUrl?: string;
  scheduleUrl?: string;
  purpose?: "schedule" | "schedule-page" | "selection" | "exam-page";
}

export interface LoginWindowInfo {
  windowLabel: string;
  reused: boolean;
}

export interface LoginStatus {
  windowOpen: boolean;
  authenticated: boolean;
  sessionCookieCount: number;
  currentUrl?: string;
  pageSnapshot?: string;
}

export interface ScheduleFetchRequest extends SchoolLoginRequest {
  academicYear: number;
  semester: 1 | 2;
}

export interface SchedulePayload {
  rows: unknown;
}

export interface LoginCredentialKey {
  schoolId: string;
  accountId: string;
}

export interface SaveLoginCredentialRequest extends LoginCredentialKey {
  username: string;
  password: string;
}

export interface LoginCredentialStatus {
  saved: boolean;
}

export function openSchoolLogin(request: SchoolLoginRequest): Promise<LoginWindowInfo> {
  return invoke<LoginWindowInfo>("open_school_login", { request });
}

export function prepareSchoolSession(request: SchoolLoginRequest): Promise<LoginWindowInfo> {
  return invoke<LoginWindowInfo>("prepare_school_session", { request });
}

export function getSchoolLoginStatus(request: SchoolLoginRequest): Promise<LoginStatus> {
  return invoke<LoginStatus>("school_login_status", { request });
}

export function hideSchoolLogin(request: SchoolLoginRequest): Promise<void> {
  return invoke<void>("hide_school_login", { request });
}

export function fetchSchoolSchedule(request: ScheduleFetchRequest): Promise<SchedulePayload> {
  return invoke<SchedulePayload>("fetch_school_schedule", { request });
}

/** Reopen the stored page and log in natively when needed; never returns passwords or cached snapshots. */
export function fetchSchoolExams(request: ScheduleFetchRequest, examUrl?: string) {
  return invoke<PortalPageSnapshot & { state: 'ready' | 'empty' }>('refresh_school_exams', { request, examUrl: examUrl ?? null });
}

/** Read only an explicitly confirmed exam result, never a cached timetable or browser cookies. */
export async function readExamsInBrowser(
  account: Pick<SchoolLoginRequest, 'schoolId' | 'accountId'>,
  loginUrl: string,
  current: () => boolean,
) {
  const request: SchoolLoginRequest = { schoolId:account.schoolId, accountId:account.accountId, loginUrl, purpose:'exam-page' };
  await openSchoolLogin(request);
  try {
    while (current()) {
      await new Promise<void>(resolve => window.setTimeout(resolve, 500));
      if (!current()) return;
      const state = await getSchoolLoginStatus(request);
      if (state.authenticated && state.pageSnapshot) {
        let page: Awaited<ReturnType<typeof fetchSchoolExams>>;
        try { page = JSON.parse(state.pageSnapshot); }
        catch { throw new Error('无法读取考试列表，请重新打开教务页'); }
        if (page?.state !== 'ready' || !Array.isArray(page.tables) || !page.tables.some(table=>table.rows?.length))
          throw new Error('没有读到个人考试，请在显示考试列表后重试');
        return page;
      }
      if (!state.windowOpen) return;
    }
  } finally {
    // Native close is scoped to this account and mode. The WebView may already be dismissed.
    await hideSchoolLogin(request).catch(() => undefined);
  }
}

export function refreshSavedSchoolPage(request: SchoolLoginRequest): Promise<PortalPageSnapshot> {
  return invoke<PortalPageSnapshot>('refresh_saved_school_page', { request });
}

export async function readPortalPageSnapshot(request: SchoolLoginRequest): Promise<PortalPageSnapshot> {
  const status = await getSchoolLoginStatus(request);
  if (!status.windowOpen && !status.pageSnapshot) throw new Error("学校页面已关闭，请重新打开教务系统");
  if (status.pageSnapshot) {
    try {
      const parsed = JSON.parse(status.pageSnapshot) as PortalPageSnapshot;
      if (parsed && typeof parsed.pageUrl === "string") return parsed;
    } catch {
      throw new Error("学校页面结构读取失败，请重新进入课表页");
    }
  }
  if (!status.currentUrl) throw new Error("没有读取到学校页面，请先进入课表页");
  return { pageUrl: status.currentUrl, title: new URL(status.currentUrl).hostname, headings: [], forms: [], links: [], resources: [] };
}

export function loadScheduleSnapshot(): Promise<ScheduleSnapshot | null> {
  return invoke<ScheduleSnapshot | null>("load_schedule_snapshot");
}

export function saveScheduleSnapshot(snapshot: ScheduleSnapshot): Promise<void> {
  return invoke<void>("save_schedule_snapshot", { snapshot });
}

export function loadStoredAccounts(): Promise<LocalAccountProfile[]> {
  return invoke<LocalAccountProfile[]>("load_local_accounts");
}

export function saveStoredAccount(account: LocalAccountProfile): Promise<void> {
  return invoke<void>("save_local_account", { account });
}

export function saveLoginCredential(request: SaveLoginCredentialRequest): Promise<void> {
  return invoke<void>("save_login_credential", { request });
}

export function getLoginCredentialStatus(request: LoginCredentialKey): Promise<LoginCredentialStatus> {
  return invoke<LoginCredentialStatus>("login_credential_status", { request });
}

export function deleteLoginCredential(request: LoginCredentialKey): Promise<void> {
  return invoke<void>("delete_login_credential", { request });
}
