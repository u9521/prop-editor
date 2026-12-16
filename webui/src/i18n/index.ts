import { computed, ref } from 'vue';
import { formatError, resolveSystemLocale, translate } from './core';
import {
  SUPPORTED_LOCALES,
  isLocalePreference,
  type I18nMessage,
  type Locale,
  type LocalePreference,
  type MessageKey,
  type MessageParams,
} from './types';

export const LOCALE_STORAGE_KEY = 'prop-editor-locale';

const localePreference = ref<LocalePreference>('system');
const systemLocale = ref<Locale>(resolveSystemLocale());
const activeLocale = computed<Locale>(() =>
  localePreference.value === 'system' ? systemLocale.value : localePreference.value,
);
let languageListenerAttached = false;

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted WebViews.
  }
  try {
    const candidate = (globalThis as { localStorage?: Storage }).localStorage;
    if (candidate) return candidate;
  } catch {
    // Ignore storage access errors.
  }
  return null;
}

function readStoredPreference(): LocalePreference {
  const storage = getStorage();
  if (!storage) return 'system';
  try {
    const raw = storage.getItem(LOCALE_STORAGE_KEY);
    return isLocalePreference(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

function writeStoredPreference(pref: LocalePreference): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LOCALE_STORAGE_KEY, pref);
  } catch {
    // Ignore storage access errors.
  }
}

function syncDocumentLang(): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = activeLocale.value;
  }
}

function attachLanguageListener(): void {
  if (languageListenerAttached || typeof window === 'undefined') return;
  if (typeof window.addEventListener !== 'function') return;
  languageListenerAttached = true;
  window.addEventListener('languagechange', () => {
    systemLocale.value = resolveSystemLocale();
    syncDocumentLang();
  });
}

/** Restore the stored preference, refresh system locale detection, and sync <html lang>. */
export function initI18n(): void {
  attachLanguageListener();
  systemLocale.value = resolveSystemLocale();
  localePreference.value = readStoredPreference();
  syncDocumentLang();
}

/** Persist and apply a locale preference (system or an explicit locale). */
export function setLocalePreference(pref: LocalePreference): void {
  const next: LocalePreference = isLocalePreference(pref) ? pref : 'system';
  localePreference.value = next;
  if (next === 'system') {
    systemLocale.value = resolveSystemLocale();
  }
  writeStoredPreference(next);
  syncDocumentLang();
}

/** Translate a key using the active locale; reactive inside Vue render/computed contexts. */
export function t(key: MessageKey, params?: MessageParams): string {
  return translate(activeLocale.value, key, params);
}

/** Format a structured I18nMessage using the active locale. */
export function formatI18nMessage(msg: I18nMessage): string {
  return translate(activeLocale.value, msg.key, msg.params);
}

/** Format any thrown error using the active locale. */
export function formatErrorMessage(err: unknown): string {
  return formatError(err, activeLocale.value);
}

/** Composable facade used by Vue components. */
export function useI18n() {
  return {
    localePreference,
    activeLocale,
    supportedLocales: SUPPORTED_LOCALES,
    setLocalePreference,
    t,
    formatMessage: formatI18nMessage,
    formatError: formatErrorMessage,
  };
}

// Attach the system language listener eagerly when running in a browser; no-op in Node.
attachLanguageListener();
