import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentDialog, goBackInDialog, registerDialog } from './backNavigation';

const app = { inert: false };
const cleanups: Array<() => void> = [];
function open() {
  vi.stubGlobal('document', { querySelector: () => app });
  const element = { dataset: { phase: 'enter' }, inert: false } as unknown as HTMLElement;
  const onBack = vi.fn();
  const close = registerDialog(element, onBack);
  cleanups.push(close);
  return { element, onBack, close };
}
afterEach(() => {
  cleanups.splice(0).forEach(close => close());
  vi.unstubAllGlobals();
});

describe('dialog back navigation', () => {
  it('gives a nested wizard first refusal and restores the parent on close', () => {
    const parent = open(), child = open();
    expect(app.inert).toBe(true);
    expect(parent.element.inert).toBe(true);
    expect(goBackInDialog()).toBe(true);
    expect(child.onBack).toHaveBeenCalledOnce();
    expect(parent.onBack).not.toHaveBeenCalled();
    child.close();
    expect(parent.element.inert).toBe(false);
    goBackInDialog();
    expect(parent.onBack).toHaveBeenCalledOnce();
    parent.close();
    expect(app.inert).toBe(false);
    expect(goBackInDialog()).toBe(false);
  });
  it('consumes back while a dialog is leaving', () => {
    const parent = open(), child = open();
    child.element.dataset.phase = 'exit';
    expect(goBackInDialog()).toBe(true);
    expect(child.onBack).not.toHaveBeenCalled();
    expect(parent.onBack).not.toHaveBeenCalled();
  });
  it('keeps a replacement dialog active when an older layer unmounts', () => {
    const previous = open(), next = open();
    previous.close();
    expect(currentDialog()).toBe(next.element);
    goBackInDialog();
    expect(next.onBack).toHaveBeenCalledOnce();
  });
});
