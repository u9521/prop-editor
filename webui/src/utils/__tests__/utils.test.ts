import { afterEach, describe, expect, it, vi } from 'vitest';
import { KsuDeviceAdapter } from '../../adapters/ksu';
import { computeMonetActive } from '../../composables/useTheme';
import { MemoryDeviceAdapter } from '../../adapters/memory';
import { translate } from '../../i18n/core';
import { copyToClipboard } from '../clipboard';
import { createDeviceAdapter, isKsuRuntime } from '../env';
import {
  ALL_PREFIX_ID,
  OTHER_PREFIX_ID,
  buildDynamicPrefixFilters,
  matchesPrefixFilter,
  resolvePrefixFilterLabel,
} from '../stages';

describe('utils/clipboard', () => {
  const origNavigator = globalThis.navigator;
  const origDocument = globalThis.document;

  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true });
    vi.restoreAllMocks();
  });

  it('uses navigator.clipboard.writeText when available and succeeds', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText } },
      configurable: true,
    });

    const ok = await copyToClipboard('ro.product.model=Pixel');
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('ro.product.model=Pixel');
  });

  it('falls back to temporary textarea + document.execCommand when navigator.clipboard fails', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Permission denied'));
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText } },
      configurable: true,
    });

    const created: Record<string, unknown> = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const execCommand = vi.fn().mockReturnValue(true);

    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: null,
        body: { appendChild, removeChild },
        createElement: vi.fn().mockReturnValue(created),
        execCommand,
      },
      configurable: true,
    });

    const ok = await copyToClipboard('fallback-text');
    expect(ok).toBe(true);
    expect(created.value).toBe('fallback-text');
    expect(appendChild).toHaveBeenCalledWith(created);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(removeChild).toHaveBeenCalledWith(created);
  });
});

describe('utils/env', () => {
  const origWindow = globalThis.window;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
  });

  it('selects MemoryDeviceAdapter when window.ksu is absent', () => {
    Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
    expect(isKsuRuntime()).toBe(false);
    const { adapter, isMock } = createDeviceAdapter();
    expect(isMock).toBe(true);
    expect(adapter).toBeInstanceOf(MemoryDeviceAdapter);
  });

  it('selects KsuDeviceAdapter when window.ksu is present', () => {
    Object.defineProperty(globalThis, 'window', { value: { ksu: {} }, configurable: true });
    expect(isKsuRuntime()).toBe(true);
    const { adapter, isMock } = createDeviceAdapter();
    expect(isMock).toBe(false);
    expect(adapter).toBeInstanceOf(KsuDeviceAdapter);
  });
});

describe('utils/stages dynamic prefix filters', () => {
  it('builds dynamic prefix chips sorted by count desc then ASCII alpha asc, hiding Other when absent', () => {
    const items = [
      { key: 'sys.boot_completed', value: '1' },
      { key: 'ro.product.model', value: 'Pixel' },
      { key: 'ro.build.tags', value: 'release-keys' },
      { key: 'ro.debuggable', value: '0' },
      { key: 'dalvik.vm.heapsize', value: '512m' },
      { key: 'debug.sf.latch', value: '0' },
      { key: 'persist.sys.timezone', value: 'UTC' },
    ];

    const filters = buildDynamicPrefixFilters(items);
    expect(filters[0]).toEqual({
      id: ALL_PREFIX_ID,
      label: 'All',
      labelKey: 'allProps.filterAll',
      prefix: '',
      count: 7,
    });
    expect(filters.slice(1).map((f) => [f.id, f.label, f.count])).toEqual([
      ['ro.', 'ro.', 3],
      ['dalvik.', 'dalvik.', 1],
      ['debug.', 'debug.', 1],
      ['persist.', 'persist.', 1],
      ['sys.', 'sys.', 1],
    ]);
    expect(filters.slice(1).every((f) => f.labelKey === undefined)).toBe(true);
    expect(filters.some((f) => f.id === OTHER_PREFIX_ID)).toBe(false);
  });

  it('includes Other only when dotless keys exist and matches prefixes accurately', () => {
    const items = [
      { key: 'ro.product.model', value: 'Pixel' },
      { key: 'a.ro.fake', value: '1' },
      { key: 'hostname', value: 'android' },
      { key: 'selinux', value: 'enforcing' },
    ];

    const filters = buildDynamicPrefixFilters(items);
    expect(filters[0]).toEqual({
      id: ALL_PREFIX_ID,
      label: 'All',
      labelKey: 'allProps.filterAll',
      prefix: '',
      count: 4,
    });
    expect(filters[1]).toEqual({
      id: OTHER_PREFIX_ID,
      label: 'Other',
      labelKey: 'allProps.filterOther',
      prefix: '',
      count: 2,
    });
    expect(filters.slice(2).map((f) => [f.id, f.label, f.count])).toEqual([
      ['a.', 'a.', 1],
      ['ro.', 'ro.', 1],
    ]);
    expect(filters.slice(2).every((f) => f.labelKey === undefined)).toBe(true);

    expect(matchesPrefixFilter('ro.product.model', 'ro.')).toBe(true);
    expect(matchesPrefixFilter('a.ro.fake', 'ro.')).toBe(false);
    expect(matchesPrefixFilter('hostname', OTHER_PREFIX_ID)).toBe(true);
    expect(matchesPrefixFilter('ro.product.model', OTHER_PREFIX_ID)).toBe(false);
    expect(matchesPrefixFilter('hostname', 'all')).toBe(true);
  });

  it('resolves localized all/Other labels with resolvePrefixFilterLabel and falls back to label', () => {
    const items = [
      { key: 'ro.product.model', value: 'Pixel' },
      { key: 'hostname', value: 'android' },
    ];
    const filters = buildDynamicPrefixFilters(items);
    const allFilter = filters.find((f) => f.id === ALL_PREFIX_ID);
    const otherFilter = filters.find((f) => f.id === OTHER_PREFIX_ID);
    const roFilter = filters.find((f) => f.id === 'ro.');
    expect(allFilter).toBeDefined();
    expect(otherFilter).toBeDefined();
    expect(roFilter).toBeDefined();
    if (!allFilter || !otherFilter || !roFilter) return;

    expect(resolvePrefixFilterLabel(allFilter, (key) => translate('zh-CN', key))).toBe('全部');
    expect(resolvePrefixFilterLabel(otherFilter, (key) => translate('zh-CN', key))).toBe('其他');
    expect(resolvePrefixFilterLabel(roFilter, (key) => translate('zh-CN', key))).toBe('ro.');

    expect(resolvePrefixFilterLabel(allFilter, (key) => translate('en', key))).toBe('All');
    expect(resolvePrefixFilterLabel(otherFilter, (key) => translate('en', key))).toBe('Other');
    expect(resolvePrefixFilterLabel(roFilter, (key) => translate('en', key))).toBe('ro.');
  });
});

describe('composables/useTheme Monet activation', () => {
  it('activates Monet when enabled, available, and effective scheme matches system', () => {
    expect(computeMonetActive('system', false, true, true)).toBe(true);
    expect(computeMonetActive('system', true, true, true)).toBe(true);
    expect(computeMonetActive('light', false, true, true)).toBe(true);
    expect(computeMonetActive('dark', true, true, true)).toBe(true);
  });

  it('falls back when manual theme opposes system scheme, Monet is disabled, or host colors are unavailable', () => {
    expect(computeMonetActive('dark', false, true, true)).toBe(false);
    expect(computeMonetActive('light', true, true, true)).toBe(false);
    expect(computeMonetActive('system', false, false, true)).toBe(false);
    expect(computeMonetActive('system', true, true, false)).toBe(false);
  });
});
