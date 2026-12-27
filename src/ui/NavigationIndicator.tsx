import { useLayoutEffect, useRef, type RefObject } from "react";
import { MOTION, navigationSpringKeyframes, reducedMotion } from "./Motion";
import "./navigation-lens.css";

const tabSelector = "button.nav-item:not(.mobile-nav-item)";
interface Scrub {
  id: number;
  x: number;
  y: number;
  box: DOMRect;
  centers: number[];
  buttons: HTMLButtonElement[];
  width: number;
  preview?: HTMLButtonElement;
}

/** One shared pill: compositor-only slide + damped squash, interruptible at its current position. */
export function NavigationIndicator({ active, container }: { active: string; container: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | undefined>(undefined);
  const initialized = useRef(false);
  const blockClick = useRef(false);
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
      const maxX = nav.clientWidth - width;
      const current = getComputedStyle(pill).transform;
      const pose = current === "none" ? { x, scaleX: 1, scaleY: 1 } : (() => {
        const matrix = new DOMMatrixReadOnly(current);
        return { x: matrix.m41, scaleX: matrix.m11, scaleY: matrix.m22 };
      })();
      stop();
      pill.style.setProperty("--nav-indicator-width", `${width}px`);
      pill.style.transform = `translate3d(${x}px, 0, 0)`;
      pill.style.opacity = "1";
      if (animate && initialized.current && pill.animate && !reducedMotion() && (Math.abs(x - pose.x) > 1 || Math.abs(1 - pose.scaleX) > .01)) {
        pill.dataset.moving = "true";
        const run = pill.animate(navigationSpringKeyframes(pose, x, maxX), { duration: MOTION.spring, easing: "linear" });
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
    let scrub: Scrub | undefined;
    const clear = () => {
      if (!scrub) return;
      if (scrub.preview) delete scrub.preview.dataset.preview;
      delete nav.dataset.scrubbing;
      const { id } = scrub;
      scrub = undefined;
      if (nav.hasPointerCapture(id)) nav.releasePointerCapture(id);
    };
    const down = (event: PointerEvent) => {
      if (!event.isPrimary) { clear(); place(false); return; }
      blockClick.current = false;
      if (event.button !== 0 || !compact.matches || !(event.target as Element).closest(tabSelector)) return;
      const buttons = [...nav.querySelectorAll<HTMLButtonElement>(tabSelector)];
      scrub = {
        id: event.pointerId, x: event.clientX, y: event.clientY, box: nav.getBoundingClientRect(),
        buttons, centers: buttons.map(button => button.offsetLeft + button.offsetWidth / 2), width: pill.offsetWidth,
      };
    };
    const move = (event: PointerEvent) => {
      const g = scrub;
      if (!g || g.id !== event.pointerId) return;
      const dx = Math.abs(event.clientX - g.x), dy = Math.abs(event.clientY - g.y);
      if (!g.preview) {
        if (Math.max(dx, dy) < 7) return;
        blockClick.current = true;
        if (dy > dx) { clear(); return; }
        nav.setPointerCapture(g.id);
        stop();
        nav.dataset.scrubbing = "true";
      }
      event.preventDefault();
      const localX = event.clientX - g.box.left;
      const center = Math.max(g.centers[0], Math.min(g.centers[g.centers.length - 1], localX));
      const nearest = g.centers.reduce((best, x, i) =>
        Math.abs(center - x) < Math.abs(center - g.centers[best]) ? i : best, 0);
      if (g.preview !== g.buttons[nearest]) {
        if (g.preview) delete g.preview.dataset.preview;
        g.preview = g.buttons[nearest];
        g.preview.dataset.preview = "true";
      }
      const x = (motion.matches ? g.centers[nearest] : center) - g.width / 2;
      const stretch = motion.matches ? 0 : .06 + Math.abs(center - g.centers[nearest]) / g.width * .17;
      pill.style.transform = `translate3d(${x}px,0,0) scale(${1 + stretch},${1 - stretch * .42})`;
    };
    const end = (event: PointerEvent) => {
      const g = scrub;
      if (!g || event.pointerId !== g.id) return;
      const button = g.preview;
      clear();
      if (!button) return;
      // Only a deliberate release inside the three-tab track commits a change.
      const inside = event.clientY >= g.box.top - 24 && event.clientY <= g.box.bottom + 12 &&
        event.clientX >= g.box.left - 10 && event.clientX <= g.box.left + g.centers[g.centers.length - 1] + g.width / 2 + 4;
      if (event.type === "pointerup" && inside && !button.matches(".active") &&
          !nav.closest('[inert],[data-expanded="true"]')) button.click();
      else place(true);
    };
    const lost = (event: PointerEvent) => { if (event.target === nav) end(event); };
    const intercept = (event: MouseEvent) => {
      if (blockClick.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); }
    };
    nav.addEventListener("pointerdown", down);
    nav.addEventListener("pointermove", move);
    nav.addEventListener("pointerup", end);
    nav.addEventListener("pointercancel", end);
    nav.addEventListener("lostpointercapture", lost);
    nav.addEventListener("click", intercept, true);
    let width = nav.clientWidth;
    const reset = () => { clear(); place(false); };
    const observer = new ResizeObserver(() => {
      if (nav.clientWidth !== width) { width = nav.clientWidth; reset(); }
    });
    observer.observe(nav);
    const visibility = () => { if (document.hidden) reset(); };
    compact.addEventListener("change", reset);
    motion.addEventListener("change", reset);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", reset);
    window.addEventListener("resize", reset);
    return () => {
      clear();
      nav.removeEventListener("pointerdown", down);
      nav.removeEventListener("pointermove", move);
      nav.removeEventListener("pointerup", end);
      nav.removeEventListener("pointercancel", end);
      nav.removeEventListener("lostpointercapture", lost);
      nav.removeEventListener("click", intercept, true);
      observer.disconnect();
      compact.removeEventListener("change", reset);
      motion.removeEventListener("change", reset);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", reset);
      window.removeEventListener("resize", reset);
      // Do not cancel here: a new active tab reads the in-flight pose before
      // replacing it. The unmount-only cleanup below still disposes animation.
    };
  }, [active, container]);
  useLayoutEffect(() => () => animation.current?.cancel(), []);
  return <div ref={ref} className="navigation-indicator" aria-hidden="true" />;
}
