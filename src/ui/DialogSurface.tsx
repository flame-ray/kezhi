import { Fragment, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { dragSample, sheetHeights, snapSheet, type Detent } from "../interaction/verticalGestures";
import { releaseVelocity } from "../interaction/weekPaging";
import { MOTION, reducedMotion, useExiting } from "./Motion";

import { currentDialog, goBackInDialog, registerDialog } from "../navigation/backNavigation";

const focusable = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]';

interface DialogSurfaceProps {
  children: ReactNode;
  className?: string;
  labelledBy: string;
  onClose: () => void;
  onBack?: () => void;
  snapPoints?: boolean;
}


const translateSheet = (y: number) => "translate3d(0," + y + "px,0)";
function resetSlide(surface: HTMLElement) {
  delete surface.dataset.dragging;
  surface.style.removeProperty("transform");
}

const nextUp = { peek: "middle", middle: "full", full: "full" } as const;
const nextDown = { full: "middle", middle: "peek", peek: "peek" } as const;

function CourseSheetWindow({ children }: { children: ReactNode }) {
  return <div className="course-sheet-window">{children}</div>;
}

export function DialogSurface({ children, className = "", labelledBy, onClose, onBack, snapPoints = false }: DialogSurfaceProps) {
  const Frame = snapPoints ? CourseSheetWindow : Fragment;
  const [detent, setDetent] = useState<Detent>("middle");
  const exiting = useExiting();
  const overlay = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  const backRef = useRef(onBack ?? onClose);
  const drag = useRef<{ id: number; x: number; y: number; offset: number; height: number; viewport: number; moved: boolean; sample: ReturnType<typeof dragSample> } | undefined>(undefined);
  const dragged = useRef(false);
  const backdropStart = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const settleAnimation = useRef<Animation | undefined>(undefined);
  closeRef.current = onClose;
  backRef.current = onBack ?? onClose;

  useLayoutEffect(() => {
    const layer = overlay.current;
    const surface = panel.current;
    if (!layer || !surface) return;
    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const unregister = registerDialog(layer, () => backRef.current());
    surface.focus({ preventScroll: true });
    const keyboard = (event: KeyboardEvent) => {
      if (currentDialog() !== layer) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        goBackInDialog();
      }
      if (event.key !== "Tab") return;
      const items = [...surface.querySelectorAll<HTMLElement>(focusable)].filter((item) => item.getClientRects().length && !item.closest("[inert]"));
      const first = items[0], last = items.at(-1);
      if (!first) { event.preventDefault(); surface.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === surface)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === surface)) {
        event.preventDefault(); first.focus();
      }
    };
    // Visual viewport follows the IME: the actions stay above the keyboard.
    const viewport = window.visualViewport;
    const resize = () => {
      const height = viewport?.height ?? window.innerHeight;
      layer.style.setProperty("--dialog-viewport", `${height}px`);
      layer.style.setProperty("--dialog-top", `${viewport?.offsetTop ?? 0}px`);
      layer.dataset.keyboard = String(window.innerHeight - height > 120);
    };
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    window.addEventListener("resize", resize);
    document.addEventListener("keydown", keyboard, true);
    return () => {
      unregister();
      document.removeEventListener("keydown", keyboard, true);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      window.removeEventListener("resize", resize);
      settleAnimation.current?.cancel();
      if (restore?.isConnected && !restore.closest("[inert]")) restore.focus({ preventScroll: true });
      else currentDialog()?.querySelector<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    };
  }, []);

  const beginDrag = (event: PointerEvent<HTMLElement>) => {
    if (exiting || !event.isPrimary || event.button !== 0 || !panel.current) return;
    dragged.current = false;
    const target = event.target as HTMLElement;
    const handle = target.closest(".sheet-handle");
    if (!handle && (!snapPoints || !window.matchMedia("(max-width: 760px)").matches || target.closest('input,select,textarea,a,[contenteditable]'))) return;
    // A scrolled list must return to its top before the sheet can take over.
    if (!handle && (target.closest(".course-summary")?.scrollTop ?? 0) > 1) return;
    const viewport = window.visualViewport?.height ?? window.innerHeight;
    const sample = { y: event.clientY, time: event.timeStamp, velocity: 0 };
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, sample, offset: 0, height: 0, viewport, moved: false };
    // Capture only once the finger has moved. A stationary tap still goes to the original button.
  };

  // Freeze the sheet at its full height for the entire gesture and spring.
  // Read the previous spring's position before cancelling it on a quick reversal.
  const takeOver = (surface: HTMLElement) => {
    if (snapPoints) surface.getAnimations().find(a => a.id === "course-morph")?.cancel();
    const matrix = getComputedStyle(surface).transform;
    const y = matrix === "none" ? 0 : new DOMMatrixReadOnly(matrix).m42;
    const height = surface.getBoundingClientRect().height;
    settleAnimation.current?.cancel();
    settleAnimation.current = undefined;
    surface.dataset.entered = "true";
    surface.dataset.dragging = "true";
    return { height, y };
  };

  const settle = (surface: HTMLElement, from: number, to: number) => {
    if (!surface.animate || reducedMotion() || Math.abs(from - to) < .5) {
      resetSlide(surface);
      return;
    }
    surface.style.transform = translateSheet(to);
    const run = surface.animate(
      [{ transform: translateSheet(from) }, { transform: translateSheet(to) }],
      { id: "sheet-snap", duration: MOTION.standard, easing: "cubic-bezier(.18,.82,.22,1.07)" },
    );
    settleAnimation.current = run;
    run.onfinish = () => {
      if (settleAnimation.current !== run) return;
      settleAnimation.current = undefined;
      resetSlide(surface);
    };
  };

  const moveTo = (next: Detent) => {
    const surface = panel.current;
    if (!surface || exiting || next === detent || drag.current?.moved) return;
    const heights = sheetHeights(window.visualViewport?.height ?? window.innerHeight);
    const { height, y } = takeOver(surface);
    setDetent(next);
    settle(surface, heights.full - height + y, heights.full - heights[next]);
  };

  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const gesture = drag.current;
    const surface = panel.current;
    if (!gesture || gesture.id !== event.pointerId || !surface || exiting) return;
    let dy = event.clientY - gesture.y;
    if (!gesture.moved) {
      const dx = Math.abs(event.clientX - gesture.x);
      if (Math.max(Math.abs(dy), dx) < 6) return;
      if (dx >= Math.abs(dy)) { drag.current = undefined; return; }
      gesture.moved = true;
      dragged.current = true;
      const { height, y } = takeOver(surface);
      gesture.height = height - y;
      if (!snapPoints) { gesture.y -= y; dy += y; }
      surface.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    gesture.sample = dragSample(gesture.sample, event.clientY, event.timeStamp);
    if (snapPoints) {
      const { peek, full } = sheetHeights(gesture.viewport);
      const raw = gesture.height - dy;
      const extra = Math.max(0, raw - full);
      const visible = Math.max(peek, Math.min(raw, full)) + extra / (4 + extra / 16);
      gesture.offset = full - visible + Math.max(0, peek - raw) * .78;
    } else gesture.offset = Math.max(0, dy);
    surface.style.transform = translateSheet(gesture.offset);
  };

  const finishDrag = (commit: boolean) => {
    const gesture = drag.current;
    drag.current = undefined;
    const surface = panel.current;
    if (!gesture?.moved || !surface) return;
    const velocity = releaseVelocity(gesture.sample.velocity, performance.now() - gesture.sample.time);
    const heights = sheetHeights(gesture.viewport);
    const target = commit && snapPoints
      ? snapSheet(detent, gesture.viewport, heights[detent] - gesture.height + gesture.sample.y - gesture.y, velocity)
      : detent;
    if (target === "dismiss" || (commit && !snapPoints && gesture.offset > Math.min(120, surface.clientHeight * .22))) {
      // Keep the same starting pose for the CSS exit animation.
      surface.style.setProperty("--sheet-drag", gesture.offset + "px");
      surface.style.removeProperty("transform");
      closeRef.current();
      return;
    }
    if (snapPoints) setDetent(target);
    settle(surface, gesture.offset, snapPoints ? heights.full - heights[target] : 0);
  };
  const endDrag = (event: PointerEvent<HTMLElement>) => {
    if (drag.current?.id === event.pointerId) finishDrag(event.type === "pointerup");
  };
  useLayoutEffect(() => {
    const cancel = () => finishDrag(false);
    const resize = () => {
      drag.current = undefined;
      settleAnimation.current?.cancel();
      settleAnimation.current = undefined;
      if (panel.current) resetSlide(panel.current);
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", resize);
    };
  }, [detent, snapPoints]);

  useLayoutEffect(() => {
    const surface = panel.current;
    if (!exiting || !surface?.hasAttribute("data-dragging") || surface.style.getPropertyValue("--sheet-drag")) return;
    // Back can arrive during a spring. Let the exit start from the live pose.
    const matrix = getComputedStyle(surface).transform;
    const offset = matrix === "none" ? 0 : new DOMMatrixReadOnly(matrix).m42;
    settleAnimation.current?.cancel();
    settleAnimation.current = undefined;
    surface.style.setProperty("--sheet-drag", offset + "px");
    surface.style.removeProperty("transform");
    drag.current = undefined;
  }, [exiting]);

  return createPortal(
    <div ref={overlay} className="dialog-backdrop material-backdrop" data-phase={exiting ? "exit" : "enter"}
      onPointerDown={(event) => {
        backdropStart.current = event.target === event.currentTarget && event.isPrimary
          ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
      }}
      onPointerUp={(event) => {
        const start = backdropStart.current;
        backdropStart.current = undefined;
        if (!exiting && start?.id === event.pointerId && event.target === event.currentTarget && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8) closeRef.current();
      }}
      onPointerCancel={() => { backdropStart.current = undefined; }}>
      <Frame>
        <section ref={panel} className={`dialog material-dialog ${className}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}
          data-detent={snapPoints ? detent : undefined}
          onPointerDown={event => event.isPrimary ? beginDrag(event) : finishDrag(false)}
          onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
          onLostPointerCapture={event => { if (event.target === event.currentTarget) endDrag(event); }}
          onScrollCapture={event => {
            const el = event.target as HTMLElement;
            if (snapPoints && el.classList.contains("course-summary")) el.toggleAttribute("data-scrolled", el.scrollTop > 1);
          }}
          onClickCapture={event => {
            if (dragged.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); }
          }}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget && (event.animationName === "material-dialog-in" || event.animationName === "material-sheet-in")) event.currentTarget.dataset.entered = "true";
          }}>
          <button className="sheet-handle" aria-label={snapPoints ? "调整课程详情高度" : "收起弹窗"}
            aria-expanded={snapPoints ? detent !== "peek" : undefined}
            onKeyDown={event => {
              if (!snapPoints || !["ArrowUp","ArrowDown"].includes(event.key)) return;
              event.preventDefault();
              moveTo(event.key === "ArrowUp" ? nextUp[detent] : nextDown[detent]);
            }}
            onClick={event => {
              if (snapPoints) {
                moveTo(detent === "full" ? "peek" : nextUp[detent]);
              } else if (event.detail === 0) closeRef.current();
            }}><span /></button>
          {children}
        </section>
      </Frame>
    </div>,
    document.body,
  );
}
