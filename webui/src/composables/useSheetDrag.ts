import { computed, getCurrentScope, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue';

export interface UseSheetDragOptions {
  open: () => boolean;
  onClose: () => void;
}

export interface UseSheetDragReturn {
  sheetRef: Ref<HTMLElement | null>;
  sheetStyle: ComputedRef<Record<string, string>>;
  sheetClass: ComputedRef<{
    'is-dragging': boolean;
    'is-snapping': boolean;
    'is-dismissing': boolean;
  }>;
  scrimStyle: ComputedRef<Record<string, string>>;
  scrimClass: ComputedRef<{
    'is-snapping': boolean;
    'is-dismissing': boolean;
  }>;
}

interface VelocitySample {
  y: number;
  t: number;
}

const MOBILE_MEDIA_QUERY = '(max-width: 767.98px)';
const HEADER_ZONE_SELECTOR = '.m3-sheet-handle, .m3-sheet-header';
const BODY_ZONE_SELECTOR = '.m3-sheet-body';
const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, [role="button"], [role="switch"], [role="radio"], label';
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

const BODY_DRAG_START_THRESHOLD_PX = 6;
const CLICK_SUPPRESS_THRESHOLD_PX = 4;
const CLICK_SUPPRESS_WINDOW_MS = 80;
const VELOCITY_WINDOW_MS = 110;
const VELOCITY_MAX_AGE_MS = 120;
const VELOCITY_MIN_DT_MS = 8;
const FLICK_MIN_DRAG_PX = 24;
const FLICK_MIN_VELOCITY = 0.55;
const SNAP_DURATION_MS = 260;
const DISMISS_DURATION_MS = 200;
const DISMISS_OVERSHOOT_PX = 24;

export function computeDragY(rawDy: number, allowRubberBand: boolean): number {
  if (rawDy >= 0) return Math.round(rawDy * 100) / 100;
  if (!allowRubberBand) return 0;
  const damped = -Math.min(18, Math.pow(-rawDy, 0.72) * 0.6);
  return Math.round(damped * 100) / 100;
}

export function computeScrimOpacity(dragY: number, sheetHeight: number): number {
  const denom = Math.max(sheetHeight * 1.1, 320);
  const raw = 1 - Math.max(0, dragY) / denom;
  const clamped = Math.max(0.15, Math.min(1, raw));
  return Math.round(clamped * 1000) / 1000;
}

export function computeVelocityY(samples: readonly VelocitySample[], nowMs: number): number {
  let recent = samples.filter((s) => nowMs - s.t <= VELOCITY_WINDOW_MS);
  if (recent.length < 2) {
    recent = samples.filter((s) => nowMs - s.t <= VELOCITY_MAX_AGE_MS);
  }
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const dt = last.t - first.t;
  if (dt < VELOCITY_MIN_DT_MS) return 0;
  return (last.y - first.y) / dt;
}

export function shouldDismissSheet(dragY: number, velocityY: number, sheetHeight: number): boolean {
  const distanceThreshold = Math.min(sheetHeight * 0.28, 140);
  if (dragY >= distanceThreshold) return true;
  return dragY >= FLICK_MIN_DRAG_PX && velocityY >= FLICK_MIN_VELOCITY;
}

function nowTimestamp(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isMobileViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

function measureSheetHeight(el: HTMLElement | null): number {
  if (!el) return 400;
  if (typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect.height > 0) return rect.height;
  }
  if (typeof window !== 'undefined' && window.innerHeight > 0) {
    return Math.round(window.innerHeight * 0.6);
  }
  return 400;
}

function readCurrentTranslateY(el: HTMLElement | null): number {
  if (!el || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return 0;
  }
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === 'none') return 0;
  const matrix2d = transform.match(/^matrix\(([^)]+)\)$/);
  if (matrix2d) {
    const parts = matrix2d[1].split(',').map((v) => Number(v.trim()));
    return parts.length === 6 && Number.isFinite(parts[5]) ? parts[5] : 0;
  }
  const matrix3d = transform.match(/^matrix3d\(([^)]+)\)$/);
  if (matrix3d) {
    const parts = matrix3d[1].split(',').map((v) => Number(v.trim()));
    return parts.length === 16 && Number.isFinite(parts[13]) ? parts[13] : 0;
  }
  return 0;
}

function hasScrollableAncestorAboveTop(target: Element, bodyEl: Element): boolean {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return false;
  }
  let current: Element | null = target;
  while (current && current !== bodyEl) {
    if (current.scrollTop > 0 && current.scrollHeight > current.clientHeight) {
      const overflowY = window.getComputedStyle(current).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}

export function useSheetDrag(options: UseSheetDragOptions): UseSheetDragReturn {
  const sheetRef = ref<HTMLElement | null>(null);
  const dragY = ref(0);
  const scrimOpacity = ref(1);
  const isDragging = ref(false);
  const isSnapping = ref(false);
  const isDismissing = ref(false);

  let activeMode: 'none' | 'pointer' | 'touch' = 'none';
  let touchPhase: 'idle' | 'pending' | 'dragging' | 'native-scroll' = 'idle';
  let activePointerId: number | null = null;
  let activeTouchId: number | null = null;
  let activeBodyEl: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;
  let baseDragY = 0;
  let maxDistance = 0;
  let cachedSheetHeight = 400;
  let velocitySamples: VelocitySample[] = [];

  let snapTimer: number | null = null;
  let dismissTimer: number | null = null;
  let clickSuppressTimer: number | null = null;
  let clickSuppressActive = false;

  function clearSnapTimer(): void {
    if (snapTimer !== null) {
      clearTimeout(snapTimer);
      snapTimer = null;
    }
  }

  function clearDismissTimer(): void {
    if (dismissTimer !== null) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
  }

  function clearClickSuppression(): void {
    if (clickSuppressTimer !== null) {
      clearTimeout(clickSuppressTimer);
      clickSuppressTimer = null;
    }
    if (clickSuppressActive && typeof window !== 'undefined') {
      window.removeEventListener('click', onWindowClickCapture, true);
    }
    clickSuppressActive = false;
  }

  function onWindowClickCapture(event: MouseEvent): void {
    if (!clickSuppressActive) return;
    event.preventDefault();
    event.stopPropagation();
    clearClickSuppression();
  }

  function armClickSuppression(): void {
    if (typeof window === 'undefined') return;
    clearClickSuppression();
    clickSuppressActive = true;
    window.addEventListener('click', onWindowClickCapture, true);
    clickSuppressTimer = window.setTimeout(() => {
      clearClickSuppression();
    }, CLICK_SUPPRESS_WINDOW_MS);
  }

  function detachPointerListeners(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerEnd);
    window.removeEventListener('pointercancel', onPointerCancel);
  }

  function detachTouchListeners(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('touchend', onTouchEnd);
    window.removeEventListener('touchcancel', onTouchCancel);
  }

  function resetActiveGesture(): void {
    detachPointerListeners();
    detachTouchListeners();
    activeMode = 'none';
    touchPhase = 'idle';
    activePointerId = null;
    activeTouchId = null;
    activeBodyEl = null;
    baseDragY = 0;
    maxDistance = 0;
    velocitySamples = [];
  }

  function resetAllState(): void {
    clearSnapTimer();
    clearDismissTimer();
    clearClickSuppression();
    resetActiveGesture();
    dragY.value = 0;
    scrimOpacity.value = 1;
    isDragging.value = false;
    isSnapping.value = false;
    isDismissing.value = false;
  }

  function resetVelocitySamples(clientY: number): void {
    velocitySamples = [{ y: clientY, t: nowTimestamp() }];
  }

  function recordVelocitySample(clientY: number): void {
    const t = nowTimestamp();
    velocitySamples.push({ y: clientY, t });
    while (velocitySamples.length > 2 && t - velocitySamples[0].t > VELOCITY_MAX_AGE_MS) {
      velocitySamples.shift();
    }
  }

  function updateDragPosition(nextY: number): void {
    dragY.value = nextY;
    scrimOpacity.value = computeScrimOpacity(nextY, cachedSheetHeight);
  }

  function snapBack(): void {
    isDragging.value = false;
    clearSnapTimer();
    if (dragY.value === 0) {
      isSnapping.value = false;
      scrimOpacity.value = 1;
      return;
    }
    isSnapping.value = true;
    dragY.value = 0;
    scrimOpacity.value = 1;
    if (typeof window !== 'undefined') {
      snapTimer = window.setTimeout(() => {
        snapTimer = null;
        isSnapping.value = false;
      }, SNAP_DURATION_MS);
    } else {
      isSnapping.value = false;
    }
  }

  function triggerDismiss(): void {
    isDragging.value = false;
    isSnapping.value = false;
    isDismissing.value = true;
    clearSnapTimer();
    clearDismissTimer();
    dragY.value = Math.round(cachedSheetHeight + DISMISS_OVERSHOOT_PX);
    scrimOpacity.value = 0;
    if (typeof window !== 'undefined') {
      dismissTimer = window.setTimeout(() => {
        dismissTimer = null;
        options.onClose();
      }, DISMISS_DURATION_MS);
    } else {
      options.onClose();
    }
  }

  function finishGesture(velocityY: number): void {
    if (shouldDismissSheet(dragY.value, velocityY, cachedSheetHeight)) {
      triggerDismiss();
    } else {
      snapBack();
    }
  }

  function interruptSnapForNewDrag(): void {
    if (isSnapping.value) {
      clearSnapTimer();
      baseDragY = readCurrentTranslateY(sheetRef.value);
      isSnapping.value = false;
    } else {
      baseDragY = 0;
    }
  }

  function onPointerDown(event: PointerEvent): void {
    if (!options.open() || isDismissing.value || activeMode !== 'none') return;
    if (!isMobileViewport()) return;
    if (!event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const target = event.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const headerZone = target.closest(HEADER_ZONE_SELECTOR);
    if (!headerZone) return;
    if (target.closest(BODY_ZONE_SELECTOR)) return;
    if (target.closest(INTERACTIVE_SELECTOR)) return;

    if (event.pointerType === 'mouse' && event.cancelable) {
      event.preventDefault();
    }

    interruptSnapForNewDrag();
    activeMode = 'pointer';
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    maxDistance = 0;
    cachedSheetHeight = measureSheetHeight(sheetRef.value);
    resetVelocitySamples(event.clientY);
    isDragging.value = true;

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerCancel);
    }
  }

  function onPointerMove(event: PointerEvent): void {
    if (activeMode !== 'pointer' || event.pointerId !== activePointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    maxDistance = Math.max(maxDistance, Math.hypot(dx, dy));
    recordVelocitySample(event.clientY);
    updateDragPosition(computeDragY(baseDragY + dy, true));
  }

  function onPointerEnd(event: PointerEvent): void {
    if (activeMode !== 'pointer' || event.pointerId !== activePointerId) return;
    recordVelocitySample(event.clientY);
    const velocityY = computeVelocityY(velocitySamples, nowTimestamp());
    const shouldSuppressClick = maxDistance > CLICK_SUPPRESS_THRESHOLD_PX;
    resetActiveGesture();
    if (shouldSuppressClick) {
      armClickSuppression();
    }
    finishGesture(velocityY);
  }

  function onPointerCancel(event: PointerEvent): void {
    if (activeMode !== 'pointer' || event.pointerId !== activePointerId) return;
    resetActiveGesture();
    snapBack();
  }

  function findTouchById(list: TouchList, id: number | null): Touch | null {
    if (id === null) return null;
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (item && item.identifier === id) return item;
    }
    return null;
  }

  function onTouchStart(event: TouchEvent): void {
    if (!options.open() || isDismissing.value || activeMode !== 'none') return;
    if (!isMobileViewport()) return;
    if (event.touches.length !== 1) return;

    const target = event.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest(HEADER_ZONE_SELECTOR)) return;
    const bodyEl = target.closest(BODY_ZONE_SELECTOR) as HTMLElement | null;
    if (!bodyEl) return;
    if (bodyEl.scrollTop > 0) return;
    if (target.closest(EDITABLE_SELECTOR)) return;
    if (hasScrollableAncestorAboveTop(target, bodyEl)) return;

    const touch = event.touches[0];
    activeMode = 'touch';
    touchPhase = 'pending';
    activeTouchId = touch.identifier;
    activeBodyEl = bodyEl;
    startX = touch.clientX;
    startY = touch.clientY;
    maxDistance = 0;
    cachedSheetHeight = measureSheetHeight(sheetRef.value);
    resetVelocitySamples(touch.clientY);

    if (typeof window !== 'undefined') {
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      window.addEventListener('touchend', onTouchEnd);
      window.addEventListener('touchcancel', onTouchCancel);
    }
  }

  function onTouchMove(event: TouchEvent): void {
    if (activeMode !== 'touch') return;
    const touch = findTouchById(event.touches, activeTouchId);
    if (!touch) return;

    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    maxDistance = Math.max(maxDistance, Math.hypot(dx, dy));

    if (touchPhase === 'native-scroll') return;

    if (touchPhase === 'pending') {
      const bodyScrolled = activeBodyEl ? activeBodyEl.scrollTop > 0 : false;
      if (
        bodyScrolled ||
        dy < -BODY_DRAG_START_THRESHOLD_PX ||
        (Math.abs(dx) > BODY_DRAG_START_THRESHOLD_PX && Math.abs(dx) >= Math.abs(dy))
      ) {
        touchPhase = 'native-scroll';
        if (typeof window !== 'undefined') {
          window.removeEventListener('touchmove', onTouchMove);
        }
        return;
      }
      if (dy > BODY_DRAG_START_THRESHOLD_PX && dy > Math.abs(dx) && !bodyScrolled) {
        interruptSnapForNewDrag();
        touchPhase = 'dragging';
        isDragging.value = true;
      } else {
        return;
      }
    }

    if (event.cancelable) {
      event.preventDefault();
    }
    recordVelocitySample(touch.clientY);
    updateDragPosition(computeDragY(baseDragY + dy, false));
  }

  function onTouchEnd(event: TouchEvent): void {
    if (activeMode !== 'touch') return;
    const endedTouch = findTouchById(event.changedTouches, activeTouchId);
    if (!endedTouch && event.touches.length > 0) return;

    const wasDragging = touchPhase === 'dragging';
    const shouldSuppressClick = wasDragging && maxDistance > CLICK_SUPPRESS_THRESHOLD_PX;
    if (wasDragging && endedTouch) {
      recordVelocitySample(endedTouch.clientY);
    }
    const velocityY = wasDragging ? computeVelocityY(velocitySamples, nowTimestamp()) : 0;
    resetActiveGesture();

    if (!wasDragging) return;
    if (shouldSuppressClick) {
      armClickSuppression();
    }
    finishGesture(velocityY);
  }

  function onTouchCancel(event: TouchEvent): void {
    if (activeMode !== 'touch') return;
    const cancelledTouch = findTouchById(event.changedTouches, activeTouchId);
    if (!cancelledTouch && event.touches.length > 0) return;

    const wasDragging = touchPhase === 'dragging';
    resetActiveGesture();
    if (wasDragging) {
      snapBack();
    }
  }

  watch(
    sheetRef,
    (el, _prevEl, onCleanup) => {
      if (!el) return;
      el.addEventListener('pointerdown', onPointerDown);
      el.addEventListener('touchstart', onTouchStart, { passive: true });
      onCleanup(() => {
        el.removeEventListener('pointerdown', onPointerDown);
        el.removeEventListener('touchstart', onTouchStart);
        resetActiveGesture();
      });
    },
    { flush: 'sync' },
  );

  watch(
    options.open,
    (isOpen) => {
      if (isOpen) {
        resetAllState();
      } else {
        // Cancel active gesture listeners without resetting dragY when dismissing,
        // so the sheet stays off-screen during <Transition> leave.
        clearSnapTimer();
        clearDismissTimer();
        clearClickSuppression();
        resetActiveGesture();
        isDragging.value = false;
        if (!isDismissing.value) {
          isSnapping.value = false;
        }
      }
    },
    { flush: 'sync' },
  );

  if (getCurrentScope()) {
    onScopeDispose(() => {
      resetAllState();
    });
  }

  const sheetStyle = computed<Record<string, string>>(() => ({
    '--sheet-drag-y': `${dragY.value}px`,
  }));

  const sheetClass = computed(() => ({
    'is-dragging': isDragging.value,
    'is-snapping': isSnapping.value,
    'is-dismissing': isDismissing.value,
  }));

  const scrimStyle = computed<Record<string, string>>(() => ({
    '--scrim-opacity': String(scrimOpacity.value),
  }));

  const scrimClass = computed(() => ({
    'is-snapping': isSnapping.value,
    'is-dismissing': isDismissing.value,
  }));

  return {
    sheetRef,
    sheetStyle,
    sheetClass,
    scrimStyle,
    scrimClass,
  };
}
