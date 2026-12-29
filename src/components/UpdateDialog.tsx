import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { version } from '../../package.json';
import { getRuntimeCapabilities } from '../platform/runtime';
import type { UpdatePhase } from '../platform/updateDownload';
import { checkRelease, openReleasePage } from '../platform/updates';
import { DialogSurface } from '../ui/DialogSurface';
import { Icon } from '../ui/Icon';
import { useExiting } from '../ui/Motion';
import { hasAndroidReleaseAsset, isNewerVersion, OFFICIAL_RELEASES_URL, type ReleaseInfo } from '../updates/releases';
import type { ReleaseCheckState } from '../updates/useReleaseCheck';
import { useUpdateDownload } from '../updates/useUpdateDownload';
import './update-progress.css';

const phaseLabel: Record<UpdatePhase, string> = {
  idle: '',
  checking: '正在确认官方安装包…',
  downloading: '正在下载更新',
  verifying: '正在校验安装包…',
  ready: '下载完成',
  cancelled: '下载已取消',
  error: '更新失败',
};
const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

function releaseSummary(busy: boolean, release?: ReleaseInfo) {
  if (busy) return '正在检查正式版本…';
  if (!release) return '检查可用更新';
  if (isNewerVersion(release.version, version)) return `发现新版本 ${release.version}`;
  if (isNewerVersion(version, release.version)) return '当前安装版本高于公开版本';
  return '已经是最新正式版本';
}

function DownloadProgress({ progress, downloading, busy, permissionRequired, run }: ReturnType<typeof useUpdateDownload>) {
  const { state, downloaded, total } = progress;
  if (state === 'idle') return null;
  const percent = state === 'downloading' && total > 0
    ? Math.min(100, Math.floor(downloaded / total * 100)) : undefined;
  return <>
    <div className="update-progress-panel" role="status">
      <strong>{phaseLabel[state]}{state === 'ready' && progress.version && ` · ${progress.version}`}</strong>
      {downloading && <>
        <progress aria-label="更新下载进度" max={100} value={percent} />
        <small>{state === 'downloading' ? megabytes(downloaded) : '请稍候'}
          {percent !== undefined && ` / ${megabytes(total)} · ${percent}%`}
        </small>
        <small>关闭此窗口后下载会继续，可重新打开查看或安装。</small>
        <button className="soft-button" disabled={busy} onClick={() => run('cancel')}>取消下载</button>
      </>}
      {state === 'error' && <p className="form-error">{progress.error || '请检查网络后重试'}</p>}
    </div>
    {state === 'ready' && permissionRequired && <div className="update-permission">
      <p>请先在系统设置中允许课织安装应用，返回后再次点击“安装更新”。</p>
      <button className="soft-button" disabled={busy} onClick={() => run('settings')}>打开安装权限设置</button>
    </div>}
  </>;
}

export function UpdateDialog({ onClose, releaseCheck, startImmediately = false }: { onClose: () => void; releaseCheck?: ReleaseCheckState; startImmediately?: boolean }) {
  const [release, setRelease] = useState(releaseCheck?.newRelease);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | undefined>(undefined);
  const android = getRuntimeCapabilities().platform === 'android';
  const exiting = useExiting();
  const download = useUpdateDownload(android && !exiting);

  useLayoutEffect(() => {
    if (exiting) setBusy(false);
    return () => request.current?.abort();
  }, [exiting]);
  useEffect(() => {
    if (releaseCheck?.newRelease) setRelease(releaseCheck.newRelease);
  }, [releaseCheck?.newRelease]);

  function close() {
    request.current?.abort();
    download.close();
    onClose();
  }

  async function check(install = false) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setRelease(undefined);
    try {
      const next = await (releaseCheck?.checkNow ?? checkRelease)(controller.signal);
      if (controller.signal.aborted) return;
      setRelease(next);
      if (install && android && isNewerVersion(next.version, version) && hasAndroidReleaseAsset(next)) {
        download.run('start');
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (typeof cause === 'string') setError(cause);
      else if (cause instanceof Error && cause.name !== 'AbortError') setError(cause.message);
      else setError('连接超时，请检查网络后重试');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function openPage() {
    try { await openReleasePage(); }
    catch { setError('无法打开浏览器，请复制下方官方更新网址'); }
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(OFFICIAL_RELEASES_URL);
      setError('更新网址已复制');
    } catch { setError('无法自动复制，请长按网址复制'); }
  }

  const newer = android && release && isNewerVersion(release.version, version);
  const hasApk = newer && hasAndroidReleaseAsset(release);
  const { state } = download.progress;
  const ready = state === 'ready' && (!newer || download.progress.version === release?.version);
  const autoStart = useRef(startImmediately);
  useEffect(() => {
    if (!autoStart.current || exiting || download.busy || download.error || !hasApk) return;
    autoStart.current = false;
    if (!download.downloading) download.run(ready ? 'install' : 'start');
  }, [download, exiting, hasApk, ready]);
  const retry = state === 'error' || state === 'cancelled';
  const disabled = busy || download.downloading || download.busy;
  const feedback = download.error || error || (!busy && releaseCheck?.error);

  return <DialogSurface className="settings-dialog" labelledBy="update-title" onClose={close}>
    <header className="dialog-header">
      <div>
        <span className="eyebrow">官方版本更新</span>
        <h2 id="update-title">软件更新</h2>
        <p>当前版本 {version} · 正式更新来自 GitHub</p>
      </div>
      <button className="icon-button" aria-label="关闭更新" onClick={close}><Icon name="close" /></button>
    </header>
    <div className="settings-body update-body" aria-busy={busy}>
      <div className="update-summary" role="status">
        <Icon name="shield" />
        <strong>{releaseSummary(busy, release)}</strong>
        <p>{android ? '点击一键更新，自动下载并校验安装包，最后由你在系统窗口确认安装。' : '仅查询公开版本信息，不上传课表、账号或密码。'}</p>
      </div>
      {android && <DownloadProgress {...download} />}
      {feedback && <p className="form-error" role="alert">{feedback}</p>}
      {releaseCheck?.available ? <section className="settings-section">
        <label className="switch-field">
          <input type="checkbox" checked={releaseCheck.enabled} onChange={event => releaseCheck.setEnabled(event.target.checked)} />
          <span>打开应用时检查新版</span>
        </label>
        <p>启动时立即检查，有新版就弹窗提示，无需系统通知权限。点击“稍后再说”后，本次使用不再重复提示。</p>
        {releaseCheck.reminders && <>
          <label className="switch-field">
            <input type="checkbox" checked={releaseCheck.reminders.enabled} disabled={releaseCheck.reminders.busy}
              onChange={event => releaseCheck.reminders?.toggle(event.target.checked)} />
            <span>后台检查并发送新版通知</span>
          </label>
          <p>约每 3 小时检查一次，同一版本只提醒一次。系统省电可能延迟通知。仅查询版本，不自动下载安装。</p>
          {releaseCheck.reminders.enabled && !releaseCheck.reminders.permitted && <small>系统通知已关闭，请在系统设置中允许课织发送软件更新通知。</small>}
          {releaseCheck.reminders.error && <small role="alert">{releaseCheck.reminders.error}</small>}
        </>}
        {releaseCheck.checking && !busy && <small>正在自动检查新版…</small>}
      </section> : <p>当前平台仅手动检查软件更新，不会自动联网检查、下载或安装。</p>}
      {releaseCheck && <small>{releaseCheck.lastCheckedAt
        ? `最近成功检查：${new Date(releaseCheck.lastCheckedAt).toLocaleString('zh-CN')}`
        : '尚无成功检查记录'}</small>}
      {newer && !hasApk && <p>此版本暂无适用的 Android 安装包，请稍后重新检查。</p>}
      {release && <>
        <p>发布时间：{new Date(release.publishedAt).toLocaleDateString()} · 公开版本 {release.version}</p>
        <h3>更新说明</h3>
        <pre className="release-notes">{release.notes || '开发者未提供更新说明'}</pre>
        <ul>{release.assets.map(asset => <li key={asset.name}>{asset.name} · {megabytes(asset.size)}</li>)}</ul>
      </>}
      <p className="update-address">{OFFICIAL_RELEASES_URL}</p>
      <button className="soft-button" onClick={copyAddress}>复制更新网址</button>
      <small>下载安装包后由系统完成安装，不会静默安装。Android 请使用同一正式签名的安装包覆盖更新。</small>
    </div>
    <footer className="dialog-footer">
      {!android && <button className="soft-button" onClick={openPage}>前往下载页</button>}
      <button className={android ? 'soft-button' : 'primary-button'} disabled={disabled} onClick={() => void check()}>
        {busy ? '检查中…' : release ? '重新检查' : '检查更新'}
      </button>
      {android && ready && <button className="primary-button" disabled={disabled} onClick={() => download.run('install')}>
        安装更新
      </button>}
      {android && !release && !ready && !download.downloading && <button className="primary-button" disabled={disabled} onClick={() => void check(true)}>一键更新</button>}
      {hasApk && !ready && !download.downloading && <button className="primary-button" disabled={disabled} onClick={() => download.run('start')}>
        {retry ? '重新下载' : '一键更新'}
      </button>}
    </footer>
  </DialogSurface>;
}
