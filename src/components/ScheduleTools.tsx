import type { ComponentProps } from 'react';
import { DialogSurface } from '../ui/DialogSurface';
import { Icon } from '../ui/Icon';

export type ScheduleTool = 'import' | 'departure' | 'assignments' | 'updates' | 'groups' | 'exams' | 'export' | 'timetable' | 'share';

interface Tool {
  id: ScheduleTool;
  title: string;
  detail: string;
  icon: ComponentProps<typeof Icon>['name'];
}

const shortcuts: Tool[] = [
  { id: 'departure', title: '出门上课', detail: '下一节课与教室位置', icon: 'location' },
  { id: 'assignments', title: '作业', detail: '待办与截止日期', icon: 'book' },
  { id: 'exams', title: '考试中心', detail: '考试安排与复习清单', icon: 'exam' },
];

const sections: { label: string; tools: Tool[] }[] = [
  {
    label: '管理课表',
    tools: [
      { id: 'import', title: '导入课表', detail: '从学校网站或备份文件导入', icon: 'upload' },
      { id: 'updates', title: '课表变更', detail: '同步记录与学校连接', icon: 'bell' },
      { id: 'timetable', title: '作息与校历', detail: '夏冬作息、年级与开学日', icon: 'clock' },
    ],
  },
  {
    label: '协作与分享',
    tools: [
      { id: 'groups', title: '多人课表', detail: '查找与朋友共同空闲的时间', icon: 'person' },
      { id: 'share', title: '课表分享卡片', detail: '生成日课表或周课表图片', icon: 'calendar' },
      { id: 'export', title: '导出与手机日历', detail: '备份课表或加入系统日历', icon: 'download' },
    ],
  },
];

export function ScheduleTools({ onClose, onSelect, changes, assignments }: {
  onClose: () => void; onSelect: (tool: ScheduleTool) => void; changes: number; assignments: number;
}) {
  return <DialogSurface className="schedule-tools-dialog native-options" labelledBy="schedule-tools-title" onClose={onClose}>
    <header className="dialog-header">
      <h2 id="schedule-tools-title">课表工具</h2>
      <button className="icon-button" aria-label="关闭工具" onClick={onClose}><Icon name="close" /></button>
    </header>
    <div className="schedule-tools-list option-scroll">
      <div className="tool-shortcuts" role="group" aria-label="日常安排">
        {shortcuts.map(tool => {
          const pending = tool.id === 'assignments' && assignments > 0;
          const description = pending ? `还有 ${assignments} 项作业待完成` : tool.detail;
          return <button key={tool.id} className="schedule-tool-row tool-shortcut" aria-label={tool.title}
            title={description} aria-description={description} onClick={() => onSelect(tool.id)}>
            <Icon name={tool.icon} />
            <span>{tool.title}</span>
            {pending && <b>{assignments}</b>}
          </button>;
        })}
      </div>
      {sections.map(section => <section key={section.label} aria-label={section.label}>
        <h3 className="option-heading">{section.label}</h3>
        <div className="option-panel">
          {section.tools.map(tool => {
            const pending = tool.id === 'updates' && changes > 0;
            return <button key={tool.id} className="schedule-tool-row option-row" data-pending={pending} aria-label={tool.title}
              aria-describedby={`tool-detail-${tool.id}`} onClick={() => onSelect(tool.id)}>
              <Icon name={tool.icon} className="option-icon" />
              <span className="option-copy">
                <strong>{tool.title}</strong>
                <small id={`tool-detail-${tool.id}`}>{pending ? `${changes} 项待确认 · ${tool.detail}` : tool.detail}</small>
              </span>
              <Icon name="chevron-right" className="option-chevron" />
            </button>;
          })}
        </div>
      </section>)}
    </div>
  </DialogSurface>;
}
