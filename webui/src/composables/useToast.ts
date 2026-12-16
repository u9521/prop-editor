import { ref } from 'vue';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

const toasts = ref<ToastItem[]>([]);
let nextId = 1;

export function useToast() {
  const pushToast = (message: string, tone: ToastTone = 'info', durationMs = 2600): void => {
    const id = nextId++;
    toasts.value = [...toasts.value, { id, message, tone }];
    if (durationMs > 0) {
      setTimeout(() => {
        dismissToast(id);
      }, durationMs);
    }
  };

  const dismissToast = (id: number): void => {
    toasts.value = toasts.value.filter((t) => t.id !== id);
  };

  return {
    toasts,
    pushToast,
    dismissToast,
  };
}
