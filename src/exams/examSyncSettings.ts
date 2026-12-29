import { examScope, type SchoolTerm } from './schoolExams';

const prefix = (scope: string) => 'kezhi.exam.sync.' + scope;

export function readExamSettings(scope: string, fallback = true) {
  const defaults = { enabled: fallback, url: '', lastCheck: '' };
  if (!scope) return defaults;
  try {
    const key = prefix(scope);
    const auto = localStorage.getItem(key + '.auto');
    return {
      enabled: auto === null ? fallback : auto === 'true',
      url: localStorage.getItem(key + '.url') ?? '',
      lastCheck: (localStorage.getItem(key + '.lastCheck') ?? '').slice(0,120),
    };
  } catch { return { ...defaults, enabled: false }; }
}

export function importExamPreference(term: SchoolTerm) {
  return readExamSettings(examScope(term)).enabled;
}

export function setExamPreference(scope: string, enabled: boolean) {
  localStorage.setItem(prefix(scope) + '.auto', String(enabled));
}

export function saveExamUrl(scope: string, url: string) {
  localStorage.setItem(prefix(scope) + '.url', url);
}

// Keep only the time and a local summary. Never store school responses, URLs or error text here.
export function recordExamCheck(scope: string, summary: string) {
  const time = new Date().toLocaleString('zh-CN', {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const text = time + ' · ' + summary;
  try { localStorage.setItem(prefix(scope) + '.lastCheck', text); }
  catch { /* A missing receipt must not discard the imported exams. */ }
  return text;
}
