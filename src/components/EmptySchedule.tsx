import { Icon } from "../ui/Icon";

interface EmptyScheduleProps {
  onImport: () => void;
  onCreate: () => void;
}

export function EmptySchedule({ onImport, onCreate }: EmptyScheduleProps) {
  return (
    <div className="empty-schedule-overlay empty-schedule-glass">
      <div className="empty-calendar-mark" aria-hidden="true"><Icon name="calendar" /></div>
      <span className="empty-eyebrow">让每一天，井然有序</span>
      <h2>导入你的第一张课表</h2>
      <p>登录教务系统，或导入已有课表。<br />先预览，再保存，课程只留在本机。</p>
      <div className="empty-actions">
        <button className="primary-button" onClick={onImport}><Icon name="school" />导入教务课表</button>
        <button className="soft-button" onClick={onCreate}><Icon name="plus" />手动添加课程</button>
      </div>
      <div className="empty-import-types">
        <span><Icon name="shield" />学校官方登录</span>
        <span>Excel</span>
        <span>ICS</span>
        <span>本地保存</span>
      </div>
    </div>
  );
}
