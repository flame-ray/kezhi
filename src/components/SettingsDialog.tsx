import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openReleasePage } from "../platform/updates";
import { version } from "../../package.json";
import type { ReminderSettings } from "../domain/schedule";
import { Icon } from "../ui/Icon";
import { DialogSurface } from "../ui/DialogSurface";
import { WidgetStatusPanel } from "../widgets/WidgetStatusPanel";
import { AppearanceSettings } from "../ui/AppearanceSettings";
import '../ui/settings-minimal.css';

interface SettingsDialogProps {
  settings: ReminderSettings;
  scheduledCount: number;
  nativeNotifications: boolean;
  onToggleReminders: (enabled: boolean) => Promise<boolean>;
  onDefaultMinutesChange: (minutes: number) => void;
  onTestNotification: () => Promise<void>;
  onClose: () => void;
  onOpenExport?: () => void;
  onOpenChanges?: () => void;
  onOpenBackup?: () => void;
  onOpenExams?: () => void;
  onCheckUpdate?: () => void;
  onPinWidget?: () => Promise<string>;
  onRefreshWidget?: () => Promise<void>;
  widgetStatus?: string;
  theme?: "light" | "dark";
  onThemeChange?: (theme: "light" | "dark") => void;
}

const reminderChoices = [5, 10, 15, 20, 30, 45, 60];
const developerContacts = [{ label: "邮箱", value: "rayflame1949@outlook.com" }, { label: "QQ", value: "3886269343" }];
const officialUpdatesUrl = "https://github.com/flame-ray/kezhi/releases";

export function SettingsDialog({
  settings,
  scheduledCount,
  nativeNotifications,
  onToggleReminders,
  onDefaultMinutesChange,
  onTestNotification,
  onClose,
  onOpenExport,
  onOpenChanges,
  onOpenBackup,
  onOpenExams,
  onCheckUpdate,
  onPinWidget,
  onRefreshWidget,
  widgetStatus,
  theme,
  onThemeChange,
}: SettingsDialogProps) {
  const [busy, setBusy] = useState(false);
  const [contactMessage, setContactMessage] = useState("");
  const [widgetBusy, setWidgetBusy] = useState(false);
  const [widgetMessage, setWidgetMessage] = useState('');
  const addWidget = async () => {
    if (!onPinWidget || widgetBusy) return;
    setWidgetBusy(true);
    try { setWidgetMessage(await onPinWidget()); }
    catch { setWidgetMessage('无法添加，请检查课表已加载后重试；也可从手机桌面的小组件列表添加课织。'); }
    finally { setWidgetBusy(false); }
  };
  const copyContact = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setContactMessage(`${label}已复制`); }
    catch { setContactMessage(`无法自动复制，请手动复制：${value}`); }
  };
  const openOfficialUpdates = async () => {
    try {
      await openReleasePage();
      setContactMessage("已打开 GitHub 官方更新页");
    } catch {
      try { await navigator.clipboard.writeText(officialUpdatesUrl); setContactMessage("无法打开浏览器，更新网址已复制"); }
      catch { setContactMessage(`无法打开浏览器，请手动访问：${officialUpdatesUrl}`); }
    }
  };

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try { await onToggleReminders(!settings.enabled); }
    finally { setBusy(false); }
  };

  const testNotification = async () => {
    if (busy) return;
    setBusy(true);
    try { await onTestNotification(); }
    finally { setBusy(false); }
  };

  return (
    <DialogSurface className="settings-dialog settings-minimal" labelledBy="settings-title" onClose={onClose}>
        <header className="dialog-header">
          <div><h2 id="settings-title">设置</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><Icon name="close" /></button>
        </header>

        <div className="settings-body">
          <section className="settings-developer" aria-labelledby="developer-contact-title">
            <div className="settings-group-heading"><h3 id="developer-contact-title">联系开发者</h3><span>课织 {version}</span></div>
            <div className="settings-contact-grid">
              {developerContacts.map(contact => <button className="settings-contact-item" key={contact.label} aria-label={`复制${contact.label}`} onClick={() => void copyContact(contact.label, contact.value)}><span>{contact.label}</span><strong>{contact.value}</strong><span className="settings-copy-label" aria-hidden="true">复制</span></button>)}
            </div>
            <div className="settings-release-row"><span><strong>GitHub</strong><small>官方更新推送地</small></span><button className="soft-button" onClick={() => void openOfficialUpdates()}>打开更新页<Icon name="arrow-right" /></button><button className="soft-button" aria-label="复制GitHub更新网址" onClick={() => void copyContact("GitHub 更新网址", officialUpdatesUrl)}>复制</button></div>
            {contactMessage && <p role="status" className="contact-copy-status">{contactMessage}</p>}
          </section>
          <AppearanceSettings theme={theme} onThemeChange={onThemeChange} />

          <section className="settings-group" aria-labelledby="settings-data-title"><div className="settings-group-heading"><h3 id="settings-data-title">课表与数据</h3></div><div className="settings-list">
            {onOpenExams && <button className="settings-toggle-card" onClick={onOpenExams}><span className="settings-icon"><Icon name="calendar" /></span><span className="settings-toggle-copy"><strong>考试中心</strong></span><Icon name="chevron-right" /></button>}
            {onOpenChanges && <button className="settings-toggle-card" onClick={onOpenChanges}><span className="settings-icon"><Icon name="clock" /></span><span className="settings-toggle-copy"><strong>调课记录中心</strong></span><Icon name="chevron-right" /></button>}
            {onOpenExport && <button className="settings-toggle-card" onClick={onOpenExport}><span className="settings-icon"><Icon name="calendar" /></span><span className="settings-toggle-copy"><strong>导入手机日历</strong><small>日历与课表备份</small></span><Icon name="chevron-right" /></button>}
            {onOpenBackup && <button className="settings-toggle-card" onClick={onOpenBackup}><span className="settings-icon"><Icon name="shield" /></span><span className="settings-toggle-copy"><strong>导入前自动备份</strong></span><Icon name="chevron-right" /></button>}
          </div></section>

          <details className="settings-disclosure">
            <summary><Icon name="bell" /><span>提醒</span><small>{settings.enabled ? `提前 ${settings.defaultMinutes} 分钟` : '已关闭'}</small><Icon name="chevron-right" /></summary>
            <div className="settings-disclosure-content">
          <button className="settings-toggle-card" onClick={() => void toggle()} disabled={busy || !nativeNotifications} aria-pressed={settings.enabled}>
            <span className="settings-icon"><Icon name="bell" /></span>
            <span className="settings-toggle-copy">
              <strong>系统课程与考试通知</strong>
              <small>{nativeNotifications ? settings.enabled ? `已安排 ${scheduledCount} 条提醒` : "上课、考试与作业截止提醒" : "请在安装版中使用"}</small>
            </span>
            <i className={`switch ${settings.enabled ? "active" : ""}`} />
          </button>

          <label className="settings-select-row">
            <span><strong>默认提前时间</strong></span>
            <select value={settings.defaultMinutes} onChange={(event) => onDefaultMinutesChange(Number(event.target.value))} disabled={!settings.enabled}>
              {reminderChoices.map((minutes) => <option value={minutes} key={minutes}>提前 {minutes} 分钟</option>)}
            </select>
          </label>

          <button className="soft-button settings-test-notification" onClick={() => void testNotification()} disabled={busy || !nativeNotifications}>发送测试通知</button>
          <p className="settings-caption">通知在本机安排。送达时间可能受系统省电设置影响。</p>
            </div>
          </details>

          {onPinWidget && <details className="settings-disclosure">
            <summary><Icon name="calendar" /><span>桌面小组件</span><small>今天与下一节</small><Icon name="chevron-right" /></summary>
            <div className="settings-disclosure-content settings-list">
              <button className="settings-toggle-card" onClick={() => void addWidget()} disabled={widgetBusy}><span className="settings-icon"><Icon name="plus" /></span><span className="settings-toggle-copy"><strong>{widgetBusy ? '正在准备…' : '添加桌面小组件'}</strong></span><Icon name="chevron-right" /></button>
              <button className="settings-toggle-card" onClick={() => { void invoke('configure_course_widget').catch(() => setWidgetMessage('无法打开外观设置，请稍后重试')); }}><span className="settings-icon"><Icon name="settings" /></span><span className="settings-toggle-copy"><strong>小组件外观设置</strong></span><Icon name="chevron-right" /></button>
              <p className="contact-copy-status" role="status">{widgetMessage || widgetStatus}</p>
              <p className="settings-caption">拉高查看全天课表，点课程打开详情。</p>
              {onRefreshWidget && <details className="settings-diagnostics"><summary>同步状态与帮助<Icon name="chevron-right" /></summary><WidgetStatusPanel onRefresh={onRefreshWidget} syncStatus={widgetStatus} /></details>}
            </div>
          </details>}

          {onCheckUpdate && <div className="settings-list"><button className="settings-toggle-card" onClick={onCheckUpdate}><span className="settings-icon"><Icon name="shield" /></span><span className="settings-toggle-copy"><strong>检查更新</strong></span><small>{version}</small><Icon name="chevron-right" /></button></div>}
          <p className="settings-privacy-caption">你的课表，只在你的设备上。</p>
        </div>

        <footer className="dialog-footer">
          <button className="primary-button" onClick={onClose}>完成</button>
        </footer>
    </DialogSurface>
  );
}
