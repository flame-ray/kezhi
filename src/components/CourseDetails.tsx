import { formatCourseWeeks } from "../domain/courseWeeks";
import { MAX_ACADEMIC_WEEK, type CourseMeeting, type ReminderSettings, type TimetablePreset } from "../domain/schedule";
import { effectiveReminderMinutes } from "../reminders/reminderSchedule";
import { Icon } from "../ui/Icon";
import { DialogSurface } from "../ui/DialogSurface";
import { useCourseMorph } from "../ui/useCourseMorph";
import { MotionRegion, Presence, useCompactLayout } from "../ui/Motion";

const dayNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

interface CourseDetailsProps {
  meeting?: CourseMeeting;
  preset: TimetablePreset;
  reminderSettings: ReminderSettings;
  onClose: () => void;
  onEdit: () => void;
  onReminderChange: (minutes: number | undefined) => void;
  onOpenReminderSettings: () => void;
  onOccurrence?: () => void;
  onLocation: (meeting: CourseMeeting) => void;
  onAssignment?: (meeting: CourseMeeting) => void;
}

export function CourseDetails(props: CourseDetailsProps) {
  const compact = useCompactLayout();
  if (compact) return <Presence>{props.meeting && (
    <DialogSurface snapPoints className={`course-detail-dialog color-${props.meeting.color}`} labelledBy="course-detail-title" onClose={props.onClose}>
      <CourseDetailContent {...props} />
    </DialogSurface>
  )}</Presence>;
  return <MotionRegion className="desktop-course-details" motionKey={props.meeting?.id ?? "empty"}><CourseDetailContent {...props} /></MotionRegion>;
}

function CourseDetailContent({ meeting, preset, reminderSettings, onClose, onEdit, onReminderChange, onOpenReminderSettings, onOccurrence, onLocation, onAssignment }: CourseDetailsProps) {
  const content = useCourseMorph(meeting?.id);
  if (!meeting) {
    return (
      <aside className="detail-panel detail-empty">
        <div className="next-label">接下来</div>
        <div className="empty-orbit">
          <span className="orbit-dot" />
          <Icon name="calendar" />
        </div>
        <h3>点选一门课程</h3>
        <p>查看教师、教室、周次以及提醒设置。课程卡片也可以直接拖动。</p>
        <div className="privacy-note"><Icon name="shield" /><span>姓名与学号默认隐藏，仅保存在本机。</span></div>
      </aside>
    );
  }

  const start = preset.periods.find((period) => period.index === meeting.startPeriod)?.start;
  const end = preset.periods.find((period) => period.index === meeting.endPeriod)?.end;
  const weekText = formatCourseWeeks(meeting.weeks);
  const reminderMinutes = effectiveReminderMinutes(meeting, reminderSettings);
  const reminderActive = reminderSettings.enabled && reminderMinutes > 0;

  return (
    <aside ref={content} className={`detail-panel course-summary color-${meeting.color}`}>
      <header className="detail-overview">
        <div className="detail-actions">
          <button className="icon-button" onClick={onEdit} title="编辑课程"><Icon name="edit" /></button>
          <button className="icon-button" onClick={onClose} title="关闭"><Icon name="close" /></button>
        </div>
        <div className="detail-when"><i />{dayNames[meeting.day - 1]} · 第 {meeting.startPeriod}{meeting.startPeriod !== meeting.endPeriod && "–" + meeting.endPeriod} 节</div>
        <h2 id="course-detail-title">{meeting.title}</h2>
        <div className="detail-time">{start && end ? <>{start}<span>–</span>{end}</> : "时间待定"}</div>
        <button className="detail-location-button" aria-label={`在地图上查看教室：${meeting.location || '未填写教室'}`} onClick={() => onLocation(meeting)}>
          <Icon name="location" /><strong>{meeting.location || '未填写教室'}</strong><Icon name="chevron-right" />
        </button>
      </header>
      <div className="detail-more">
        {meeting.occurrence && <p className="changed-banner">{meeting.note}</p>}
        <div className="detail-shortcuts">
          {onAssignment && <button className="soft-button" aria-label="添加这门课的作业" onClick={() => onAssignment(meeting)}><Icon name="book" />添加作业</button>}
          {onOccurrence && <button className="soft-button occurrence-action" onClick={onOccurrence}>{meeting.occurrence ? "修改／撤销这次变更" : "仅这一次调课／停课"}</button>}
        </div>
        <div className="detail-list">
          <div><Icon name="person" /><span>任课教师</span><strong>{meeting.teacher || "待定"}</strong></div>
          <div><Icon name="calendar" /><span>上课周次</span><strong>{weekText}</strong></div>
          {meeting.courseCode && <div><Icon name="school" /><span>课程代码</span><strong>{meeting.courseCode}</strong></div>}
        </div>

        {meeting.status === "changed" && !meeting.occurrence && (
          <div className="changed-banner">
            <strong>本地调整</strong>
            <span>下次同步时将询问保留哪个版本。</span>
          </div>
        )}

        <button
          className="reminder-row"
          onClick={() => reminderSettings.enabled ? onReminderChange(reminderMinutes > 0 ? 0 : undefined) : onOpenReminderSettings()}
        >
          <span><Icon name="bell" /><span><strong>{meeting.occurrence ? "整门课程的提醒设置" : "上课提醒"}</strong><small>{meeting.status === "cancelled" ? "本次不提醒；以下开关仅影响其他上课日期" :
            !reminderSettings.enabled
              ? "总开关已关闭 · 点击设置"
              : reminderMinutes > 0
                ? `${meeting.reminderMinutes ? "单独设置" : "跟随默认"} · 提前 ${reminderMinutes} 分钟`
                : "这门课不提醒"
          }</small></span></span>
          <i className={`switch ${reminderActive ? "active" : ""}`} />
        </button>
        {meeting.note && !meeting.occurrence && <p className="detail-note">{meeting.note}</p>}
        {meeting.weeks.length > 0 && <div className="detail-week-map" aria-hidden="true">
          <h3>教学周</h3>
          <div>{Array.from({ length: Math.min(MAX_ACADEMIC_WEEK, Math.max(20, ...meeting.weeks)) }, (_, index) =>
            <span key={index} data-class={meeting.weeks.includes(index + 1)}>{index + 1}</span>)}</div>
        </div>}
      </div>
    </aside>
  );
}
