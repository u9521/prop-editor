import { describe, expect, it } from 'vitest';
import { KsuDeviceAdapter, parseGetpropOutput, parseStageOriginsTsv, type KsuBridge } from '../../adapters/ksu';
import { MemoryDeviceAdapter } from '../../adapters/memory';
import { base64ToBytes, bytesToBase64, concatBytes, encodeUtf8Base64 } from '../encoding';
import { createDefaultConfig } from '../engine';
import { LocalizedError, isLocalizedError } from '../../i18n/core';
import type { I18nMessage } from '../../i18n/types';
import {
  BUILTIN_TEMPLATES,
  cloneTemplatePreset,
  materializeTemplatePreset,
  resolveTemplateMeta,
} from '../templates';
import { PropWorkspace } from '../workspace';
import type { PropConfig } from '../types';

function makeConfig(overrides: Partial<PropConfig> = {}): PropConfig {
  return {
    version: 1,
    defaults: { persist: false, unlockTimeoutSec: 180, compactAfterBoot: true },
    manualRules: [],
    presets: [],
    ...overrides,
  };
}

type ExecResponse = { errno: number; stdout: string; stderr: string };

function createKsuBridge(
  handler: (cmd: string) => ExecResponse | Promise<ExecResponse>,
): { bridge: KsuBridge; commands: string[] } {
  const commands: string[] = [];
  const bridge = {
    moduleInfo: () => JSON.stringify({ moduleDir: '/data/adb/modules/prop-editor' }),
    io: { support: false, version: 0 },
    exec: async (cmd: string) => {
      commands.push(cmd);
      return handler(cmd);
    },
  } as unknown as KsuBridge;
  return { bridge, commands };
}

async function expectLocalizedError(
  promise: Promise<unknown>,
  key: I18nMessage['key'],
  params?: I18nMessage['params'],
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  expect(isLocalizedError(caught)).toBe(true);
  if (!isLocalizedError(caught)) return;
  expect(caught).toBeInstanceOf(LocalizedError);
  expect(caught.i18n).toEqual(params ? { key, params } : { key });
}

function probeExists(value: string): ExecResponse {
  return { errno: 0, stdout: '1\n' + encodeUtf8Base64(value), stderr: '' };
}

function probeMissing(): ExecResponse {
  return { errno: 0, stdout: '0\n', stderr: '' };
}

describe('PropWorkspace integration with MemoryDeviceAdapter', () => {
  it('loads props (2000+), config, origins, and two-generation logs', async () => {
    const memory = new MemoryDeviceAdapter();
    const workspace = new PropWorkspace(memory);
    const state = await workspace.load();

    expect(state.props.length).toBeGreaterThanOrEqual(2000);
    expect(state.config.manualRules.length).toBeGreaterThan(0);
    const pfdLogs = state.logs['post-fs-data'];
    expect(pfdLogs.current.content).toContain('entry: start');
    expect(pfdLogs.current.content).toContain('start rules=1');
    expect(pfdLogs.current.content).toContain('[P100] manual set ro.product.model');
    expect(pfdLogs.current.content).toContain('done total=1 ok=1 skip=0 fail=0');
    expect(pfdLogs.current.content).toContain('entry: exit rc=0');
    expect(pfdLogs.current.exists).toBe(true);
    expect(pfdLogs.current.size).toBe(new TextEncoder().encode(pfdLogs.current.content).byteLength);
    expect(pfdLogs.current.mtime).toBeGreaterThan(0);
    expect(pfdLogs.current.error).toBeUndefined();

    expect(pfdLogs.old.content).toContain('entry: start');
    expect(pfdLogs.old.content).toContain('done total=1 ok=1 skip=0 fail=0');
    expect(pfdLogs.old.exists).toBe(true);
    expect(pfdLogs.old.mtime).toBeLessThan(pfdLogs.current.mtime);

    // Missing demo logs carry metadata instead of an empty string.
    expect(state.logs['boot-completed'].old).toEqual({
      content: '',
      exists: false,
      size: 0,
      mtime: 0,
    });
    expect(state.origins['post-fs-data'][0]).toEqual({
      key: 'ro.product.model',
      exists: true,
      value: 'Xiaomi 14 Pro',
    });
  });

  it('saves config and recompiles all 4 stage scripts on manual edits and preset toggles', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [
        { key: 'ro.product.model', value: 'Stock Device' },
        { key: 'ro.product.brand', value: 'StockBrand' },
      ],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    const workspace = new PropWorkspace(memory);
    await workspace.load();

    // Add preset with priority 50
    const preset = await workspace.upsertPreset({
      id: 'spoof',
      name: 'Spoof',
      enabled: true,
      rules: [
        {
          id: 'pr1',
          stage: 'service',
          key: 'ro.product.model',
          action: 'set',
          value: 'PresetModel',
          persist: false,
          priority: 50,
        },
      ],
    });
    expect(memory.getStageScripts().service).toContain("set_prop n 'ro.product.model' 'PresetModel'");

    // Add manual rule on same (service, ro.product.model) with same priority 50 -> manual wins
    const manual = await workspace.upsertManualRule({
      stage: 'service',
      key: 'ro.product.model',
      action: 'set',
      value: 'ManualModel',
      persist: false,
      priority: 50,
      enabled: true,
    });
    expect(workspace.getState().resolvedStages.service.active[0].value).toBe('ManualModel');
    expect(workspace.getState().resolvedStages.service.overridden).toHaveLength(1);
    expect(memory.getStageScripts().service).toContain("set_prop n 'ro.product.model' 'ManualModel'");
    expect(memory.getStageScripts().service).not.toContain('PresetModel');

    // Disable manual rule -> preset takes over automatically and recompiles
    await workspace.toggleManualRule(manual.id, false);
    expect(workspace.getState().resolvedStages.service.active[0].value).toBe('PresetModel');
    expect(memory.getStageScripts().service).toContain('PresetModel');

    // Disable preset -> script no longer contains rule
    await workspace.togglePreset(preset.id, false);
    expect(workspace.getState().resolvedStages.service.active).toHaveLength(0);
    expect(memory.getStageScripts().service).not.toContain('ro.product.model');

    const persisted = await memory.readConfig();
    expect(persisted).toContain('ManualModel');
    expect(persisted).toContain('PresetModel');
    expect(memory.getRuntimeSettings()).toContain('UNLOCK_TIMEOUT_SEC=180');
  });

  it('updates defaults (unlockTimeoutSec & persist) and syncs runtime/settings.sh with validation', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [{ key: 'ro.product.model', value: 'Pixel' }],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    const workspace = new PropWorkspace(memory);
    await workspace.load();

    await workspace.updateDefaults({ unlockTimeoutSec: 600, persist: true });
    expect(workspace.getState().config.defaults).toEqual({
      persist: true,
      unlockTimeoutSec: 600,
      compactAfterBoot: true,
    });
    expect(memory.getRuntimeSettings()).toBe(
      '#!/system/bin/sh\n# Generated by Prop Editor WebUI - DO NOT EDIT MANUALLY\nUNLOCK_TIMEOUT_SEC=600\nCOMPACT_AFTER_BOOT=1\n',
    );
    expect(await memory.readConfig()).toContain('"unlockTimeoutSec": 600');

    await workspace.updateDefaults({ unlockTimeoutSec: 0 });
    expect(workspace.getState().config.defaults.unlockTimeoutSec).toBe(0);
    expect(memory.getRuntimeSettings()).toContain('UNLOCK_TIMEOUT_SEC=0');

    const invalidTimeout = {
      key: 'error.unlockTimeout.invalid' as const,
      params: { min: 10, max: 3600 },
    };
    await expectLocalizedError(workspace.updateDefaults({ unlockTimeoutSec: 5 }), invalidTimeout.key, invalidTimeout.params);
    await expectLocalizedError(workspace.updateDefaults({ unlockTimeoutSec: 3601 }), invalidTimeout.key, invalidTimeout.params);
    await expectLocalizedError(workspace.updateDefaults({ unlockTimeoutSec: 15.5 }), invalidTimeout.key, invalidTimeout.params);
    expect(workspace.getState().config.defaults.unlockTimeoutSec).toBe(0);
  });

  it('writes COMPACT_AFTER_BOOT=0 when compactAfterBoot is disabled', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    const workspace = new PropWorkspace(memory);
    await workspace.load();

    await workspace.updateDefaults({ compactAfterBoot: false });
    expect(workspace.getState().config.defaults.compactAfterBoot).toBe(false);
    expect(memory.getRuntimeSettings()).toBe(
      '#!/system/bin/sh\n# Generated by Prop Editor WebUI - DO NOT EDIT MANUALLY\nUNLOCK_TIMEOUT_SEC=180\nCOMPACT_AFTER_BOOT=0\n',
    );
    expect(await memory.readConfig()).toContain('"compactAfterBoot": false');

    await workspace.updateDefaults({ compactAfterBoot: true });
    expect(workspace.getState().config.defaults.compactAfterBoot).toBe(true);
    expect(memory.getRuntimeSettings()).toContain('COMPACT_AFTER_BOOT=1\n');
  });

  it('reverts a rule and restores sampled original live property value (exists=1 and exists=0)', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [
        { key: 'ro.product.model', value: 'Pixel 9 Pro' },
        { key: 'custom.new.flag', value: 'enabled' },
      ],
      initialConfig: {
        version: 1,
        defaults: { persist: false, unlockTimeoutSec: 180, compactAfterBoot: true },
        manualRules: [
          {
            id: 'r1',
            stage: 'post-fs-data',
            key: 'ro.product.model',
            action: 'set',
            value: 'Pixel 9 Pro',
            persist: false,
            priority: 10,
            enabled: true,
          },
          {
            id: 'r2',
            stage: 'service',
            key: 'custom.new.flag',
            action: 'set',
            value: 'enabled',
            persist: false,
            priority: 10,
            enabled: true,
          },
        ],
        presets: [],
      },
      initialOrigins: {
        'post-fs-data': [{ key: 'ro.product.model', exists: true, value: 'Xiaomi 14' }],
        service: [{ key: 'custom.new.flag', exists: false, value: '' }],
      },
    });

    const workspace = new PropWorkspace(memory);
    await workspace.load();

    expect(workspace.getState().stageItems['post-fs-data'][0].isLiveMatched).toBe(true);

    // Revert existing property -> restores 'Xiaomi 14'
    await workspace.revertResolvedRule('post-fs-data', 'ro.product.model');
    expect(workspace.getState().config.manualRules.find((r) => r.id === 'r1')).toBeUndefined();
    expect(workspace.getState().props.find((p) => p.key === 'ro.product.model')?.value).toBe('Xiaomi 14');
    expect(memory.getStageScripts()['post-fs-data']).not.toContain('ro.product.model');

    // Revert previously unset property (exists=0) -> deletes live property
    await workspace.revertResolvedRule('service', 'custom.new.flag');
    expect(workspace.getState().props.find((p) => p.key === 'custom.new.flag')).toBeUndefined();
  });

  it('imports/exports presets without ID collision and serializes concurrent mutations', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [{ key: 'ro.a', value: '0' }],
      initialConfig: createDefaultConfig(),
    });
    const workspace = new PropWorkspace(memory);
    await workspace.load();

    const p = await workspace.upsertPreset({
      id: 'shared_id',
      name: '中文预设',
      enabled: true,
      rules: [{ stage: 'service', key: 'ro.a', action: 'set', value: '1', persist: false }],
    });
    const shareCode = workspace.exportPreset(p.id, 'share');
    const imported = await workspace.importPreset(shareCode);
    expect(imported.id).not.toBe('shared_id');
    expect(imported.name).toBe('中文预设');
    expect(workspace.getState().config.presets).toHaveLength(2);

    await Promise.all([
      workspace.upsertManualRule({ stage: 'service', key: 'ro.k1', action: 'set', value: 'v1', persist: false }),
      workspace.upsertManualRule({ stage: 'service', key: 'ro.k2', action: 'set', value: 'v2', persist: false }),
    ]);
    expect(workspace.getState().config.manualRules).toHaveLength(2);
    const compiled = memory.getStageScripts().service;
    expect(compiled).toContain('ro.k1');
    expect(compiled).toContain('ro.k2');

    const dlPath = await workspace.exportToDownloads('preset.json', workspace.exportPreset(p.id, 'json'));
    expect(dlPath).toBe('/sdcard/Download/preset.json');
    expect(memory.getDownloads().get(dlPath)).toContain('中文预设');
  });

  it('returns structured LiveApplyResult from applyLiveProp without toast side effects', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [
        { key: 'ro.live.modify', value: 'old' },
        { key: 'ro.live.set', value: 'same' },
      ],
      initialConfig: createDefaultConfig(),
    });
    const workspace = new PropWorkspace(memory);
    await workspace.load();

    await expect(
      workspace.applyLiveProp({
        key: 'ro.live.modify',
        action: 'modify',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    await expect(
      workspace.applyLiveProp({
        key: 'ro.live.missing',
        action: 'modify',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'not_exists' });
    await expect(
      workspace.applyLiveProp({
        key: 'ro.live.set',
        action: 'set',
        value: 'same',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'unchanged' });
    await expect(
      workspace.applyLiveProp({ key: 'ro.live.modify', action: 'delete', persist: false }),
    ).resolves.toEqual({ applied: true });
    await expectLocalizedError(
      workspace.applyLiveProp({ key: 'bad key', action: 'set', value: '1', persist: false }),
      'error.propKey.whitespace',
    );
    expect(workspace.getState().props.find((p) => p.key === 'ro.live.modify')).toBeUndefined();
  });
});

describe('KsuDeviceAdapter parsers and fallback bridge', () => {
  it('parses getprop output with brackets and multiline values', () => {
    const raw = [
      '[ro.product.model]: [Pixel [9] Pro]',
      '[persist.multi.note]: [line 1',
      'line [2]',
      'line 3]',
      '[ro.empty]: []',
    ].join('\n');
    const parsed = parseGetpropOutput(raw);
    expect(parsed).toEqual([
      { key: 'persist.multi.note', value: 'line 1\nline [2]\nline 3' },
      { key: 'ro.empty', value: '' },
      { key: 'ro.product.model', value: 'Pixel [9] Pro' },
    ]);
  });

  it('parses 3-column Base64 TSV orig_<stage>.tsv accurately', () => {
    const tsv = [
      `${encodeUtf8Base64('ro.product.model')}\t1\t${encodeUtf8Base64('小米 14 Pro')}`,
      `${encodeUtf8Base64('ro.multiline')}\t1\t${encodeUtf8Base64('line 1\nline 2\tcol')}`,
      `${encodeUtf8Base64('ro.empty')}\t1\t`,
      `${encodeUtf8Base64('ro.missing')}\t0\t`,
      `${encodeUtf8Base64('ro.missing.garbage')}\t0\tnot-base64!!`,
      'ro.plaintext.legacy\t1\tplain value',
      `${encodeUtf8Base64('ro.bad.value')}\t1\t***`,
      `\t1\t${encodeUtf8Base64('empty key')}`,
    ].join('\n');
    expect(parseStageOriginsTsv(tsv)).toEqual([
      { key: 'ro.product.model', exists: true, value: '小米 14 Pro' },
      { key: 'ro.multiline', exists: true, value: 'line 1\nline 2\tcol' },
      { key: 'ro.empty', exists: true, value: '' },
      { key: 'ro.missing', exists: false, value: '' },
    ]);
  });

  it('reads orig_<stage>.tsv from data/logs and decodes Base64 keys and values', async () => {
    const logsDir = '/data/adb/modules/prop-editor/data/logs';
    const pfdTsv = [
      `${encodeUtf8Base64('ro.product.model')}\t1\t${encodeUtf8Base64('小米 14 Pro')}`,
      `${encodeUtf8Base64('ro.multiline')}\t1\t${encodeUtf8Base64('line 1\nline 2\tcol')}`,
      `${encodeUtf8Base64('ro.missing')}\t0\t`,
    ].join('\n');
    const serviceTsv = `${encodeUtf8Base64('ro.service.flag')}\t1\t${encodeUtf8Base64('')}`;
    const commands: string[] = [];
    const fakeBridge: KsuBridge = {
      moduleInfo: () => JSON.stringify({ moduleDir: '/data/adb/modules/prop-editor' }),
      io: { support: false, version: 0 } as unknown as KsuBridge['io'],
      exec: async (cmd: string) => {
        commands.push(cmd);
        const path = /if \[ -f '([^']+)' \]/.exec(cmd)?.[1] ?? '';
        if (path === `${logsDir}/orig_post-fs-data.tsv`) {
          return { errno: 0, stdout: encodeUtf8Base64(pfdTsv), stderr: '' };
        }
        if (path === `${logsDir}/orig_service.tsv`) {
          return { errno: 0, stdout: encodeUtf8Base64(serviceTsv), stderr: '' };
        }
        return { errno: 0, stdout: '__PROP_EDITOR_MISSING__', stderr: '' };
      },
    };

    const origins = await new KsuDeviceAdapter(fakeBridge).readStageOrigins();
    expect(origins['post-fs-data']).toEqual([
      { key: 'ro.product.model', exists: true, value: '小米 14 Pro' },
      { key: 'ro.multiline', exists: true, value: 'line 1\nline 2\tcol' },
      { key: 'ro.missing', exists: false, value: '' },
    ]);
    expect(origins.service).toEqual([{ key: 'ro.service.flag', exists: true, value: '' }]);
    expect(origins['boot-completed']).toEqual([]);
    expect(origins['post-unlock']).toEqual([]);
    expect(commands).toHaveLength(4);
    expect(
      commands.some((cmd) => cmd.includes(`'${logsDir}/orig_post-fs-data.tsv'`)),
    ).toBe(true);
    expect(commands.every((cmd) => !cmd.includes('/data/runtime/orig_'))).toBe(true);
  });

  it('uses chunked Base64 exec fallback and checks errno !== 0 when io.support is false', async () => {
    const commands: string[] = [];
    const fakeBridge: KsuBridge = {
      moduleInfo: () => JSON.stringify({ moduleDir: '/data/adb/modules/prop-editor' }),
      io: { support: false, version: 0 } as unknown as KsuBridge['io'],
      exec: async (cmd: string) => {
        commands.push(cmd);
        if (cmd.startsWith('getprop')) {
          return { errno: 0, stdout: encodeUtf8Base64('[ro.test]: [ok]'), stderr: '' };
        }
        if (cmd.includes('fail.key')) {
          return { errno: 1, stdout: '', stderr: 'resetprop failed' };
        }
        return { errno: 0, stdout: '', stderr: '' };
      },
    };

    const adapter = new KsuDeviceAdapter(fakeBridge);
    const props = await adapter.listProps();
    expect(props).toEqual([{ key: 'ro.test', value: 'ok' }]);

    // Large config > 32KB triggers chunked printf <= 24576 chars per chunk
    const bigContent = 'a'.repeat(40000);
    await adapter.writeConfig(bigContent);
    const printfChunks = commands.filter((c) => c.startsWith("printf '%s'"));
    expect(printfChunks.length).toBeGreaterThan(1);
    for (const chunkCmd of printfChunks) {
      expect(chunkCmd.length).toBeLessThan(32768);
    }

    await expect(
      adapter.applyLiveProp({ key: 'fail.key', action: 'set', value: '1', persist: false }),
    ).rejects.toThrow('resetprop failed');
  });

  it('uses ksu.io FileInputStream/FileOutputStream + renameTo when io.support is true', async () => {
    const files = new Map<string, string>();
    // Split a 3-byte UTF-8 char across two FileInputStream.read chunks to verify byte-level concatenation
    const utf8Text = JSON.stringify({ version: 1, defaults: { persist: false }, manualRules: [], presets: [{ id: 'p', name: '中文测试', enabled: true, rules: [] }] });
    const fullBytes = new TextEncoder().encode(utf8Text);
    const cut = fullBytes.length - 4;
    const chunk1 = bytesToBase64(fullBytes.subarray(0, cut));
    const chunk2 = bytesToBase64(fullBytes.subarray(cut));
    files.set('/custom/mod/data/config.json', utf8Text);

    const reads = new Map<string, string[]>([['in1', [chunk1, chunk2]]]);
    const writes = new Map<string, string[]>();
    const renamed: Array<[string, string]> = [];

    const fakeBridge: KsuBridge = {
      moduleInfo: () => JSON.stringify({ moduleDir: '/custom/mod' }),
      exec: async () => ({ errno: 0, stdout: '', stderr: '' }),
      io: {
        support: true,
        version: 1,
        File: (path: string) =>
          ({
            exists: () => files.has(path) || path === '/custom/mod/data' || path === '/custom/mod/data/runtime',
            isFile: () => files.has(path),
            length: () => files.get(path)?.length ?? 0,
            mkdirs: () => true,
            delete: () => files.delete(path),
            setExecutable: () => true,
            renameTo: (dest: string) => {
              renamed.push([path, dest]);
              const content = files.get(path) ?? '';
              files.delete(path);
              files.set(dest, content);
              return true;
            },
          }) as unknown as ReturnType<KsuBridge['io']['File']>,
        FileInputStream: () =>
          ({
            open: (path: string) => (files.has(path) ? 'in1' : ''),
            read: (id: string) => reads.get(id)?.shift() ?? '',
            available: () => 0,
            close: () => true,
          }) as unknown as ReturnType<KsuBridge['io']['FileInputStream']>,
        FileOutputStream: () =>
          ({
            open: (path: string) => {
              writes.set(path, []);
              return path;
            },
            write: (id: string, b64: string) => {
              writes.get(id)?.push(b64);
              return true;
            },
            writeByte: () => true,
            flush: (id: string) => {
              const chunks = writes.get(id) ?? [];
              const decoded = new TextDecoder('utf-8').decode(concatBytes(chunks.map((c) => base64ToBytes(c))));
              files.set(id, decoded);
              return true;
            },
            close: () => true,
          }) as unknown as ReturnType<KsuBridge['io']['FileOutputStream']>,
        RandomAccessFile: () => ({}) as unknown as ReturnType<KsuBridge['io']['RandomAccessFile']>,
      },
    };

    const adapter = new KsuDeviceAdapter(fakeBridge);
    const readBack = await adapter.readConfig();
    expect(readBack).toBe(utf8Text);

    await adapter.writeConfig('{"ok":true}');
    expect(renamed.length).toBe(1);
    expect(renamed[0][1]).toBe('/custom/mod/data/config.json');
    expect(files.get('/custom/mod/data/config.json')).toBe('{"ok":true}');

    await adapter.writeRuntimeSettings('#!/system/bin/sh\nUNLOCK_TIMEOUT_SEC=120\n');
    expect(files.get('/custom/mod/data/runtime/settings.sh')).toBe(
      '#!/system/bin/sh\nUNLOCK_TIMEOUT_SEC=120\n',
    );
  });

  it('reads stage logs via ksu.io with metadata for non-empty, 0-byte, missing, and unreadable files', async () => {
    const logsDir = '/data/adb/modules/prop-editor/data/logs';
    const currentPath = logsDir + '/post-fs-data.log';
    const oldPath = logsDir + '/post-fs-data.log.old';
    const unreadablePath = logsDir + '/service.log';
    const currentLog = [
      '[2026-12-16 09:53:29] [post-fs-data] entry: start',
      '[2026-12-16 09:53:29] [post-fs-data] ok [P100] manual set ro.product.model 中文',
    ].join('\n');
    const currentBytes = new TextEncoder().encode(currentLog);
    // Split a 3-byte UTF-8 character across two stream chunks to verify byte-level concatenation.
    const cut = currentBytes.length - 2;
    const reads = new Map<string, string[]>([
      ['stream1', [bytesToBase64(currentBytes.subarray(0, cut)), bytesToBase64(currentBytes.subarray(cut))]],
    ]);
    const currentMtime = 1_760_000_200_000;
    const zeroMtime = 1_760_000_000_000;
    const unreadableMtime = 1_760_000_100_000;
    const fileMtimes = new Map<string, number>([
      [currentPath, currentMtime],
      [oldPath, zeroMtime],
      [unreadablePath, unreadableMtime],
    ]);

    const fakeBridge: KsuBridge = {
      moduleInfo: () => JSON.stringify({ moduleDir: '/data/adb/modules/prop-editor' }),
      exec: async () => ({ errno: 0, stdout: '', stderr: '' }),
      io: {
        support: true,
        version: 1,
        File: (path: string) =>
          ({
            exists: () => fileMtimes.has(path),
            isFile: () => fileMtimes.has(path),
            length: () => (path === currentPath ? currentBytes.length : path === unreadablePath ? 12 : 0),
            lastModified: () => fileMtimes.get(path) ?? 0,
            canRead: () => path !== unreadablePath,
          }) as unknown as ReturnType<KsuBridge['io']['File']>,
        FileInputStream: () =>
          ({
            open: (path: string) => (path === currentPath ? 'stream1' : ''),
            read: (id: string) => reads.get(id)?.shift() ?? '',
            available: () => 0,
            close: () => true,
          }) as unknown as ReturnType<KsuBridge['io']['FileInputStream']>,
        FileOutputStream: () => ({}) as unknown as ReturnType<KsuBridge['io']['FileOutputStream']>,
        RandomAccessFile: () => ({}) as unknown as ReturnType<KsuBridge['io']['RandomAccessFile']>,
      },
    };

    const logs = await new KsuDeviceAdapter(fakeBridge).readStageLogs();

    expect(logs['post-fs-data'].current).toEqual({
      content: currentLog,
      exists: true,
      size: currentBytes.length,
      mtime: currentMtime,
    });
    expect(logs['post-fs-data'].old).toEqual({
      content: '',
      exists: true,
      size: 0,
      mtime: zeroMtime,
    });
    expect(logs.service.current).toEqual({
      content: '',
      exists: true,
      size: 12,
      mtime: unreadableMtime,
      error: { key: 'error.log.unreadable' },
    });
    expect(logs.service.old).toEqual({ content: '', exists: false, size: 0, mtime: 0 });
    expect(logs['boot-completed'].current).toEqual({ content: '', exists: false, size: 0, mtime: 0 });
    expect(logs['post-unlock'].old).toEqual({ content: '', exists: false, size: 0, mtime: 0 });
  });

  it('reads stage logs via exec fallback with metadata for non-empty, 0-byte, missing, and unreadable files', async () => {
    const logsDir = '/data/adb/modules/prop-editor/data/logs';
    const currentPath = logsDir + '/post-fs-data.log';
    const oldPath = logsDir + '/post-fs-data.log.old';
    const unreadablePath = logsDir + '/service.log';
    const currentLog = '[2026-12-16 09:53:29] [post-fs-data] ok 中文\nsecond line';
    const currentBytes = new TextEncoder().encode(currentLog);
    const currentMtimeSec = 1_760_000_200;
    const zeroMtimeSec = 1_760_000_000;
    const missing = '__PROP_EDITOR_MISSING__';
    const unreadable = '__PROP_EDITOR_UNREADABLE__';
    const responses = new Map<string, string>([
      [currentPath, currentBytes.length + ' ' + currentMtimeSec + '\n' + encodeUtf8Base64(currentLog)],
      [oldPath, '0 ' + zeroMtimeSec + '\n'],
      [unreadablePath, unreadable],
    ]);

    const commands: string[] = [];
    const fakeBridge: KsuBridge = {
      moduleInfo: () => JSON.stringify({ moduleDir: '/data/adb/modules/prop-editor' }),
      io: { support: false, version: 0 } as unknown as KsuBridge['io'],
      exec: async (cmd: string) => {
        commands.push(cmd);
        const path = /if \[ ! -e '([^']+)' \]/.exec(cmd)?.[1] ?? '';
        return { errno: 0, stdout: responses.get(path) ?? missing, stderr: '' };
      },
    };

    const logs = await new KsuDeviceAdapter(fakeBridge).readStageLogs();

    expect(logs['post-fs-data'].current).toEqual({
      content: currentLog,
      exists: true,
      size: currentBytes.length,
      mtime: currentMtimeSec * 1000,
    });
    expect(logs['post-fs-data'].old).toEqual({
      content: '',
      exists: true,
      size: 0,
      mtime: zeroMtimeSec * 1000,
    });
    expect(logs.service.current).toEqual({
      content: '',
      exists: true,
      size: 0,
      mtime: 0,
      error: { key: 'error.log.unreadable' },
    });
    expect(logs.service.old).toEqual({ content: '', exists: false, size: 0, mtime: 0 });
    expect(logs['boot-completed'].current).toEqual({ content: '', exists: false, size: 0, mtime: 0 });
    expect(logs['post-unlock'].old).toEqual({ content: '', exists: false, size: 0, mtime: 0 });
    expect(commands).toHaveLength(8);
  });

  it('falls back to /data/adb/modules/prop-editor when moduleInfo is missing or throws (APatch)', async () => {
    const run = async (moduleInfo: KsuBridge['moduleInfo'] | undefined): Promise<string[]> => {
      const commands: string[] = [];
      const bridge = {
        moduleInfo,
        io: { support: false, version: 0 } as unknown as KsuBridge['io'],
        exec: async (cmd: string) => {
          commands.push(cmd);
          return { errno: 0, stdout: '__PROP_EDITOR_MISSING__', stderr: '' };
        },
      } as unknown as KsuBridge;
      const adapter = new KsuDeviceAdapter(bridge);
      expect(await adapter.readConfig()).toBeNull();
      await adapter.readStageLogs();
      return commands;
    };

    const throwingModuleInfo = (() => {
      throw new Error('moduleInfo unavailable (APatch Manager)');
    }) as KsuBridge['moduleInfo'];

    for (const commands of [await run(undefined), await run(throwingModuleInfo)]) {
      expect(commands.some((cmd) => cmd.includes("'/data/adb/modules/prop-editor/data/config.json'"))).toBe(true);
      expect(
        commands.some((cmd) => cmd.includes("'/data/adb/modules/prop-editor/data/logs/post-fs-data.log'")),
      ).toBe(true);
      expect(commands.every((cmd) => cmd.includes('/data/adb/modules/prop-editor/'))).toBe(true);
    }
  });
});

describe('Built-in templates and workspace template import', () => {
  it('registers hide_bootloader_status with locale-independent keys and resolves localized metadata', () => {
    expect(BUILTIN_TEMPLATES.length).toBeGreaterThanOrEqual(1);
    const template = BUILTIN_TEMPLATES.find((item) => item.id === 'hide_bootloader_status');
    expect(template).toBeDefined();
    if (!template) return;

    expect(template.id).toBe('hide_bootloader_status');
    expect(template.nameKey).toBe('template.hideBootloaderStatus.name');
    expect(template.descriptionKey).toBe('template.hideBootloaderStatus.description');
    expect(template.enabled).toBe(true);
    expect(template.rules).toHaveLength(23);

    const keys = new Set<string>();
    for (const rule of template.rules) {
      expect(rule.stage).toBe('boot-completed');
      expect(rule.action).toBe('modify');
      expect(rule.persist).toBe(false);
      expect(typeof rule.value).toBe('string');
      expect(rule.summaryKey.startsWith('template.hideBootloaderStatus.rule.')).toBe(true);
      keys.add(rule.key);
    }
    expect(keys.size).toBe(23);
    expect(template.rules.map((rule) => rule.id)).toEqual(
      Array.from(
        { length: 23 },
        (_, index) => 'hide_bootloader_status_r_' + String(index + 1).padStart(2, '0'),
      ),
    );

    expect(resolveTemplateMeta(template, 'zh-CN')).toEqual({
      id: 'hide_bootloader_status',
      name: '隐藏 Bootloader 状态',
      description:
        '开机完成后仅对已存在的引导锁、Verified Boot、调试与异常启动模式属性进行伪装修正，避免凭空新建多余属性。',
      ruleCount: 23,
    });
    expect(resolveTemplateMeta(template, 'en')).toEqual({
      id: 'hide_bootloader_status',
      name: 'Hide bootloader status',
      description:
        'After boot completes, spoofs existing bootloader lock, Verified Boot, debugging, and abnormal boot mode properties without creating extra properties that did not exist.',
      ruleCount: 23,
    });
  });

  it('materializes hide_bootloader_status in zh-CN and en with localized names, 23 summaries, and deep-clone isolation', () => {
    const template = BUILTIN_TEMPLATES.find((item) => item.id === 'hide_bootloader_status');
    expect(template).toBeDefined();
    if (!template) return;

    const zh = materializeTemplatePreset(template, 'zh-CN');
    expect(zh.id).toBe('hide_bootloader_status');
    expect(zh.name).toBe('隐藏 Bootloader 状态');
    expect(zh.enabled).toBe(true);
    expect(zh.rules).toHaveLength(23);
    expect(zh.rules[0]).toMatchObject({
      id: 'hide_bootloader_status_r_01',
      stage: 'boot-completed',
      key: 'ro.boot.vbmeta.device_state',
      action: 'modify',
      value: 'locked',
      persist: false,
      priority: 0,
      summary: '伪装 VBMeta 设备状态为已锁定',
    });
    expect(zh.rules[22].summary).toBe('隐藏 Vendor 层异常启动模式');
    for (const rule of zh.rules) {
      expect(rule.summary).toBeTruthy();
      expect(rule.summary).toMatch(/[\u4e00-\u9fff]/);
    }

    const en = materializeTemplatePreset(template, 'en');
    expect(en.id).toBe('hide_bootloader_status');
    expect(en.name).toBe('Hide bootloader status');
    expect(en.rules).toHaveLength(23);
    expect(en.rules[0]).toMatchObject({
      key: 'ro.boot.vbmeta.device_state',
      value: 'locked',
      summary: 'Spoof VBMeta device state as locked',
    });
    expect(en.rules[22].summary).toBe('Hide abnormal vendor-layer boot modes');
    for (const rule of en.rules) {
      expect(rule.summary).toBeTruthy();
      expect(rule.summary).not.toMatch(/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/);
    }
    expect(en.rules.map((rule) => rule.key)).toEqual(zh.rules.map((rule) => rule.key));

    const cloneA = cloneTemplatePreset(template, 'zh-CN');
    const cloneB = materializeTemplatePreset(template, 'zh-CN');
    expect(cloneA).toEqual(zh);
    expect(cloneA).not.toBe(zh);
    expect(cloneA.rules).not.toBe(zh.rules);
    expect(cloneA.rules[0]).not.toBe(zh.rules[0]);
    const originalValue = template.rules[0].value;
    const originalSummaryKey = template.rules[0].summaryKey;
    cloneA.rules[0].value = 'tampered';
    cloneA.rules[0].summary = '被修改';
    cloneA.rules.push({ ...cloneA.rules[0], id: 'extra_rule' });
    expect(template.rules).toHaveLength(23);
    expect(template.rules[0].value).toBe(originalValue);
    expect(template.rules[0].summaryKey).toBe(originalSummaryKey);
    expect(cloneB.rules).toHaveLength(23);
    expect(cloneB.rules[0].value).toBe(originalValue);
    expect(cloneB.rules[0].summary).toBe('伪装 VBMeta 设备状态为已锁定');
  });

  it('imports built-in templates in zh-CN and en with localized rules and resolves duplicate id collisions', async () => {
    const memoryZh = new MemoryDeviceAdapter({
      initialProps: [{ key: 'ro.boot.vbmeta.device_state', value: 'unlocked' }],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    const workspaceZh = new PropWorkspace(memoryZh);
    await workspaceZh.load();

    const importedZh = await workspaceZh.importBuiltinTemplate('hide_bootloader_status', 'zh-CN');
    expect(importedZh.id).toBe('hide_bootloader_status');
    expect(importedZh.name).toBe('隐藏 Bootloader 状态');
    expect(importedZh.description).toContain('引导锁');
    expect(importedZh.rules).toHaveLength(23);
    for (const rule of importedZh.rules) {
      expect(rule.summary).toBeTruthy();
      expect(rule.summary).toMatch(/[\u4e00-\u9fff]/);
    }
    expect(importedZh.rules[0].summary).toBe('伪装 VBMeta 设备状态为已锁定');
    expect(workspaceZh.getState().config.presets).toHaveLength(1);
    const persistedZh = await memoryZh.readConfig();
    expect(persistedZh).toContain('"id": "hide_bootloader_status"');
    expect(persistedZh).toContain('伪装 VBMeta 设备状态为已锁定');

    const bootScriptZh = memoryZh.getStageScripts()['boot-completed'];
    expect(bootScriptZh).toContain(
      "modify_prop n 'ro.boot.vbmeta.device_state' 'locked' '[P0] preset:hide_bootloader_status'",
    );
    expect(bootScriptZh).toContain(
      '# [P0] preset:hide_bootloader_status - 伪装 VBMeta 设备状态为已锁定',
    );
    expect(bootScriptZh).toContain(
      '# [P0] preset:hide_bootloader_status - 隐藏 Recovery 等异常启动模式',
    );
    expect(memoryZh.getStageScripts().service).not.toContain('modify_prop');
    expect(memoryZh.getRuntimeSettings()).toContain('COMPACT_AFTER_BOOT=1');

    const second = await workspaceZh.importBuiltinTemplate('hide_bootloader_status', 'zh-CN');
    expect(second.id).not.toBe('hide_bootloader_status');
    expect(second.id.startsWith('hide_bootloader_status_')).toBe(true);
    expect(second.rules).toHaveLength(23);
    expect(workspaceZh.getState().config.presets).toHaveLength(2);
    expect(workspaceZh.getState().resolvedStages['boot-completed'].active).toHaveLength(23);
    expect(workspaceZh.getState().resolvedStages['boot-completed'].overridden).toHaveLength(23);

    const memoryEn = new MemoryDeviceAdapter({
      initialProps: [{ key: 'ro.boot.vbmeta.device_state', value: 'unlocked' }],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    const workspaceEn = new PropWorkspace(memoryEn);
    await workspaceEn.load();

    const importedEn = await workspaceEn.importBuiltinTemplate('hide_bootloader_status', 'en');
    expect(importedEn.id).toBe('hide_bootloader_status');
    expect(importedEn.name).toBe('Hide bootloader status');
    expect(importedEn.description).toContain('bootloader lock');
    expect(importedEn.rules).toHaveLength(23);
    for (const rule of importedEn.rules) {
      expect(rule.summary).toBeTruthy();
      expect(rule.summary).not.toMatch(/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/);
    }
    expect(importedEn.rules[0].summary).toBe('Spoof VBMeta device state as locked');
    const persistedEn = await memoryEn.readConfig();
    expect(persistedEn).toContain('Hide bootloader status');
    expect(persistedEn).toContain('Spoof VBMeta device state as locked');
    const bootScriptEn = memoryEn.getStageScripts()['boot-completed'];
    expect(bootScriptEn).toContain(
      '# [P0] preset:hide_bootloader_status - Spoof VBMeta device state as locked',
    );
    expect(bootScriptEn).toContain(
      '# [P0] preset:hide_bootloader_status - Hide abnormal vendor-layer boot modes',
    );

    await expectLocalizedError(
      workspaceEn.importBuiltinTemplate('missing_template', 'en'),
      'error.template.notFound',
      { id: 'missing_template' },
    );
    await expectLocalizedError(
      workspaceZh.importBuiltinTemplate('missing_template', 'zh-CN'),
      'error.template.notFound',
      { id: 'missing_template' },
    );
  });
});

describe('Workspace stageItems live status', () => {
  it('computes matched, skipped_not_exists, skipped_already_exists, and unmatched statuses', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [
        { key: 'ro.modify.matched', value: 'new' },
        { key: 'ro.modify.changed', value: 'old' },
        { key: 'ro.create.exists', value: 'old' },
        { key: 'ro.create.matched', value: 'new' },
        { key: 'ro.set.matched', value: 'same' },
        { key: 'ro.set.changed', value: 'old' },
        { key: 'ro.delete.present', value: '1' },
      ],
      initialConfig: makeConfig({
        manualRules: [
          {
            id: 'm_mod_matched',
            stage: 'service',
            key: 'ro.modify.matched',
            action: 'modify',
            value: 'new',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_mod_missing',
            stage: 'service',
            key: 'ro.modify.missing',
            action: 'modify',
            value: 'new',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_mod_changed',
            stage: 'service',
            key: 'ro.modify.changed',
            action: 'modify',
            value: 'new',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_create_exists',
            stage: 'service',
            key: 'ro.create.exists',
            action: 'create',
            value: 'new',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_create_matched',
            stage: 'service',
            key: 'ro.create.matched',
            action: 'create',
            value: 'new',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_create_absent',
            stage: 'service',
            key: 'ro.create.absent',
            action: 'create',
            value: 'new',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_set_matched',
            stage: 'service',
            key: 'ro.set.matched',
            action: 'set',
            value: 'same',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_set_changed',
            stage: 'service',
            key: 'ro.set.changed',
            action: 'set',
            value: 'new',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_del_present',
            stage: 'service',
            key: 'ro.delete.present',
            action: 'delete',
            persist: false,
            priority: 0,
            enabled: true,
          },
          {
            id: 'm_del_absent',
            stage: 'service',
            key: 'ro.delete.absent',
            action: 'delete',
            persist: false,
            priority: 0,
            enabled: true,
          },
        ],
      }),
      initialOrigins: {},
      initialLogs: {},
    });
    const workspace = new PropWorkspace(memory);
    const state = await workspace.load();
    const byKey = new Map(state.stageItems.service.map((item) => [item.rule.key, item]));
    const statusOf = (key: string) => byKey.get(key)?.liveStatus;
    const matchedOf = (key: string) => byKey.get(key)?.isLiveMatched;

    expect(statusOf('ro.modify.matched')).toBe('matched');
    expect(matchedOf('ro.modify.matched')).toBe(true);
    expect(statusOf('ro.modify.missing')).toBe('skipped_not_exists');
    expect(matchedOf('ro.modify.missing')).toBe(false);
    expect(statusOf('ro.modify.changed')).toBe('unmatched');
    expect(matchedOf('ro.modify.changed')).toBe(false);
    expect(statusOf('ro.create.exists')).toBe('skipped_already_exists');
    expect(matchedOf('ro.create.exists')).toBe(false);
    expect(statusOf('ro.create.matched')).toBe('matched');
    expect(matchedOf('ro.create.matched')).toBe(true);
    expect(statusOf('ro.create.absent')).toBe('unmatched');
    expect(matchedOf('ro.create.absent')).toBe(false);
    expect(statusOf('ro.set.matched')).toBe('matched');
    expect(matchedOf('ro.set.matched')).toBe(true);
    expect(statusOf('ro.set.changed')).toBe('unmatched');
    expect(matchedOf('ro.set.changed')).toBe(false);
    expect(statusOf('ro.delete.present')).toBe('unmatched');
    expect(matchedOf('ro.delete.present')).toBe(false);
    expect(statusOf('ro.delete.absent')).toBe('matched');
    expect(matchedOf('ro.delete.absent')).toBe(true);

    expect(byKey.get('ro.modify.matched')).toMatchObject({ liveExists: true, liveValue: 'new' });
    expect(byKey.get('ro.modify.missing')?.liveExists).toBe(false);
    expect(byKey.get('ro.modify.missing')?.liveValue).toBeUndefined();
    expect(byKey.get('ro.create.absent')?.liveExists).toBe(false);
    expect(byKey.get('ro.set.matched')?.liveExists).toBe(true);
    expect(byKey.get('ro.delete.absent')?.liveExists).toBe(false);
  });
});

describe('KsuDeviceAdapter SELinux context and live prop actions', () => {
  it('queries SELinux context via getprop -Z with resetprop -Z fallback and rejects invalid keys', async () => {
    const hit = createKsuBridge(() => ({
      errno: 0,
      stdout: 'u:object_r:bootloader_prop:s0\nignored second line',
      stderr: '',
    }));
    await expect(
      new KsuDeviceAdapter(hit.bridge).getPropContext('ro.boot.verifiedbootstate'),
    ).resolves.toBe('u:object_r:bootloader_prop:s0');
    expect(hit.commands).toHaveLength(1);
    expect(hit.commands[0]).toContain("getprop -Z 'ro.boot.verifiedbootstate'");
    expect(hit.commands[0]).toContain("resetprop -Z 'ro.boot.verifiedbootstate'");
    expect(hit.commands[0]).toContain('if [ -z "$ctx" ]');
    expect(hit.commands[0]).toContain('2>/dev/null');

    // Empty getprop -Z output falls back to resetprop -Z inside the shell command.
    const fallback = createKsuBridge(() => ({
      errno: 0,
      stdout: 'u:object_r:vendor_default_prop:s0',
      stderr: '',
    }));
    await expect(
      new KsuDeviceAdapter(fallback.bridge).getPropContext('ro.vendor.flag'),
    ).resolves.toBe('u:object_r:vendor_default_prop:s0');
    expect(fallback.commands[0]).toContain("getprop -Z 'ro.vendor.flag'");
    expect(fallback.commands[0]).toContain("resetprop -Z 'ro.vendor.flag'");

    const empty = createKsuBridge(() => ({ errno: 0, stdout: '  \n', stderr: '' }));
    await expect(
      new KsuDeviceAdapter(empty.bridge).getPropContext('ro.boot.flag'),
    ).resolves.toBeNull();

    const failing = createKsuBridge(() => ({
      errno: 1,
      stdout: 'u:object_r:unused:s0',
      stderr: 'failed',
    }));
    await expect(
      new KsuDeviceAdapter(failing.bridge).getPropContext('ro.boot.flag'),
    ).resolves.toBeNull();

    const throwing = createKsuBridge(() => {
      throw new Error('exec unavailable');
    });
    await expect(
      new KsuDeviceAdapter(throwing.bridge).getPropContext('ro.boot.flag'),
    ).resolves.toBeNull();

    const invalid = createKsuBridge(() => ({
      errno: 0,
      stdout: 'u:object_r:unused:s0',
      stderr: '',
    }));
    await expect(
      new KsuDeviceAdapter(invalid.bridge).getPropContext('bad key'),
    ).resolves.toBeNull();
    expect(invalid.commands).toHaveLength(0);
  });

  it('skips modify when missing or unchanged and applies conditional modify when changed', async () => {
    const missing = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeMissing() : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(missing.bridge).applyLiveProp({
        key: 'ro.modify.target',
        action: 'modify',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'not_exists' });
    expect(missing.commands).toHaveLength(1);

    const unchanged = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeExists('same') : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(unchanged.bridge).applyLiveProp({
        key: 'ro.modify.target',
        action: 'modify',
        value: 'same',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'unchanged' });
    expect(unchanged.commands).toHaveLength(1);

    const changed = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeExists('old') : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(changed.bridge).applyLiveProp({
        key: 'ro.modify.target',
        action: 'modify',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    expect(changed.commands).toHaveLength(2);
    expect(changed.commands[1]).toBe(
      "resetprop 'ro.modify.target' >/dev/null 2>&1 && resetprop -n 'ro.modify.target' 'new'",
    );
  });

  it('skips create when the prop already exists and applies conditional create when absent', async () => {
    const exists = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeExists('old') : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(exists.bridge).applyLiveProp({
        key: 'ro.create.target',
        action: 'create',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'already_exists' });
    expect(exists.commands).toHaveLength(1);

    const absent = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeMissing() : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(absent.bridge).applyLiveProp({
        key: 'ro.create.target',
        action: 'create',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    expect(absent.commands).toHaveLength(2);
    expect(absent.commands[1]).toBe(
      "! resetprop 'ro.create.target' >/dev/null 2>&1 && resetprop -n 'ro.create.target' 'new'",
    );
  });

  it('skips ordinary delete when missing but always executes persistent dp delete', async () => {
    const missing = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeMissing() : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(missing.bridge).applyLiveProp({
        key: 'ro.delete.target',
        action: 'delete',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'not_exists' });
    expect(missing.commands).toHaveLength(1);

    const persistentMissing = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeMissing() : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(persistentMissing.bridge).applyLiveProp({
        key: 'persist.delete.target',
        action: 'delete',
        persist: true,
      }),
    ).resolves.toEqual({ applied: true });
    expect(persistentMissing.commands).toHaveLength(2);
    expect(persistentMissing.commands[1]).toBe("resetprop -d -p 'persist.delete.target'");

    const existing = createKsuBridge((cmd) =>
      cmd.startsWith('if v="$(resetprop') ? probeExists('1') : { errno: 0, stdout: '', stderr: '' },
    );
    await expect(
      new KsuDeviceAdapter(existing.bridge).applyLiveProp({
        key: 'ro.delete.target',
        action: 'delete',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    expect(existing.commands[1]).toBe("resetprop -d 'ro.delete.target'");
  });

  it('runs resetprop -c after delete when requested and reports non-zero compact as compactWarning', async () => {
    const success = createKsuBridge((cmd) => {
      if (cmd.startsWith('if v="$(resetprop')) return probeExists('1');
      return { errno: 0, stdout: '', stderr: '' };
    });
    await expect(
      new KsuDeviceAdapter(success.bridge).applyLiveProp({
        key: 'ro.compact.ok',
        action: 'delete',
        persist: false,
        compactAfterDelete: true,
      }),
    ).resolves.toEqual({ applied: true });
    expect(success.commands).toHaveLength(3);
    expect(success.commands[1]).toBe("resetprop -d 'ro.compact.ok'");
    expect(success.commands[2]).toBe('resetprop -c');

    const failed = createKsuBridge((cmd) => {
      if (cmd.startsWith('if v="$(resetprop')) return probeExists('1');
      if (cmd === 'resetprop -c') {
        return { errno: 1, stdout: '', stderr: 'resetprop: compact failed' };
      }
      return { errno: 0, stdout: '', stderr: '' };
    });
    await expect(
      new KsuDeviceAdapter(failed.bridge).applyLiveProp({
        key: 'ro.compact.fail',
        action: 'delete',
        persist: false,
        compactAfterDelete: true,
      }),
    ).resolves.toEqual({ applied: true, compactWarning: 'resetprop: compact failed' });
    expect(failed.commands).toHaveLength(3);
    expect(failed.commands[2]).toBe('resetprop -c');

    const thrown = createKsuBridge((cmd) => {
      if (cmd.startsWith('if v="$(resetprop')) return probeExists('1');
      if (cmd === 'resetprop -c') throw new Error('exec crashed');
      return { errno: 0, stdout: '', stderr: '' };
    });
    await expect(
      new KsuDeviceAdapter(thrown.bridge).applyLiveProp({
        key: 'ro.compact.throw',
        action: 'delete',
        persist: false,
        compactAfterDelete: true,
      }),
    ).resolves.toEqual({ applied: true, compactWarning: 'exec crashed' });
  });
});

describe('MemoryDeviceAdapter context and live prop semantics', () => {
  it('returns deterministic SELinux contexts and null for invalid keys', async () => {
    const memory = new MemoryDeviceAdapter({ initialProps: [] });
    await expect(memory.getPropContext('ro.boot.verifiedbootstate')).resolves.toBe(
      'u:object_r:bootloader_prop:s0',
    );
    await expect(memory.getPropContext('ro.build.type')).resolves.toBe('u:object_r:build_prop:s0');
    await expect(memory.getPropContext('vendor.camera.hal')).resolves.toBe(
      'u:object_r:vendor_default_prop:s0',
    );
    await expect(memory.getPropContext('ro.vendor.flag')).resolves.toBe(
      'u:object_r:vendor_default_prop:s0',
    );
    await expect(memory.getPropContext('ro.hardware.foo')).resolves.toBe(
      'u:object_r:vendor_default_prop:s0',
    );
    await expect(memory.getPropContext('sys.usb.config')).resolves.toBe('u:object_r:system_prop:s0');
    await expect(memory.getPropContext('persist.sys.timezone')).resolves.toBe(
      'u:object_r:system_prop:s0',
    );
    await expect(memory.getPropContext('ro.oem_unlock_supported')).resolves.toBe(
      'u:object_r:oem_unlock_prop:s0',
    );
    await expect(memory.getPropContext('ro.other.prop')).resolves.toBe('u:object_r:default_prop:s0');
    await expect(memory.getPropContext('bad key')).resolves.toBeNull();
    await expect(memory.getPropContext('')).resolves.toBeNull();
  });

  it('applies all four live prop actions with skip semantics', async () => {
    const memory = new MemoryDeviceAdapter({
      initialProps: [
        { key: 'ro.modify.same', value: 'same' },
        { key: 'ro.modify.diff', value: 'old' },
        { key: 'ro.create.exists', value: 'old' },
        { key: 'ro.set.same', value: 'same' },
        { key: 'ro.set.diff', value: 'old' },
        { key: 'ro.delete.exists', value: '1' },
      ],
    });
    const get = async (key: string) => (await memory.listProps()).find((prop) => prop.key === key);

    await expect(
      memory.applyLiveProp({
        key: 'ro.modify.missing',
        action: 'modify',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'not_exists' });
    await expect(
      memory.applyLiveProp({
        key: 'ro.modify.same',
        action: 'modify',
        value: 'same',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'unchanged' });
    await expect(
      memory.applyLiveProp({
        key: 'ro.modify.diff',
        action: 'modify',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    expect((await get('ro.modify.diff'))?.value).toBe('new');

    await expect(
      memory.applyLiveProp({
        key: 'ro.create.exists',
        action: 'create',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'already_exists' });
    await expect(
      memory.applyLiveProp({
        key: 'ro.create.new',
        action: 'create',
        value: 'created',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    expect((await get('ro.create.new'))?.value).toBe('created');

    await expect(
      memory.applyLiveProp({
        key: 'ro.set.same',
        action: 'set',
        value: 'same',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'unchanged' });
    await expect(
      memory.applyLiveProp({
        key: 'ro.set.diff',
        action: 'set',
        value: 'new',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    expect((await get('ro.set.diff'))?.value).toBe('new');

    await expect(
      memory.applyLiveProp({
        key: 'ro.delete.missing',
        action: 'delete',
        persist: false,
      }),
    ).resolves.toEqual({ applied: false, skippedReason: 'not_exists' });
    await expect(
      memory.applyLiveProp({
        key: 'ro.delete.exists',
        action: 'delete',
        persist: false,
      }),
    ).resolves.toEqual({ applied: true });
    expect(await get('ro.delete.exists')).toBeUndefined();
    await expect(
      memory.applyLiveProp({
        key: 'persist.delete.missing',
        action: 'delete',
        persist: true,
      }),
    ).resolves.toEqual({ applied: true });
    await expect(
      memory.applyLiveProp({
        key: 'persist.delete.exists',
        action: 'delete',
        persist: true,
      }),
    ).resolves.toEqual({ applied: true });

    await expect(
      memory.applyLiveProp({ key: 'bad key', action: 'set', value: '1', persist: false }),
    ).rejects.toThrow();
  });
});

describe('PropWorkspace structured error state', () => {
  it('stores LocalizedError as I18nMessage and keeps raw Error text for the error banner', async () => {
    const localized = new MemoryDeviceAdapter({
      initialProps: [],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    localized.listProps = async () => {
      throw new LocalizedError({ key: 'error.load.failed' });
    };
    const localizedWorkspace = new PropWorkspace(localized);
    await expect(localizedWorkspace.load()).rejects.toBeInstanceOf(LocalizedError);
    expect(localizedWorkspace.getState().error).toEqual({ key: 'error.load.failed' });

    const raw = new MemoryDeviceAdapter({
      initialProps: [],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    raw.listProps = async () => {
      throw new Error('bridge down');
    };
    const rawWorkspace = new PropWorkspace(raw);
    await expect(rawWorkspace.load()).rejects.toThrow('bridge down');
    expect(rawWorkspace.getState().error).toBe('bridge down');

    const logsFail = new MemoryDeviceAdapter({
      initialProps: [],
      initialConfig: createDefaultConfig(),
      initialOrigins: {},
      initialLogs: {},
    });
    logsFail.readStageLogs = async () => {
      throw new LocalizedError({ key: 'error.log.unreadable' });
    };
    const logsWorkspace = new PropWorkspace(logsFail);
    const state = await logsWorkspace.load();
    expect(state.error).toBeNull();
    expect(state.logs.service.current.error).toEqual({ key: 'error.log.unreadable' });
    expect(state.logs.service.old.error).toEqual({ key: 'error.log.unreadable' });
  });
});
