import { Icon } from "../ui/Icon";

interface EmptyScheduleProps {
  onImport: () => void;
  onCreate: () => void;
}

export function EmptySchedule({ onImport, onCreate }: EmptyScheduleProps) {
  return (
    <div className="empty-schedule-overlay empty-schedule-glass">
      <div className="empty-calendar-mark" aria-hidden="true">
        <i /><i /><span><Icon name="calendar" /></span>
      </div>
      <h2>导入你的第一张课表</h2>
      <p>登录教务系统或选择课表文件。<br />确认预览后，课程会保存在本机。</p>
      <div className="empty-actions">
        <button className="primary-button" onClick={onImport}><Icon name="school" />导入教务课表</button>
        <button className="soft-button" onClick={onCreate}><Icon name="plus" />手动添加课程</button>
      </div>
    </div>
  );
}
