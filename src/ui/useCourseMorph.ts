import { useLayoutEffect, useRef } from "react";
import { MOTION, reducedMotion, useExiting } from "./Motion";

/** Expand the real sheet from a visible course. No cloned controls or second focus tree. */
export function useCourseMorph(id?: string) {
  const content = useRef<HTMLElement>(null);
  const source = useRef<HTMLElement | null>(null);
  const leaving = useExiting();
  useLayoutEffect(() => {
    const body = content.current;
    const sheet = body?.closest<HTMLElement>(".course-detail-dialog");
    if (!sheet || !body || !sheet.animate || !id || reducedMotion()) return;
    if (!leaving) {
      const active = document.activeElement;
      const trigger = active instanceof HTMLElement && active.matches(".course-card,.course-countdown,.agenda-course") ? active : null;
      source.current = trigger ?? document.querySelector(".active-page .course-card.selected");
    }
    const tile = source.current;
    if (!tile?.isConnected || (leaving && sheet.hasAttribute("data-dragging"))) return;
    const start = tile.getBoundingClientRect();
    const viewport = tile.closest(".calendar-scroll")?.getBoundingClientRect();
    const top = Math.max(start.top, viewport?.top ?? 0);
    const bottom = Math.min(start.bottom, viewport?.bottom ?? innerHeight);
    if (bottom - top < 12 || start.width < 12) return;

    sheet.dataset.entered = "true";
    sheet.dataset.morph = "true";
    const end = sheet.getBoundingClientRect();
    const dx = start.left + start.width / 2 - end.left - end.width / 2;
    const dy = (top + bottom) / 2 - end.top - end.height / 2;
    const x = start.width / end.width, y = (bottom - top) / end.height;
    const origin = "translate3d(" + dx + "px," + dy + "px,0) scale(" + x + "," + y + ")";
    const from = { transform: origin };
    const to = { transform:"translate3d(0,0,0) scale(1)" };
    const elastic = sheet.animate(leaving ? [to, from] : [
      { ...from, easing:"cubic-bezier(.18,.74,.18,1)" },
      { ...to, transform:"translate3d(0,-5px,0) scale(1.013,1.006)", offset:.72, easing:"ease-in-out" },
      to,
    ], { id:"course-morph", duration: leaving ? MOTION.exit : 390, easing:leaving ? "cubic-bezier(.35,0,.6,1)" : "linear", fill:leaving ? "forwards" : "none" });
    const reveal = body.animate(leaving ? [{opacity:1},{opacity:0}] : [
      {opacity:0, transform:"translateY(16px)"},
      {opacity:1, transform:"translateY(0)"},
    ], { duration:leaving ? 95 : 235, delay:leaving ? 0 : 78, easing:"ease-out", fill:leaving ? "forwards" : "backwards" });
    return () => {
      elastic.cancel();
      reveal.cancel();
      delete sheet.dataset.morph;
    };
  }, [id, leaving]);
  return content;
}
