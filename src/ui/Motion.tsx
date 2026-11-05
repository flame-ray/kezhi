import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export const MOTION = { enter: 480, exit: 200, standard: 300, spring: 620, easing: "cubic-bezier(0.2, 0, 0, 1)" };
export function reducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export interface SpringPose { x: number; scaleX: number; scaleY: number }

/** Pre-sampled, bounded springs run on the compositor, not a permanent JS frame loop.
 * The first pose is the visible pose, so an interrupted slide never snaps back. */
export function navigationSpringKeyframes(from: SpringPose, target: number, maxX: number): Keyframe[] {
  const distance = target - from.x;
  const overshoot = Math.min(7, Math.abs(distance) * .09);
  return Array.from({ length: 41 }, (_, index) => {
    const t = index / 40;
    if (index === 40) return { offset: 1, transform: `translate3d(${target}px,0,0) scale(1,1)` };
    const response = 1 - Math.exp(-8 * t) * (Math.cos(14 * t) + 8 / 14 * Math.sin(14 * t));
    const proposed = from.x + distance * response;
    const bounded = Math.max(Math.min(from.x, target) - overshoot, Math.min(Math.max(from.x, target) + overshoot, proposed));
    const x = index === 0 ? from.x : Math.max(0, Math.min(maxX, bounded));
    const stretch = Math.sin(Math.PI * Math.min(1, t * 1.85)) * Math.exp(-2 * t) * .24;
    const carry = Math.exp(-12 * t);
    const scaleX = 1 + (from.scaleX - 1) * carry + stretch;
    const scaleY = 1 + (from.scaleY - 1) * carry - stretch * .58;
    return { offset: t, transform: `translate3d(${x}px,0,0) scale(${scaleX},${scaleY})` };
  });
}

export function buttonReleaseKeyframes(scaleX: number, scaleY: number, large = false): Keyframe[] {
  const amplitude = large ? .022 : .065;
  return [
    { offset: 0, transform: `scale(${scaleX},${scaleY})`, easing: "cubic-bezier(.16,.7,.3,1)" },
    { offset: .36, transform: `scale(${1 + amplitude},${1 - amplitude * .5})`, easing: "ease-in-out" },
    { offset: .62, transform: `scale(${1 - amplitude * .45},${1 + amplitude * .3})`, easing: "ease-in-out" },
    { offset: .82, transform: `scale(${1 + amplitude * .13},${1 - amplitude * .1})`, easing: "ease-in-out" },
    { offset: 1, transform: "scale(1,1)" },
  ];
}
const PresenceContext = createContext(false);
export const useExiting = () => useContext(PresenceContext);

export function useCompactLayout() {
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return compact;
}

/** Retain the actual component through its exit, including Android back/save paths. */
export function Presence({ children }: { children: ReactNode }) {
  const visible = children !== null && children !== undefined && children !== false;
  const [retained, setRetained] = useState(visible);
  const latest = useRef(children);
  useLayoutEffect(() => {
    if (visible) {
      latest.current = children;
      setRetained(true);
    }
  }, [children, visible]);
  useLayoutEffect(() => {
    if (visible) return;
    const timer = window.setTimeout(() => setRetained(false), reducedMotion() ? 0 : MOTION.exit);
    return () => window.clearTimeout(timer);
  }, [visible]);
  if (!visible && !retained) return null;
  return <PresenceContext.Provider value={!visible}>{visible ? children : latest.current}</PresenceContext.Provider>;
}

/** Animate a changed region without remounting form fields or animating layout. */
export function MotionRegion({ motionKey, className = "", children }: { motionKey: string | number; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(motionKey);
  useLayoutEffect(() => {
    if (previous.current === motionKey) return;
    const direction = typeof motionKey === "number" && typeof previous.current === "number" && motionKey < previous.current ? -1 : 1;
    previous.current = motionKey;
    const element = ref.current;
    if (element) element.scrollTop = 0;
    if (!element || reducedMotion() || !element.animate) return;
    const animation = element.animate([
      { opacity: .6, transform: `translate3d(${direction * 18}px, 0, 0) scale(.995)`, offset: 0, easing: "cubic-bezier(.16,.8,.2,1)" },
      { opacity: 1, transform: `translate3d(${-direction * 1.5}px, 0, 0) scale(1)`, offset: .7, easing: "ease-out" },
      { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)", offset: 1 },
    ], { duration: 380, easing: "linear" });
    return () => animation.cancel();
  }, [motionKey]);
  return <div ref={ref} className={className}>{children}</div>;
}
