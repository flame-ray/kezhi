import type { ComponentProps } from 'react';
import { DialogSurface } from '../ui/DialogSurface';
import { Icon } from '../ui/Icon';

export type ScheduleTool = 'import' | 'departure' | 'assignments' | 'updates' | 'groups' | 'exams' | 'export' | 'timetable';
const tools: { id: ScheduleTool; title: string; detail: string; icon: ComponentProps<typeof Icon>['name'] }[] = [
  { id: 'import', title: '导入课表', detail: '学校网站或备份文件', icon: 'upload' },
  { id: 'departure', title: '出门上课', detail: '下一节课与教室位置', icon: 'location' },
  { id: 'assignments', title: '作业', detail: '待办与截止日期', icon: 'book' },
  { id: 'exams', title: '考试中心', detail: '考试安排与复习清单', icon: 'calendar' },
  { id: 'groups', title: '多人课表', detail: '查看朋友课表与共同空闲', icon: 'person' },
  { id: 'updates', title: '课表变更', detail: '同步记录与学校连接', icon: 'bell' },
  { id: 'timetable', title: '作息与校历', detail: '夏冬作息、年级与开学日', icon: 'clock' },
  { id: 'export', title: '导出与手机日历', detail: '备份课表或加入系统日历', icon: 'download' },
];

export function ScheduleTools({ onClose, onSelect, changes, assignments }: {
  onClose: () => void; onSelect: (tool: ScheduleTool) => void; changes: number; assignments: number;
}) {
  return <DialogSurface className="schedule-tools-dialog" labelledBy="schedule-tools-title" onClose={onClose}>
    <header className="dialog-header"><h2 id="schedule-tools-title">课表工具</h2><button className="icon-button" aria-label="关闭工具" onClick={onClose}><Icon name="close" /></button></header>
    <div className="schedule-tools-list">{tools.map(tool => <button className="schedule-tool-row" key={tool.id} aria-label={tool.title} onClick={() => onSelect(tool.id)}>
      <span className="schedule-tool-icon"><Icon name={tool.icon} /></span><span className="schedule-tool-copy"><strong>{tool.title}</strong><small>{tool.detail}</small></span>
      {(tool.id === 'updates' ? changes : tool.id === 'assignments' ? assignments : 0) > 0 && <b>{tool.id === 'updates' ? changes : assignments}</b>}<Icon name="chevron-right" />
    </button>)}</div>
  </DialogSurface>;
}
