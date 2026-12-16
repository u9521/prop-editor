import { LocalizedError, resolveSystemLocale, translate } from '../i18n/core';
import type { Locale } from '../i18n/types';
import type { DevicePort } from '../core/device';
import { resolveResetpropMode, validatePropKey } from '../core/engine';
import {
  STAGES,
  type CompiledStages,
  type LiveApplyResult,
  type LivePropOp,
  type PropConfig,
  type PropEntry,
  type Stage,
  type StageLogFile,
  type StageLogs,
  type StageOrigin,
} from '../core/types';

export interface MemoryAdapterOptions {
  /** Locale for localized demo preset names/descriptions; defaults to system locale. */
  locale?: Locale;
  initialProps?: PropEntry[];
  initialConfig?: PropConfig | string | null;
  initialOrigins?: Partial<Record<Stage, StageOrigin[]>>;
  initialLogs?: Partial<Record<Stage, Partial<{ current: StageLogFile | string; old: StageLogFile | string }>>>;
}

function normalizeLogFile(input: StageLogFile | string | undefined, fallback?: StageLogFile): StageLogFile {
  if (input === undefined) {
    return fallback ? { ...fallback } : { content: '', exists: false, size: 0, mtime: 0 };
  }
  if (typeof input === 'string') {
    const size = new TextEncoder().encode(input).byteLength;
    return { content: input, exists: input.length > 0, size, mtime: input.length > 0 ? Date.now() : 0 };
  }
  return { ...input };
}

function createDefaultDemoProps(): PropEntry[] {
  const base: PropEntry[] = [
    { key: 'ro.product.model', value: 'Xiaomi 14 Pro' },
    { key: 'ro.product.brand', value: 'Xiaomi' },
    { key: 'ro.product.manufacturer', value: 'Xiaomi' },
    { key: 'ro.product.device', value: 'shennong' },
    { key: 'ro.product.name', value: 'shennong' },
    { key: 'ro.build.version.release', value: '15' },
    { key: 'ro.build.version.sdk', value: '35' },
    { key: 'ro.build.version.security_patch', value: '2026-11-05' },
    { key: 'ro.build.type', value: 'user' },
    { key: 'ro.build.tags', value: 'release-keys' },
    { key: 'ro.debuggable', value: '0' },
    { key: 'ro.secure', value: '1' },
    { key: 'ro.boot.verifiedbootstate', value: 'green' },
    { key: 'ro.boot.flash.locked', value: '1' },
    { key: 'persist.sys.timezone', value: 'Asia/Shanghai' },
    { key: 'persist.sys.locale', value: 'zh-CN' },
    { key: 'persist.vendor.camera.HAL3.enabled', value: '1' },
    { key: 'sys.boot_completed', value: '1' },
    { key: 'sys.user.0.ce_available', value: 'true' },
    { key: 'dalvik.vm.heapsize', value: '512m' },
    { key: 'dalvik.vm.heapgrowthlimit', value: '256m' },
    { key: 'debug.sf.latch_unsignaled', value: '0' },
    { key: 'debug.hwui.renderer', value: 'skiagl' },
    { key: 'net.bt.name', value: 'Android' },
  ];

  const prefixes = [
    'ro.vendor.build',
    'ro.system.build',
    'ro.odm.build',
    'persist.sys.feature',
    'persist.vendor.audio',
    'vendor.debug.egl',
    'sys.usb.config',
    'init.svc.vendor',
    'dalvik.vm.dex2oat',
    'gsm.operator.alpha',
  ];

  const existingKeys = new Set(base.map((p) => p.key));
  let idx = 0;
  while (base.length < 2100) {
    const prefix = prefixes[idx % prefixes.length];
    const key = `${prefix}.prop_${String(idx).padStart(4, '0')}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      const val = idx % 7 === 0 ? '' : idx % 3 === 0 ? 'true' : `val_${idx}`;
      base.push({ key, value: val });
    }
    idx++;
  }
  return base;
}

function createDefaultDemoConfig(locale: Locale): PropConfig {
  return {
    version: 1,
    defaults: {
      persist: false,
      unlockTimeoutSec: 180,
      compactAfterBoot: true,
    },
    manualRules: [
      {
        id: 'r_01',
        stage: 'post-fs-data',
        key: 'ro.product.model',
        action: 'set',
        value: 'Pixel 9 Pro',
        persist: false,
        priority: 100,
        enabled: true,
      },
      {
        id: 'r_02',
        stage: 'service',
        key: 'debug.sf.latch_unsignaled',
        action: 'set',
        value: '1',
        persist: false,
        priority: 80,
        enabled: true,
      },
      {
        id: 'r_03',
        stage: 'post-unlock',
        key: 'persist.sys.timezone',
        action: 'set',
        value: 'Asia/Shanghai',
        persist: true,
        priority: 60,
        enabled: true,
      },
    ],
    presets: [
      {
        id: 'pixel_spoof',
        name: translate(locale, 'memory.preset.pixelSpoof.name'),
        description: translate(locale, 'memory.preset.pixelSpoof.description'),
        enabled: true,
        rules: [
          {
            id: 'pr_01',
            stage: 'post-fs-data',
            key: 'ro.product.model',
            action: 'set',
            value: 'Pixel 9 Pro XL',
            persist: false,
            priority: 50,
          },
          {
            id: 'pr_02',
            stage: 'boot-completed',
            key: 'ro.product.brand',
            action: 'set',
            value: 'google',
            persist: false,
            priority: 50,
          },
        ],
      },
      {
        id: 'perf_tweak',
        name: translate(locale, 'memory.preset.perfTweak.name'),
        description: translate(locale, 'memory.preset.perfTweak.description'),
        enabled: false,
        rules: [
          {
            id: 'pr_03',
            stage: 'service',
            key: 'dalvik.vm.heapsize',
            action: 'set',
            value: '768m',
            persist: false,
            priority: 40,
          },
        ],
      },
    ],
  };
}

function createDefaultDemoOrigins(): Record<Stage, StageOrigin[]> {
  return {
    'post-fs-data': [
      { key: 'ro.product.model', exists: true, value: 'Xiaomi 14 Pro' },
    ],
    service: [
      { key: 'debug.sf.latch_unsignaled', exists: true, value: '0' },
    ],
    'boot-completed': [
      { key: 'ro.product.brand', exists: true, value: 'Xiaomi' },
    ],
    'post-unlock': [
      { key: 'persist.sys.timezone', exists: true, value: 'UTC' },
    ],
  };
}

function demoLog(content: string | null, mtimeOffsetMs = 0): StageLogFile {
  if (content === null) {
    return { content: '', exists: false, size: 0, mtime: 0 };
  }
  return {
    content,
    exists: true,
    size: new TextEncoder().encode(content).byteLength,
    mtime: Date.now() - mtimeOffsetMs,
  };
}

function createDefaultDemoLogs(): Record<Stage, StageLogs> {
  return {
    'post-fs-data': {
      current: demoLog(
        [
          '[2026-12-16 09:53:29] [post-fs-data] entry: start',
          '[2026-12-16 09:53:29] [post-fs-data] start rules=1',
          '[2026-12-16 09:53:29] [post-fs-data] ok [P100] manual set ro.product.model mode=n orig="Xiaomi 14 Pro" -> "Pixel 9 Pro" rc=0',
          '[2026-12-16 09:53:29] [post-fs-data] done total=1 ok=1 skip=0 fail=0',
          '[2026-12-16 09:53:29] [post-fs-data] entry: exit rc=0',
        ].join('\n'),
      ),
      old: demoLog(
        [
          '[2026-12-15 21:21:04] [post-fs-data] entry: start',
          '[2026-12-15 21:21:04] [post-fs-data] start rules=1',
          '[2026-12-15 21:21:04] [post-fs-data] ok [P100] manual set ro.product.model mode=n orig="Xiaomi 14 Pro" -> "Pixel 9 Pro" rc=0',
          '[2026-12-15 21:21:04] [post-fs-data] done total=1 ok=1 skip=0 fail=0',
          '[2026-12-15 21:21:04] [post-fs-data] entry: exit rc=0',
        ].join('\n'),
        86_400_000,
      ),
    },
    service: {
      current: demoLog(
        [
          '[2026-12-16 09:53:30] [service] entry: start',
          '[2026-12-16 09:53:30] [service] start rules=1',
          '[2026-12-16 09:53:30] [service] ok [P50] manual set debug.sf.latch_unsignaled mode=n orig=(unset) -> "1" rc=0',
          '[2026-12-16 09:53:30] [service] done total=1 ok=1 skip=0 fail=0',
          '[2026-12-16 09:53:30] [service] entry: exit rc=0',
        ].join('\n'),
      ),
      old: demoLog(
        [
          '[2026-12-15 21:21:05] [service] entry: start',
          '[2026-12-15 21:21:05] [service] start rules=0',
          '[2026-12-15 21:21:05] [service] done total=0 ok=0 skip=0 fail=0',
          '[2026-12-15 21:21:05] [service] entry: exit rc=0',
        ].join('\n'),
        86_400_000,
      ),
    },
    'boot-completed': {
      current: demoLog(
        [
          '[2026-12-16 09:53:36] [boot-completed] entry: start',
          '[2026-12-16 09:53:36] [boot-completed] start rules=1',
          '[2026-12-16 09:53:36] [boot-completed] ok [P10] preset:pixel-spoof set ro.product.brand mode=n orig="Xiaomi" -> "google" rc=0',
          '[2026-12-16 09:53:36] [boot-completed] done total=1 ok=1 skip=0 fail=0',
          '[2026-12-16 09:53:36] [boot-completed] entry: exit rc=0',
        ].join('\n'),
      ),
      old: demoLog(null),
    },
    'post-unlock': {
      current: demoLog(
        [
          '[2026-12-16 09:53:36] [post-unlock] entry: waiting for user 0 unlock (timeout=180s)',
          '[2026-12-16 09:53:39] [post-unlock] unlock detected; running runtime script',
          '[2026-12-16 09:53:39] [post-unlock] start rules=1',
          '[2026-12-16 09:53:39] [post-unlock] ok [P0] manual set persist.sys.timezone mode=np orig="UTC" -> "Asia/Shanghai" rc=0',
          '[2026-12-16 09:53:39] [post-unlock] done total=1 ok=1 skip=0 fail=0',
          '[2026-12-16 09:53:39] [post-unlock] entry: exit rc=0',
        ].join('\n'),
      ),
      old: demoLog(
        [
          '[2026-12-15 21:21:12] [post-unlock] entry: waiting for user 0 unlock (timeout=180s)',
          '[2026-12-15 21:21:14] [post-unlock] unlock detected; running runtime script',
          '[2026-12-15 21:21:14] [post-unlock] start rules=1',
          '[2026-12-15 21:21:14] [post-unlock] done total=1 ok=1 skip=0 fail=0',
          '[2026-12-15 21:21:14] [post-unlock] entry: exit rc=0',
        ].join('\n'),
        86_400_000,
      ),
    },
  };
}

/** In-memory DevicePort adapter for local browser HMR and Vitest integration tests. */
export class MemoryDeviceAdapter implements DevicePort {
  private propsMap: Map<string, string>;
  private configRaw: string | null;
  private stageScripts: CompiledStages;
  private runtimeSettings = '';
  private origins: Record<Stage, StageOrigin[]>;
  private logs: Record<Stage, StageLogs>;
  private downloads = new Map<string, string>();

  constructor(options: MemoryAdapterOptions = {}) {
    const initialProps = options.initialProps ?? createDefaultDemoProps();
    this.propsMap = new Map(initialProps.map((p) => [p.key, p.value]));

    if (options.initialConfig === null) {
      this.configRaw = null;
    } else if (typeof options.initialConfig === 'string') {
      this.configRaw = options.initialConfig;
    } else if (options.initialConfig !== undefined) {
      this.configRaw = JSON.stringify(options.initialConfig, null, 2);
    } else {
      const locale = options.locale ?? resolveSystemLocale();
      this.configRaw = JSON.stringify(createDefaultDemoConfig(locale), null, 2);
    }

    this.stageScripts = {
      'post-fs-data': '',
      service: '',
      'boot-completed': '',
      'post-unlock': '',
    };

    const defaultOrigins = options.initialOrigins
      ? undefined
      : createDefaultDemoOrigins();
    this.origins = {
      'post-fs-data': [...(options.initialOrigins?.['post-fs-data'] ?? defaultOrigins?.['post-fs-data'] ?? [])],
      service: [...(options.initialOrigins?.service ?? defaultOrigins?.service ?? [])],
      'boot-completed': [...(options.initialOrigins?.['boot-completed'] ?? defaultOrigins?.['boot-completed'] ?? [])],
      'post-unlock': [...(options.initialOrigins?.['post-unlock'] ?? defaultOrigins?.['post-unlock'] ?? [])],
    };

    const defaultLogs = options.initialLogs ? undefined : createDefaultDemoLogs();
    this.logs = {} as Record<Stage, StageLogs>;
    for (const stage of STAGES) {
      this.logs[stage] = {
        current: normalizeLogFile(options.initialLogs?.[stage]?.current, defaultLogs?.[stage].current),
        old: normalizeLogFile(options.initialLogs?.[stage]?.old, defaultLogs?.[stage].old),
      };
    }
  }

  async listProps(): Promise<PropEntry[]> {
    return Array.from(this.propsMap.entries())
      .map(([key, value]) => ({ key, value }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  async getPropContext(key: string): Promise<string | null> {
    if (validatePropKey(key) !== null) return null;
    if (key.startsWith('ro.boot.')) return 'u:object_r:bootloader_prop:s0';
    if (key.startsWith('ro.build.')) return 'u:object_r:build_prop:s0';
    if (
      key.startsWith('vendor.') ||
      key.startsWith('ro.vendor.') ||
      key.startsWith('ro.hardware.')
    ) {
      return 'u:object_r:vendor_default_prop:s0';
    }
    if (key.startsWith('sys.') || key.startsWith('persist.sys.')) {
      return 'u:object_r:system_prop:s0';
    }
    if (key === 'ro.oem_unlock_supported') return 'u:object_r:oem_unlock_prop:s0';
    return 'u:object_r:default_prop:s0';
  }

  async applyLiveProp(op: LivePropOp): Promise<LiveApplyResult> {
    const invalid = validatePropKey(op.key);
    if (invalid) {
      throw new LocalizedError(invalid);
    }
    const { mode } = resolveResetpropMode({
      action: op.action,
      stage: op.stage,
      key: op.key,
      persist: op.persist,
    });
    const targetValue = op.value ?? '';
    const exists = this.propsMap.has(op.key);
    const currentValue = this.propsMap.get(op.key);

    if (op.action === 'modify') {
      if (!exists) return { applied: false, skippedReason: 'not_exists' };
      if (currentValue === targetValue) {
        return { applied: false, skippedReason: 'unchanged' };
      }
      this.propsMap.set(op.key, targetValue);
      return { applied: true };
    }
    if (op.action === 'create') {
      if (exists) return { applied: false, skippedReason: 'already_exists' };
      this.propsMap.set(op.key, targetValue);
      return { applied: true };
    }
    if (op.action === 'set') {
      if (exists && currentValue === targetValue) {
        return { applied: false, skippedReason: 'unchanged' };
      }
      this.propsMap.set(op.key, targetValue);
      return { applied: true };
    }
    // delete
    if (mode === 'd' && !exists) {
      return { applied: false, skippedReason: 'not_exists' };
    }
    this.propsMap.delete(op.key);
    return { applied: true };
  }

  async readConfig(): Promise<string | null> {
    return this.configRaw;
  }

  async writeConfig(raw: string): Promise<void> {
    this.configRaw = raw;
  }

  async writeStageScripts(scripts: CompiledStages): Promise<void> {
    this.stageScripts = { ...scripts };
  }

  async writeRuntimeSettings(content: string): Promise<void> {
    this.runtimeSettings = content;
  }

  async readStageOrigins(): Promise<Record<Stage, StageOrigin[]>> {
    return {
      'post-fs-data': this.origins['post-fs-data'].map((o) => ({ ...o })),
      service: this.origins.service.map((o) => ({ ...o })),
      'boot-completed': this.origins['boot-completed'].map((o) => ({ ...o })),
      'post-unlock': this.origins['post-unlock'].map((o) => ({ ...o })),
    };
  }

  async readStageLogs(): Promise<Record<Stage, StageLogs>> {
    const out = {} as Record<Stage, StageLogs>;
    for (const stage of STAGES) {
      out[stage] = {
        current: { ...this.logs[stage].current },
        old: { ...this.logs[stage].old },
      };
    }
    return out;
  }

  async exportToDownloads(filename: string, content: string): Promise<string> {
    const safeName = filename.split(/[\\/]/).pop() || `${__MODULE_ID__}-export.txt`;
    const path = `/sdcard/Download/${safeName}`;
    this.downloads.set(path, content);
    return path;
  }

  /** Test inspection helper: read last written stage scripts. */
  getStageScripts(): CompiledStages {
    return { ...this.stageScripts };
  }

  /** Test inspection helper: read last written runtime settings.sh content. */
  getRuntimeSettings(): string {
    return this.runtimeSettings;
  }

  /** Test inspection helper: read exported files map. */
  getDownloads(): Map<string, string> {
    return new Map(this.downloads);
  }
}
