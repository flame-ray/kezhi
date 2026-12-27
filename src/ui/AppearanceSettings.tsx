import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "./Icon";
import {
  getAppearanceMaterial, getAppearancePalette, prefersSolidSurfaces,
  setAppearanceMaterial, setAppearancePalette, subscribeAppearance,
} from "./appearance";

interface AppearanceSettingsProps {
  theme?: "light" | "dark";
  onThemeChange?: (theme: "light" | "dark") => void;
}

function AppearanceChoice<T extends string>({ label, value, options, onChange, className = "" }: {
  label: string;
  value: T;
  options: [[T, ReactNode], [T, ReactNode]];
  onChange: (value: T) => void;
  className?: string;
}) {
  return <div className="option-row appearance-row">
    <span>{label}</span>
    <div className={`appearance-track ${className}`} role="group" aria-label={`界面${label}`} data-second={value === options[1][0]}>
      {options.map(([key, content]) => (
        <button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{content}</button>
      ))}
    </div>
  </div>;
}

export function AppearanceSettings({ theme, onThemeChange }: AppearanceSettingsProps) {
  const material = useSyncExternalStore(subscribeAppearance, getAppearanceMaterial, () => "glass" as const);
  const palette = useSyncExternalStore(subscribeAppearance, getAppearancePalette, () => "blue" as const);
  const systemSolid = useSyncExternalStore(subscribeAppearance, prefersSolidSurfaces, () => false);
  const [message, setMessage] = useState("");
  const showResult = (saved: boolean) => {
    setMessage(saved ? "" : "外观已应用，本机存储不可用时不会保存此选择。");
  };

  return <section className="appearance-settings" aria-labelledby="appearance-settings-title">
    <h3 className="option-heading" id="appearance-settings-title">外观</h3>
    <div className="option-panel">
      {theme && onThemeChange && <AppearanceChoice label="主题" value={theme} onChange={onThemeChange} options={[
        ["light", <><Icon name="sun" />浅色</>],
        ["dark", <><Icon name="moon" />深色</>],
      ]} />}
      <AppearanceChoice label="配色" value={palette} className="palette-switch"
        onChange={choice => showResult(setAppearancePalette(choice))} options={[
          ["blue", <><i aria-hidden="true" data-swatch="blue" />清透蓝</>],
          ["amber", <><i aria-hidden="true" data-swatch="amber" />晨雾琥珀</>],
        ]} />
      <AppearanceChoice label="材质" value={material} onChange={choice => showResult(setAppearanceMaterial(choice))} options={[
        ["glass", "通透玻璃"], ["solid", "简洁实色"],
      ]} />
    </div>
    <p className="option-note" aria-live="polite">
      {systemSolid ? "已遵循系统的辅助功能设置，当前使用实色界面。" : material === "glass"
        ? "玻璃面板会透出背景，按键带有柔光效果。"
        : "实色面板可减少透光和视觉特效。"}
    </p>
    {message && <p className="option-note" role="status">{message}</p>}
  </section>;
}
