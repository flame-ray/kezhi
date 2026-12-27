import { useState, type ComponentProps } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openReleasePage } from "../platform/updates";
import { version } from "../../package.json";
import type { ReminderSettings } from "../domain/schedule";
import { Icon } from "../ui/Icon";
import { DialogSurface } from "../ui/DialogSurface";
import { WidgetStatusPanel } from "../widgets/WidgetStatusPanel";
import { AppearanceSettings } from "../ui/AppearanceSettings";
import { BackgroundSettingsPanel } from "../backgrounds/BackgroundSettingsPanel";
import "../ui/native-settings.css";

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

function SettingsAction({ icon, label, note, onClick, disabled }: {
  icon: ComponentProps<typeof Icon>["name"];
  label: string;
  note?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  if (!onClick) return null;
  return <button className="option-row" onClick={onClick} disabled={disabled}>
    <Icon className="option-icon" name={icon} />
    <span className="option-copy"><strong>{label}</strong>{note && <small>{note}</small>}</span>
    <Icon className="option-chevron" name="chevron-right" />
  </button>;
}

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
    <DialogSurface className="settings-dialog native-options" labelledBy="settings-title" onClose={onClose}>
      <header className="dialog-header">
        <h2 id="settings-title">设置</h2>
        <button className="icon-button" onClick={onClose} aria-label="关闭"><Icon name="close" /></button>
      </header>

      <div className="settings-body option-scroll">
        <section className="developer-contact" aria-labelledby="developer-contact-title">
          <div className="option-heading">
            <h3 id="developer-contact-title">联系开发者</h3><span>课织 {version}</span>
          </div>
          <div className="option-panel">
            {developerContacts.map(contact => <button className="option-row contact-copy" key={contact.label}
              aria-label={`复制${contact.label}`} aria-describedby={`contact-${contact.label}`}
              onClick={() => void copyContact(contact.label, contact.value)}>
              <span>{contact.label}</span>
              <strong id={`contact-${contact.label}`}>{contact.value}</strong>
              <span aria-hidden="true">复制</span>
            </button>)}
            <div className="option-row developer-update-source">
              <button aria-label="打开更新页" title={officialUpdatesUrl} aria-describedby="official-updates" onClick={() => void openOfficialUpdates()}>
                <span className="option-copy">
                  <strong>GitHub</strong>
                  <small>打开更新页</small>
                  <span id="official-updates">官方更新发布地址 GitHub Releases {officialUpdatesUrl}</span>
                </span>
                <Icon name="arrow-right" />
              </button>
              <button aria-label="复制GitHub更新网址" onClick={() => void copyContact("GitHub 更新网址", officialUpdatesUrl)}>复制</button>
            </div>
            <SettingsAction icon="refresh" label="检查更新" onClick={onCheckUpdate} />
          </div>
          {contactMessage && <p role="status" className="option-note">{contactMessage}</p>}
        </section>

        <AppearanceSettings theme={theme} onThemeChange={onThemeChange} />

        {(onOpenExams || onOpenChanges || onOpenExport || onOpenBackup) && <section aria-labelledby="settings-data-title">
          <h3 className="option-heading" id="settings-data-title">课表与数据</h3>
          <div className="option-panel">
            <SettingsAction icon="exam" label="考试中心" onClick={onOpenExams} />
            <SettingsAction icon="clock" label="调课记录中心" onClick={onOpenChanges} />
            <SettingsAction icon="calendar" label="导入手机日历" note="日历与课表备份" onClick={onOpenExport} />
            <SettingsAction icon="shield" label="导入前自动备份" onClick={onOpenBackup} />
          </div>
        </section>}

        <section aria-labelledby="settings-reminder-title">
          <div className="option-heading">
            <h3 id="settings-reminder-title">提醒</h3>
            <span>{settings.enabled ? `提前 ${settings.defaultMinutes} 分钟` : "已关闭"}</span>
          </div>
          <div className="option-panel">
            <button className="option-row" onClick={() => void toggle()} disabled={busy || !nativeNotifications} aria-pressed={settings.enabled}>
              <Icon className="option-icon" name="bell" />
              <span className="option-copy">
                <strong>系统课程与考试通知</strong>
                <small>{nativeNotifications ? settings.enabled ? `已安排 ${scheduledCount} 条提醒` : "上课、考试与作业截止提醒" : "请在安装版中使用"}</small>
              </span>
              <i className={`switch ${settings.enabled ? "active" : ""}`} aria-hidden="true" />
            </button>
            <label className="option-row reminder-time">
              <span>默认提前时间</span>
              <select value={settings.defaultMinutes} onChange={event => onDefaultMinutesChange(Number(event.target.value))} disabled={!settings.enabled}>
                {reminderChoices.map(minutes => <option value={minutes} key={minutes}>提前 {minutes} 分钟</option>)}
              </select>
            </label>
            <button className="option-row" onClick={() => void testNotification()} disabled={busy || !nativeNotifications}>
              <Icon className="option-icon" name="bell" />发送测试通知
            </button>
          </div>
          <p className="option-note">提醒由本机发送，系统省电设置可能影响送达时间。</p>
        </section>

        {onPinWidget && <section aria-labelledby="settings-widget-title">
          <div className="option-heading">
            <h3 id="settings-widget-title">桌面小组件</h3><span>今天与下一节</span>
          </div>
          <div className="option-panel">
            <SettingsAction icon="plus" label={widgetBusy ? "正在准备…" : "添加桌面小组件"} onClick={addWidget} disabled={widgetBusy} />
            <SettingsAction icon="settings" label="小组件外观设置"
              onClick={() => void invoke("configure_course_widget").catch(() => setWidgetMessage("无法打开外观设置，请稍后重试"))} />
            {onRefreshWidget && <details className="settings-diagnostics">
              <summary className="option-row">
                <Icon className="option-icon" name="refresh" />
                <span className="option-copy">同步状态与帮助</span>
                <Icon className="option-chevron" name="chevron-right" />
              </summary>
              <WidgetStatusPanel onRefresh={onRefreshWidget} syncStatus={widgetStatus} />
            </details>}
          </div>
          <p className="option-note" role="status">{widgetMessage || widgetStatus}</p>
          <p className="option-note">拉高小组件可查看全天课表，点课程可打开详情。</p>
        </section>}

        <BackgroundSettingsPanel />
        <p className="option-note settings-privacy-caption">你的课表，只在你的设备上。</p>
      </div>

      <footer className="dialog-footer">
        <button className="primary-button" onClick={onClose}>完成</button>
      </footer>
    </DialogSurface>
  );
}
