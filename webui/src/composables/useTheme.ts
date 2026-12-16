import { computed, ref } from 'vue';

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'prop-editor-theme';
const MONET_STORAGE_KEY = 'prop-editor-monet';

const preference = ref<ThemePreference>('system');
const systemDark = ref<boolean>(false);
const monetEnabled = ref<boolean>(true);
const monetAvailable = ref<boolean>(false);
let initialized = false;

export function computeMonetActive(
  pref: ThemePreference,
  isSystemDark: boolean,
  enabled: boolean,
  available: boolean,
): boolean {
  if (!enabled || !available) return false;
  const effectiveDark = pref === 'dark' || (pref === 'system' && isSystemDark);
  return effectiveDark === isSystemDark;
}

function detectMonetColors(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const primary = window.getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
    return primary.length > 0;
  } catch {
    return false;
  }
}

function applyThemeClass(): void {
  if (typeof document === 'undefined') return;
  const isDark =
    preference.value === 'dark' || (preference.value === 'system' && systemDark.value);
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
  const active = computeMonetActive(
    preference.value,
    systemDark.value,
    monetEnabled.value,
    monetAvailable.value,
  );
  document.documentElement.dataset.monet = active ? 'active' : 'off';
}

export function refreshMonetDetection(): boolean {
  monetAvailable.value = detectMonetColors();
  applyThemeClass();
  return monetAvailable.value;
}

export function initTheme(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      preference.value = saved;
    }
    const savedMonet = window.localStorage.getItem(MONET_STORAGE_KEY);
    if (savedMonet === '0' || savedMonet === 'false') {
      monetEnabled.value = false;
    } else if (savedMonet === '1' || savedMonet === 'true') {
      monetEnabled.value = true;
    }
  } catch {
    // Ignore storage access errors in restricted WebViews.
  }

  const mql = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (mql) {
    systemDark.value = mql.matches;
    mql.addEventListener?.('change', (e) => {
      systemDark.value = e.matches;
      refreshMonetDetection();
    });
  }

  window.addEventListener('ksu-colors-loaded', () => {
    refreshMonetDetection();
  });
  window.addEventListener('load', () => {
    refreshMonetDetection();
  });

  refreshMonetDetection();
}

export function useTheme() {
  initTheme();

  const isDark = computed(
    () => preference.value === 'dark' || (preference.value === 'system' && systemDark.value),
  );

  const matchesSystemScheme = computed(() => isDark.value === systemDark.value);

  const monetActive = computed(() =>
    computeMonetActive(
      preference.value,
      systemDark.value,
      monetEnabled.value,
      monetAvailable.value,
    ),
  );

  const setTheme = (next: ThemePreference): void => {
    preference.value = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
    applyThemeClass();
  };

  const setMonetEnabled = (enabled: boolean): void => {
    monetEnabled.value = enabled;
    try {
      window.localStorage.setItem(MONET_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // Ignore storage access errors.
    }
    applyThemeClass();
  };

  const cycleTheme = (): void => {
    const order: ThemePreference[] = ['system', 'light', 'dark'];
    const idx = order.indexOf(preference.value);
    setTheme(order[(idx + 1) % order.length]);
  };

  return {
    preference,
    isDark,
    systemDark,
    matchesSystemScheme,
    monetEnabled,
    monetAvailable,
    monetActive,
    setTheme,
    setMonetEnabled,
    cycleTheme,
    refreshMonetDetection,
  };
}
