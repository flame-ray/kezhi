import {
  cancel,
  createChannel,
  Importance,
  isPermissionGranted,
  pending,
  requestPermission,
  Schedule,
  sendNotification,
  Visibility,
} from "@tauri-apps/plugin-notification";
import type { ScheduledCourseReminder } from "../reminders/reminderSchedule";
import { isCourseReminderNotificationId } from "../reminders/reminderSchedule";
import { getRuntimeCapabilities } from "./runtime";

const COURSE_CHANNEL_ID = "course-reminders";
const SELECTION_PREFLIGHT_NOTIFICATION_ID = 2_000_000_001;
const SELECTION_DUE_NOTIFICATION_ID = 2_000_000_002;

export async function ensureNotificationPermission(): Promise<boolean> {
  if (!getRuntimeCapabilities().native) return false;
  if (await isPermissionGranted()) return true;
  return (await requestPermission()) === "granted";
}

async function prepareCourseChannel(): Promise<string | undefined> {
  const capabilities = getRuntimeCapabilities();
  if (capabilities.platform === "android") {
    await createChannel({
      id: COURSE_CHANNEL_ID,
      name: "课程、考试与作业提醒",
      description: "按实际时间提醒课程、考试与作业截止",
      importance: Importance.High,
      visibility: Visibility.Private,
      lights: true,
      vibration: true,
    });
    return COURSE_CHANNEL_ID;
  }
}

export async function replaceScheduledCourseNotifications(reminders: ScheduledCourseReminder[]): Promise<number> {
  if (!getRuntimeCapabilities().native) return 0;
  if (!(await isPermissionGranted())) return 0;

  const channelId = reminders.length ? await prepareCourseChannel() : undefined;
  await cancelScheduledCourseNotifications();

  for (const reminder of reminders) {
    sendNotification({
      id: reminder.id,
      title: reminder.title,
      body: reminder.body,
      schedule: Schedule.at(reminder.at, false, true),
      autoCancel: true,
      group: "kezhi-courses",
      channelId,
      extra: { courseId: reminder.courseId, week: reminder.week, ...(reminder.examId ? { examId: reminder.examId } : {}), ...(reminder.assignmentId ? { assignmentId: reminder.assignmentId } : {}) },
    });
  }
  return reminders.length;
}

export async function clearScheduledCourseNotifications(): Promise<void> {
  if (!getRuntimeCapabilities().native) return;
  if (await isPermissionGranted()) await cancelScheduledCourseNotifications();
}

/** Never prompt for permission from an automatic check. In-app inbox is primary. */
export async function sendScheduleUpdateNotification(count: number): Promise<void> {
  const runtime = getRuntimeCapabilities();
  if (!runtime.native || !(await isPermissionGranted())) return;
  if (runtime.platform === 'android') await createChannel({ id: 'schedule-updates', name: '课表变更', description: '官网课表变化待确认', importance: Importance.Default, visibility: Visibility.Private });
  sendNotification({ id: 700000001, title: '课表有新变化', body: `${count} 项变化待确认，请打开课织的“课表变更”查看。`, autoCancel: true, channelId: runtime.platform === 'android' ? 'schedule-updates' : undefined });
}

async function cancelScheduledCourseNotifications(): Promise<void> {
  const ids = (await pending())
    .map((notification) => notification.id)
    .filter(isCourseReminderNotificationId);
  if (ids.length) await cancel(ids);
}

export async function sendReminderTestNotification(): Promise<void> {
  if (!(await ensureNotificationPermission())) throw new Error("未获得系统通知权限");
  const channelId = await prepareCourseChannel();
  sendNotification({
    title: "课织提醒测试",
    body: "系统通知已连接，今后的课程会按设置时间提醒。",
    channelId,
    autoCancel: true,
  });
}

export async function clearScheduledSelectionNotifications(): Promise<void> {
  if (!getRuntimeCapabilities().native) return;
  await cancel([SELECTION_PREFLIGHT_NOTIFICATION_ID, SELECTION_DUE_NOTIFICATION_ID]);
}
