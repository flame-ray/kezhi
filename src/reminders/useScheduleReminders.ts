import { useEffect, useRef, useState } from 'react';
import type { ResolvedAcademicCalendar } from '../domain/academicCalendar';
import type { CourseMeeting, ReminderSettings, ScheduleSnapshot, TimetablePreset } from '../domain/schedule';
import type { ExamRecord } from '../exams/exams';
import { buildExamReminders } from '../exams/examReminders';
import type { SnapshotUpdate } from '../persistence/snapshotPersistence';
import {
  clearScheduledCourseNotifications, ensureNotificationPermission,
  replaceScheduledCourseNotifications, sendReminderTestNotification,
} from '../platform/notifications';
import { buildAssignmentReminders, type Assignment } from '../studentLife/studentLife';
import { buildReminderSchedule, normalizeReminderSettings } from './reminderSchedule';

interface ReminderOptions {
  ready: boolean;
  courses: CourseMeeting[];
  preset: TimetablePreset;
  calendar: ResolvedAcademicCalendar;
  reminderSettings: ReminderSettings;
  exams: ExamRecord[];
  assignments: Assignment[];
  today: Date;
  setSnapshot: (update: SnapshotUpdate<ScheduleSnapshot>) => void;
  setToast: (text: string) => void;
}

export function useScheduleReminders({
  ready, courses, preset, calendar, reminderSettings, exams, assignments, today, setSnapshot, setToast,
}: ReminderOptions) {
  const queue = useRef(Promise.resolve());
  const [scheduledReminderCount, setScheduledReminderCount] = useState(0);

  // Replacing the native schedule is destructive. Serialize replacements, skip obsolete
  // requests, and refill the next 128 slots when the local day changes.
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const schedule = async () => {
      if (!active) return;
      if (!reminderSettings.enabled) {
        await clearScheduledCourseNotifications();
        if (active) setScheduledReminderCount(0);
        return;
      }
      const now = new Date();
      const reminders = [
        ...buildReminderSchedule(courses, preset, calendar, reminderSettings, now),
        ...buildExamReminders(exams, true, now),
        ...buildAssignmentReminders(assignments, true, now),
      ].sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, 128);
      const count = await replaceScheduledCourseNotifications(reminders);
      if (active) setScheduledReminderCount(count);
    };
    const timer = window.setTimeout(() => {
      queue.current = queue.current.then(schedule).catch(error => {
        if (active) setToast('课程提醒安排失败：' + (error instanceof Error ? error.message : String(error)));
      });
    }, 500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [ready, courses, preset, calendar, reminderSettings, exams, assignments, today, setToast]);

  const changeReminderMinutes = (defaultMinutes: number) => setSnapshot(current => ({
    ...current,
    reminderSettings: { ...normalizeReminderSettings(current.reminderSettings), defaultMinutes },
  }));

  const toggleReminders = async (enabled: boolean): Promise<boolean> => {
    if (enabled) {
      try {
        if (!(await ensureNotificationPermission())) {
          setToast("未获得系统通知权限，请在系统设置中允许课织发送通知");
          return false;
        }
      } catch (error) {
        setToast(`无法开启通知：${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    }
    setSnapshot((current) => ({
      ...current,
      reminderSettings: { ...normalizeReminderSettings(current.reminderSettings), enabled },
    }));
    if (!enabled) setScheduledReminderCount(0);
    setToast(enabled ? "课程提醒已开启，正在安排未来通知" : "课程提醒已关闭");
    return true;
  };

  const updateCourseReminder = (courseId: string, minutes: number | undefined) => {
    setSnapshot((current) => ({
      ...current,
      courses: current.courses.map((course) => course.id === courseId ? { ...course, reminderMinutes: minutes } : course),
    }));
    setToast(minutes === 0 ? "这门课已关闭提醒" : "课程提醒已更新");
  };

  const testReminder = async () => {
    try {
      await sendReminderTestNotification();
      setToast("测试通知已发送");
    } catch (error) {
      setToast(`测试通知失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return { scheduledReminderCount, toggleReminders, updateCourseReminder, testReminder, changeReminderMinutes };
}
