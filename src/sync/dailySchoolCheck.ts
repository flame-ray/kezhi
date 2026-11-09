export const DAILY_SCHOOL_CHECK_KEY_PREFIX = 'kezhi.schedule.daily-check.v1:';
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Reserve the local calendar day before connecting, so failed logins count too. */
export class DailySchoolCheck {
  private readonly attempted = new Map<string, string>();
  private initialScope?: string;

  constructor(private readonly storage: () => StoragePort) {}

  begin(scope: string, options: { manual?: boolean; lastSyncAt?: string; now?: Date } = {}): boolean {
    const now = options.now ?? new Date();
    const day = localDay(now);
    const key = DAILY_SCHOOL_CHECK_KEY_PREFIX + encodeURIComponent(scope);
    this.initialScope ??= scope;

    if (!options.manual) {
      if (this.attempted.get(scope) === day) return false;
      try {
        const text = this.storage().getItem(key);
        if (text) {
          const record = JSON.parse(text);
          if (record?.version !== 1 || typeof record.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.day)) throw new Error('Invalid daily check record');
          if (record.day === day) {
            this.attempted.set(scope, day);
            return false;
          }
        }
      } catch {
        // Without durable history, automatic login could repeat on every launch.
        // A manual check remains available and can repair the record.
        this.attempted.set(scope, day);
        return false;
      }

      // Upgrade compatibility applies to the initially loaded account, never to
      // another account that inherits an old snapshot's lastSyncAt during a switch.
      const previous = options.lastSyncAt ? new Date(options.lastSyncAt) : undefined;
      if (scope === this.initialScope && previous && Number.isFinite(previous.getTime()) && localDay(previous) === day) {
        this.attempted.set(scope, day);
        try { this.storage().setItem(key, JSON.stringify({ version: 1, day, attemptedAt: previous.toISOString() })); } catch { /* Fail closed for automatic checks. */ }
        return false;
      }
    }

    this.attempted.set(scope, day);
    try {
      this.storage().setItem(key, JSON.stringify({ version: 1, day, attemptedAt: now.toISOString() }));
      return true;
    } catch {
      return options.manual === true;
    }
  }
}
