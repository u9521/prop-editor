import { describe, expect, it } from 'vitest';
// @ts-ignore -- Node built-in used only by Vitest; @types/node is not part of the WebUI toolchain.
import { readFileSync } from 'node:fs';
import { PropEngine } from '../engine';
import { STAGES, type PropConfig } from '../types';
import type { I18nMessage } from '../../i18n/types';

const utilSh = readFileSync(new URL('../../../../module/util.sh', import.meta.url), 'utf8');
const bootCompletedSh = readFileSync(new URL('../../../../module/boot-completed.sh', import.meta.url), 'utf8');

describe('PropEngine', () => {
  describe('validatePropKey', () => {
    it('accepts valid Android property keys', () => {
      const validKeys = [
        'ro.product.model',
        'persist.sys.timezone',
        'vendor.camera.hal3_enabled',
        'debug.sf.latch-unsignaled',
        'init.svc.zygote',
        'sys.usb.config:adb/mtp@0',
      ];
      for (const key of validKeys) {
        expect(PropEngine.validatePropKey(key)).toBeNull();
      }
    });

    it('rejects empty, whitespace, control chars, dots, and shell metacharacters', () => {
      const badKeys: Array<[string, I18nMessage['key']]> = [
        ['', 'error.propKey.empty'],
        ['ro.product model', 'error.propKey.whitespace'],
        ['ro.product\tmodel', 'error.propKey.whitespace'],
        ['ro.product\nmodel', 'error.propKey.whitespace'],
        ['ro.product\x00model', 'error.propKey.whitespace'],
        ['.ro.product.model', 'error.propKey.dots'],
        ['ro.product.model.', 'error.propKey.dots'],
        ['ro..product.model', 'error.propKey.dots'],
        ['ro.product;rm', 'error.propKey.invalidChars'],
        ['ro.product$HOME', 'error.propKey.invalidChars'],
        ["ro.product'quote", 'error.propKey.invalidChars'],
        ['ro.中文.key', 'error.propKey.invalidChars'],
      ];
      for (const [key, expectedKey] of badKeys) {
        expect(PropEngine.validatePropKey(key)).toEqual({ key: expectedKey });
      }
    });
  });

  describe('parseConfig', () => {
    it('falls back safely on null, empty, or corrupt JSON', () => {
      const def = PropEngine.createDefaultConfig();
      expect(def.defaults).toEqual({
        persist: false,
        unlockTimeoutSec: 180,
        compactAfterBoot: true,
      });
      expect(PropEngine.parseConfig(null)).toEqual(def);
      expect(PropEngine.parseConfig('')).toEqual(def);
      expect(PropEngine.parseConfig('{broken json')).toEqual(def);
      expect(PropEngine.parseConfig('[]')).toEqual(def);
    });

    it('normalizes partial fields and filters invalid entries', () => {
      const parsed = PropEngine.parseConfig(
        JSON.stringify({
          defaults: { persist: true },
          manualRules: [
            { stage: 'service', key: 'ro.a', value: 123 },
            { stage: 'invalid-stage', key: 'ro.b', value: 'x' },
            { stage: 'service', key: 'bad key', value: 'x' },
          ],
          presets: [
            {
              id: 'p1',
              name: 'Demo',
              rules: [
                { stage: 'post-unlock', key: 'persist.x', action: 'delete' },
                { stage: 'post-unlock', key: 'bad..key', action: 'set', value: '1' },
              ],
            },
          ],
        }),
      );

      expect(parsed.defaults.persist).toBe(true);
      expect(parsed.defaults.unlockTimeoutSec).toBe(180);
      expect(parsed.manualRules).toHaveLength(1);
      expect(parsed.manualRules[0]).toMatchObject({
        id: 'r_1',
        stage: 'service',
        key: 'ro.a',
        action: 'set',
        value: '123',
        persist: true,
        priority: 0,
        enabled: true,
      });
      expect(parsed.presets).toHaveLength(1);
      expect(parsed.presets[0].rules).toHaveLength(1);
      expect(parsed.presets[0].rules[0].action).toBe('delete');
      expect(parsed.presets[0].rules[0].value).toBeUndefined();
    });

    it('parses defaults.unlockTimeoutSec for 0 and 10..3600 integers, and falls back to 180 otherwise', () => {
      for (const validVal of [0, 10, 180, 600, 3600]) {
        const parsed = PropEngine.parseConfig(
          JSON.stringify({ defaults: { persist: false, unlockTimeoutSec: validVal } }),
        );
        expect(parsed.defaults.unlockTimeoutSec).toBe(validVal);
      }

      for (const invalidVal of [-1, 1, 9, 3601, 12.5, '300', true, null, {}]) {
        const parsed = PropEngine.parseConfig(
          JSON.stringify({ defaults: { persist: false, unlockTimeoutSec: invalidVal } }),
        );
        expect(parsed.defaults.unlockTimeoutSec).toBe(180);
      }
    });

    it('parses all four actions and normalizes optional summary text', () => {
      const parsed = PropEngine.parseConfig(
        JSON.stringify({
          defaults: { persist: false, unlockTimeoutSec: 180, compactAfterBoot: false },
          manualRules: [
            {
              id: 'r_set',
              stage: 'service',
              key: 'ro.a',
              action: 'set',
              value: '1',
              summary: '  中文 摘要  ',
            },
            {
              id: 'r_mod',
              stage: 'boot-completed',
              key: 'ro.b',
              action: 'modify',
              value: 'green',
              summary: '第一行\r\n第二行\n第三行',
            },
            {
              id: 'r_create',
              stage: 'post-unlock',
              key: 'ro.c',
              action: 'create',
              value: 'x',
              summary: '   ',
            },
            {
              id: 'r_del',
              stage: 'post-unlock',
              key: 'ro.d',
              action: 'delete',
              value: 'ignored',
              summary: '删除属性',
            },
            { id: 'r_bad_action', stage: 'service', key: 'ro.e', action: 'remove', value: 'fallback' },
            { id: 'r_no_action', stage: 'service', key: 'ro.f', value: 'legacy' },
          ],
          presets: [
            {
              id: 'p1',
              name: 'Preset',
              rules: [
                { id: 'pr1', stage: 'service', key: 'ro.p1', action: 'modify', value: 'v', summary: '预设摘要' },
                { id: 'pr2', stage: 'service', key: 'ro.p2', action: 'create', value: 'v' },
                { id: 'pr3', stage: 'service', key: 'ro.p3', action: 'delete', summary: '删除预设属性' },
              ],
            },
          ],
        }),
      );

      expect(parsed.defaults.compactAfterBoot).toBe(false);
      expect(parsed.manualRules.map((r) => r.action)).toEqual([
        'set',
        'modify',
        'create',
        'delete',
        'set',
        'set',
      ]);
      expect(parsed.manualRules[0].summary).toBe('中文 摘要');
      expect(parsed.manualRules[1].summary).toBe('第一行 第二行 第三行');
      expect(parsed.manualRules[2].summary).toBeUndefined();
      expect(parsed.manualRules[3].value).toBeUndefined();
      expect(parsed.manualRules[3].summary).toBe('删除属性');
      expect(parsed.manualRules[4].action).toBe('set');
      expect(parsed.manualRules[5].action).toBe('set');
      expect(parsed.presets[0].rules[0]).toMatchObject({
        action: 'modify',
        value: 'v',
        summary: '预设摘要',
      });
      expect(parsed.presets[0].rules[1]).toMatchObject({ action: 'create', value: 'v' });
      expect(parsed.presets[0].rules[1].summary).toBeUndefined();
      expect(parsed.presets[0].rules[2].action).toBe('delete');
      expect(parsed.presets[0].rules[2].value).toBeUndefined();
      expect(parsed.presets[0].rules[2].summary).toBe('删除预设属性');
    });

    it('defaults compactAfterBoot to true and falls back on non-boolean values', () => {
      expect(PropEngine.parseConfig(JSON.stringify({ defaults: {} })).defaults.compactAfterBoot).toBe(true);
      expect(
        PropEngine.parseConfig(JSON.stringify({ defaults: { compactAfterBoot: false } })).defaults
          .compactAfterBoot,
      ).toBe(false);
      for (const bad of ['0', 0, 1, null, {}, []]) {
        expect(
          PropEngine.parseConfig(JSON.stringify({ defaults: { compactAfterBoot: bad } })).defaults
            .compactAfterBoot,
        ).toBe(true);
      }
    });
  });

  describe('validateUnlockTimeoutSec & compileRuntimeSettings', () => {
    it('validates boundary values correctly', () => {
      for (const validVal of [0, 10, 180, 3600]) {
        expect(PropEngine.validateUnlockTimeoutSec(validVal)).toBeNull();
      }
      for (const invalidVal of [9, 3601, -5, 10.5, Number.NaN, '180', null]) {
        expect(PropEngine.validateUnlockTimeoutSec(invalidVal)).toEqual({
          key: 'error.unlockTimeout.invalid',
          params: { min: 10, max: 3600 },
        });
      }
    });

    it('compiles POSIX runtime/settings.sh with normalized UNLOCK_TIMEOUT_SEC', () => {
      const cfg = PropEngine.createDefaultConfig();
      cfg.defaults.unlockTimeoutSec = 300;
      expect(PropEngine.compileRuntimeSettings(cfg)).toBe(
        [
          '#!/system/bin/sh',
          '# Generated by Prop Editor WebUI - DO NOT EDIT MANUALLY',
          'UNLOCK_TIMEOUT_SEC=300',
          'COMPACT_AFTER_BOOT=1',
          '',
        ].join('\n'),
      );

      cfg.defaults.unlockTimeoutSec = 0;
      expect(PropEngine.compileRuntimeSettings(cfg)).toContain('UNLOCK_TIMEOUT_SEC=0\n');

      cfg.defaults.unlockTimeoutSec = 99999;
      expect(PropEngine.compileRuntimeSettings(cfg)).toContain('UNLOCK_TIMEOUT_SEC=180\n');

      cfg.defaults.compactAfterBoot = false;
      expect(PropEngine.compileRuntimeSettings(cfg)).toContain('COMPACT_AFTER_BOOT=0\n');
      expect(PropEngine.compileRuntimeSettings(cfg)).not.toContain('COMPACT_AFTER_BOOT=1');
    });
  });

  describe('resolveResetpropMode & formatPreviewCommand', () => {
    it('enforces SPEC §4.1 persist mapping across stages and actions', () => {
      // post-fs-data + set + persist=false -> -n
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'post-fs-data',
          key: 'ro.product.model',
          action: 'set',
          value: 'Pixel 9',
          persist: false,
        }),
      ).toBe("resetprop -n 'ro.product.model' 'Pixel 9'");

      // post-fs-data + set + persist=true + non-persist.* -> forced -n
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'post-fs-data',
          key: 'ro.product.model',
          action: 'set',
          value: 'Pixel 9',
          persist: true,
        }),
      ).toBe("resetprop -n 'ro.product.model' 'Pixel 9'");

      // post-fs-data + set + persist=true + persist.* -> -n -p
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'post-fs-data',
          key: 'persist.sys.timezone',
          action: 'set',
          value: 'Asia/Shanghai',
          persist: true,
        }),
      ).toBe("resetprop -n -p 'persist.sys.timezone' 'Asia/Shanghai'");

      // service + set + persist=true -> normal resetprop
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'service',
          key: 'persist.sys.timezone',
          action: 'set',
          value: 'Asia/Shanghai',
          persist: true,
        }),
      ).toBe("resetprop 'persist.sys.timezone' 'Asia/Shanghai'");

      // delete + persist=true + persist.* -> -d -p
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'boot-completed',
          key: 'persist.vendor.foo',
          action: 'delete',
          persist: true,
        }),
      ).toBe("resetprop -d -p 'persist.vendor.foo'");

      // delete + persist=true + non-persist.* -> -d
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'boot-completed',
          key: 'ro.debuggable',
          action: 'delete',
          persist: true,
        }),
      ).toBe("resetprop -d 'ro.debuggable'");
    });

    it('maps set, modify, and create modes identically across stages and persist keys', () => {
      for (const action of ['set', 'modify', 'create'] as const) {
        expect(
          PropEngine.resolveResetpropMode({
            action,
            stage: 'post-fs-data',
            key: 'ro.x',
            persist: false,
          }),
        ).toEqual({ mode: 'n', effectivePersist: false });
        expect(
          PropEngine.resolveResetpropMode({
            action,
            stage: 'post-fs-data',
            key: 'persist.x',
            persist: true,
          }),
        ).toEqual({ mode: 'np', effectivePersist: true });
        expect(
          PropEngine.resolveResetpropMode({
            action,
            stage: 'post-fs-data',
            key: 'ro.x',
            persist: true,
          }),
        ).toEqual({ mode: 'n', effectivePersist: false });
        expect(
          PropEngine.resolveResetpropMode({
            action,
            stage: 'service',
            key: 'ro.x',
            persist: false,
          }),
        ).toEqual({ mode: 'n', effectivePersist: false });
        expect(
          PropEngine.resolveResetpropMode({
            action,
            stage: 'service',
            key: 'persist.x',
            persist: true,
          }),
        ).toEqual({ mode: 'default', effectivePersist: true });
        expect(
          PropEngine.resolveResetpropMode({
            action,
            stage: 'boot-completed',
            key: 'ro.x',
            persist: true,
          }),
        ).toEqual({ mode: 'default', effectivePersist: true });
      }
    });

    it('maps delete modes and only treats persist.* keys with persist=true as dp', () => {
      expect(
        PropEngine.resolveResetpropMode({
          action: 'delete',
          stage: 'boot-completed',
          key: 'persist.x',
          persist: true,
        }),
      ).toEqual({ mode: 'dp', effectivePersist: true });
      expect(
        PropEngine.resolveResetpropMode({
          action: 'delete',
          stage: 'boot-completed',
          key: 'ro.x',
          persist: true,
        }),
      ).toEqual({ mode: 'd', effectivePersist: false });
      expect(
        PropEngine.resolveResetpropMode({
          action: 'delete',
          stage: 'service',
          key: 'persist.x',
          persist: false,
        }),
      ).toEqual({ mode: 'd', effectivePersist: false });
    });

    it('formats modify/create conditional commands and compact-after-delete previews', () => {
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'service',
          key: 'ro.x',
          action: 'modify',
          value: 'new',
          persist: false,
        }),
      ).toBe("resetprop 'ro.x' >/dev/null 2>&1 && resetprop -n 'ro.x' 'new'");
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'service',
          key: 'persist.x',
          action: 'modify',
          value: 'new',
          persist: true,
        }),
      ).toBe("resetprop 'persist.x' >/dev/null 2>&1 && resetprop 'persist.x' 'new'");
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'post-fs-data',
          key: 'persist.x',
          action: 'modify',
          value: 'new',
          persist: true,
        }),
      ).toBe("resetprop 'persist.x' >/dev/null 2>&1 && resetprop -n -p 'persist.x' 'new'");
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'service',
          key: 'ro.x',
          action: 'create',
          value: 'new',
          persist: false,
        }),
      ).toBe("! resetprop 'ro.x' >/dev/null 2>&1 && resetprop -n 'ro.x' 'new'");
      expect(PropEngine.formatPreviewCommand('create', 'np', 'persist.x', 'new')).toBe(
        "! resetprop 'persist.x' >/dev/null 2>&1 && resetprop -n -p 'persist.x' 'new'",
      );
      expect(PropEngine.formatPreviewCommand('modify', 'default', 'ro.x', 'new')).toBe(
        "resetprop 'ro.x' >/dev/null 2>&1 && resetprop 'ro.x' 'new'",
      );
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'boot-completed',
          key: 'ro.x',
          action: 'delete',
          persist: false,
          compactAfterDelete: true,
        }),
      ).toBe("resetprop -d 'ro.x' && resetprop -c");
      expect(
        PropEngine.formatPreviewCommand({
          stage: 'boot-completed',
          key: 'persist.x',
          action: 'delete',
          persist: true,
          compactAfterDelete: true,
        }),
      ).toBe("resetprop -d -p 'persist.x' && resetprop -c");
      expect(PropEngine.formatPreviewCommand('delete', 'd', 'ro.x', '', true)).toBe(
        "resetprop -d 'ro.x' && resetprop -c",
      );
    });
  });

  describe('resolveStages & compileStages', () => {
    it('arbitrates conflicts by priority desc -> manual > preset -> sourceId/rule.id ASCII asc', () => {
      const config: PropConfig = {
        version: 1,
        defaults: { persist: false, unlockTimeoutSec: 180, compactAfterBoot: true },
        manualRules: [
          {
            id: 'm_low',
            stage: 'service',
            key: 'ro.a',
            action: 'set',
            value: 'manual-low',
            persist: false,
            priority: 10,
            enabled: true,
          },
          {
            id: 'm_same_prio',
            stage: 'service',
            key: 'ro.b',
            action: 'set',
            value: 'manual-wins-tie',
            persist: false,
            priority: 50,
            enabled: true,
          },
          {
            id: 'm_disabled',
            stage: 'service',
            key: 'ro.b',
            action: 'set',
            value: 'disabled',
            persist: false,
            priority: 999,
            enabled: false,
          },
        ],
        presets: [
          {
            id: 'p_beta',
            name: 'Beta',
            enabled: true,
            rules: [
              {
                id: 'r1',
                stage: 'service',
                key: 'ro.a',
                action: 'set',
                value: 'preset-high',
                persist: false,
                priority: 100,
              },
              {
                id: 'r2',
                stage: 'service',
                key: 'ro.b',
                action: 'set',
                value: 'preset-same-prio',
                persist: false,
                priority: 50,
              },
              {
                id: 'r3',
                stage: 'service',
                key: 'ro.c',
                action: 'set',
                value: 'beta-c',
                persist: false,
                priority: 20,
              },
            ],
          },
          {
            id: 'p_alpha',
            name: 'Alpha',
            enabled: true,
            rules: [
              {
                id: 'r4',
                stage: 'service',
                key: 'ro.c',
                action: 'set',
                value: 'alpha-c-wins',
                persist: false,
                priority: 20,
              },
            ],
          },
          {
            id: 'p_off',
            name: 'Off',
            enabled: false,
            rules: [
              {
                id: 'r5',
                stage: 'service',
                key: 'ro.c',
                action: 'set',
                value: 'should-not-run',
                persist: false,
                priority: 500,
              },
            ],
          },
        ],
      };

      const resolved = PropEngine.resolveStages(config);
      const service = resolved.service;

      expect(service.active.map((r) => [r.key, r.value, r.priority])).toEqual([
        ['ro.a', 'preset-high', 100],
        ['ro.b', 'manual-wins-tie', 50],
        ['ro.c', 'alpha-c-wins', 20],
      ]);

      expect(service.overridden).toHaveLength(3);
      expect(service.overridden.map((o) => [o.key, o.value, o.overriddenBy.sourceId])).toEqual([
        ['ro.b', 'preset-same-prio', 'm_same_prio'],
        ['ro.c', 'beta-c', 'p_alpha'],
        ['ro.a', 'manual-low', 'p_beta'],
      ]);
    });

    it('passes normalized summaries through resolveStages for active and overridden rules', () => {
      const config: PropConfig = {
        version: 1,
        defaults: { persist: false, unlockTimeoutSec: 180, compactAfterBoot: true },
        manualRules: [
          {
            id: 'm1',
            stage: 'service',
            key: 'ro.shared',
            action: 'set',
            value: 'manual',
            persist: false,
            priority: 10,
            enabled: true,
            summary: '  手动摘要\n第二行  ',
          },
          {
            id: 'm2',
            stage: 'service',
            key: 'ro.plain',
            action: 'modify',
            value: 'v',
            persist: false,
            priority: 5,
            enabled: true,
          },
        ],
        presets: [
          {
            id: 'p1',
            name: 'Preset',
            enabled: true,
            rules: [
              {
                id: 'pr1',
                stage: 'service',
                key: 'ro.shared',
                action: 'modify',
                value: 'preset',
                persist: false,
                priority: 20,
                summary: '预设摘要',
              },
              {
                id: 'pr2',
                stage: 'service',
                key: 'ro.plain',
                action: 'set',
                value: 'p',
                persist: false,
                priority: 1,
                summary: '低优先级',
              },
            ],
          },
        ],
      };

      const service = PropEngine.resolveStages(config).service;
      const sharedWinner = service.active.find((r) => r.key === 'ro.shared');
      expect(sharedWinner).toMatchObject({
        action: 'modify',
        value: 'preset',
        mode: 'n',
        summary: '预设摘要',
      });
      expect(sharedWinner?.commandPreview).toBe(
        "resetprop 'ro.shared' >/dev/null 2>&1 && resetprop -n 'ro.shared' 'preset'",
      );
      const plainWinner = service.active.find((r) => r.key === 'ro.plain');
      expect(plainWinner).toMatchObject({ action: 'modify', value: 'v', priority: 5 });
      expect(plainWinner?.summary).toBeUndefined();

      const sharedLoser = service.overridden.find((r) => r.key === 'ro.shared');
      expect(sharedLoser?.summary).toBe('手动摘要 第二行');
      expect(sharedLoser?.overriddenBy.sourceId).toBe('p1');
      const plainLoser = service.overridden.find((r) => r.key === 'ro.plain');
      expect(plainLoser?.summary).toBe('低优先级');
    });

    it('compiles SPEC §4.3 scripts that source util.sh, set STAGE, and pass rule context', () => {
      const config: PropConfig = {
        version: 1,
        defaults: { persist: false, unlockTimeoutSec: 180, compactAfterBoot: true },
        manualRules: [
          {
            id: 'r_quote',
            stage: 'post-fs-data',
            key: 'ro.product.model',
            action: 'set',
            value: "Pixel's $(id) `uname`; 中文",
            persist: true,
            priority: 100,
            enabled: true,
          },
          {
            id: 'r_persist',
            stage: 'post-fs-data',
            key: 'persist.sys.locale',
            action: 'set',
            value: 'zh-CN',
            persist: true,
            priority: 90,
            enabled: true,
          },
          {
            id: 'r_del',
            stage: 'post-unlock',
            key: 'persist.debug.flag',
            action: 'delete',
            persist: true,
            priority: 10,
            enabled: true,
          },
        ],
        presets: [],
      };

      const scripts = PropEngine.compileStages(config);
      const pfd = scripts['post-fs-data'];
      expect(pfd).toContain('#!/system/bin/sh');
      expect(pfd).toContain("STAGE='post-fs-data'");
      expect(pfd).toContain('ORIG_FILE="$MODDIR/data/logs/orig_post-fs-data.tsv"');
      expect(pfd).toContain('. "$MODDIR/util.sh"');
      expect(pfd).toContain('log_stage_start 2');
      expect(pfd).toContain('log_stage_done');
      expect(pfd).not.toContain('set_prop() {');
      expect(pfd).not.toContain('del_prop() {');
      expect(pfd).not.toContain('\r');

      // Rule calls carry [P<priority>] <source> context (comment + argument).
      expect(pfd).toContain('# [P100] manual');
      expect(pfd).toContain(
        "set_prop n 'ro.product.model' 'Pixel'\\''s $(id) `uname`; 中文' '[P100] manual'",
      );
      expect(pfd).toContain('# [P90] manual');
      expect(pfd).toContain("set_prop np 'persist.sys.locale' 'zh-CN' '[P90] manual'");

      const unlock = scripts['post-unlock'];
      expect(unlock).toContain("STAGE='post-unlock'");
      expect(unlock).toContain('# [P10] manual');
      expect(unlock).toContain("del_prop dp 'persist.debug.flag' '[P10] manual'");
      expect(unlock).toContain('log_stage_start 1');
      expect(unlock).toContain('log_stage_done');
      expect(unlock).not.toContain('del_prop() {');
    });

    it('compiles all four actions with summary comments and preset source tags', () => {
      const config: PropConfig = {
        version: 1,
        defaults: { persist: false, unlockTimeoutSec: 180, compactAfterBoot: true },
        manualRules: [
          {
            id: 'r_set',
            stage: 'boot-completed',
            key: 'ro.set',
            action: 'set',
            value: '1',
            persist: false,
            priority: 100,
            enabled: true,
            summary: '中文摘要',
          },
          {
            id: 'r_mod',
            stage: 'boot-completed',
            key: 'ro.modify',
            action: 'modify',
            value: 'green',
            persist: false,
            priority: 90,
            enabled: true,
            summary: '仅已存在时修改\n并归一化',
          },
          {
            id: 'r_create',
            stage: 'boot-completed',
            key: 'ro.create',
            action: 'create',
            value: 'x',
            persist: false,
            priority: 80,
            enabled: true,
            summary: '创建属性',
          },
          {
            id: 'r_del',
            stage: 'boot-completed',
            key: 'persist.del',
            action: 'delete',
            persist: true,
            priority: 70,
            enabled: true,
            summary: '删除并持久化',
          },
          {
            id: 'r_plain',
            stage: 'boot-completed',
            key: 'ro.plain',
            action: 'set',
            value: 'v',
            persist: false,
            priority: 60,
            enabled: true,
          },
        ],
        presets: [
          {
            id: 'p_demo',
            name: 'Demo',
            enabled: true,
            rules: [
              {
                id: 'pr_mod',
                stage: 'boot-completed',
                key: 'ro.preset',
                action: 'modify',
                value: 'yes',
                persist: false,
                priority: 50,
                summary: '预设摘要',
              },
            ],
          },
        ],
      };

      const script = PropEngine.compileStages(config)['boot-completed'];
      expect(script).toContain('log_stage_start 6');
      expect(script).toContain('# [P100] manual - 中文摘要');
      expect(script).toContain("set_prop n 'ro.set' '1' '[P100] manual'");
      expect(script).toContain('# [P90] manual - 仅已存在时修改 并归一化');
      expect(script).toContain("modify_prop n 'ro.modify' 'green' '[P90] manual'");
      expect(script).toContain('# [P80] manual - 创建属性');
      expect(script).toContain("create_prop n 'ro.create' 'x' '[P80] manual'");
      expect(script).toContain('# [P70] manual - 删除并持久化');
      expect(script).toContain("del_prop dp 'persist.del' '[P70] manual'");
      expect(script).toContain("# [P60] manual\nset_prop n 'ro.plain' 'v' '[P60] manual'");
      expect(script).toContain('# [P50] preset:p_demo - 预设摘要');
      expect(script).toContain("modify_prop n 'ro.preset' 'yes' '[P50] preset:p_demo'");
      expect(script).not.toContain('\r');
    });

    it('compiles 0-rule stages with only start/done log markers and no prop calls', () => {
      const scripts = PropEngine.compileStages(PropEngine.createDefaultConfig());
      for (const stage of STAGES) {
        const script = scripts[stage];
        expect(script).toContain('#!/system/bin/sh');
        expect(script).toContain(`STAGE='${stage}'`);
        expect(script).toContain(`ORIG_FILE="$MODDIR/data/logs/orig_${stage}.tsv"`);
        expect(script).toContain('. "$MODDIR/util.sh"');
        expect(script).toContain('log_stage_start 0');
        expect(script).toContain('log_stage_done');
        expect(script).not.toContain('set_prop');
        expect(script).not.toContain('del_prop');
        expect(script).not.toContain('modify_prop');
        expect(script).not.toContain('create_prop');
        expect(script).not.toContain('compact_props');
      }
    });
  });

  describe('module/util.sh shared helper library', () => {
    it('defines shared prop/log helpers and has LF-only line endings', () => {
      expect(utilSh).toContain('set_prop()');
      expect(utilSh).toContain('del_prop()');
      expect(utilSh).toContain('log_stage_start()');
      expect(utilSh).toContain('log_stage_done()');
      expect(utilSh).toContain('modify_prop()');
      expect(utilSh).toContain('create_prop()');
      expect(utilSh).toContain('compact_props()');
      expect(utilSh).toContain('base64');
      expect(utilSh).toContain('tr');
      expect(utilSh).toContain('_pe_b64()');
      expect(utilSh).toContain("printf '%s' \"$1\" | base64 | tr -d '\\r\\n'");
      expect(utilSh).toContain('kb="$(_pe_b64 "$k")"');
      expect(utilSh).toContain('printf \'%s\\t1\\t%s\\n\' "$kb" "$(_pe_b64 "$orig")" >> "$ORIG_FILE"');
      expect(utilSh).toContain('printf \'%s\\t0\\t\\n\' "$kb" >> "$ORIG_FILE"');
      expect(utilSh).not.toContain('base64 -w');
      expect(utilSh).not.toContain('\r');
    });
  });
});

describe('module/boot-completed.sh runtime compaction', () => {
  it('defaults COMPACT_AFTER_BOOT=1, validates 0|1, and compacts after boot-completed and post-unlock', () => {
    expect(bootCompletedSh).toContain('COMPACT_AFTER_BOOT=1');
    expect(bootCompletedSh).toContain('. "$RUNTIME_DIR/settings.sh"');
    expect(bootCompletedSh).toContain('0|1) ;;');
    expect(bootCompletedSh).toContain("compact_props 'boot-completed'");
    expect(bootCompletedSh).toContain("compact_props 'post-unlock'");
    expect(bootCompletedSh).not.toContain('\r');
  });
});
