import { translate } from './core';
import type { zhCN } from './locales/zh-CN';

/** Supported UI locales. */
export type Locale = 'zh-CN' | 'en';

/** Stored user preference: follow the system or pin a locale. */
export type LocalePreference = 'system' | Locale;

/** Every message key is derived from the canonical zh-CN dictionary. */
export type MessageKey = keyof typeof zhCN;

/** Interpolation parameters keyed by placeholder name. */
export type MessageParams = Record<string, string | number>;

/** A deferred, locale-independent message carried by structured errors and results. */
export interface I18nMessage {
  key: MessageKey;
  params?: MessageParams;
}

/** Selectable locale metadata; nativeName is always shown in the language's own script. */
export interface LocaleOption {
  code: Locale;
  nativeName: string;
}

export const SUPPORTED_LOCALES: readonly LocaleOption[] = [
  { code: 'zh-CN', nativeName: translate('zh-CN', 'language.zhCN') },
  { code: 'en', nativeName: translate('zh-CN', 'language.en') },
];

export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(value: unknown): value is Locale {
  return value === 'zh-CN' || value === 'en';
}

export function isLocalePreference(value: unknown): value is LocalePreference {
  return value === 'system' || isLocale(value);
}
