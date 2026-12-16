import { KsuDeviceAdapter } from '../adapters/ksu';
import { MemoryDeviceAdapter } from '../adapters/memory';
import type { DevicePort } from '../core/device';
import { useI18n } from '../i18n';

/**
 * Detect whether the app is running inside a KernelSU / WebUI X Android WebView
 * where the native `window.ksu` bridge is injected.
 */
export function isKsuRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    'ksu' in window &&
    typeof (window as unknown as { ksu?: unknown }).ksu !== 'undefined'
  );
}

/**
 * Select the appropriate DevicePort adapter for the current runtime environment.
 */
export function createDeviceAdapter(): { adapter: DevicePort; isMock: boolean } {
  if (isKsuRuntime()) {
    return { adapter: new KsuDeviceAdapter(), isMock: false };
  }
  const { activeLocale } = useI18n();
  return { adapter: new MemoryDeviceAdapter({ locale: activeLocale.value }), isMock: true };
}
