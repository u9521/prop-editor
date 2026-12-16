import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-ignore -- Node built-ins used only by Vitest; @types/node is not part of the WebUI toolchain.
import { readFileSync, readdirSync } from 'node:fs';
// @ts-ignore -- Node built-ins used only by Vitest; @types/node is not part of the WebUI toolchain.
import { dirname, join, relative, resolve, sep } from 'node:path';
// @ts-ignore -- Node built-ins used only by Vitest; @types/node is not part of the WebUI toolchain.
import { fileURLToPath } from 'node:url';
import { MESSAGES, LocalizedError, formatError, interpolate, isLocalizedError, resolveSystemLocale, translate } from '../core';
import { LOCALE_STORAGE_KEY, initI18n, setLocalePreference, useI18n } from '../index';
import type { Locale, LocalePreference, MessageKey } from '../types';

const HAN_RE = /[\u4e00-\u9fff]/;
const CJK_PUNCT_RE = /[\u3000-\u303f\uff00-\uffef]/;

function extractPlaceholders(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    found.add(match[1]);
  }
  return [...found].sort();
}

describe('i18n dictionary integrity', () => {
  const locales = Object.keys(MESSAGES) as Locale[];
  const baseKeys = Object.keys(MESSAGES['zh-CN']).sort();

  it('registers zh-CN and en with identical key sets across all locales', () => {
    expect(locales).toContain('zh-CN');
    expect(locales).toContain('en');

    const keySetIssues: string[] = [];
    for (const locale of locales) {
      const keys = new Set(Object.keys(MESSAGES[locale]));
      const missing = baseKeys.filter((key) => !keys.has(key));
      const extra = [...keys].filter((key) => !(key in MESSAGES['zh-CN'])).sort();
      if (missing.length > 0) keySetIssues.push(`${locale} missing: ${missing.join(', ')}`);
      if (extra.length > 0) keySetIssues.push(`${locale} extra: ${extra.join(', ')}`);
    }
    expect(keySetIssues).toEqual([]);
  });

  it('keeps every message value non-empty after trimming', () => {
    const emptyValues: string[] = [];
    for (const locale of locales) {
      for (const key of Object.keys(MESSAGES[locale]) as MessageKey[]) {
        const value = MESSAGES[locale][key];
        if (typeof value !== 'string' || value.trim().length === 0) {
          emptyValues.push(`${locale} ${String(key)}`);
        }
      }
    }
    expect(emptyValues).toEqual([]);
  });

  it('uses identical {param} placeholder sets for each key in every locale', () => {
    const placeholderIssues: string[] = [];
    for (const key of baseKeys as MessageKey[]) {
      const baseline = extractPlaceholders(MESSAGES['zh-CN'][key] ?? '');
      for (const locale of locales) {
        if (locale === 'zh-CN') continue;
        const current = extractPlaceholders(MESSAGES[locale][key] ?? '');
        if (current.join(',') !== baseline.join(',')) {
          placeholderIssues.push(
            `${locale} ${String(key)}: [${current.join(', ')}] != zh-CN [${baseline.join(', ')}]`,
          );
        }
      }
    }
    expect(placeholderIssues).toEqual([]);
  });

  it('contains no CJK characters or Chinese punctuation in the en dictionary', () => {
    const cjkIssues: string[] = [];
    for (const key of Object.keys(MESSAGES.en) as MessageKey[]) {
      const value = MESSAGES.en[key] ?? '';
      if (HAN_RE.test(value) || CJK_PUNCT_RE.test(value)) {
        cjkIssues.push(`${String(key)}: ${value}`);
      }
    }
    expect(cjkIssues).toEqual([]);
  });
});

describe('i18n locale resolution, interpolation, and error formatting', () => {
  it('resolves zh-* system languages to zh-CN and other languages or empty lists to en', () => {
    expect(resolveSystemLocale(['zh-CN'])).toBe('zh-CN');
    expect(resolveSystemLocale(['zh-Hans-CN'])).toBe('zh-CN');
    expect(resolveSystemLocale(['zh-TW'])).toBe('zh-CN');
    expect(resolveSystemLocale(['ZH-hans'])).toBe('zh-CN');
    expect(resolveSystemLocale(['en-US'])).toBe('en');
    expect(resolveSystemLocale(['ja-JP'])).toBe('en');
    expect(resolveSystemLocale([])).toBe('en');
  });

  it('interpolates parameters and translates keys per locale', () => {
    expect(interpolate('Hello {name}, {count} items', { name: 'Pixel', count: 3 })).toBe(
      'Hello Pixel, 3 items',
    );
    expect(interpolate('Keep {unknown} and {known}', { known: 'yes' })).toBe(
      'Keep {unknown} and yes',
    );
    expect(interpolate('No params {x}')).toBe('No params {x}');
    expect(translate('zh-CN', 'nav.summary.props', { count: 3 })).toBe('3 个属性');
    expect(translate('en', 'nav.summary.props', { count: 3 })).toBe('3 properties');
    expect(translate('zh-CN', 'error.template.notFound', { id: 'missing' })).toBe(
      '未找到内置模板：missing',
    );
    expect(translate('en', 'error.template.notFound', { id: 'missing' })).toBe(
      'Built-in template not found: missing',
    );
  });

  it('wraps structured messages in LocalizedError and formats them per locale', () => {
    const err = new LocalizedError({
      key: 'error.template.notFound',
      params: { id: 'missing' },
    });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('LocalizedError');
    expect(err.i18n).toEqual({ key: 'error.template.notFound', params: { id: 'missing' } });
    expect(err.message).toBe('Built-in template not found: missing');

    expect(isLocalizedError(err)).toBe(true);
    expect(isLocalizedError(new Error('plain'))).toBe(false);
    expect(isLocalizedError({ name: 'LocalizedError', i18n: { key: 'error.log.unreadable' } })).toBe(
      true,
    );
    expect(isLocalizedError({ name: 'LocalizedError', i18n: {} })).toBe(false);
    expect(isLocalizedError(null)).toBe(false);
    expect(isLocalizedError('text')).toBe(false);

    expect(formatError(err, 'zh-CN')).toBe('未找到内置模板：missing');
    expect(formatError(err, 'en')).toBe('Built-in template not found: missing');
    expect(formatError(new Error('raw bridge failure'), 'zh-CN')).toBe('raw bridge failure');
    expect(formatError('string failure', 'zh-CN')).toBe('string failure');
  });
});

describe('i18n runtime locale preference', () => {
  const originalDescriptors = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
  };

  function installBrowser(options: {
    languages?: string[];
    stored?: string | null;
    throwOnGet?: boolean;
  } = {}) {
    const store = new Map<string, string>();
    if (options.stored !== null && options.stored !== undefined) {
      store.set(LOCALE_STORAGE_KEY, options.stored);
    }
    const storage = {
      getItem: vi.fn((key: string) => {
        if (options.throwOnGet) throw new Error('storage blocked');
        return store.has(key) ? store.get(key) : null;
      }),
      setItem: vi.fn((key: string, value: string) => {
        store.set(key, value);
      }),
      removeItem: vi.fn((key: string) => {
        store.delete(key);
      }),
      clear: vi.fn(() => {
        store.clear();
      }),
      key: vi.fn((index: number) => [...store.keys()][index] ?? null),
      get length() {
        return store.size;
      },
    };
    const doc = { documentElement: { lang: '' } };
    const win = {
      localStorage: storage,
      addEventListener: vi.fn(),
    };
    Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
    Object.defineProperty(globalThis, 'navigator', {
      value: { languages: options.languages ?? ['en-US'] },
      configurable: true,
    });
    return { storage, doc, win, store };
  }

  afterEach(() => {
    for (const [name, descriptor] of Object.entries(originalDescriptors)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    vi.restoreAllMocks();
  });

  it('restores a valid stored preference and syncs <html lang>', () => {
    const { storage, doc } = installBrowser({ languages: ['zh-CN'], stored: 'en' });
    initI18n();

    expect(storage.getItem).toHaveBeenCalledWith(LOCALE_STORAGE_KEY);
    expect(useI18n().localePreference.value).toBe('en');
    expect(useI18n().activeLocale.value).toBe('en');
    expect(doc.documentElement.lang).toBe('en');
  });

  it('falls back to system when the stored value is invalid or storage access fails', () => {
    const invalid = installBrowser({ languages: ['zh-CN'], stored: 'fr-FR' });
    initI18n();
    expect(useI18n().localePreference.value).toBe('system');
    expect(useI18n().activeLocale.value).toBe('zh-CN');
    expect(invalid.doc.documentElement.lang).toBe('zh-CN');

    const blocked = installBrowser({ languages: ['zh-CN'], throwOnGet: true });
    initI18n();
    expect(useI18n().localePreference.value).toBe('system');
    expect(useI18n().activeLocale.value).toBe('zh-CN');
    expect(blocked.doc.documentElement.lang).toBe('zh-CN');

    Object.defineProperty(globalThis, 'navigator', {
      value: { languages: ['en-US'] },
      configurable: true,
    });
    setLocalePreference('system');
    expect(useI18n().activeLocale.value).toBe('en');
    expect(blocked.doc.documentElement.lang).toBe('en');
  });

  it('persists explicit preferences, syncs <html lang>, and formats active-locale messages', () => {
    const { storage, doc } = installBrowser({ languages: ['zh-CN'], stored: null });
    initI18n();

    setLocalePreference('en');
    expect(storage.setItem).toHaveBeenCalledWith(LOCALE_STORAGE_KEY, 'en');
    expect(useI18n().localePreference.value).toBe('en');
    expect(useI18n().activeLocale.value).toBe('en');
    expect(doc.documentElement.lang).toBe('en');
    expect(useI18n().t('common.save')).toBe('Save');
    expect(useI18n().formatMessage({ key: 'error.propKey.empty' })).toBe(
      'Property key cannot be empty',
    );
    expect(useI18n().formatError(new LocalizedError({ key: 'error.log.unreadable' }))).toBe(
      'Log file is not readable',
    );

    setLocalePreference('zh-CN');
    expect(storage.setItem).toHaveBeenLastCalledWith(LOCALE_STORAGE_KEY, 'zh-CN');
    expect(useI18n().localePreference.value).toBe('zh-CN');
    expect(useI18n().activeLocale.value).toBe('zh-CN');
    expect(doc.documentElement.lang).toBe('zh-CN');
    expect(useI18n().t('common.save')).toBe('保存');
    expect(useI18n().formatMessage({ key: 'error.propKey.empty' })).toBe('属性名不能为空');
    expect(useI18n().formatError(new LocalizedError({ key: 'error.log.unreadable' }))).toBe(
      '日志文件不可读',
    );

    setLocalePreference('system');
    expect(storage.setItem).toHaveBeenLastCalledWith(LOCALE_STORAGE_KEY, 'system');
    expect(useI18n().localePreference.value).toBe('system');
    expect(useI18n().activeLocale.value).toBe('zh-CN');
    expect(doc.documentElement.lang).toBe('zh-CN');

    setLocalePreference('invalid' as LocalePreference);
    expect(storage.setItem).toHaveBeenLastCalledWith(LOCALE_STORAGE_KEY, 'system');
    expect(useI18n().localePreference.value).toBe('system');
  });

  it('defaults to system preference when localStorage is unavailable', () => {
    Object.defineProperty(globalThis, 'window', {
      value: { addEventListener: vi.fn() },
      configurable: true,
    });
    const doc = { documentElement: { lang: '' } };
    Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true });
    Object.defineProperty(globalThis, 'navigator', {
      value: { languages: ['zh-TW'] },
      configurable: true,
    });

    initI18n();
    expect(useI18n().localePreference.value).toBe('system');
    expect(useI18n().activeLocale.value).toBe('zh-CN');
    expect(doc.documentElement.lang).toBe('zh-CN');
  });
});

describe('no hardcoded CJK in webui/src source', () => {
  const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const excludedFiles = new Set([resolve(srcRoot, 'i18n', 'locales', 'zh-CN.ts')]);

  function collectSourceFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__tests__') continue;
        files.push(...collectSourceFiles(fullPath));
      } else if (
        entry.isFile() &&
        (entry.name.endsWith('.ts') || entry.name.endsWith('.vue')) &&
        !excludedFiles.has(resolve(fullPath))
      ) {
        files.push(fullPath);
      }
    }
    return files.sort();
  }

  function toRelative(filePath: string): string {
    return relative(srcRoot, filePath).split(sep).join('/');
  }

  it('scans all .ts and .vue files except zh-CN locale and __tests__ directories', () => {
    const files = collectSourceFiles(srcRoot);
    const relativeFiles = files.map(toRelative);

    expect(files.length).toBeGreaterThan(20);
    expect(relativeFiles).toContain('App.vue');
    expect(relativeFiles).toContain('main.ts');
    expect(relativeFiles).toContain('i18n/locales/en.ts');
    expect(relativeFiles).toContain('composables/useTheme.ts');
    expect(relativeFiles).toContain('utils/stages.ts');
    expect(relativeFiles).not.toContain('i18n/locales/zh-CN.ts');
    expect(relativeFiles.some((file) => file.includes('__tests__'))).toBe(false);
  });

  it('rejects any CJK characters or Chinese punctuation outside zh-CN locale and tests', () => {
    const files = collectSourceFiles(srcRoot);
    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);
      for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (HAN_RE.test(line) || CJK_PUNCT_RE.test(line)) {
          violations.push(`${toRelative(file)}:${index + 1}: ${line.trim()}`);
        }
      }
    }

    expect(
      violations,
      `Hardcoded CJK found in webui/src (only zh-CN.ts and __tests__ are exempt):\n${violations.join('\n')}`,
    ).toEqual([]);
  });
});
