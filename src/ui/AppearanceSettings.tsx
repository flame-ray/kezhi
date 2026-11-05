import { useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon";
import { BackgroundSettingsPanel } from "../backgrounds/BackgroundSettingsPanel";
import {
  getAppearanceMaterial, prefersSolidSurfaces, setAppearanceMaterial, subscribeAppearance,
  type AppearanceMaterial,
} from "./appearance";

interface AppearanceSettingsProps {
  theme?: "light" | "dark";
  onThemeChange?: (theme: "light" | "dark") => void;
}

export function AppearanceSettings({ theme, onThemeChange }: AppearanceSettingsProps) {
  const material = useSyncExternalStore(subscribeAppearance, getAppearanceMaterial, () => "glass");
  const systemSolid = useSyncExternalStore(subscribeAppearance, prefersSolidSurfaces, () => false);
  const [message, setMessage] = useState("");
  const chooseMaterial = (next: AppearanceMaterial) => {
    const saved = setAppearanceMaterial(next);
    setMessage(saved ? "" : "外观已应用，本机存储不可用时不会保存此选择。");
  };

  return <section className="appearance-settings" aria-labelledby="appearance-settings-title">
    <div className="settings-section-heading">
      <div><h3 id="appearance-settings-title">外观</h3><p>留白、光感，和刚刚好的层次。</p></div>
      <span className="appearance-wordmark" aria-hidden="true">Aa</span>
    </div>
    {theme && onThemeChange && <div className="appearance-theme-row">
      <span>界面主题</span>
      <div className="appearance-theme-switch" role="group" aria-label="界面主题">
        <button type="button" aria-pressed={theme === "light"} onClick={() => onThemeChange("light")}><Icon name="sun" />浅色</button>
        <button type="button" aria-pressed={theme === "dark"} onClick={() => onThemeChange("dark")}><Icon name="moon" />深色</button>
      </div>
    </div>}
    <div className="appearance-material-options" role="group" aria-label="界面材质">
      {([
        { value: "glass", label: "通透玻璃", description: "透色课程 · 光感按键" },
        { value: "solid", label: "简洁实色", description: "清晰安静 · 减少特效" },
      ] as const).map(option => <button type="button" key={option.value} className={`appearance-material-choice material-${option.value}`}
        aria-pressed={material === option.value} onClick={() => chooseMaterial(option.value)}>
        <span className="appearance-material-preview" aria-hidden="true"><i /><i /><b><span /><span /><span /></b></span>
        <span className="appearance-choice-copy"><strong>{option.label}</strong><small>{option.description}</small></span>
        <span className="appearance-selection" aria-hidden="true">{material === option.value && <Icon name="check" />}</span>
      </button>)}
    </div>
    <p className="appearance-note">{systemSolid ? "已遵循系统的辅助功能设置，当前使用实色界面。" : "导航、按钮、课程和弹窗统一呈现玻璃光感。支持减少动态效果，也可切换实色提升清晰度。"}</p>
    {message && <p className="appearance-note" role="status">{message}</p>}
    <BackgroundSettingsPanel />
  </section>;
}
