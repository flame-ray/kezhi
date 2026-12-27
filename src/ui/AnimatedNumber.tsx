import { useLayoutEffect, useRef } from "react";
import { reducedMotion } from "./Motion";

/** Animate only the visible numeral. The accessible value stays stable. */
export function AnimatedNumber({ value, decimals = 0, className }: {
  value: number; decimals?: number; className?: string;
}) {
  const output = useRef<HTMLSpanElement>(null);
  const previous = useRef(0);
  const formatted = value.toFixed(decimals);
  useLayoutEffect(() => {
    const element = output.current;
    if (!element) return;
    const initial = previous.current;
    if (initial === value || reducedMotion() || document.hidden || !element.animate) {
      previous.current = value;
      element.textContent = formatted;
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / 400));
      previous.current = value + (initial - value) * (1 - t) ** 3;
      const next = previous.current.toFixed(decimals);
      if (element.textContent !== next) element.textContent = next;
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    tick(start);
    return () => cancelAnimationFrame(frame);
  }, [value, decimals, formatted]);
  return <span className={className} aria-label={formatted}>
    <span aria-hidden="true" ref={output}>{formatted}</span>
  </span>;
}
