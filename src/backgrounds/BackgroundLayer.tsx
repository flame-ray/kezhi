import { useEffect, useRef, useState } from "react";
import { useBackground } from "./BackgroundProvider";
import { sampleBackground } from "./backgroundContrast";
import "./background.css";

export function BackgroundLayer() {
  const { snapshot, settings, assetUrl, posterUrl, playbackRetry, playbackIssue, reportPlaybackIssue, retryPlayback, updateSettings } = useBackground();
  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  const [reducedMotion, setReducedMotion] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const asset = snapshot.asset;
  const isVideo = asset && (asset.kind === "video" || asset.kind === "motion-photo");
  const shouldMove = settings.motion && !reducedMotion && visible;

  useEffect(() => {
    const handleVisibility = () => setVisible(document.visibilityState !== "hidden");
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleMotion = () => setReducedMotion(media.matches);
    document.addEventListener("visibilitychange", handleVisibility);
    media.addEventListener("change", handleMotion);
    return () => { document.removeEventListener("visibilitychange", handleVisibility); media.removeEventListener("change", handleMotion); };
  }, []);

  useEffect(() => { setFailed(false); setPlaying(false); }, [assetUrl, playbackRetry]);

  useEffect(() => {
    // Discard the previous asset's sample while the new poster is loading.
    delete document.documentElement.dataset.backgroundBright;
    delete document.documentElement.dataset.backgroundDark;
    return () => {
      delete document.documentElement.dataset.backgroundBright;
      delete document.documentElement.dataset.backgroundDark;
    };
  }, [posterUrl]);

  useEffect(() => {
    const element = video.current;
    if (!element || !isVideo) return;
    let active = true;
    if (!shouldMove || failed) { element.pause(); setPlaying(false); return; }
    element.muted = true;
    void element.play().catch(() => {
      if (!active) return;
      setFailed(true);
      setPlaying(false);
      reportPlaybackIssue("动态背景暂未播放，已显示封面。可点击重试，或改用静态封面。");
    });
    return () => { active = false; element.pause(); };
  }, [assetUrl, failed, isVideo, playbackRetry, reportPlaybackIssue, shouldMove]);

  if (!asset || !assetUrl || !posterUrl) return null;
  return <>
    <div className="background-layer app-background" aria-hidden="true" data-kind={asset.kind}>
      <img className="app-background-media" src={!isVideo && shouldMove ? assetUrl : posterUrl} alt="" draggable={false}
        onLoad={event => {
          const sample = sampleBackground(event.currentTarget);
          if (!sample) return;
          document.documentElement.dataset.backgroundBright = String(sample.bright);
          document.documentElement.dataset.backgroundDark = String(sample.dark);
        }}
        onError={() => reportPlaybackIssue("背景图片无法显示，请在设置中重新选择背景或恢复默认。")} />
      {isVideo && <video ref={video} className={`app-background-media app-background-video${playing ? " is-playing" : ""}`}
        src={assetUrl} poster={posterUrl} muted loop playsInline preload={shouldMove ? "auto" : "none"}
        onPlaying={() => { setPlaying(true); reportPlaybackIssue(""); }} onPause={() => setPlaying(false)}
        onError={() => { setFailed(true); setPlaying(false); reportPlaybackIssue("这个视频暂时无法播放，已显示封面。请重试，或选择设备支持的 MP4 视频。"); }} />}
      <div className="app-background-tint" />
    </div>
    {playbackIssue && settings.motion && !reducedMotion && <aside className="background-playback-notice" role="status">
      <span>{playbackIssue}</span>
      <div><button type="button" onClick={retryPlayback}>重试</button><button type="button" onClick={() => void updateSettings({ motion: false })}>使用封面</button></div>
    </aside>}
  </>;
}
