import type { I18nMessage, Locale, MessageKey, MessageParams } from './types';
import { zhCN } from './locales/zh-CN';
import { en } from './locales/en';

/** Complete message tables for every supported locale. */
export const MESSAGES: Record<Locale, Record<MessageKey, string>> = {
  'zh-CN': zhCN,
  en,
};

/** Resolve the best supported locale from a BCP 47 language list (zh* -> zh-CN, otherwise en). */
export function resolveSystemLocale(languages?: readonly string[]): Locale {
  let candidates: readonly string[] = [];
  if (languages) {
    candidates = languages;
  } else if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { languages?: readonly string[] };
    if (Array.isArray(nav.languages) && nav.languages.length > 0) {
      candidates = nav.languages;
    } else if (typeof nav.language === 'string' && nav.language.length > 0) {
      candidates = [nav.language];
    }
  }

  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const language = raw.trim().toLowerCase();
    if (!language) continue;
    return language.startsWith('zh') ? 'zh-CN' : 'en';
  }
  return 'en';
}

/** Replace {name} placeholders with parameter values; unknown placeholders stay intact. */
export function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      return String(params[name]);
    }
    return match;
  });
}

/** Translate a message key for the given locale, interpolating parameters. */
export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const table = MESSAGES[locale] ?? MESSAGES.en;
  const template = table[key] ?? MESSAGES.en[key] ?? key;
  return interpolate(template, params);
}

/** Error carrying a locale-independent message that UI layers can format on demand. */
export class LocalizedError extends Error {
  readonly i18n: I18nMessage;

  constructor(i18n: I18nMessage) {
    super(translate('en', i18n.key, i18n.params));
    this.name = 'LocalizedError';
    this.i18n = i18n;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Narrow an unknown thrown value to LocalizedError (including cross-realm instances). */
export function isLocalizedError(err: unknown): err is LocalizedError {
  if (err instanceof LocalizedError) return true;
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { name?: unknown; i18n?: unknown };
  if (candidate.name !== 'LocalizedError') return false;
  const message = candidate.i18n as { key?: unknown } | null | undefined;
  return Boolean(message && typeof message.key === 'string');
}

/** Format any thrown value for the given locale. */
export function formatError(err: unknown, locale: Locale): string {
  if (isLocalizedError(err)) {
    return translate(locale, err.i18n.key, err.i18n.params);
  }
  if (err instanceof Error) return err.message;
  return String(err);
}
