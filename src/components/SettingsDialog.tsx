import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openReleasePage } from "../platform/updates";
import { version } from "../../package.json";
import type { ReminderSettings } from "../domain/schedule";
import { Icon } from "../ui/Icon";
import { DialogSurface } from "../ui/DialogSurface";
import { WidgetStatusPanel } from "../widgets/WidgetStatusPanel";
import { AppearanceSettings } from "../ui/AppearanceSettings";
import { reducedMotion } from "../ui/Motion";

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
  const contactSection = useRef<HTMLElement>(null);
  const addWidget = async () => {
    if (!onPinWidget || widgetBusy) return;
    setWidgetBusy(true);
    try { setWidgetMessage(await onPinWidget()); }
    catch { setWidgetMessage('无法添加，请检查课表已加载后重试；也可从手机桌面的小组件列表添加课织。'); }
    finally { setWidgetBusy(false); }
  };
  const copyContact = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setContactMessage(`${label}已复制`); }
    catch { setContactMessage("系统不允许自动复制，请长按下方联系方式手动复制"); }
  };
  const openOfficialUpdates = async () => {
    try {
      await openReleasePage();
      setContactMessage("已打开 GitHub 官方更新页");
    } catch {
      try { await navigator.clipboard.writeText(officialUpdatesUrl); setContactMessage("无法打开浏览器，更新网址已复制"); }
      catch { setContactMessage("无法打开浏览器，请长按网址手动复制"); }
    }
  };

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    await onToggleReminders(!settings.enabled);
    setBusy(false);
  };

  const testNotification = async () => {
    if (busy) return;
    setBusy(true);
    await onTestNotification();
    setBusy(false);
  };

  return (
    <DialogSurface className="settings-dialog" labelledBy="settings-title" onClose={onClose}>
        <header className="dialog-header">
          <div><span className="eyebrow">你的课织</span><h2 id="settings-title">设置</h2><div className="settings-header-links"><p>把课表调成自己喜欢的样子。</p><button type="button" className="settings-contact-shortcut" onClick={() => contactSection.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" })}>联系开发者<Icon name="arrow-right" /></button></div></div>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><Icon name="close" /></button>
        </header>

        <div className="settings-body">
          <AppearanceSettings theme={theme} onThemeChange={onThemeChange} />
          <section ref={contactSection} className="developer-contact" aria-labelledby="developer-contact-title">
            <div className="developer-contact-heading"><span className="settings-icon"><Icon name="person" /></span><span><h3 id="developer-contact-title">联系开发者</h3><p>反馈问题或提出建议，欢迎通过以下方式联系。</p></span></div>
            <div className="developer-update-source"><span><small>官方更新发布地址</small><strong>GitHub Releases</strong><em>{officialUpdatesUrl}</em></span><div><button className="primary-button" onClick={() => void openOfficialUpdates()}>打开更新页</button><button className="soft-button" aria-label="复制GitHub更新网址" onClick={() => void copyContact("GitHub 更新网址", officialUpdatesUrl)}>复制网址</button></div></div>
            {developerContacts.map(contact => <div className="developer-contact-row" key={contact.label}><span><small>{contact.label}</small><strong>{contact.value}</strong></span><button className="soft-button" aria-label={`复制${contact.label}`} onClick={() => void copyContact(contact.label, contact.value)}>复制</button></div>)}
            <p role="status" className="contact-copy-status">{contactMessage}</p>
            <small>反馈时请勿发送密码、验证码或包含个人隐私的截图。</small>
          </section>
          {onCheckUpdate && <button className="settings-toggle-card" onClick={onCheckUpdate}><span className="settings-icon"><Icon name="shield" /></span><span className="settings-toggle-copy"><strong>检查更新</strong><small>当前版本 {version} · 查看官方新版说明</small></span><Icon name="chevron-right" /></button>}
          {onPinWidget && <section aria-label="桌面小组件">
            {onRefreshWidget && <WidgetStatusPanel onRefresh={onRefreshWidget} syncStatus={widgetStatus} />}
            <button className="settings-toggle-card" onClick={() => void addWidget()} disabled={widgetBusy}>
              <span className="settings-icon"><Icon name="calendar" /></span>
              <span className="settings-toggle-copy"><strong>{widgetBusy ? '正在准备…' : '添加桌面小组件'}</strong><small>今天课程与下一节课 · 点击回到课织</small></span>
              <Icon name="plus" />
            </button>
            <p className="contact-copy-status" role="status">{widgetMessage || widgetStatus}</p>
            <button className="settings-toggle-card" onClick={() => { void invoke('configure_course_widget').catch(() => setWidgetMessage('无法打开外观设置，请稍后重试')); }}>
              <span className="settings-icon"><Icon name="settings" /></span><span className="settings-toggle-copy"><strong>小组件外观设置</strong><small>独立主题、背景透明度、字号与密度 · 查看同步时间</small></span><Icon name="chevron-right" />
            </button>
            <div className="settings-note"><Icon name="calendar" /><span><strong>拉高，展开一整天</strong><small>迷你格看时间，横条看下一节；一格宽、两格宽及大面板拉高后都展示全天课程，已结束的课也保留。课程名和教室自动换行，空间够时全部展开；课程特别多时上下滑动连续查看，不再每三堂翻页。</small></span></div>
            <div className="settings-note"><Icon name="shield" /><span><strong>课程仅保存在本机</strong><small>点课程直达详情，全天面板底部可切换今天／明天，次日自动回到今天。点面板标题或上方按钮可设置独立外观。修改课表后自动同步；带 ↻ 的卡片可手动更新，桌面省电可能延迟刷新。</small></span></div>
          </section>}
          {onOpenExams && <button className="settings-toggle-card" onClick={onOpenExams}><span className="settings-icon"><Icon name="calendar" /></span><span className="settings-toggle-copy"><strong>考试中心</strong><small>考试日期、考场、倒计时与提醒</small></span><Icon name="chevron-right" /></button>}
          {onOpenChanges && <button className="settings-toggle-card" onClick={onOpenChanges}><span className="settings-icon"><Icon name="clock" /></span><span className="settings-toggle-copy"><strong>调课记录中心</strong><small>查看、修改或撤销单次调课／停课</small></span><Icon name="chevron-right" /></button>}
          {onOpenBackup && <button className="settings-toggle-card" onClick={onOpenBackup}><span className="settings-icon"><Icon name="shield" /></span><span className="settings-toggle-copy"><strong>导入前自动备份</strong><small>恢复上一次导入前的课表</small></span><Icon name="chevron-right" /></button>}
          {onOpenExport && <button className="settings-toggle-card" onClick={onOpenExport}>
            <span className="settings-icon"><Icon name="calendar" /></span>
            <span className="settings-toggle-copy"><strong>导入手机日历</strong><small>系统日历、ICS 文件与课表备份</small></span>
            <Icon name="chevron-right" />
          </button>}
          <button className="settings-toggle-card" onClick={toggle} disabled={busy || !nativeNotifications}>
            <span className="settings-icon"><Icon name="bell" /></span>
            <span className="settings-toggle-copy">
              <strong>系统课程与考试通知</strong>
              <small>{nativeNotifications ? settings.enabled ? `已预定 ${scheduledCount} 条未来提醒` : "开启后由系统在后台按时提醒" : "请在 Windows 或 Android 安装版中使用"}</small>
            </span>
            <i className={`switch ${settings.enabled ? "active" : ""}`} />
          </button>

          <label className="settings-select-row">
            <span><strong>默认提前时间</strong><small>未单独设置的课程会使用此时间</small></span>
            <select value={settings.defaultMinutes} onChange={(event) => onDefaultMinutesChange(Number(event.target.value))} disabled={!settings.enabled}>
              {reminderChoices.map((minutes) => <option value={minutes} key={minutes}>提前 {minutes} 分钟</option>)}
            </select>
          </label>

          <div className="settings-note"><Icon name="shield" /><span><strong>全部在本机完成</strong><small>课程、考试和作业内容不会上传。修改安排或作息后，系统提醒会重新安排。此开关也控制已发现课表变更的系统通知，应用内变更记录不受影响。</small></span></div>
          <div className="settings-note reminder-limit-note"><Icon name="clock" /><span><strong>滚动预定下一批提醒</strong><small>课程、考试和作业合计最多预定未来 128 条，按提醒时间排序；每次启动课织都会补充后续提醒。送达受通知权限与系统省电设置影响。</small></span></div>
        </div>

        <footer className="dialog-footer">
          <button className="soft-button" onClick={testNotification} disabled={busy || !nativeNotifications}>发送测试通知</button>
          <button className="primary-button" onClick={onClose}>完成</button>
        </footer>
    </DialogSurface>
  );
}
