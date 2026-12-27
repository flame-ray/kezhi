import { Icon } from "../ui/Icon";
import { useRef } from "react";
import { NavigationIndicator } from "../ui/NavigationIndicator";

const primaryItems = [
  ["课表", "calendar"],
  ["今天", "today"],
  ["成绩", "chart"],
] as const;

const secondaryItems = [
  ["设置", "settings"],
] as const;

interface SidebarProps {
  active: string;
  settingsOpen: boolean;
  schoolName?: string;
  onNavigate: (item: string) => void;
}

export function Sidebar({ active, settingsOpen, schoolName = "尚未连接学校", onNavigate }: SidebarProps) {
  const navigationRef = useRef<HTMLElement>(null);
  return (
    <aside className="sidebar">
      <div className="brand" aria-label="课织">
        <span className="brand-mark"><i/><i/><i/></span>
        <span className="brand-copy"><strong>课织</strong><small>KEZHI</small></span>
      </div>

      <nav ref={navigationRef} className="nav-list primary-navigation" aria-label="主导航">
        <NavigationIndicator active={active} container={navigationRef} />
        {primaryItems.map(([label, icon]) => (
          <button
            className={`nav-item ${active === label ? "active" : ""}`}
            key={label}
            aria-current={active === label ? "page" : undefined}
            aria-label={label}
            title={label}
            onClick={() => onNavigate(label)}
          >
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
        <button
          className={`nav-item mobile-nav-item ${settingsOpen ? "active" : ""}`}
          aria-expanded={settingsOpen}
          aria-haspopup="dialog"
          aria-label="设置"
          onClick={() => onNavigate("设置")}
        >
          <Icon name="settings" />
          <span>设置</span>
        </button>
      </nav>

      <div className="sidebar-spacer" />
      <nav className="nav-list secondary" aria-label="辅助导航">
        {secondaryItems.map(([label, icon]) => (
          <button className="nav-item" key={label} aria-label={label} title={label} onClick={() => onNavigate(label)}>
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar-school"><Icon name="school" /><span>{schoolName}</span></div>
    </aside>
  );
}
