export const detents = ['peek', 'middle', 'full'] as const;
export type Detent = typeof detents[number];

export function sheetHeights(viewport: number) {
  return {
    peek: Math.min(206, viewport * .46),
    middle: Math.min(540, viewport * .72),
    full: viewport * .92,
  };
}

/** Positive dy means dragging towards the bottom. Velocity expires if held still. */
export function snapSheet(from: Detent, viewport: number, dy: number, speed: number): Detent | 'dismiss' {
  const heights = sheetHeights(viewport);
  const projected = dy + Math.max(-96, Math.min(96, speed * 115));
  const distance = Math.abs(dy);
  const fast = Math.abs(speed) > .48 && Math.sign(speed) === Math.sign(dy);
  const pastPeek = dy - (heights[from] - heights.peek);
  if (pastPeek > 74 || (from === 'peek' && fast && dy > 30)) return 'dismiss';
  if (distance < 13 || projected * dy <= 0) return from;
  const next = detents[detents.indexOf(from) + (dy > 0 ? -1 : 1)];
  if (!next) return from;
  const interval = Math.abs(heights[from] - heights[next]);
  if (!fast && Math.abs(projected) < Math.min(65, interval * .3)) return from;
  // Short flicks always travel a single stop. Long continuous drags can skip the middle.
  if (next === 'middle' && distance > interval + 36) {
    const end = from === 'full' ? 'peek' : 'full';
    if (Math.abs(projected) > interval + Math.abs(heights.middle - heights[end]) * .36) return end;
  }
  return next;
}

export function pullThreshold(height: number) {
  return Math.max(58, Math.min(84, height * .092));
}

export function shouldExpandWeek(pull: number, velocity: number, threshold: number) {
  return velocity > -.38 && (pull >= threshold || (pull >= threshold * .6 && velocity > .72));
}

export function dragSample(last: { y: number; time: number; velocity: number }, y: number, time: number) {
  const dt = time - last.time;
  if (dt <= 0) return last;
  const velocity = (y - last.y) / dt;
  return { y, time, velocity: dt > 90 ? 0 : .42 * last.velocity + .58 * velocity };
}
