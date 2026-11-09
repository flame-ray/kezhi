export interface LocalAccountProfile {
  id: string;
  schoolId: string;
  loginName: string;
  label: string;
  createdAt: string;
  /** The chosen school entry point; never a default inferred for another school. */
  loginUrl?: string;
  /** Last successfully imported timetable page, within the saved school origin. */
  scheduleUrl?: string;
}
