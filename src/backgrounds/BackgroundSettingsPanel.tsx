import { useRef, useState } from "react";
import { Icon } from "../ui/Icon";
import { useBackground } from "./BackgroundProvider";
import "./background.css";

export function BackgroundSettingsPanel() {
  const { snapshot, settings, posterUrl, loading, busy, saving, error, playbackIssue,
    importFile, restoreDefault, previewSettings, commitSettings, updateSettings, retryPlayback } = useBackground();
  const input = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [message, setMessage] = useState("");
  const asset = snapshot.asset;
  const disabled = loading || busy;
  const commit = () => { void commitSettings(); };
  const isDynamic = asset?.kind === "video" || asset?.kind === "motion-photo" || asset?.mime === "image/gif" || asset?.mime === "image/webp";

  return <section className="background-settings" aria-labelledby="background-settings-title">
    <div className="settings-section-heading">
      <div><h3 id="background-settings-title">背景</h3><p>照片、实况与循环视频。</p></div>
      <span className="background-local-badge"><Icon name="shield" />仅本机</span>
    </div>
    <div className="background-preview" data-custom={!!asset}>
      {posterUrl && <img src={posterUrl} alt="当前背景封面预览" style={{ objectFit: settings.fit }} />}
      <div className="background-preview-shade" style={{ opacity: settings.dim }} />
      <div className="background-preview-demo" aria-hidden="true"><span>9:41</span><div><i /><i /><i /></div></div>
      <span className="background-preview-caption">{asset ? asset.kind === "motion-photo" ? "实况背景 · 循环片段" : asset.kind === "video" ? "视频背景 · 静态预览" : "照片背景" : "默认光影背景"}</span>
    </div>
    <div className="background-asset-line"><span title={asset?.name}>{asset?.name ?? "选择一张喜欢的照片，或一段风景"}</span>
      {asset && <small>{asset.width} × {asset.height}{asset.duration ? ` · ${Math.round(asset.duration)} 秒` : ""}</small>}
    </div>
    <input ref={input} className="background-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime,.heic,.heif,.mov" tabIndex={-1}
      aria-label="选择背景图片或视频" onChange={async event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (!file) return;
        setConfirmReset(false);
        setMessage("");
        if (await importFile(file)) setMessage("背景已保存到本机，重新打开应用仍然保留。");
      }} />
    <div className="background-actions">
      <button className="secondary-button" type="button" disabled={disabled} onClick={() => input.current?.click()}><Icon name="upload" />{busy ? "正在处理…" : asset ? "更换图片或视频" : "选择图片或视频"}</button>
      {asset && <button className="background-reset-button" type="button" disabled={disabled} onClick={() => setConfirmReset(value => !value)}>恢复默认</button>}
    </div>
    <details className="background-format-help"><summary>支持的格式</summary><p className="background-help">照片、GIF、MP4 / WebM，以及含视频片段的实况照片。苹果实况照片请先导出为视频；不支持的格式会提示。素材仅保存在本机。</p></details>
    {confirmReset && <div className="background-reset-confirm" role="group" aria-label="确认恢复默认背景">
      <p>恢复默认光影背景？仅移除应用内的副本，不会删除相册里的原文件。</p>
      <div><button type="button" onClick={() => setConfirmReset(false)}>保留当前</button><button type="button" disabled={disabled} onClick={async () => {
        if (await restoreDefault()) { setConfirmReset(false); setMessage("已恢复默认背景。"); }
      }}>确认恢复</button></div>
    </div>}
    {asset && <fieldset className="background-controls" disabled={disabled}>
      <legend className="background-visually-hidden">背景显示</legend>
      <label className="background-range"><span>界面透光 <output>{Math.round((1-settings.surfaceOpacity) * 100)}%</output></span>
        <input type="range" min="0.06" max="0.7" step="0.01" value={Number((1-settings.surfaceOpacity).toFixed(2))} aria-label="界面透光程度"
          onChange={event => previewSettings({ surfaceOpacity: 1-Number(event.target.value) })} onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit} />
        <small>玻璃和简洁模式都适用；背景影响阅读时会自动增强对比度。</small>
      </label>
      <label className="background-range"><span>柔光遮罩 <output>{Math.round(settings.dim * 100)}%</output></span>
        <input type="range" min="0" max="0.75" step="0.01" value={settings.dim} aria-label="背景柔光遮罩"
          onChange={event => previewSettings({ dim: Number(event.target.value) })} onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit} />
        <small>提高遮罩，减少背景干扰，文字更清晰。</small>
      </label>
      <label className="background-range"><span>背景虚化 <output>{settings.blur}px</output></span>
        <input type="range" min="0" max="20" step="1" value={settings.blur} aria-label="背景虚化"
          onChange={event => previewSettings({ blur: Number(event.target.value) })} onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit} />
      </label>
      <div className="background-option-row"><span>画面填充</span><div className="background-segmented" role="group" aria-label="背景填充方式">
        <button type="button" aria-pressed={settings.fit === "cover"} onClick={() => void updateSettings({ fit: "cover" })}>铺满</button>
        <button type="button" aria-pressed={settings.fit === "contain"} onClick={() => void updateSettings({ fit: "contain" })}>完整</button>
      </div></div>
      {isDynamic && <label className="background-option-row background-motion-option"><span>循环播放<small>静音播放，切到后台自动暂停。</small></span>
        <input type="checkbox" role="switch" checked={settings.motion} onChange={event => void updateSettings({ motion: event.target.checked })} />
      </label>}
      {isDynamic && <p className="background-help">系统开启“减少动态效果”时使用静态封面。动态背景会增加耗电，可随时关闭播放。</p>}
    </fieldset>}
    {playbackIssue && <div className="background-status background-status-warning" role="status"><span>{playbackIssue}</span><button type="button" onClick={retryPlayback}>重试播放</button></div>}
    {error && <p className="background-status background-status-error" role="alert">{error}</p>}
    {!error && <p className="background-save-status" role="status">{loading ? "正在读取本地背景…" : busy ? "正在检查并保存素材，请稍候…" : saving ? "正在保存显示设置…" : message}</p>}
  </section>;
}
