import { useLayoutEffect, useRef, type RefObject } from "react";
import { MOTION, navigationSpringKeyframes, reducedMotion } from "./Motion";

/** One shared pill: compositor-only slide + damped squash, interruptible at its current position. */
export function NavigationIndicator({ active, container }: { active: string; container: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | undefined>(undefined);
  const initialized = useRef(false);
  useLayoutEffect(() => {
    const pill = ref.current;
    // A child's layout effect can run before its parent's ref is attached.
    // This pill is a direct child of the navigation; initialize its first pose
    // now so the very first tap animates rather than jumping to the destination.
    const nav = container.current ?? pill?.parentElement;
    if (!nav || !pill) return;
    const compact = window.matchMedia("(max-width: 760px)");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => {
      animation.current?.cancel();
      animation.current = undefined;
      delete pill.dataset.moving;
    };
    const place = (animate: boolean) => {
      const button = nav.querySelector<HTMLElement>(".nav-item.active");
      if (!button || !compact.matches) {
        stop(); initialized.current = false; pill.style.opacity = "0"; return;
      }
      const width = Math.max(40, button.offsetWidth - 4);
      const x = button.offsetLeft + (button.offsetWidth - width) / 2;
      const current = getComputedStyle(pill).transform;
      const pose = current === "none" ? { x, scaleX: 1, scaleY: 1 } : (() => {
        const matrix = new DOMMatrixReadOnly(current);
        return { x: matrix.m41, scaleX: matrix.m11, scaleY: matrix.m22 };
      })();
      stop();
      pill.style.setProperty("--nav-indicator-width", `${width}px`);
      pill.style.transform = `translate3d(${x}px, 0, 0)`;
      pill.style.opacity = "1";
      if (animate && initialized.current && pill.animate && !reducedMotion() && Math.abs(x - pose.x) > 1) {
        pill.dataset.moving = "true";
        const run = pill.animate(navigationSpringKeyframes(pose, x, nav.clientWidth - width), { duration: MOTION.spring, easing: "linear" });
        animation.current = run;
        const finish = () => {
          if (animation.current !== run) return;
          animation.current = undefined;
          delete pill.dataset.moving;
        };
        run.onfinish = finish;
        run.oncancel = finish;
      }
      initialized.current = true;
    };
    place(true);
    let width = nav.clientWidth;
    const observer = new ResizeObserver(() => {
      if (nav.clientWidth !== width) { width = nav.clientWidth; place(false); }
    });
    observer.observe(nav);
    const reset = () => place(false);
    const visibility = () => { if (document.hidden) reset(); };
    compact.addEventListener("change", reset);
    motion.addEventListener("change", reset);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", reset);
    return () => {
      observer.disconnect();
      compact.removeEventListener("change", reset);
      motion.removeEventListener("change", reset);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", reset);
      // Do not cancel here: a new active tab reads the in-flight pose before
      // replacing it. The unmount-only cleanup below still disposes animation.
    };
  }, [active, container]);
  useLayoutEffect(() => () => animation.current?.cancel(), []);
  return <div ref={ref} className="navigation-indicator" aria-hidden="true" />;
}
