import type { LocalAccountProfile } from "../domain/account";
import { isTauriRuntime, loadStoredAccounts, saveStoredAccount } from "../platform/tauriBridge";
import { resolveSchoolLoginUrl } from "./schoolCatalog";

const STORAGE_KEY = "kezhi.local-accounts.v1";

export interface AccountConnectionUrls {
  loginUrl?: string;
  scheduleUrl?: string;
}

function connectionUrls(schoolId: string, connection: AccountConnectionUrls): AccountConnectionUrls {
  const saved: AccountConnectionUrls = {};
  if (connection.loginUrl !== undefined) {
    if (typeof connection.loginUrl !== 'string' || connection.loginUrl.length > 2048) throw new Error('学校登录网址无效');
    const url = new URL(connection.loginUrl);
    const school = resolveSchoolLoginUrl(url.href);
    if (!school || school.id !== schoolId) throw new Error('登录网址与此账号所属学校不一致，请新建对应学校账号');
    saved.loginUrl = url.href;
  }
  if (connection.scheduleUrl !== undefined) {
    if (!saved.loginUrl || typeof connection.scheduleUrl !== 'string' || connection.scheduleUrl.length > 2048) throw new Error('请先保存学校登录网址');
    const page = new URL(connection.scheduleUrl);
    if (page.protocol !== 'https:' || page.username || page.password || page.origin !== new URL(saved.loginUrl).origin) throw new Error('课表网址必须属于已保存的学校网站');
    saved.scheduleUrl = page.href;
  }
  return saved;
}

function loadLegacyAccounts(): LocalAccountProfile[] {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value
      .map(normalizeAccount)
      .filter((account): account is LocalAccountProfile => account !== undefined);
  } catch {
    return [];
  }
}

export async function loadLocalAccounts(): Promise<LocalAccountProfile[]> {
  const legacy = loadLegacyAccounts();
  if (!isTauriRuntime()) return legacy;
  const stored = (await loadStoredAccounts()).map(normalizeAccount).filter((account): account is LocalAccountProfile => account !== undefined);
  if (stored.length > 0 || legacy.length === 0) return stored;
  await Promise.all(legacy.map((account) => saveStoredAccount(account)));
  return legacy;
}

export async function createLocalAccount(schoolId: string, loginName: string, label = loginName, connection: AccountConnectionUrls = {}): Promise<LocalAccountProfile> {
  const profile: LocalAccountProfile = {
    id: crypto.randomUUID(),
    schoolId,
    loginName: loginName.trim().slice(0, 80),
    label: label.trim().slice(0, 40) || "账号 1",
    createdAt: new Date().toISOString(),
    ...connectionUrls(schoolId, connection),
  };
  return updateLocalAccount(profile);
}

/** Upsert the public account profile only. Passwords belong exclusively in the native vault. */
export async function updateLocalAccount(account: LocalAccountProfile): Promise<LocalAccountProfile> {
  const normalized = normalizeAccount(account);
  if (!normalized) throw new Error('本地账号档案格式无效');
  const profile = { ...normalized, ...connectionUrls(account.schoolId, account) };
  if (isTauriRuntime()) {
    await saveStoredAccount(profile);
  } else {
    const accounts = loadLegacyAccounts();
    const index = accounts.findIndex(item => item.id === profile.id);
    if (index < 0) accounts.push(profile);
    else accounts[index] = profile;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(accounts));
  }
  return profile;
}

function normalizeAccount(value: unknown): LocalAccountProfile | undefined {
  if (!value || typeof value !== "object") return undefined;
  const account = value as Partial<LocalAccountProfile>;
  if (
    typeof account.id !== "string"
    || !/^[a-zA-Z0-9_-]{1,64}$/.test(account.id)
    || typeof account.schoolId !== "string"
    || !/^[a-zA-Z0-9_-]{1,64}$/.test(account.schoolId)
    || typeof account.label !== "string"
    || typeof account.createdAt !== "string"
  ) {
    return undefined;
  }
  let connection: AccountConnectionUrls = {};
  // A damaged/legacy URL must not make the account disappear or authorize a request.
  try { connection = connectionUrls(account.schoolId, account); } catch { /* Ask to reconnect when next used. */ }
  return {
    id: account.id,
    schoolId: account.schoolId,
    loginName: typeof account.loginName === "string" ? account.loginName.slice(0, 80) : "",
    label: account.label.trim().slice(0, 40) || '账号 1',
    createdAt: account.createdAt,
    ...connection,
  };
}
