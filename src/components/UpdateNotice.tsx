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
