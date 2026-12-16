import { effectScope, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeDragY,
  computeScrimOpacity,
  computeVelocityY,
  shouldDismissSheet,
  useSheetDrag,
} from '../useSheetDrag';

type Listener = (event: unknown) => void;

class MockEmitter {
  private listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatch(type: string, event: Record<string, unknown>): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn({ type, ...event });
    }
  }
}

class MockElement extends MockEmitter {
  scrollTop = 0;
  scrollHeight = 100;
  clientHeight = 100;
  parentElement: MockElement | null = null;
  private height = 500;
  private matchesSet: Set<string>;

  constructor(matches: string[] = [], height = 500) {
    super();
    this.matchesSet = new Set(matches);
    this.height = height;
  }

  getBoundingClientRect(): { height: number } {
    return { height: this.height };
  }

  closest(selector: string): MockElement | null {
    const tokens = selector.split(',').map((s) => s.trim());
    let cur: MockElement | null = this;
    while (cur) {
      for (const token of tokens) {
        if (cur.matchesSet.has(token)) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }
}

describe('useSheetDrag math helpers', () => {
  it('applies 1:1 drag downward and rubber-band damping upward', () => {
    expect(computeDragY(80, true)).toBe(80);
    expect(computeDragY(0, true)).toBe(0);
    const upward = computeDragY(-50, true);
    expect(upward).toBeLessThan(0);
    expect(upward).toBeGreaterThanOrEqual(-18);
    expect(computeDragY(-50, false)).toBe(0);
  });

  it('computes scrim opacity clamped to [0.15, 1]', () => {
    expect(computeScrimOpacity(0, 500)).toBe(1);
    expect(computeScrimOpacity(-20, 500)).toBe(1);
    expect(computeScrimOpacity(275, 500)).toBe(0.5);
    expect(computeScrimOpacity(1000, 500)).toBe(0.15);
  });

  it('computes velocity over recent window and evaluates dismiss thresholds', () => {
    const samples = [
      { y: 100, t: 0 },
      { y: 140, t: 50 },
      { y: 180, t: 100 },
    ];
    expect(computeVelocityY(samples, 100)).toBeCloseTo(0.8, 3);
    expect(shouldDismissSheet(140, 0, 500)).toBe(true);
    expect(shouldDismissSheet(100, 0, 500)).toBe(false);
    expect(shouldDismissSheet(30, 0.6, 500)).toBe(true);
    expect(shouldDismissSheet(20, 0.9, 500)).toBe(false);
  });
});

describe('useSheetDrag composable', () => {
  const origWindow = globalThis.window;
  let mockWindow: MockEmitter & {
    matchMedia: (q: string) => { matches: boolean };
    setTimeout: typeof setTimeout;
    clearTimeout: typeof clearTimeout;
    getComputedStyle: (el: MockElement) => { overflowY: string; transform: string };
    innerHeight: number;
  };
  let isMobile = true;
  let overflowMap = new WeakMap<MockElement, string>();

  beforeEach(() => {
    vi.useFakeTimers();
    isMobile = true;
    overflowMap = new WeakMap();
    const emitter = new MockEmitter();
    mockWindow = Object.assign(emitter, {
      matchMedia: () => ({ matches: isMobile }),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      getComputedStyle: (el: MockElement) => ({
        overflowY: overflowMap.get(el) ?? 'visible',
        transform: 'none',
      }),
      innerHeight: 800,
    });
    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
  });

  function setupSheet(height = 500) {
    const open = ref(true);
    const onClose = vi.fn(() => {
      open.value = false;
    });
    const scope = effectScope();
    const drag = scope.run(() => useSheetDrag({ open: () => open.value, onClose }))!;

    const sheet = new MockElement(['.m3-sheet'], height);
    const handle = new MockElement(['.m3-sheet-handle', '.m3-sheet-handle, .m3-sheet-header']);
    handle.parentElement = sheet;
    const header = new MockElement(['.m3-sheet-header', '.m3-sheet-handle, .m3-sheet-header']);
    header.parentElement = sheet;
    const closeBtn = new MockElement(['button', 'button, a, input, textarea, select, [role="button"], [role="switch"], [role="radio"], label']);
    closeBtn.parentElement = header;
    const body = new MockElement(['.m3-sheet-body']);
    body.parentElement = sheet;
    const input = new MockElement(['input', 'input, textarea, select, [contenteditable=""], [contenteditable="true"]']);
    input.parentElement = body;
    const innerScroll = new MockElement([]);
    innerScroll.parentElement = body;
    innerScroll.scrollHeight = 400;
    innerScroll.clientHeight = 150;
    overflowMap.set(innerScroll, 'auto');

    drag.sheetRef.value = sheet as unknown as HTMLElement;
    return { open, onClose, scope, drag, sheet, handle, header, closeBtn, body, input, innerScroll };
  }

  it('ignores gestures on desktop viewports (>=768px)', () => {
    isMobile = false;
    const { drag, sheet, handle, scope } = setupSheet();
    sheet.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 10, clientY: 100, target: handle, cancelable: true, preventDefault: vi.fn() });
    mockWindow.dispatch('pointermove', { pointerId: 1, clientX: 10, clientY: 260 });
    expect(drag.sheetClass.value['is-dragging']).toBe(false);
    expect(drag.sheetStyle.value['--sheet-drag-y']).toBe('0px');
    scope.stop();
  });

  it('excludes interactive buttons in header and drags smoothly on handle', () => {
    const { drag, sheet, handle, closeBtn, onClose, open, scope } = setupSheet(500);

    sheet.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 10, clientY: 20, target: closeBtn, cancelable: true, preventDefault: vi.fn() });
    expect(drag.sheetClass.value['is-dragging']).toBe(false);

    sheet.dispatch('pointerdown', { pointerId: 2, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 10, clientY: 100, target: handle, cancelable: true, preventDefault: vi.fn() });
    expect(drag.sheetClass.value['is-dragging']).toBe(true);

    mockWindow.dispatch('pointermove', { pointerId: 2, clientX: 10, clientY: 260 });
    expect(drag.sheetStyle.value['--sheet-drag-y']).toBe('160px');
    expect(Number(drag.scrimStyle.value['--scrim-opacity'])).toBeLessThan(1);

    mockWindow.dispatch('pointerup', { pointerId: 2, clientX: 10, clientY: 260 });
    expect(drag.sheetClass.value['is-dismissing']).toBe(true);
    expect(drag.sheetStyle.value['--sheet-drag-y']).toBe('524px');
    expect(drag.scrimStyle.value['--scrim-opacity']).toBe('0');
    expect(onClose).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Remains off-screen after open becomes false so transition leave does not jump
    expect(drag.sheetStyle.value['--sheet-drag-y']).toBe('524px');

    // Reopening resets state cleanly
    open.value = true;
    expect(drag.sheetStyle.value['--sheet-drag-y']).toBe('0px');
    expect(drag.scrimStyle.value['--scrim-opacity']).toBe('1');
    expect(drag.sheetClass.value['is-dismissing']).toBe(false);
    scope.stop();
  });

  it('snaps back over 260ms when below dismiss threshold and suppresses click > 4px', () => {
    const { drag, sheet, header, scope } = setupSheet(500);
    const preventClick = vi.fn();
    const stopClick = vi.fn();

    sheet.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, isPrimary: true, clientX: 10, clientY: 100, target: header, cancelable: true, preventDefault: vi.fn() });
    vi.advanceTimersByTime(200);
    mockWindow.dispatch('pointermove', { pointerId: 1, clientX: 10, clientY: 160 });
    vi.advanceTimersByTime(150);
    mockWindow.dispatch('pointerup', { pointerId: 1, clientX: 10, clientY: 160 });

    expect(drag.sheetClass.value['is-snapping']).toBe(true);
    expect(drag.sheetStyle.value['--sheet-drag-y']).toBe('0px');

    mockWindow.dispatch('click', { preventDefault: preventClick, stopPropagation: stopClick });
    expect(preventClick).toHaveBeenCalledTimes(1);
    expect(stopClick).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(260);
    expect(drag.sheetClass.value['is-snapping']).toBe(false);
    scope.stop();
  });

  it('pulls down from .m3-sheet-body when scrollTop <= 0 and yields on upward scroll, scrolled body, inputs, or scrolled children', () => {
    const { drag, sheet, body, input, innerScroll, scope } = setupSheet(500);
    const preventMove = vi.fn();

    // 1. Editable input excluded
    sheet.dispatch('touchstart', { touches: [{ identifier: 1, clientX: 20, clientY: 100 }], target: input });
    mockWindow.dispatch('touchmove', { touches: [{ identifier: 1, clientX: 20, clientY: 160 }], cancelable: true, preventDefault: preventMove });
    expect(drag.sheetClass.value['is-dragging']).toBe(false);
    expect(preventMove).not.toHaveBeenCalled();

    // 2. Inner scrolled child excluded
    innerScroll.scrollTop = 25;
    sheet.dispatch('touchstart', { touches: [{ identifier: 2, clientX: 20, clientY: 100 }], target: innerScroll });
    mockWindow.dispatch('touchmove', { touches: [{ identifier: 2, clientX: 20, clientY: 160 }], cancelable: true, preventDefault: preventMove });
    expect(drag.sheetClass.value['is-dragging']).toBe(false);

    // 3. Body scrolled > 0 excluded
    body.scrollTop = 30;
    sheet.dispatch('touchstart', { touches: [{ identifier: 3, clientX: 20, clientY: 100 }], target: body });
    mockWindow.dispatch('touchmove', { touches: [{ identifier: 3, clientX: 20, clientY: 160 }], cancelable: true, preventDefault: preventMove });
    expect(drag.sheetClass.value['is-dragging']).toBe(false);

    // 4. Upward swipe at scrollTop === 0 yields to native scroll
    body.scrollTop = 0;
    sheet.dispatch('touchstart', { touches: [{ identifier: 4, clientX: 20, clientY: 100 }], target: body });
    mockWindow.dispatch('touchmove', { touches: [{ identifier: 4, clientX: 20, clientY: 80 }], cancelable: true, preventDefault: preventMove });
    expect(drag.sheetClass.value['is-dragging']).toBe(false);
    expect(preventMove).not.toHaveBeenCalled();
    mockWindow.dispatch('touchend', { touches: [], changedTouches: [{ identifier: 4, clientX: 20, clientY: 80 }] });

    // 5. Downward swipe at scrollTop === 0 takes over drag
    sheet.dispatch('touchstart', { touches: [{ identifier: 5, clientX: 20, clientY: 100 }], target: body });
    mockWindow.dispatch('touchmove', { touches: [{ identifier: 5, clientX: 20, clientY: 150 }], cancelable: true, preventDefault: preventMove });
    expect(drag.sheetClass.value['is-dragging']).toBe(true);
    expect(preventMove).toHaveBeenCalledTimes(1);
    expect(drag.sheetStyle.value['--sheet-drag-y']).toBe('50px');
    mockWindow.dispatch('touchend', { touches: [], changedTouches: [{ identifier: 5, clientX: 20, clientY: 150 }] });
    scope.stop();
  });
});
