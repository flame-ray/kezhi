import { version } from '../../package.json';
import { DialogSurface } from '../ui/DialogSurface';
import { useState } from 'react';
import { hasAndroidReleaseAsset, type ReleaseInfo } from '../updates/releases';
import { Icon } from '../ui/Icon';

export function UpdateNotice({release,onDetails,onInstall}:{
  release:ReleaseInfo; onDetails:()=>void; onInstall?:()=>void;
}) {
  const [dismissed,setDismissed]=useState('');
  if (dismissed===release.version) return null;
  const apk=onInstall && hasAndroidReleaseAsset(release);
  return <aside className="release-available-banner" aria-label="版本更新" aria-live="polite">
    <button className="release-details" onClick={onDetails}>
      <span>发现新版 {release.version}</span>
      <small>查看更新内容 <Icon name="chevron-right" /></small>
    </button>
    {apk && <button className="release-install" onClick={onInstall}><Icon name="download" />一键更新</button>}
    <button className="release-later" aria-label="稍后提醒" onClick={()=>setDismissed(release.version)}><Icon name="close" /></button>
  </aside>;
}

export function UpdatePrompt({ release, onLater, onInstall, onDetails }: {
  release: ReleaseInfo; onLater: () => void; onInstall: () => void; onDetails: () => void;
}) {
  const apk = release.assets.find(asset => asset.name === `Kezhi-${release.version}-arm64.apk`);
  const summary = release.notes.split(/\r?\n/).map(line => line.trim())
    .find(line => line && !line.startsWith('#'))?.replace(/^[-*]\s+/, '').replaceAll('**', '');
  return <DialogSurface className="release-prompt" labelledBy="release-prompt-title" onClose={onLater}>
    <div className="release-prompt-body">
      <div className="release-prompt-heading">
        <span className="release-prompt-mark" aria-hidden="true"><Icon name="download" /></span>
        <div>
          <h2 id="release-prompt-title">发现新版本 {release.version}</h2>
          <small>当前版本 {version}{apk && <> · {(apk.size / 1048576).toFixed(1)} MB</>}</small>
        </div>
      </div>
      {summary && <p>{summary}</p>}
      <button className="release-prompt-more" onClick={onDetails}>查看更新内容<Icon name="chevron-right" /></button>
      <div className="release-prompt-actions">
        <button className="soft-button" onClick={onLater}>稍后再说</button>
        <button className="primary-button" onClick={onInstall}>一键更新</button>
      </div>
    </div>
  </DialogSurface>;
}
