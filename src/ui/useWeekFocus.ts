import { useLayoutEffect, useRef, useState } from "react";
import { dragSample, pullThreshold, shouldExpandWeek } from "../interaction/verticalGestures";
import { releaseVelocity } from "../interaction/weekPaging";
import { reducedMotion, useCompactLayout } from "./Motion";
import { currentDialog } from "../navigation/backNavigation";

interface Pull {
  id: number;
  x: number;
  y: number;
  sample: ReturnType<typeof dragSample>;
  threshold: number;
  locked: boolean;
  animate: boolean;
}

export function useWeekFocus(enabled: boolean) {
  const stage = useRef<HTMLDivElement>(null);
  const compact = useCompactLayout();
  const [open, setOpen] = useState(false);
  const expanded = enabled && open;
  const before = useRef<DOMRect | undefined>(undefined);
  const motion = useRef<Animation | undefined>(undefined);
  const pull = useRef<Pull | undefined>(undefined);

  const toggle = () => {
    const panel = stage.current?.querySelector<HTMLElement>(".calendar-panel");
    if (!panel || !enabled) return;
    // Measure the currently visible frame, including a partially released drag.
    before.current = compact && !reducedMotion() ? panel.getBoundingClientRect() : undefined;
    motion.current?.cancel();
    panel.style.removeProperty("transform");
    setOpen(value => !value);
  };

  useLayoutEffect(() => {
    if (!enabled) setOpen(false);
    const container = stage.current;
    const panel = container?.querySelector<HTMLElement>(".calendar-panel");
    const origin = before.current;
    before.current = undefined;
    if (!container || !panel || !enabled || !compact) return;
    if (origin && !reducedMotion()) {
      const end = panel.getBoundingClientRect();
      const offset = origin.top - end.top;
      const width = origin.width / end.width;
      // Move one layer. Never resize each of the three timetable grids on each frame.
      motion.current = panel.animate([
        { transform: "translateY(" + offset + "px) scaleX(" + width + ")", easing: "cubic-bezier(.17,.77,.25,1)" },
        { transform: "translateY(" + (expanded ? -3 : 4) + "px)", offset: .78, easing: "ease-out" },
        { transform: "translateY(0)" },
      ], { duration: expanded ? 395 : 350 });
      if (!expanded) {
        container.querySelector(".hero-clip")?.animate(
          [{opacity:0, transform:"translateY(-18px)"}, {opacity:1, transform:"translateY(0)"}],
          {duration:300, easing:"ease-out"},
        );
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (!expanded || event.key !== "Escape" || event.defaultPrevented || currentDialog() || container.querySelector(".course-range-picker")) return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener("keydown", escape, true);
    const handle = container.querySelector<HTMLElement>(".focus-hint");
    const bead = handle?.querySelector<HTMLElement>(".focus-bead");
    const clear = () => {
      pull.current = undefined;
      delete container.dataset.pulling;
      handle?.style.removeProperty("transform");
      handle?.style.removeProperty("opacity");
      bead?.style.removeProperty("--tension");
    };
    const release = (commit = false) => {
      const gesture = pull.current;
      clear();
      if (!gesture?.locked) return;
      const distance = Math.max(0, gesture.sample.y - gesture.y);
      const velocity = releaseVelocity(gesture.sample.velocity, performance.now() - gesture.sample.time);
      if (commit && shouldExpandWeek(distance, velocity, gesture.threshold)) {
        toggle();
        return;
      }
      const from = panel.style.transform;
      panel.style.removeProperty("transform");
      if (from && !reducedMotion()) {
        motion.current = panel.animate([{transform:from}, {transform:"translateY(0)"}],
          {duration:280,easing:"cubic-bezier(.17,.75,.25,1.16)"});
      }
    };
    let blockClick = false;
    const cancel = () => release(false);
    const down = (event: PointerEvent) => {
      if (!event.isPrimary) { cancel(); return; }
      blockClick = false;
      if (expanded || event.pointerType === "mouse" || event.button !== 0) return;
      const target = event.target as Element;
      const scroll = panel.querySelector<HTMLElement>(".active-page .calendar-scroll");
      if (!scroll || scroll.scrollTop > 1 || target.closest(".course-range-picker,.course-draft-slot") ||
          panel.querySelector(".week-swipe-track.settling,.course-range-picker") || currentDialog()) return;
      pull.current = {
        id:event.pointerId, x:event.clientX, y:event.clientY, locked:false, animate:!reducedMotion(),
        sample:{ y:event.clientY, time:event.timeStamp, velocity:0 },
        threshold:pullThreshold(window.innerHeight),
      };
    };
    const move = (event: PointerEvent) => {
      const g = pull.current;
      if (!g || g.id !== event.pointerId) return;
      const dy = event.clientY - g.y, dx = Math.abs(event.clientX - g.x);
      if (!g.locked) {
        if (Math.max(dx,Math.abs(dy)) < 8) return;
        if (dy < 8 || dy < dx * 1.25 || panel.querySelector(".swiping,.course-range-picker")) { clear(); return; }
        g.locked = blockClick = true;
        container.setPointerCapture(g.id);
        motion.current?.cancel();
      }
      g.sample = dragSample(g.sample, event.clientY, event.timeStamp);
      event.preventDefault();
      const progress = Math.max(0, dy / g.threshold);
      const ready = progress >= 1;
      const state = ready ? "ready" : "drag";
      if (container.dataset.pulling !== state) container.dataset.pulling = state;
      if (g.animate) {
        const shift = 79 * (1 - Math.exp(-progress * 1.13));
        panel.style.transform = "translate3d(0," + shift + "px,0)";
        if (handle) {
          bead?.style.setProperty("--tension",String(Math.min(1, progress)));
          handle.style.transform = "translate(-50%," + (shift * .52) + "px) scale(" + (.77 + Math.min(1,progress)*.23) + ")";
        }
      }
      if (handle) handle.style.opacity = String(Math.min(1, progress * 1.65));
    };
    const end = (event: PointerEvent) => {
      if (event.pointerId === pull.current?.id) release(event.type === "pointerup");
    };
    const lost = (event: PointerEvent) => { if (event.target === container) end(event); };
    const click = (event: MouseEvent) => {
      if (blockClick && event.detail) { event.preventDefault(); event.stopPropagation(); }
    };
    container.addEventListener("pointerdown",down,true);
    container.addEventListener("pointermove",move);
    container.addEventListener("pointerup",end);
    container.addEventListener("pointercancel",end);
    container.addEventListener("lostpointercapture",lost);
    container.addEventListener("click",click,true);
    window.addEventListener("blur",cancel);
    window.addEventListener("resize",cancel);
    return () => {
      clear();
      motion.current?.cancel();
      panel.style.removeProperty("transform");
      document.removeEventListener("keydown",escape,true);
      container.removeEventListener("pointerdown",down,true);
      container.removeEventListener("pointermove",move);
      container.removeEventListener("pointerup",end);
      container.removeEventListener("pointercancel",end);
      container.removeEventListener("lostpointercapture",lost);
      container.removeEventListener("click",click,true);
      window.removeEventListener("blur",cancel);
      window.removeEventListener("resize",cancel);
    };
  }, [enabled, compact, expanded]);
  return { stage, expanded, toggle };
}
