use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path, sync::Mutex, time::Duration};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScheduleSnapshot {
    pub courses: Vec<CourseMeeting>,
    pub presets: Vec<TimetablePreset>,
    pub active_preset_id: String,
    #[serde(default)]
    pub persistence_revision: u64,
    pub school_name: Option<String>,
    pub school_id: Option<String>,
    pub account_id: Option<String>,
    pub academic_year: Option<u16>,
    pub semester: Option<u8>,
    pub student_grade: Option<u8>,
    pub term_starts_on: Option<String>,
    pub teaching_starts_on: Option<String>,
    pub last_sync_at: Option<String>,
    #[serde(default)]
    pub reminder_settings: ReminderSettings,
    #[serde(default)]
    pub selection_assistant: serde_json::Value,
    #[serde(default)]
    pub grades: Vec<serde_json::Value>,
    #[serde(default)]
    pub exams: Vec<serde_json::Value>,
    #[serde(default)]
    pub course_exceptions: Vec<serde_json::Value>,
    #[serde(default)]
    pub import_backup: Option<serde_json::Value>,
    #[serde(default)]
    pub student_life: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReminderSettings {
    pub enabled: bool,
    pub default_minutes: u16,
}

impl Default for ReminderSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            default_minutes: 15,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CourseMeeting {
    pub id: String,
    pub course_code: String,
    pub title: String,
    pub teacher: String,
    pub location: String,
    pub day: u8,
    pub start_period: u8,
    pub end_period: u8,
    pub weeks: Vec<u8>,
    pub color: String,
    pub status: Option<String>,
    pub note: Option<String>,
    pub source: Option<String>,
    pub source_key: Option<String>,
    #[serde(default)]
    pub reminder_minutes: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TimetablePreset {
    pub id: String,
    pub name: String,
    pub periods: Vec<Period>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub(crate) struct Period {
    pub index: u8,
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalAccountProfile {
    pub id: String,
    pub school_id: String,
    #[serde(default)]
    pub login_name: String,
    pub label: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub login_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schedule_url: Option<String>,
}

pub(crate) struct ScheduleStore {
    connection: Mutex<Connection>,
}

impl ScheduleStore {
    #[cfg(test)]
    pub(crate) fn load_groups(&self) -> Result<Option<serde_json::Value>, String> {
        let connection = self.connection.lock().map_err(|_| "多人课表数据库锁不可用".to_string())?;
        connection.execute_batch("CREATE TABLE IF NOT EXISTS group_schedules (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), payload TEXT NOT NULL)").map_err(database_error)?;
        let data: Option<String> = connection.query_row("SELECT payload FROM group_schedules WHERE singleton = 1", [], |row| row.get(0)).optional().map_err(database_error)?;
        data.map(|text| serde_json::from_str(&text).map_err(|_| "多人课表数据损坏，请勿覆盖原数据".to_string())).transpose()
    }

    pub(crate) fn load_groups_versioned(&self) -> Result<serde_json::Value, String> {
        let mut connection = self.connection.lock().map_err(|_| "多人课表数据库锁不可用".to_string())?;
        let tx = connection.transaction().map_err(database_error)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS group_schedules (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS group_revision (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL); INSERT OR IGNORE INTO group_revision VALUES (1, 0);").map_err(database_error)?;
        let revision: i64 = tx.query_row("SELECT revision FROM group_revision WHERE singleton=1", [], |r| r.get(0)).map_err(database_error)?;
        let data: Option<String> = tx.query_row("SELECT payload FROM group_schedules WHERE singleton=1", [], |r| r.get(0)).optional().map_err(database_error)?;
        let state = data.map(|s| serde_json::from_str::<serde_json::Value>(&s).map_err(|_| "多人课表数据损坏，请勿覆盖原数据".to_string())).transpose()?;
        tx.commit().map_err(database_error)?;
        Ok(serde_json::json!({"state": state, "revision": revision}))
    }

    pub(crate) fn save_groups(&self, value: &serde_json::Value, expected_revision: i64) -> Result<i64, String> {
        if value.get("version").and_then(|v| v.as_u64()) != Some(1)
            || !value.get("groups").and_then(|v| v.as_array()).is_some_and(|g| g.len() <= 20)
            || !value.get("activities").and_then(|v| v.as_array()).is_some_and(|a| a.len() <= 200) {
            return Err("多人课表格式无效".into());
        }
        let data = serde_json::to_string(value).map_err(|e| e.to_string())?;
        if data.len() > 16 * 1024 * 1024 { return Err("多人课表超过 16 MB".into()); }
        let mut connection = self.connection.lock().map_err(|_| "多人课表数据库锁不可用".to_string())?;
        let tx = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(database_error)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS group_schedules (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS group_revision (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL); INSERT OR IGNORE INTO group_revision VALUES (1, 0);").map_err(database_error)?;
        let changed = tx.execute("UPDATE group_revision SET revision=revision+1 WHERE singleton=1 AND revision=?1", params![expected_revision]).map_err(database_error)?;
        if changed != 1 { return Err("GROUP_REVISION_CONFLICT".into()); }
        tx.execute("INSERT INTO group_schedules(singleton, payload) VALUES(1, ?1) ON CONFLICT(singleton) DO UPDATE SET payload=excluded.payload", params![data]).map_err(database_error)?;
        tx.commit().map_err(database_error)?;
        Ok(expected_revision + 1)
    }

    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        let connection = Connection::open(path).map_err(database_error)?;
        Self::from_connection(connection)
    }

    fn from_connection(connection: Connection) -> Result<Self, String> {
        connection
            .busy_timeout(Duration::from_secs(3))
            .map_err(database_error)?;
        connection.execute_batch(SCHEMA).map_err(database_error)?;
        migrate_schema(&connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    pub(crate) fn load(&self) -> Result<Option<ScheduleSnapshot>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "本地数据库锁已损坏".to_string())?;
        load_snapshot(&connection)
    }

    pub(crate) fn save(&self, snapshot: &ScheduleSnapshot) -> Result<(), String> {
        validate_snapshot(snapshot)?;
        let selection_assistant_json = serde_json::to_string(&snapshot.selection_assistant)
            .map_err(|error| error.to_string())?;
        let grades_json =
            serde_json::to_string(&snapshot.grades).map_err(|error| error.to_string())?;
        let exceptions_json = serde_json::to_string(&snapshot.course_exceptions).map_err(|error| error.to_string())?;
        let backup_json = serde_json::to_string(&snapshot.import_backup).map_err(|error| error.to_string())?;
        let exams_json = serde_json::to_string(&snapshot.exams).map_err(|error| error.to_string())?;
        let student_life_json = serde_json::to_string(&snapshot.student_life).map_err(|error| error.to_string())?;
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "本地数据库锁已损坏".to_string())?;
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(database_error)?;
        // A request from a renderer being closed must never restore an older snapshot.
        // Read and compare under the same write transaction as the complete replacement.
        let stored_revision: Option<u64> = transaction.query_row(
            "SELECT persistence_revision FROM schedule_state WHERE singleton = 1", [], |row| row.get(0),
        ).optional().map_err(database_error)?;
        if stored_revision.is_some_and(|revision| snapshot.persistence_revision < revision) {
            return Err("SCHEDULE_REVISION_CONFLICT：数据库已有更新的课表，请重新读取后再保存。".into());
        }
        // Separate renderers can generate the same revision (for example after a
        // clock rollback). Only identical content is an idempotent retry; a tied
        // revision must not restore an older preset or resurrect deleted courses.
        if snapshot.persistence_revision > 0
            && stored_revision == Some(snapshot.persistence_revision)
            && load_snapshot(&transaction)?.as_ref() != Some(snapshot)
        {
            return Err("SCHEDULE_REVISION_CONFLICT：同一版本的课表已由其他实例保存，请重新读取后再保存。".into());
        }

        transaction
            .execute(
                "INSERT INTO schedule_state (
                    singleton, active_preset_id, school_name, school_id, account_id,
                    academic_year, semester, student_grade, term_starts_on, teaching_starts_on, last_sync_at, reminders_enabled, default_reminder_minutes,
                    selection_assistant_json, grades_json, course_exceptions_json, import_backup_json, exams_json, student_life_json, persistence_revision
                 ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
                 ON CONFLICT(singleton) DO UPDATE SET
                    active_preset_id = excluded.active_preset_id,
                    school_name = excluded.school_name,
                    school_id = excluded.school_id,
                    account_id = excluded.account_id,
                    academic_year = excluded.academic_year,
                    semester = excluded.semester,
                    student_grade = excluded.student_grade,
                    term_starts_on = excluded.term_starts_on,
                    teaching_starts_on = excluded.teaching_starts_on,
                    last_sync_at = excluded.last_sync_at,
                    reminders_enabled = excluded.reminders_enabled,
                    default_reminder_minutes = excluded.default_reminder_minutes,
                    selection_assistant_json = excluded.selection_assistant_json,
                    grades_json = excluded.grades_json,
                    course_exceptions_json = excluded.course_exceptions_json,
                    import_backup_json = excluded.import_backup_json,
                    exams_json = excluded.exams_json,
                    student_life_json = excluded.student_life_json,
                    persistence_revision = excluded.persistence_revision",
                params![
                    snapshot.active_preset_id,
                    snapshot.school_name,
                    snapshot.school_id,
                    snapshot.account_id,
                    snapshot.academic_year,
                    snapshot.semester,
                    snapshot.student_grade,
                    snapshot.term_starts_on,
                    snapshot.teaching_starts_on,
                    snapshot.last_sync_at,
                    snapshot.reminder_settings.enabled,
                    snapshot.reminder_settings.default_minutes,
                    selection_assistant_json,
                    grades_json,
                    exceptions_json,
                    backup_json,
                    exams_json,
                    student_life_json,
                    snapshot.persistence_revision,
                ],
            )
            .map_err(database_error)?;

        transaction
            .execute("DELETE FROM course_meetings", [])
            .map_err(database_error)?;
        for (position, course) in snapshot.courses.iter().enumerate() {
            let weeks_json =
                serde_json::to_string(&course.weeks).map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO course_meetings (
                        id, course_code, title, teacher, location, day, start_period, end_period,
                        weeks_json, color, status, note, source, source_key, reminder_minutes, position
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                    params![
                        course.id,
                        course.course_code,
                        course.title,
                        course.teacher,
                        course.location,
                        course.day,
                        course.start_period,
                        course.end_period,
                        weeks_json,
                        course.color,
                        course.status,
                        course.note,
                        course.source,
                        course.source_key,
                        course.reminder_minutes,
                        position as i64,
                    ],
                )
                .map_err(database_error)?;
        }

        transaction
            .execute("DELETE FROM timetable_presets", [])
            .map_err(database_error)?;
        for (position, preset) in snapshot.presets.iter().enumerate() {
            transaction
                .execute(
                    "INSERT INTO timetable_presets (id, name, position) VALUES (?1, ?2, ?3)",
                    params![preset.id, preset.name, position as i64],
                )
                .map_err(database_error)?;
            for period in &preset.periods {
                transaction
                    .execute(
                        "INSERT INTO timetable_periods (preset_id, period_index, start_time, end_time)
                         VALUES (?1, ?2, ?3, ?4)",
                        params![preset.id, period.index, period.start, period.end],
                    )
                    .map_err(database_error)?;
            }
        }

        transaction.commit().map_err(database_error)
    }

    pub(crate) fn load_accounts(&self) -> Result<Vec<LocalAccountProfile>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "本地数据库锁已损坏".to_string())?;
        let mut statement = connection
            .prepare("SELECT id, school_id, login_name, label, created_at, login_url, schedule_url FROM local_accounts ORDER BY created_at, id")
            .map_err(database_error)?;
        let accounts = statement
            .query_map([], |row| {
                Ok(LocalAccountProfile {
                    id: row.get(0)?,
                    school_id: row.get(1)?,
                    login_name: row.get(2)?,
                    label: row.get(3)?,
                    created_at: row.get(4)?,
                    login_url: row.get(5)?,
                    schedule_url: row.get(6)?,
                })
            })
            .map_err(database_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        Ok(accounts)
    }

    pub(crate) fn save_account(&self, account: &LocalAccountProfile) -> Result<(), String> {
        validate_account(account)?;
        let connection = self
            .connection
            .lock()
            .map_err(|_| "本地数据库锁已损坏".to_string())?;
        connection
            .execute(
                "INSERT INTO local_accounts (id, school_id, login_name, label, created_at, login_url, schedule_url)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                    school_id = excluded.school_id,
                    login_name = excluded.login_name,
                    label = excluded.label,
                    created_at = excluded.created_at,
                    login_url = excluded.login_url,
                    schedule_url = excluded.schedule_url",
                params![
                    account.id,
                    account.school_id,
                    account.login_name,
                    account.label,
                    account.created_at,
                    account.login_url,
                    account.schedule_url
                ],
            )
            .map_err(database_error)?;
        Ok(())
    }
}

fn migrate_schema(connection: &Connection) -> Result<(), String> {
    let mut statement = connection
        .prepare("PRAGMA table_info(local_accounts)")
        .map_err(database_error)?;
    let columns = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(database_error)?;
    let mut has_login_name = false;
    for column in columns {
        if column.map_err(database_error)? == "login_name" {
            has_login_name = true;
            break;
        }
    }
    drop(statement);

    if !has_login_name {
        connection
            .execute(
                "ALTER TABLE local_accounts ADD COLUMN login_name TEXT NOT NULL DEFAULT ''",
                [],
            )
            .map_err(database_error)?;
    }
    add_column_if_missing(connection, "local_accounts", "login_url", "TEXT")?;
    add_column_if_missing(connection, "local_accounts", "schedule_url", "TEXT")?;

    let mut statement = connection
        .prepare("PRAGMA table_info(schedule_state)")
        .map_err(database_error)?;
    let columns = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(database_error)?;
    let mut has_term_starts_on = false;
    for column in columns {
        if column.map_err(database_error)? == "term_starts_on" {
            has_term_starts_on = true;
            break;
        }
    }
    drop(statement);

    if !has_term_starts_on {
        connection
            .execute(
                "ALTER TABLE schedule_state ADD COLUMN term_starts_on TEXT",
                [],
            )
            .map_err(database_error)?;
    }
    add_column_if_missing(connection, "schedule_state", "student_grade", "INTEGER")?;
    add_column_if_missing(connection, "schedule_state", "teaching_starts_on", "TEXT")?;
    add_column_if_missing(
        connection,
        "schedule_state",
        "reminders_enabled",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(
        connection,
        "schedule_state",
        "default_reminder_minutes",
        "INTEGER NOT NULL DEFAULT 15",
    )?;
    add_column_if_missing(connection, "course_meetings", "reminder_minutes", "INTEGER")?;
    add_column_if_missing(
        connection,
        "schedule_state",
        "selection_assistant_json",
        "TEXT NOT NULL DEFAULT 'null'",
    )?;
    add_column_if_missing(
        connection,
        "schedule_state",
        "grades_json",
        "TEXT NOT NULL DEFAULT '[]'",
    )?;
    add_column_if_missing(connection, "schedule_state", "course_exceptions_json", "TEXT NOT NULL DEFAULT '[]'")?;
    add_column_if_missing(connection, "schedule_state", "import_backup_json", "TEXT NOT NULL DEFAULT 'null'")?;
    add_column_if_missing(connection, "schedule_state", "exams_json", "TEXT NOT NULL DEFAULT '[]'")?;
    add_column_if_missing(connection, "schedule_state", "student_life_json", "TEXT NOT NULL DEFAULT 'null'")?;
    add_column_if_missing(connection, "schedule_state", "persistence_revision", "INTEGER NOT NULL DEFAULT 0")?;
    connection
        .execute(
            "UPDATE schema_meta SET value = '12' WHERE key = 'schema_version'",
            [],
        )
        .map_err(database_error)?;
    Ok(())
}

fn add_column_if_missing(
    connection: &Connection,
    table: &str,
    column: &str,
    declaration: &str,
) -> Result<(), String> {
    let query = format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = ?1");
    let count: u8 = connection
        .query_row(&query, [column], |row| row.get(0))
        .map_err(database_error)?;
    if count == 0 {
        let statement = format!("ALTER TABLE {table} ADD COLUMN {column} {declaration}");
        connection.execute(&statement, []).map_err(database_error)?;
    }
    Ok(())
}

fn load_snapshot(connection: &Connection) -> Result<Option<ScheduleSnapshot>, String> {
    let state = connection
        .query_row(
            "SELECT active_preset_id, school_name, school_id, account_id, academic_year, semester, student_grade, term_starts_on, teaching_starts_on, last_sync_at, reminders_enabled, default_reminder_minutes, selection_assistant_json, grades_json, course_exceptions_json, import_backup_json, exams_json, student_life_json, persistence_revision
             FROM schedule_state WHERE singleton = 1",
            [],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<u16>>(4)?,
                    row.get::<_, Option<u8>>(5)?,
                    row.get::<_, Option<u8>>(6)?,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<String>>(9)?,
                    row.get::<_, bool>(10)?,
                    row.get::<_, u16>(11)?,
                    row.get::<_, String>(12)?,
                    row.get::<_, String>(13)?,
                    row.get::<_, String>(14)?,
                    row.get::<_, String>(15)?,
                    row.get::<_, String>(16)?,
                    row.get::<_, String>(17)?,
                    row.get::<_, u64>(18)?,
                ))
            },
        )
        .optional()
        .map_err(database_error)?;
    let Some((
        active_preset_id,
        school_name,
        school_id,
        account_id,
        academic_year,
        semester,
        student_grade,
        term_starts_on,
        teaching_starts_on,
        last_sync_at,
        reminders_enabled,
        default_reminder_minutes,
        selection_assistant_json,
        grades_json,
        exceptions_json,
        backup_json,
        exams_json,
        student_life_json,
        persistence_revision,
    )) = state
    else {
        return Ok(None);
    };

    let mut course_statement = connection
        .prepare(
            "SELECT id, course_code, title, teacher, location, day, start_period, end_period,
                    weeks_json, color, status, note, source, source_key, reminder_minutes
             FROM course_meetings ORDER BY position",
        )
        .map_err(database_error)?;
    let course_rows = course_statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, u8>(5)?,
                row.get::<_, u8>(6)?,
                row.get::<_, u8>(7)?,
                row.get::<_, String>(8)?,
                row.get::<_, String>(9)?,
                row.get::<_, Option<String>>(10)?,
                row.get::<_, Option<String>>(11)?,
                row.get::<_, Option<String>>(12)?,
                row.get::<_, Option<String>>(13)?,
                row.get::<_, Option<u16>>(14)?,
            ))
        })
        .map_err(database_error)?;
    let mut courses = Vec::new();
    for row in course_rows {
        let (
            id,
            course_code,
            title,
            teacher,
            location,
            day,
            start_period,
            end_period,
            weeks_json,
            color,
            status,
            note,
            source,
            source_key,
            reminder_minutes,
        ) = row.map_err(database_error)?;
        let weeks = serde_json::from_str::<Vec<u8>>(&weeks_json)
            .map_err(|_| "本地数据库中的课程周次已损坏".to_string())?;
        courses.push(CourseMeeting {
            id,
            course_code,
            title,
            teacher,
            location,
            day,
            start_period,
            end_period,
            weeks,
            color,
            status,
            note,
            source,
            source_key,
            reminder_minutes,
        });
    }

    let mut preset_statement = connection
        .prepare("SELECT id, name FROM timetable_presets ORDER BY position")
        .map_err(database_error)?;
    let preset_rows = preset_statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(database_error)?;
    let mut presets = Vec::new();
    for row in preset_rows {
        let (id, name) = row.map_err(database_error)?;
        let mut period_statement = connection
            .prepare(
                "SELECT period_index, start_time, end_time FROM timetable_periods
                 WHERE preset_id = ?1 ORDER BY period_index",
            )
            .map_err(database_error)?;
        let periods = period_statement
            .query_map([&id], |row| {
                Ok(Period {
                    index: row.get(0)?,
                    start: row.get(1)?,
                    end: row.get(2)?,
                })
            })
            .map_err(database_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(database_error)?;
        presets.push(TimetablePreset { id, name, periods });
    }

    let snapshot = ScheduleSnapshot {
        courses,
        presets,
        active_preset_id,
        persistence_revision,
        school_name,
        school_id,
        account_id,
        academic_year,
        semester,
        student_grade,
        term_starts_on,
        teaching_starts_on,
        last_sync_at,
        reminder_settings: ReminderSettings {
            enabled: reminders_enabled,
            default_minutes: default_reminder_minutes,
        },
        selection_assistant: serde_json::from_str(&selection_assistant_json)
            .map_err(|_| "本地数据库中的选课助手数据已损坏".to_string())?,
        grades: serde_json::from_str(&grades_json)
            .map_err(|_| "本地数据库中的成绩数据已损坏".to_string())?,
        exams: serde_json::from_str(&exams_json)
            .map_err(|_| "本地数据库中的考试数据已损坏".to_string())?,
        course_exceptions: serde_json::from_str(&exceptions_json)
            .map_err(|_| "本地数据库中的单次调课数据已损坏".to_string())?,
        import_backup: serde_json::from_str(&backup_json)
            .map_err(|_| "本地数据库中的恢复点已损坏".to_string())?,
        student_life: serde_json::from_str(&student_life_json)
            .map_err(|_| "本地数据库中的学习安排已损坏".to_string())?,
    };
    validate_snapshot(&snapshot)?;
    Ok(Some(snapshot))
}

fn valid_exam_time(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 5 && bytes[2] == b':' && [0,1,3,4].iter().all(|&i| bytes[i].is_ascii_digit())
        && &value[..2] <= "23" && &value[3..] <= "59"
}

fn validate_snapshot(snapshot: &ScheduleSnapshot) -> Result<(), String> {
    if snapshot.persistence_revision > 9_007_199_254_740_991 {
        return Err("课表保存版本超出有效范围".into());
    }
    if let Some(life) = &snapshot.student_life {
        if !life.is_object() || serde_json::to_vec(life).map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
            return Err("学习安排数据无效或超过 8 MB".into());
        }
        let tasks = life.get("assignments").and_then(serde_json::Value::as_array).ok_or("作业列表无效")?;
        if tasks.len() > 1000 { return Err("作业超过 1000 条".into()); }
        let mut ids = HashSet::new();
        for task in tasks {
            let text = |key| task.get(key).and_then(serde_json::Value::as_str).unwrap_or("");
            let due = text("dueAt");
            if !task.is_object() || text("id").is_empty() || text("id").len() > 120 || !ids.insert(text("id"))
                || text("title").trim().is_empty() || text("title").chars().count() > 120 || text("note").chars().count() > 4000
                || due.len() != 16 || due.as_bytes()[10] != b'T' || !due.is_ascii() || !valid_date_key(&due[..10]) || !valid_exam_time(&due[11..])
                || !matches!(task.get("reminderMinutes").and_then(serde_json::Value::as_i64), Some(0 | 15 | 60 | 1440)) {
                return Err("作业内容或截止时间无效".into());
            }
        }
    }
    if snapshot.exams.len() > 1000 { return Err("考试记录超过 1000 条".into()); }
    let mut exam_ids = HashSet::new();
    for exam in &snapshot.exams {
        let text = |key: &str| exam.get(key).and_then(serde_json::Value::as_str).unwrap_or("");
        for (key, limit) in [("id",200), ("title",160), ("location",200), ("seat",40), ("note",2000)] {
            if exam.get(key).and_then(serde_json::Value::as_str).is_none() || text(key).encode_utf16().count() > limit { return Err("考试字段格式或长度无效".into()); }
        }
        if text("id").trim().is_empty() || !exam_ids.insert(text("id")) || text("title").trim().is_empty()
            || !valid_date_key(text("date")) || !text("date").starts_with("20")
            || !valid_exam_time(text("startTime")) || !valid_exam_time(text("endTime")) || text("startTime") >= text("endTime") {
            return Err("考试日期、时间或标识无效".into());
        }
        let reminders = exam.get("reminderMinutes").and_then(serde_json::Value::as_array).ok_or("考试提醒格式无效")?;
        if let Some(value) = exam.get("studyTasks") {
            let tasks = value.as_array().ok_or("复习清单格式无效")?;
            if tasks.len() > 30 { return Err("每场考试最多 30 项复习任务".into()); }
            let mut task_ids = HashSet::new();
            for task in tasks {
                let id = task.get("id").and_then(serde_json::Value::as_str).ok_or("复习任务标识无效")?;
                let title = task.get("title").and_then(serde_json::Value::as_str).ok_or("复习任务名称无效")?;
                if id.trim().is_empty() || id.encode_utf16().count() > 100 || !task_ids.insert(id)
                    || title.trim().is_empty() || title.encode_utf16().count() > 100 || task.get("done").and_then(serde_json::Value::as_bool).is_none() {
                    return Err("复习任务内容无效".into());
                }
            }
        }
        let mut seen = HashSet::new();
        for value in reminders {
            let minutes = value.as_u64().ok_or("考试提醒无效")?;
            if ![1440,60,30,15].contains(&minutes) || !seen.insert(minutes) { return Err("考试提醒无效".into()); }
        }
    }
    if let Some(backup) = &snapshot.import_backup {
        let data = backup.get("data").and_then(serde_json::Value::as_str).ok_or("自动备份格式无效")?;
        if data.len() > 4 * 1024 * 1024 || backup.get("reason").and_then(serde_json::Value::as_str).is_none_or(|text| text.len() > 300)
            || backup.get("createdAt").and_then(serde_json::Value::as_str).is_none_or(|text| text.len() > 50) {
            return Err("自动备份超过大小限制或格式无效".into());
        }
        let saved: serde_json::Value = serde_json::from_str(data).map_err(|_| "自动备份内容不是有效 JSON")?;
        if saved.get("importBackup").is_some_and(|v| !v.is_null()) || saved.get("courses").and_then(serde_json::Value::as_array).is_none() {
            return Err("自动备份禁止嵌套或缺少课程".into());
        }
    }
    if snapshot.courses.len() > 5_000 {
        return Err("课程数量超过本地存储上限".into());
    }
    if snapshot.presets.is_empty() || snapshot.presets.len() > 50 {
        return Err("作息方案数量无效".into());
    }
    if snapshot.grades.len() > 2_000 {
        return Err("成绩记录数量超过本地存储上限".into());
    }
    if snapshot.course_exceptions.len() > 3000 { return Err("单次调课记录超过存储上限".into()); }
    for change in &snapshot.course_exceptions {
        let text = |key: &str| change.get(key).and_then(serde_json::Value::as_str).unwrap_or("");
        if text("courseId").trim().is_empty() || text("courseId").chars().count() > 200
            || !valid_date_key(text("originalDate")) || !matches!(text("kind"), "cancel" | "move") {
            return Err("单次调课课程或日期无效".into());
        }
        if text("kind") == "move" {
            let start = change.get("startPeriod").and_then(serde_json::Value::as_i64).unwrap_or(0);
            let end = change.get("endPeriod").and_then(serde_json::Value::as_i64).unwrap_or(0);
            if !valid_date_key(text("targetDate")) || start < 1 || end < start || end > 30
                || text("location").trim().is_empty() || text("location").chars().count() > 200 {
                return Err("单次调课的目标时间或教室无效".into());
            }
        }
    }
    let extras_size = serde_json::to_vec(&(&snapshot.selection_assistant, &snapshot.grades, &snapshot.exams, &snapshot.course_exceptions))
        .map_err(|error| error.to_string())?
        .len();
    if extras_size > 2 * 1024 * 1024 {
        return Err("选课助手或成绩数据超过本地存储上限".into());
    }
    if !snapshot
        .presets
        .iter()
        .any(|preset| preset.id == snapshot.active_preset_id)
    {
        return Err("当前作息方案不存在".into());
    }
    if snapshot
        .academic_year
        .is_some_and(|year| !(2000..=2100).contains(&year))
        || snapshot
            .semester
            .is_some_and(|semester| !matches!(semester, 1 | 2))
    {
        return Err("学年或学期无效".into());
    }
    if snapshot
        .student_grade
        .is_some_and(|grade| !(1..=5).contains(&grade))
    {
        return Err("当前年级无效".into());
    }
    if snapshot
        .term_starts_on
        .as_deref()
        .is_some_and(|value| !valid_date_key(value))
    {
        return Err("第1周日期无效".into());
    }
    if snapshot
        .teaching_starts_on
        .as_deref()
        .is_some_and(|value| !valid_date_key(value))
    {
        return Err("正式上课日期无效".into());
    }
    if !(1..=180).contains(&snapshot.reminder_settings.default_minutes) {
        return Err("默认提醒时间无效".into());
    }
    if snapshot
        .school_id
        .as_deref()
        .is_some_and(|value| !safe_identifier(value))
        || snapshot
            .account_id
            .as_deref()
            .is_some_and(|value| !safe_identifier(value))
    {
        return Err("学校或账号标识无效".into());
    }

    let mut course_ids = HashSet::new();
    for course in &snapshot.courses {
        if !course_ids.insert(course.id.as_str()) || !valid_text(&course.id, 200) {
            return Err("课程标识重复或无效".into());
        }
        if !valid_text(&course.course_code, 200)
            || !valid_text(&course.title, 200)
            || !valid_text(&course.teacher, 200)
            || !valid_text(&course.location, 200)
        {
            return Err(format!("课程“{}”包含无效文本", course.title));
        }
        if !(1..=7).contains(&course.day)
            || !(1..=30).contains(&course.start_period)
            || !(course.start_period..=30).contains(&course.end_period)
            || course.weeks.is_empty()
            || course.weeks.iter().any(|week| !(1..=30).contains(week))
        {
            return Err(format!("课程“{}”的时间无效", course.title));
        }
        if !matches!(
            course.color.as_str(),
            "blue" | "teal" | "coral" | "violet" | "rose" | "amber" | "indigo"
        ) || course
            .status
            .as_deref()
            .is_some_and(|value| !matches!(value, "normal" | "changed" | "cancelled"))
            || course
                .source
                .as_deref()
                .is_some_and(|value| !matches!(value, "local" | "school"))
            || course.reminder_minutes.is_some_and(|minutes| minutes > 180)
        {
            return Err(format!("课程“{}”包含未知状态", course.title));
        }
    }

    let mut preset_ids = HashSet::new();
    for preset in &snapshot.presets {
        if !preset_ids.insert(preset.id.as_str())
            || !valid_text(&preset.id, 200)
            || !valid_text(&preset.name, 100)
            || preset.periods.is_empty()
            || preset.periods.len() > 30
        {
            return Err("作息方案格式无效".into());
        }
        let mut period_ids = HashSet::new();
        for (position, period) in preset.periods.iter().enumerate() {
            if !period_ids.insert(period.index)
                || period.index as usize != position + 1
                || !(1..=30).contains(&period.index)
                || !valid_time(&period.start)
                || !valid_time(&period.end)
                || time_minutes(&period.start) >= time_minutes(&period.end)
            {
                return Err(format!("作息方案“{}”的节次无效", preset.name));
            }
        }
    }
    Ok(())
}

fn validate_account(account: &LocalAccountProfile) -> Result<(), String> {
    if !safe_identifier(&account.id)
        || !safe_identifier(&account.school_id)
        || account.login_name.chars().count() > 80
        || !valid_text(&account.label, 40)
        || account.created_at.is_empty()
        || account.created_at.len() > 64
    {
        return Err("本地账号档案格式无效".into());
    }
    if let Some(login_url) = account.login_url.as_deref() {
        let login = safe_account_url(login_url)?;
        let host = login.host_str().ok_or("学校登录网址缺少域名")?;
        if account.school_id != account_school_id(host) {
            return Err("登录网址与此账号所属学校不一致".into());
        }
        if let Some(schedule_url) = account.schedule_url.as_deref() {
            let schedule = safe_account_url(schedule_url)?;
            if schedule.origin() != login.origin() {
                return Err("课表网址必须属于已保存的学校网站".into());
            }
        }
    } else if account.schedule_url.is_some() {
        return Err("请先保存学校登录网址".into());
    }
    Ok(())
}

fn safe_account_url(value: &str) -> Result<tauri::Url, String> {
    if value.len() > 2048 { return Err("学校网址过长".into()); }
    let url = tauri::Url::parse(value).map_err(|_| "学校网址无效".to_string())?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some()
        || !url.host_str().is_some_and(|host| host.contains('.')) {
        return Err("学校网址必须使用不含账号信息的 HTTPS 网址".into());
    }
    Ok(url)
}

// Must match resolveSchoolLoginUrl, including long-host IDs already used by saved credentials.
fn account_school_id(host: &str) -> String {
    if host == "jwgl.ndnu.edu.cn" { return "ndnu".into(); }
    let mut normalized = String::new();
    for character in host.chars() {
        if character.is_ascii_alphanumeric() { normalized.push(character); }
        else if !normalized.ends_with('-') { normalized.push('-'); }
    }
    let normalized = normalized.trim_matches('-');
    if normalized.len() <= 57 { return format!("custom-{normalized}"); }
    let hash = host.bytes().fold(2166136261_u32, |hash, byte| (hash ^ u32::from(byte)).wrapping_mul(16777619));
    format!("custom-{}-{hash:08x}", &normalized[..48])
}

fn safe_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
}

fn valid_text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.chars().count() <= max
}

fn valid_time(value: &str) -> bool {
    let Some((hours, minutes)) = value.split_once(':') else {
        return false;
    };
    hours.len() == 2
        && minutes.len() == 2
        && hours.parse::<u8>().is_ok_and(|number| number <= 23)
        && minutes.parse::<u8>().is_ok_and(|number| number <= 59)
}

fn time_minutes(value: &str) -> Option<u16> {
    let (hours, minutes) = value.split_once(':')?;
    Some(hours.parse::<u16>().ok()? * 60 + minutes.parse::<u16>().ok()?)
}

fn valid_date_key(value: &str) -> bool {
    if value.len() != 10 {
        return false;
    }
    let parts = value.split('-').collect::<Vec<_>>();
    if parts.len() != 3 || parts[0].len() != 4 || parts[1].len() != 2 || parts[2].len() != 2 {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) = (
        parts[0].parse::<u16>(),
        parts[1].parse::<u8>(),
        parts[2].parse::<u8>(),
    ) else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    (2000..=2101).contains(&year) && (1..=max_day).contains(&day)
}

fn database_error(error: rusqlite::Error) -> String {
    format!("本地数据库错误：{error}")
}

const SCHEMA: &str = r#"
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('schema_version', '6');

CREATE TABLE IF NOT EXISTS schedule_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    active_preset_id TEXT NOT NULL,
    persistence_revision INTEGER NOT NULL DEFAULT 0,
    school_name TEXT,
    school_id TEXT,
    account_id TEXT,
    academic_year INTEGER,
    semester INTEGER,
    student_grade INTEGER,
    term_starts_on TEXT,
    teaching_starts_on TEXT,
    last_sync_at TEXT,
    reminders_enabled INTEGER NOT NULL DEFAULT 0,
    default_reminder_minutes INTEGER NOT NULL DEFAULT 15,
    selection_assistant_json TEXT NOT NULL DEFAULT 'null',
    grades_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS course_meetings (
    id TEXT PRIMARY KEY,
    course_code TEXT NOT NULL,
    title TEXT NOT NULL,
    teacher TEXT NOT NULL,
    location TEXT NOT NULL,
    day INTEGER NOT NULL,
    start_period INTEGER NOT NULL,
    end_period INTEGER NOT NULL,
    weeks_json TEXT NOT NULL,
    color TEXT NOT NULL,
    status TEXT,
    note TEXT,
    source TEXT,
    source_key TEXT,
    reminder_minutes INTEGER,
    position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS timetable_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS timetable_periods (
    preset_id TEXT NOT NULL REFERENCES timetable_presets(id) ON DELETE CASCADE,
    period_index INTEGER NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    PRIMARY KEY (preset_id, period_index)
);

CREATE TABLE IF NOT EXISTS local_accounts (
    id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    login_name TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL,
    created_at TEXT NOT NULL,
    login_url TEXT,
    schedule_url TEXT
);
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn member_groups_never_replace_the_main_schedule() {
        let store = ScheduleStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        let main = sample_snapshot();
        store.save(&main).unwrap();
        assert!(store.load_groups().unwrap().is_none());
        let groups = serde_json::json!({ "version": 1, "groups": [{"id":"g", "name":"宿舍", "members":[]}], "activities": [] });
        assert_eq!(store.save_groups(&groups, 0).unwrap(), 1);
        assert_eq!(store.save_groups(&groups, 0).unwrap_err(), "GROUP_REVISION_CONFLICT");
        assert_eq!(store.load_groups_versioned().unwrap()["revision"], 1);
        assert_eq!(store.load_groups().unwrap(), Some(groups.clone()));
        assert_eq!(store.load().unwrap(), Some(main));
        assert!(store.save_groups(&serde_json::json!({"version": 2}), 1).is_err());
        assert_eq!(store.load_groups().unwrap(), Some(groups));
    }

    #[test]
    fn corrupt_group_data_is_not_returned_as_an_empty_group() {
        let store = ScheduleStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        store.save_groups(&serde_json::json!({"version":1,"groups":[],"activities":[]}), 0).unwrap();
        store.connection.lock().unwrap().execute("UPDATE group_schedules SET payload = 'broken-json'", []).unwrap();
        assert!(store.load_groups().is_err());
    }

    fn sample_snapshot() -> ScheduleSnapshot {
        ScheduleSnapshot {
            courses: vec![CourseMeeting {
                id: "course-1".into(),
                course_code: "MATH101".into(),
                title: "高等数学".into(),
                teacher: "林老师".into(),
                location: "A101".into(),
                day: 2,
                start_period: 1,
                end_period: 2,
                weeks: vec![1, 3, 5],
                color: "blue".into(),
                status: Some("normal".into()),
                note: Some("单周".into()),
                source: Some("school".into()),
                source_key: Some("class-1".into()),
                reminder_minutes: Some(30),
            }],
            presets: vec![TimetablePreset {
                id: "summer".into(),
                name: "夏季作息".into(),
                periods: vec![
                    Period {
                        index: 1,
                        start: "08:20".into(),
                        end: "09:05".into(),
                    },
                    Period {
                        index: 2,
                        start: "09:10".into(),
                        end: "09:55".into(),
                    },
                ],
            }],
            active_preset_id: "summer".into(),
            persistence_revision: 0,
            school_name: Some("宁德师范学院".into()),
            school_id: Some("ndnu".into()),
            account_id: Some("account-1".into()),
            academic_year: Some(2026),
            semester: Some(1),
            student_grade: Some(1),
            term_starts_on: Some("2026-09-14".into()),
            teaching_starts_on: Some("2026-09-17".into()),
            last_sync_at: Some("2026-08-31T00:00:00.000Z".into()),
            reminder_settings: ReminderSettings {
                enabled: true,
                default_minutes: 15,
            },
            selection_assistant: serde_json::json!({"portalUrl": "https://jw.example.edu.cn/"}),
            course_exceptions: vec![serde_json::json!({"courseId":"course-1", "originalDate":"2026-09-21", "kind":"cancel"})],
            import_backup: None,
            student_life: None,
            exams: vec![],
            grades: vec![
                serde_json::json!({"id": "grade-1", "courseName": "高等数学", "score": "92"}),
            ],
        }
    }

    fn memory_store() -> ScheduleStore {
        ScheduleStore::from_connection(Connection::open_in_memory().unwrap()).unwrap()
    }

    #[test]
    fn round_trips_a_normalized_snapshot() {
        let store = memory_store();
        let snapshot = sample_snapshot();
        store.save(&snapshot).unwrap();
        assert_eq!(store.load().unwrap(), Some(snapshot));
    }

    #[test]
    fn restart_preserves_preset_edits_deletions_and_all_schedule_sections() {
        let directory = std::env::temp_dir().join(format!("kezhi-restart-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir(&directory).unwrap();
        let path = directory.join("schedule.sqlite3");
        let mut expected = sample_snapshot();
        expected.persistence_revision = 1;
        {
            let store = ScheduleStore::open(&path).unwrap();
            store.save(&expected).unwrap();
            let mut winter = expected.presets[0].clone();
            winter.id = "winter".into(); winter.name = "冬季作息".into(); winter.periods[0].start = "08:00".into();
            expected.presets.push(winter);
            expected.active_preset_id = "winter".into();
            expected.persistence_revision = 2;
            expected.courses.clear(); expected.course_exceptions.clear();
            expected.student_grade = Some(2);
            expected.term_starts_on = Some("2026-09-07".into());
            expected.reminder_settings.default_minutes = 30;
            expected.exams = vec![sample_exam()];
            expected.student_life = Some(serde_json::json!({"assignments":[{"id":"task","title":"习题","courseTitle":"数学","dueAt":"2026-11-09T20:00","note":"","reminderMinutes":60}]}));
            store.save(&expected).unwrap();
        }
        {
            let reopened = ScheduleStore::open(&path).unwrap();
            assert_eq!(reopened.load().unwrap(), Some(expected.clone()));
            expected.exams.clear(); expected.grades.clear();
            expected.student_life = Some(serde_json::json!({"assignments":[]}));
            expected.persistence_revision = 3;
            reopened.save(&expected).unwrap();
        }
        {
            let reopened = ScheduleStore::open(&path).unwrap();
            assert_eq!(reopened.load().unwrap(), Some(expected));
        }
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn stale_and_legacy_writes_cannot_replace_newer_preferences_or_resurrect_courses() {
        let store = memory_store();
        let mut old = sample_snapshot();
        old.persistence_revision = 41;
        store.save(&old).unwrap();
        let mut current = old.clone();
        current.presets[0].id = "winter".into();
        current.presets[0].name = "冬季作息".into();
        current.presets[0].periods[0].start = "08:00".into();
        current.active_preset_id = "winter".into();
        current.courses.clear();
        current.course_exceptions.clear();
        current.persistence_revision = 42;
        store.save(&current).unwrap();
        for revision in [41, 0] {
            old.persistence_revision = revision;
            assert!(store.save(&old).unwrap_err().starts_with("SCHEDULE_REVISION_CONFLICT"));
            assert_eq!(store.load().unwrap(), Some(current.clone()));
        }
        // A retry of an already committed snapshot is idempotent.
        store.save(&current).unwrap();
        assert_eq!(store.load().unwrap(), Some(current));
    }

    #[test]
    fn equal_revision_cannot_reset_presets_or_resurrect_deleted_courses() {
        let store = memory_store();
        let mut older = sample_snapshot();
        older.persistence_revision = 2001;
        let mut current = older.clone();
        current.presets[0].id = "winter".into();
        current.presets[0].name = "冬季作息".into();
        current.presets[0].periods[0].start = "08:00".into();
        current.active_preset_id = "winter".into();
        current.courses.clear();
        current.course_exceptions.clear();
        store.save(&current).unwrap();

        // Two renderers may assign the same revision to different changes. Each
        // stale part must be rejected even when all other fields are identical.
        let mut stale_preset = current.clone();
        stale_preset.presets = older.presets.clone();
        stale_preset.active_preset_id = older.active_preset_id.clone();
        let mut stale_courses = current.clone();
        stale_courses.courses = older.courses.clone();
        for stale in [&older, &stale_preset, &stale_courses] {
            assert!(store.save(stale).unwrap_err().starts_with("SCHEDULE_REVISION_CONFLICT"));
            assert_eq!(store.load().unwrap(), Some(current.clone()));
        }
        // The duplicate delivery of the exact committed payload is still safe.
        store.save(&current).unwrap();
        assert_eq!(store.load().unwrap(), Some(current));
    }

    #[test]
    fn schema_eleven_and_unversioned_ipc_migrate_without_changing_saved_data() {
        let store = memory_store();
        let expected = sample_snapshot();
        store.save(&expected).unwrap();
        let connection = store.connection.into_inner().unwrap();
        connection.execute_batch("ALTER TABLE schedule_state DROP COLUMN persistence_revision; UPDATE schema_meta SET value = '11' WHERE key = 'schema_version';").unwrap();
        let upgraded = ScheduleStore::from_connection(connection).unwrap();
        assert_eq!(upgraded.load().unwrap(), Some(expected.clone()));
        let mut unversioned = serde_json::to_value(&expected).unwrap();
        unversioned.as_object_mut().unwrap().remove("persistenceRevision");
        assert_eq!(serde_json::from_value::<ScheduleSnapshot>(unversioned).unwrap(), expected);
        let mut invalid = expected;
        invalid.persistence_revision = 9_007_199_254_740_992;
        assert!(upgraded.save(&invalid).unwrap_err().contains("版本"));
        assert_eq!(upgraded.load().unwrap().unwrap().persistence_revision, 0);
    }

    #[test]
    fn student_life_round_trip_and_reject_invalid_without_overwrite() {
        let store = memory_store();
        let mut original = sample_snapshot();
        original.student_life = Some(serde_json::json!({"assignments":[{"id":"task-1","title":"习题","courseTitle":"数学","dueAt":"2026-10-20T19:00","note":"带作业本","reminderMinutes":60}],"updates":{"scope":"test","history":[]}}));
        store.save(&original).unwrap();
        assert_eq!(store.load().unwrap(), Some(original.clone()));
        for due in ["2026-02-30T19:00", "2026-10-20T25:00", "坏时间", "2026-10-20"] {
            let mut bad = original.clone();
            bad.student_life.as_mut().unwrap()["assignments"][0]["dueAt"] = serde_json::json!(due);
            assert!(store.save(&bad).is_err());
            assert_eq!(store.load().unwrap(), Some(original.clone()));
        }
    }

    #[test]
    fn schema_nine_migrates_student_life_without_losing_existing_schedule() {
        let store = memory_store();
        let snapshot = sample_snapshot();
        store.save(&snapshot).unwrap();
        let connection = store.connection.into_inner().unwrap();
        connection.execute_batch("ALTER TABLE schedule_state DROP COLUMN student_life_json; UPDATE schema_meta SET value = '9' WHERE key = 'schema_version';").unwrap();
        let upgraded = ScheduleStore::from_connection(connection).unwrap();
        assert_eq!(upgraded.load().unwrap(), Some(snapshot));
    }

    fn sample_exam() -> serde_json::Value {
        serde_json::json!({"id":"exam-1","title":"期末考试","date":"2026-12-25","startTime":"09:00","endTime":"11:00","location":"A301","seat":"12","note":"带证件","reminderMinutes":[1440,30]})
    }

    #[test]
    fn exams_round_trip_independently_of_courses_and_term() {
        let store = memory_store();
        let mut snapshot = sample_snapshot();
        snapshot.courses.clear();
        snapshot.course_exceptions.clear();
        snapshot.exams = vec![sample_exam()];
        store.save(&snapshot).unwrap();
        snapshot.teaching_starts_on = Some("2026-09-28".into());
        store.save(&snapshot).unwrap();
        assert_eq!(store.load().unwrap(), Some(snapshot));
    }

    #[test]
    fn invalid_exam_never_overwrites_existing_snapshot() {
        let store = memory_store();
        let mut original = sample_snapshot();
        original.exams = vec![sample_exam()];
        store.save(&original).unwrap();
        for (key, value) in [("date",serde_json::json!("2026-02-29")), ("endTime",serde_json::json!("08:00")), ("reminderMinutes",serde_json::json!([15,15])), ("seat",serde_json::json!(12))] {
            let mut bad = original.clone();
            bad.exams[0][key] = value;
            assert!(store.save(&bad).is_err());
            assert_eq!(store.load().unwrap(), Some(original.clone()));
        }
        let mut duplicate = original.clone(); duplicate.exams.push(sample_exam());
        assert!(store.save(&duplicate).is_err());
    }

    #[test]
    fn study_tasks_round_trip_and_invalid_tasks_do_not_overwrite_data() {
        let store = memory_store();
        let mut original = sample_snapshot();
        let mut exam = sample_exam();
        let task = serde_json::json!({"id":"task-1","title":"复习第一章","done":true});
        exam["studyTasks"] = serde_json::json!([task.clone()]);
        original.exams = vec![exam];
        store.save(&original).unwrap();
        assert_eq!(store.load().unwrap(), Some(original.clone()));
        for tasks in [serde_json::Value::Null, serde_json::json!([{"id":"x","title":" ","done":false}]), serde_json::json!([{"id":"x","title":"第一章","done":"true"}]), serde_json::json!([task.clone(),task.clone()]), serde_json::json!(vec![task;31])] {
            let mut bad = original.clone(); bad.exams[0]["studyTasks"] = tasks;
            assert!(store.save(&bad).is_err());
            assert_eq!(store.load().unwrap(), Some(original.clone()));
        }
    }

    #[test]
    fn schema_eight_upgrades_with_empty_exams_and_preserves_data() {
        let store = memory_store();
        let original = sample_snapshot();
        store.save(&original).unwrap();
        let connection = store.connection.into_inner().unwrap();
        connection.execute_batch("ALTER TABLE schedule_state DROP COLUMN exams_json; UPDATE schema_meta SET value = '8' WHERE key = 'schema_version';").unwrap();
        let reopened = ScheduleStore::from_connection(connection).unwrap();
        assert_eq!(reopened.load().unwrap(), Some(original));
        let db = reopened.connection.lock().unwrap();
        assert_eq!(db.query_row("SELECT value FROM schema_meta WHERE key = 'schema_version'", [], |row| row.get::<_, String>(0)).unwrap(), "12");
    }

    #[test]
    fn saves_recovery_point_atomically_and_rejects_nested_backup() {
        let store = memory_store();
        let mut snapshot = sample_snapshot();
        let data = serde_json::to_string(&snapshot).unwrap();
        snapshot.import_backup = Some(serde_json::json!({"createdAt":"2026-09-10T00:00:00Z","reason":"导入前","data":data}));
        snapshot.courses.clear();
        store.save(&snapshot).unwrap();
        assert_eq!(store.load().unwrap(), Some(snapshot.clone()));
        let mut bad = snapshot.clone();
        bad.import_backup.as_mut().unwrap()["data"] = serde_json::Value::String(serde_json::to_string(&snapshot).unwrap());
        assert!(store.save(&bad).unwrap_err().contains("嵌套"));
        assert_eq!(store.load().unwrap(), Some(snapshot));
    }

    #[test]
    fn rejects_invalid_occurrence_without_overwriting_saved_data() {
        let store = memory_store();
        let original = sample_snapshot();
        store.save(&original).unwrap();
        let mut invalid = original.clone();
        invalid.course_exceptions = vec![serde_json::json!({"courseId":"course-1", "originalDate":"2026-09-21", "kind":"move", "targetDate":"2026-09-23", "startPeriod":4,"endPeriod":2,"location":"B202"})];
        assert!(store.save(&invalid).unwrap_err().contains("目标时间"));
        assert_eq!(store.load().unwrap(), Some(original));
    }

    #[test]
    fn a_save_replaces_removed_rows_in_one_snapshot() {
        let store = memory_store();
        let mut snapshot = sample_snapshot();
        store.save(&snapshot).unwrap();
        snapshot.courses.clear();
        store.save(&snapshot).unwrap();
        assert!(store.load().unwrap().unwrap().courses.is_empty());
    }

    #[test]
    fn rejects_invalid_data_before_opening_a_transaction() {
        let store = memory_store();
        let mut snapshot = sample_snapshot();
        snapshot.courses[0].day = 9;
        assert!(store.save(&snapshot).unwrap_err().contains("时间无效"));
        assert!(store.load().unwrap().is_none());
    }

    #[test]
    fn stores_multiple_local_account_profiles() {
        let store = memory_store();
        let first = LocalAccountProfile {
            id: "account-1".into(),
            school_id: "ndnu".into(),
            login_name: "20260001".into(),
            label: "主账号".into(),
            created_at: "2026-08-31T00:00:00.000Z".into(),
            login_url: Some("https://jwgl.ndnu.edu.cn/jwglxt/xtgl/login_slogin.html".into()),
            schedule_url: Some("https://jwgl.ndnu.edu.cn/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html".into()),
        };
        let second = LocalAccountProfile {
            id: "account-2".into(),
            school_id: "ndnu".into(),
            login_name: "20260002".into(),
            label: "备用账号".into(),
            created_at: "2026-08-31T00:01:00.000Z".into(),
            login_url: None,
            schedule_url: None,
        };
        store.save_account(&first).unwrap();
        store.save_account(&second).unwrap();
        assert_eq!(store.load_accounts().unwrap(), vec![first, second]);
    }

    #[test]
    fn migrates_legacy_account_profiles_without_losing_them() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE local_accounts (
                    id TEXT PRIMARY KEY,
                    school_id TEXT NOT NULL,
                    label TEXT NOT NULL,
                    created_at TEXT NOT NULL
                 );
                 INSERT INTO local_accounts (id, school_id, label, created_at)
                 VALUES ('legacy-1', 'ndnu', 'legacy', '2026-08-31T00:00:00.000Z');",
            )
            .unwrap();

        let store = ScheduleStore::from_connection(connection).unwrap();
        let accounts = store.load_accounts().unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].id, "legacy-1");
        assert_eq!(accounts[0].login_name, "");
        assert_eq!(accounts[0].label, "legacy");
        assert!(accounts[0].login_url.is_none());
        assert!(accounts[0].schedule_url.is_none());
    }

    fn connected_account() -> LocalAccountProfile {
        LocalAccountProfile {
            id: "saved-account".into(), school_id: "custom-jw-example-edu-cn".into(),
            login_name: "synthetic-student".into(), label: "测试账号".into(),
            created_at: "2026-11-06T00:00:00.000Z".into(),
            login_url: Some("https://jw.example.edu.cn/login".into()),
            schedule_url: Some("https://jw.example.edu.cn/timetable?term=1".into()),
        }
    }

    #[test]
    fn saved_school_connection_survives_restart_and_update() {
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("kezhi-account-{}-{nonce}.sqlite3", std::process::id()));
        let mut account = connected_account();
        {
            let store = ScheduleStore::open(&path).unwrap();
            store.save_account(&account).unwrap();
        }
        {
            let store = ScheduleStore::open(&path).unwrap();
            assert_eq!(store.load_accounts().unwrap(), vec![account.clone()]);
            account.schedule_url = Some("https://jw.example.edu.cn/timetable?term=2".into());
            store.save_account(&account).unwrap();
        }
        {
            let store = ScheduleStore::open(&path).unwrap();
            assert_eq!(store.load_accounts().unwrap(), vec![account]);
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn schema_ten_accounts_gain_urls_without_replacing_saved_profiles() {
        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        connection.execute_batch("ALTER TABLE local_accounts DROP COLUMN login_url; ALTER TABLE local_accounts DROP COLUMN schedule_url;
            INSERT INTO local_accounts (id, school_id, login_name, label, created_at) VALUES ('legacy', 'custom-jw-example-edu-cn', 'synthetic-student', 'legacy', '2026-11-06');
            UPDATE schema_meta SET value='10' WHERE key='schema_version';").unwrap();
        let store = ScheduleStore::from_connection(connection).unwrap();
        let mut accounts = store.load_accounts().unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].login_name, "synthetic-student");
        assert!(accounts[0].login_url.is_none());
        assert!(accounts[0].schedule_url.is_none());
        accounts[0].login_url = Some("https://jw.example.edu.cn/login".into());
        store.save_account(&accounts[0]).unwrap();
        assert_eq!(store.load_accounts().unwrap(), accounts);
        let db = store.connection.lock().unwrap();
        assert_eq!(db.query_row("SELECT value FROM schema_meta WHERE key='schema_version'", [], |r| r.get::<_, String>(0)).unwrap(), "12");
    }

    #[test]
    fn invalid_connection_urls_cannot_overwrite_saved_account() {
        let store = memory_store();
        let account = connected_account();
        store.save_account(&account).unwrap();
        for (login, page) in [
            (Some("http://jw.example.edu.cn/login"), None),
            (Some("https://student:secret@jw.example.edu.cn/login"), None),
            (Some("https://foreign.example.edu.cn/login"), None),
            (Some("https://jw.example.edu.cn/login"), Some("https://foreign.example.edu.cn/timetable")),
            (Some("https://jw.example.edu.cn/login"), Some("https://jw.example.edu.cn:8443/timetable")),
            (None, Some("https://jw.example.edu.cn/timetable")),
        ] {
            let mut invalid = account.clone();
            invalid.login_url = login.map(str::to_string);
            invalid.schedule_url = page.map(str::to_string);
            assert!(store.save_account(&invalid).is_err());
            assert_eq!(store.load_accounts().unwrap(), vec![account.clone()]);
        }
    }

    #[test]
    fn account_host_identity_matches_existing_long_and_catalogued_ids() {
        assert_eq!(account_school_id("jwgl.ndnu.edu.cn"), "ndnu");
        assert_eq!(account_school_id("jw.example.edu.cn"), "custom-jw-example-edu-cn");
        let host = format!("{}.example.edu.cn", "a".repeat(55));
        assert_eq!(account_school_id(&host), "custom-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-d8f645c3");
        let mut account = connected_account();
        account.school_id = "custom-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-d8f645c3".into();
        account.login_url = Some(format!("https://{host}/login"));
        account.schedule_url = None;
        assert!(validate_account(&account).is_ok());
    }

    #[test]
    fn migrates_legacy_schedule_state_with_a_term_start_column() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE schedule_state (
                    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                    active_preset_id TEXT NOT NULL,
                    school_name TEXT,
                    school_id TEXT,
                    account_id TEXT,
                    academic_year INTEGER,
                    semester INTEGER,
                    last_sync_at TEXT
                 );",
            )
            .unwrap();

        let store = ScheduleStore::from_connection(connection).unwrap();
        let connection = store.connection.lock().unwrap();
        let count: u8 = connection
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('schedule_state') WHERE name = 'term_starts_on'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);

        let calendar_reminder_and_feature_columns: u8 = connection
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('schedule_state') WHERE name IN ('student_grade', 'teaching_starts_on', 'reminders_enabled', 'default_reminder_minutes', 'selection_assistant_json', 'grades_json')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(calendar_reminder_and_feature_columns, 6);
    }

    #[test]
    fn migrates_legacy_courses_with_a_reminder_column() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch("CREATE TABLE course_meetings (id TEXT PRIMARY KEY);")
            .unwrap();

        let store = ScheduleStore::from_connection(connection).unwrap();
        let connection = store.connection.lock().unwrap();
        let count: u8 = connection
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('course_meetings') WHERE name = 'reminder_minutes'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }
}
