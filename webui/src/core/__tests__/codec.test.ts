import { describe, expect, it } from 'vitest';
import { PresetCodec } from '../codec';
import type { Preset } from '../types';
import type { I18nMessage } from '../../i18n/types';

const samplePreset: Preset = {
  id: 'cn_pixel_spoof',
  name: 'Pixel 中文伪装预设',
  description: '包含多行\n与等号=测试的预设',
  enabled: true,
  rules: [
    {
      id: 'pr_1',
      stage: 'post-fs-data',
      key: 'ro.product.model',
      action: 'set',
      value: '谷歌 Pixel 9 Pro = 旗舰',
      persist: false,
      priority: 100,
      summary: '伪装机型为 Pixel 9 Pro',
    },
    {
      id: 'pr_2',
      stage: 'boot-completed',
      key: 'persist.sys.note',
      action: 'set',
      value: '第一行\n第二行\\反斜杠',
      persist: true,
      priority: -10,
      summary: '  含多行\n与首尾空格的摘要  ',
    },
    {
      id: 'pr_3',
      stage: 'post-unlock',
      key: 'ro.debuggable',
      action: 'delete',
      persist: false,
      priority: 5,
      summary: '删除调试标志',
    },
    {
      id: 'pr_4',
      stage: 'boot-completed',
      key: 'ro.boot.verifiedbootstate',
      action: 'modify',
      value: 'green',
      persist: false,
      priority: 20,
      summary: '仅当属性已存在时改为 green',
    },
    {
      id: 'pr_5',
      stage: 'service',
      key: 'ro.vendor.new_flag',
      action: 'create',
      value: '1',
      persist: true,
      priority: 0,
      summary: '不存在时创建',
    },
    {
      id: 'pr_6',
      stage: 'service',
      key: 'debug.plain',
      action: 'set',
      value: '0',
      persist: false,
      priority: 1,
    },
  ],
};

const expectedPreset: Preset = {
  ...samplePreset,
  rules: samplePreset.rules.map((rule) =>
    rule.id === 'pr_2' ? { ...rule, summary: '含多行 与首尾空格的摘要' } : { ...rule },
  ),
};

function expectDecodeError(
  input: string,
  key: I18nMessage['key'],
  params?: I18nMessage['params'],
): void {
  const result = PresetCodec.decodePreset(input);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error).toEqual(params ? { key, params } : { key });
}

describe('PresetCodec', () => {
  for (const format of ['share', 'json', 'prop'] as const) {
    it('round-trips all four actions and normalized summaries in ' + format + ' format', () => {
      const encoded = PresetCodec.encodePreset(samplePreset, format);
      if (format === 'share') {
        expect(encoded.startsWith('propeditor://v1/')).toBe(true);
        expect(encoded).not.toContain('+');
        expect(encoded).not.toContain('=');
      }
      const decoded = PresetCodec.decodePreset(encoded);
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) return;
      expect(decoded.format).toBe(format);
      expect(decoded.preset).toEqual(expectedPreset);
    });
  }

  it('encodes .prop metadata for action=modify/create and # summary: lines', () => {
    const encoded = PresetCodec.encodePreset(samplePreset, 'prop');
    expect(encoded).toContain('# stage=post-fs-data');
    expect(encoded).toContain('# stage=boot-completed');
    expect(encoded).toContain('# rule id=pr_1 priority=100 persist=false');
    expect(encoded).not.toContain('action=set');
    expect(encoded).toContain('# rule id=pr_4 priority=20 persist=false action=modify');
    expect(encoded).toContain('# summary: 仅当属性已存在时改为 green');
    expect(encoded).toContain('ro.boot.verifiedbootstate=green');
    expect(encoded).toContain('# rule id=pr_5 priority=0 persist=true action=create');
    expect(encoded).toContain('# summary: 不存在时创建');
    expect(encoded).toContain('ro.vendor.new_flag=1');
    expect(encoded).toContain('# rule id=pr_3 priority=5 persist=false action=delete');
    expect(encoded).toContain('# summary: 删除调试标志');
    expect(encoded).toContain('# @delete ro.debuggable');
    expect(encoded).toContain('# summary: 含多行 与首尾空格的摘要');
    expect(encoded).toContain('ro.product.model=谷歌 Pixel 9 Pro = 旗舰');
  });

  it('preserves action and summary fields in JSON output', () => {
    const parsed = JSON.parse(PresetCodec.encodePreset(samplePreset, 'json')) as Preset;
    const byId = new Map(parsed.rules.map((rule) => [rule.id, rule]));
    expect(byId.get('pr_3')).toMatchObject({ action: 'delete', summary: '删除调试标志' });
    expect(byId.get('pr_3')).not.toHaveProperty('value');
    expect(byId.get('pr_4')).toMatchObject({
      action: 'modify',
      value: 'green',
      summary: '仅当属性已存在时改为 green',
    });
    expect(byId.get('pr_5')).toMatchObject({
      action: 'create',
      value: '1',
      summary: '不存在时创建',
    });
    expect(byId.get('pr_6')).not.toHaveProperty('summary');
  });

  it('parses plain community .prop snippets with minimal comments', () => {
    const raw = [
      '# stage=service',
      'debug.sf.latch_unsignaled=1',
      '# stage=post-unlock',
      'persist.sys.timezone=Asia/Shanghai',
    ].join('\n');
    const decoded = PresetCodec.decodePreset(raw);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.format).toBe('prop');
      expect(decoded.preset.rules).toHaveLength(2);
      expect(decoded.preset.rules[0].stage).toBe('service');
      expect(decoded.preset.rules[1].stage).toBe('post-unlock');
    }
  });

  it('decodes legacy .prop content without summary or action as set rules', () => {
    const raw = [
      '# id: legacy_prop',
      '# name: 旧版预设',
      '# stage=service',
      '# rule id=old_1 priority=7 persist=true',
      'persist.sys.legacy=1',
      '# @delete ro.old.flag',
    ].join('\n');
    const decoded = PresetCodec.decodePreset(raw);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.format).toBe('prop');
    expect(decoded.preset.id).toBe('legacy_prop');
    expect(decoded.preset.name).toBe('旧版预设');
    expect(decoded.preset.rules).toEqual([
      {
        id: 'old_1',
        stage: 'service',
        key: 'persist.sys.legacy',
        action: 'set',
        value: '1',
        persist: true,
        priority: 7,
      },
      {
        id: 'prop_r_2',
        stage: 'service',
        key: 'ro.old.flag',
        action: 'delete',
        persist: false,
        priority: 0,
      },
    ]);
  });

  it('decodes legacy JSON without summary or explicit action fields', () => {
    const raw = JSON.stringify({
      id: 'legacy_json',
      name: '旧版 JSON',
      enabled: true,
      rules: [
        { id: 'old_set', stage: 'service', key: 'ro.legacy', value: '1', persist: false, priority: 3 },
        {
          id: 'old_del',
          stage: 'post-unlock',
          key: 'persist.old',
          action: 'delete',
          persist: true,
          priority: 0,
        },
      ],
    });
    const decoded = PresetCodec.decodePreset(raw);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.format).toBe('json');
    expect(decoded.preset.rules).toEqual([
      {
        id: 'old_set',
        stage: 'service',
        key: 'ro.legacy',
        action: 'set',
        value: '1',
        persist: false,
        priority: 3,
      },
      {
        id: 'old_del',
        stage: 'post-unlock',
        key: 'persist.old',
        action: 'delete',
        persist: true,
        priority: 0,
      },
    ]);
  });

  it('normalizes summary whitespace and newlines when decoding JSON and .prop', () => {
    const jsonDecoded = PresetCodec.decodePreset(
      JSON.stringify({
        id: 'sum_json',
        name: 'Summary',
        rules: [
          {
            id: 'r1',
            stage: 'service',
            key: 'ro.a',
            action: 'modify',
            value: '1',
            persist: false,
            priority: 0,
            summary: '  第一行\n第二行  ',
          },
          {
            id: 'r2',
            stage: 'service',
            key: 'ro.b',
            action: 'create',
            value: '2',
            persist: false,
            priority: 0,
            summary: '   ',
          },
        ],
      }),
    );
    expect(jsonDecoded.ok).toBe(true);
    if (jsonDecoded.ok) {
      expect(jsonDecoded.preset.rules[0].summary).toBe('第一行 第二行');
      expect(jsonDecoded.preset.rules[1].summary).toBeUndefined();
    }

    const propDecoded = PresetCodec.decodePreset(
      [
        '# id: sum_prop',
        '# name: Summary',
        '# stage=service',
        '# rule id=r1 priority=0 persist=false action=modify',
        '# summary: 第一行\\n第二行',
        'ro.a=1',
      ].join('\n'),
    );
    expect(propDecoded.ok).toBe(true);
    if (propDecoded.ok) {
      expect(propDecoded.preset.rules[0]).toMatchObject({
        action: 'modify',
        summary: '第一行 第二行',
      });
    }
  });

  it('returns structured I18nMessage errors on malformed share codes, JSON, and .prop inputs', () => {
    expectDecodeError('   ', 'presetImport.error.empty');
    expectDecodeError('propeditor://v2/abc', 'presetImport.error.unsupportedShareVersion');
    expectDecodeError('propeditor://v1/', 'presetImport.error.missingSharePayload');
    expectDecodeError('propeditor://v1/!!!', 'presetImport.error.shareDecodeFailed');
    expectDecodeError('{bad json', 'presetImport.error.jsonParse');
    expectDecodeError(JSON.stringify({ rules: [] }), 'presetImport.error.missingName');
    expectDecodeError(JSON.stringify({ name: 'Bad' }), 'presetImport.error.missingRules');
    expectDecodeError(
      JSON.stringify({ name: 'Bad', rules: [{ stage: 'service', key: 'bad key' }] }),
      'presetImport.error.invalidKey',
      { index: 1, key: 'bad key' },
    );
    expectDecodeError(
      JSON.stringify({ name: 'Bad', rules: [{ stage: 'service', key: 'ro.a', action: 'remove' }] }),
      'presetImport.error.invalidAction',
      { index: 1, action: 'remove' },
    );
    expectDecodeError('not_a_key_value_line', 'presetImport.error.propInvalidLine', { line: 1 });
    expectDecodeError('# only comment', 'presetImport.error.propNoRules');
    expectDecodeError('# stage=bogus\nro.a=1', 'presetImport.error.propInvalidStage', {
      line: 1,
      stage: 'bogus',
    });
    expectDecodeError('# @delete bad key', 'presetImport.error.propInvalidDeleteKey', {
      line: 1,
      key: 'bad key',
    });
    expectDecodeError('bad key=1', 'presetImport.error.propInvalidKey', {
      line: 1,
      key: 'bad key',
    });
  });

  it('uses the requested locale for the default .prop preset name', () => {
    const raw = 'ro.a=1';

    const en = PresetCodec.decodePreset(raw, { locale: 'en' });
    expect(en.ok).toBe(true);
    if (en.ok) expect(en.preset.name).toBe('Imported Preset');

    const zh = PresetCodec.decodePreset(raw, { locale: 'zh-CN' });
    expect(zh.ok).toBe(true);
    if (zh.ok) expect(zh.preset.name).toBe('导入的预设');

    const fallback = PresetCodec.decodePreset(raw);
    expect(fallback.ok).toBe(true);
    if (fallback.ok) expect(fallback.preset.name).toBe('Imported Preset');

    const explicit = PresetCodec.decodePreset(raw, {
      locale: 'zh-CN',
      defaultName: '  My Preset  ',
    });
    expect(explicit.ok).toBe(true);
    if (explicit.ok) expect(explicit.preset.name).toBe('My Preset');
  });
});
