import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { buttonReleaseKeyframes, reducedMotion, useExiting } from "./Motion";
import "./press-glow.css";

// The timetable and gesture handles own their pointer lifecycle. Never decorate
// these controls with delegated presses or synthesize a click after cancellation.
export const feedbackExclusions = ".course-card,.agenda-course,.calendar-cell,.course-draft-slot,.sheet-handle,[draggable=true],[data-feedback=none]";

/** A bounded, compositor-only state layer. It never updates the React tree. */
export function InteractionFeedback() {
  useEffect(() => {
    interface Ripple { node: HTMLSpanElement; light: HTMLSpanElement; animation: Animation }
    interface Press { button: HTMLElement; ripple: Ripple; x: number; y: number; large: boolean; rect: DOMRect }
    const pointLight = (light: HTMLElement, rect: DOMRect, event: PointerEvent) => {
      light.style.setProperty("--light-x", (event.clientX - rect.left) + "px");
      light.style.setProperty("--light-y", (event.clientY - rect.top) + "px");
    };
    const active = new Map<number, Press>();
    const springs = new Map<HTMLElement, Animation>();
    const ripples = new Set<Ripple>();
    const root = document.documentElement;
    root.dataset.interactionFeedback = "spring";
    const pose = (button: HTMLElement) => {
      const transform = getComputedStyle(button).transform;
      if (transform === "none") return { x: 1, y: 1 };
      const matrix = new DOMMatrixReadOnly(transform);
      return { x: matrix.m11, y: matrix.m22 };
    };
    const removeRipple = (ripple: Ripple) => {
      const button = ripple.node.parentElement;
      ripples.delete(ripple);
      ripple.animation.onfinish = null;
      ripple.animation.oncancel = null;
      ripple.animation.cancel();
      ripple.node.remove();
      ripple.light.remove();
      if (button && !button.querySelector(".touch-ripple")) delete button.dataset.feedbackContaining;
    };
    const animateButton = (button: HTMLElement, frames: Keyframe[], duration: number, hold = false) => {
      springs.get(button)?.cancel();
      const animation = button.animate(frames, { duration, easing: "linear", fill: hold ? "both" : "none" });
      springs.set(button, animation);
      button.dataset.springPress = "true";
      const clean = () => {
        if (springs.get(button) !== animation) return;
        springs.delete(button);
        delete button.dataset.springPress;
      };
      if (!hold) animation.onfinish = clean;
      animation.oncancel = clean;
    };
    const finish = (id: number, cancelled = false) => {
      const entry = active.get(id);
      if (!entry) return;
      active.delete(id);
      const { button, ripple } = entry;
      const scale = pose(button);
      const spread = !cancelled && ripple.node.isConnected ? getComputedStyle(ripple.node).transform : "";
      springs.get(button)?.cancel();
      if (button.isConnected && !reducedMotion()) {
        const frames = cancelled ? [
          { transform: `scale(${scale.x},${scale.y})` }, { transform: "scale(1,1)" },
        ] : buttonReleaseKeyframes(scale.x, scale.y, entry.large);
        animateButton(button, frames, cancelled ? 120 : 410);
      }
      if (cancelled || reducedMotion() || !ripple.node.isConnected) { removeRipple(ripple); return; }
      // Freeze the visible spread before replacing it with a short fade.
      ripple.node.style.transform = spread;
      ripple.light.classList.add("leaving");
      ripple.animation.cancel();
      ripple.animation = ripple.node.animate([{ opacity: .08 }, { opacity: 0 }], { duration: 170 });
      ripple.animation.onfinish = () => removeRipple(ripple);
      ripple.animation.oncancel = () => removeRipple(ripple);
    };
    const press = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0 || reducedMotion()) return;
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>("button") : null;
      if (!button || !button.animate || button.matches(`${feedbackExclusions},:disabled,[aria-disabled=true]`) || button.closest("[inert]")) return;
      finish(event.pointerId, true);
      const rect = button.getBoundingClientRect();
      const staticPosition = getComputedStyle(button).position === "static";
      const large = rect.width > 240 || rect.height > 96;
      const scale = pose(button);
      animateButton(button, [
        { transform: `scale(${scale.x},${scale.y})`, easing: "cubic-bezier(.2,.8,.2,1)" },
        { transform: large ? "scale(.985)" : "scale(.97)" },
      ], 110, true);
      const size = Math.hypot(rect.width, rect.height) * 2;
      const dot = document.createElement("span");
      dot.className = "touch-ripple";
      dot.setAttribute("aria-hidden", "true");
      Object.assign(dot.style, { width: `${size}px`, height: `${size}px`, left: `${event.clientX - rect.left - size / 2}px`, top: `${event.clientY - rect.top - size / 2}px` });
      if (staticPosition) button.dataset.feedbackContaining = "true";
      const light = document.createElement("span");
      light.className = "touch-light";
      light.setAttribute("aria-hidden", "true");
      pointLight(light, rect, event);
      button.append(dot, light);
      const animation = dot.animate([{ transform: "scale(.08)", opacity: .08 }, { transform: "scale(1)", opacity: .08 }], { duration: 420, easing: "cubic-bezier(0.2,0,0,1)", fill: "forwards" });
      const ripple = { node: dot, light, animation };
      ripples.add(ripple);
      active.set(event.pointerId, { button, ripple, x: event.clientX, y: event.clientY, large, rect });
    };
    const release = (event: PointerEvent) => finish(event.pointerId, event.type === "pointercancel");
    const move = (event: PointerEvent) => {
      const entry = active.get(event.pointerId);
      if (!entry) return;
      const { rect } = entry;
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom ||
          (event.pointerType === "touch" && Math.hypot(event.clientX - entry.x, event.clientY - entry.y) > 10)) {
        finish(event.pointerId, true);
      } else pointLight(entry.ripple.light, rect, event);
    };
    const clear = () => {
      active.clear();
      [...ripples].forEach(removeRipple);
      springs.forEach((animation, button) => { animation.cancel(); delete button.dataset.springPress; });
      springs.clear();
    };
    const visibility = () => { if (document.hidden) clear(); };
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    document.addEventListener("pointerdown", press, { passive: true });
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerup", release, { passive: true });
    document.addEventListener("pointercancel", release, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    motion.addEventListener("change", clear);
    window.addEventListener("blur", clear);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
      document.removeEventListener("visibilitychange", visibility);
      motion.removeEventListener("change", clear);
      window.removeEventListener("blur", clear);
      clear();
      delete root.dataset.interactionFeedback;
    };
  }, []);
  return null;
}

export function Snackbar({ message, onClose, onUndo }: { message: string; onClose: () => void; onUndo?: () => void }) {
  const exiting = useExiting();
  return createPortal(
    <div className="toast material-snackbar" data-phase={exiting ? "exit" : "enter"} role="status">
      <span>{message}</span>
      {onUndo && <button className="snackbar-action" aria-label="撤销删除" disabled={exiting} onClick={onUndo}>撤销</button>}
      <button aria-label="关闭提示" disabled={exiting} onClick={onClose}><Icon name="close" /></button>
    </div>,
    document.body,
  );
}
