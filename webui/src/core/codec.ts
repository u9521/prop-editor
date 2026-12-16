import { translate } from '../i18n/core';
import type { I18nMessage, Locale } from '../i18n/types';
import { decodeBase64Utf8, encodeUtf8Base64Url } from './encoding';
import { isPropAction, isStage, normalizeSummary, validatePropKey } from './engine';
import type {
  DecodePresetResult,
  Preset,
  PresetFormat,
  PresetRule,
  PropAction,
  Stage,
} from './types';

const SHARE_PREFIX = 'propeditor://v1/';

export interface DecodePresetOptions {
  /** Localized fallback name for .prop input that has no `# name:` header. */
  defaultName?: string;
  /** Locale used to translate the fallback default name when defaultName is absent. */
  locale?: Locale;
}

type DecodeError = { ok: false; error: I18nMessage };

function decodeError(key: I18nMessage['key'], params?: I18nMessage['params']): DecodeError {
  return params ? { ok: false, error: { key, params } } : { ok: false, error: { key } };
}

function resolveDefaultPresetName(options: DecodePresetOptions): string {
  if (typeof options.defaultName === 'string' && options.defaultName.trim()) {
    return options.defaultName.trim();
  }
  return translate(options.locale ?? 'en', 'presetImport.defaultName');
}

function escapePropText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function unescapePropText(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === 'n') {
        out += '\n';
        i++;
        continue;
      }
      if (next === 'r') {
        out += '\r';
        i++;
        continue;
      }
      if (next === '\\') {
        out += '\\';
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function normalizePresetObject(raw: unknown): { ok: true; preset: Preset } | DecodeError {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return decodeError('presetImport.error.invalidFormat');
  }
  const rec = raw as Record<string, unknown>;
  const candidate =
    rec.preset && typeof rec.preset === 'object' && !Array.isArray(rec.preset)
      ? (rec.preset as Record<string, unknown>)
      : rec;

  const name =
    typeof candidate.name === 'string' && candidate.name.trim()
      ? candidate.name.trim()
      : '';
  if (!name) {
    return decodeError('presetImport.error.missingName');
  }

  const id =
    typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id.trim()
      : `preset_${Date.now().toString(36)}`;
  const description =
    typeof candidate.description === 'string' && candidate.description.length > 0
      ? candidate.description
      : undefined;
  const enabled = typeof candidate.enabled === 'boolean' ? candidate.enabled : true;

  if (!Array.isArray(candidate.rules)) {
    return decodeError('presetImport.error.missingRules');
  }

  const rules: PresetRule[] = [];
  for (let i = 0; i < candidate.rules.length; i++) {
    const r = candidate.rules[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)) {
      return decodeError('presetImport.error.ruleInvalid', { index: i + 1 });
    }
    const rRec = r as Record<string, unknown>;
    if (!isStage(rRec.stage)) {
      return decodeError('presetImport.error.invalidStage', {
        index: i + 1,
        stage: String(rRec.stage),
      });
    }
    const key = typeof rRec.key === 'string' ? rRec.key : '';
    if (validatePropKey(key) !== null) {
      return decodeError('presetImport.error.invalidKey', { index: i + 1, key });
    }
    let action: PropAction = 'set';
    if (rRec.action !== undefined) {
      if (!isPropAction(rRec.action)) {
        return decodeError('presetImport.error.invalidAction', {
          index: i + 1,
          action: String(rRec.action),
        });
      }
      action = rRec.action;
    }
    const ruleId =
      typeof rRec.id === 'string' && rRec.id.trim()
        ? rRec.id.trim()
        : `${id}_r_${i + 1}`;
    const persist = typeof rRec.persist === 'boolean' ? rRec.persist : false;
    const prioNum = Number(rRec.priority ?? 0);
    const priority = Number.isFinite(prioNum) ? Math.trunc(prioNum) : 0;
    const summary = normalizeSummary(rRec.summary);
    const value =
      action === 'delete'
        ? undefined
        : typeof rRec.value === 'string'
          ? rRec.value
          : rRec.value == null
            ? ''
            : String(rRec.value);

    rules.push({
      id: ruleId,
      stage: rRec.stage,
      key,
      action,
      ...(value !== undefined ? { value } : {}),
      persist,
      priority,
      ...(summary !== undefined ? { summary } : {}),
    });
  }

  return {
    ok: true,
    preset: {
      id,
      name,
      ...(description !== undefined ? { description } : {}),
      enabled,
      rules,
    },
  };
}

/** Encode a Preset into `share` (`propeditor://v1/...`), `json`, or `.prop` text. */
export function encodePreset(preset: Preset, format: PresetFormat): string {
  const normalized: Preset = {
    id: preset.id,
    name: preset.name,
    ...(preset.description ? { description: preset.description } : {}),
    enabled: preset.enabled,
    rules: preset.rules.map((r) => {
      const summary = normalizeSummary(r.summary);
      return {
        id: r.id,
        stage: r.stage,
        key: r.key,
        action: r.action,
        ...(r.action !== 'delete' ? { value: r.value ?? '' } : {}),
        persist: r.persist,
        priority: r.priority,
        ...(summary !== undefined ? { summary } : {}),
      };
    }),
  };

  if (format === 'json') {
    return JSON.stringify(normalized, null, 2);
  }

  if (format === 'share') {
    const payload = encodeUtf8Base64Url(JSON.stringify(normalized));
    return `${SHARE_PREFIX}${payload}`;
  }

  const lines: string[] = [
    '# Prop Editor Preset',
    `# id: ${escapePropText(normalized.id)}`,
    `# name: ${escapePropText(normalized.name)}`,
  ];
  if (normalized.description !== undefined) {
    lines.push(`# description: ${escapePropText(normalized.description)}`);
  }
  lines.push(`# enabled: ${normalized.enabled ? 'true' : 'false'}`);

  let lastStage: Stage | null = null;
  for (const rule of normalized.rules) {
    if (rule.stage !== lastStage) {
      lines.push(`# stage=${rule.stage}`);
      lastStage = rule.stage;
    }
    const meta = [
      `id=${escapePropText(rule.id)}`,
      `priority=${rule.priority}`,
      `persist=${rule.persist ? 'true' : 'false'}`,
    ];
    if (rule.action !== 'set') {
      meta.push(`action=${rule.action}`);
    }
    lines.push(`# rule ${meta.join(' ')}`);
    if (rule.summary !== undefined) {
      lines.push(`# summary: ${escapePropText(rule.summary)}`);
    }
    if (rule.action === 'delete') {
      lines.push(`# @delete ${rule.key}`);
    } else {
      lines.push(`${rule.key}=${escapePropText(rule.value ?? '')}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function parsePropPreset(input: string, options: DecodePresetOptions = {}): DecodePresetResult {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  let id = '';
  let name = '';
  let description: string | undefined;
  let enabled = true;
  let currentStage: Stage = 'service';
  let pendingMeta: {
    id?: string;
    priority?: number;
    persist?: boolean;
    action?: PropAction;
    summary?: string;
  } = {};
  const rules: PresetRule[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#')) {
      const comment = trimmed.slice(1).trim();
      if (comment.startsWith('id:')) {
        id = unescapePropText(comment.slice(3).trim());
        continue;
      }
      if (comment.startsWith('name:')) {
        name = unescapePropText(comment.slice(5).trim());
        continue;
      }
      if (comment.startsWith('description:')) {
        description = unescapePropText(comment.slice(12).trim());
        continue;
      }
      if (comment.startsWith('enabled:')) {
        enabled = comment.slice(8).trim().toLowerCase() !== 'false';
        continue;
      }
      if (comment.startsWith('summary:')) {
        pendingMeta.summary = normalizeSummary(
          unescapePropText(comment.slice(8).trim()),
        );
        continue;
      }
      const stageMatch = comment.match(/^stage\s*[:=]\s*(\S+)$/i);
      if (stageMatch) {
        if (!isStage(stageMatch[1])) {
          return decodeError('presetImport.error.propInvalidStage', {
            line: i + 1,
            stage: stageMatch[1],
          });
        }
        currentStage = stageMatch[1];
        continue;
      }
      if (comment.startsWith('rule ')) {
        const tokens = comment.slice(5).trim().split(/\s+/);
        for (const tok of tokens) {
          const eq = tok.indexOf('=');
          if (eq <= 0) continue;
          const k = tok.slice(0, eq);
          const v = tok.slice(eq + 1);
          if (k === 'id') pendingMeta.id = unescapePropText(v);
          else if (k === 'priority') {
            const n = Number(v);
            if (Number.isFinite(n)) pendingMeta.priority = Math.trunc(n);
          } else if (k === 'persist') pendingMeta.persist = v === 'true';
          else if (k === 'action' && isPropAction(v)) pendingMeta.action = v;
        }
        continue;
      }
      const prioMatch = comment.match(/^priority\s*[:=]\s*(-?\d+)$/i);
      if (prioMatch) {
        pendingMeta.priority = Math.trunc(Number(prioMatch[1]));
        continue;
      }
      const persistMatch = comment.match(/^persist\s*[:=]\s*(true|false)$/i);
      if (persistMatch) {
        pendingMeta.persist = persistMatch[1].toLowerCase() === 'true';
        continue;
      }
      if (comment.startsWith('@delete ')) {
        const key = comment.slice(8).trim();
        if (validatePropKey(key) !== null) {
          return decodeError('presetImport.error.propInvalidDeleteKey', {
            line: i + 1,
            key,
          });
        }
        const ruleIndex = rules.length + 1;
        rules.push({
          id: pendingMeta.id || `prop_r_${ruleIndex}`,
          stage: currentStage,
          key,
          action: 'delete',
          persist: pendingMeta.persist ?? false,
          priority: pendingMeta.priority ?? 0,
          ...(pendingMeta.summary !== undefined ? { summary: pendingMeta.summary } : {}),
        });
        pendingMeta = {};
      }
      continue;
    }

    const eqIdx = rawLine.indexOf('=');
    if (eqIdx <= 0) {
      return decodeError('presetImport.error.propInvalidLine', { line: i + 1 });
    }

    const key = rawLine.slice(0, eqIdx).trim();
    const rawVal = rawLine.slice(eqIdx + 1);
    if (validatePropKey(key) !== null) {
      return decodeError('presetImport.error.propInvalidKey', {
        line: i + 1,
        key,
      });
    }

    const ruleIndex = rules.length + 1;
    const action = pendingMeta.action ?? 'set';
    rules.push({
      id: pendingMeta.id || `prop_r_${ruleIndex}`,
      stage: currentStage,
      key,
      action,
      ...(action !== 'delete' ? { value: unescapePropText(rawVal) } : {}),
      persist: pendingMeta.persist ?? false,
      priority: pendingMeta.priority ?? 0,
      ...(pendingMeta.summary !== undefined ? { summary: pendingMeta.summary } : {}),
    });
    pendingMeta = {};
  }

  if (rules.length === 0) {
    return decodeError('presetImport.error.propNoRules');
  }

  const resolvedId = id || `preset_${Date.now().toString(36)}`;
  return {
    ok: true,
    format: 'prop',
    preset: {
      id: resolvedId,
      name: name || resolveDefaultPresetName(options),
      ...(description !== undefined ? { description } : {}),
      enabled,
      rules,
    },
  };
}

/** Sniff `share`, `json`, or `.prop` input and decode into a validated Preset. */
export function decodePreset(input: string, options: DecodePresetOptions = {}): DecodePresetResult {
  if (typeof input !== 'string' || !input.trim()) {
    return decodeError('presetImport.error.empty');
  }

  const trimmed = input.trim();

  if (trimmed.startsWith('propeditor://')) {
    if (!trimmed.startsWith(SHARE_PREFIX)) {
      return decodeError('presetImport.error.unsupportedShareVersion');
    }
    const payload = trimmed.slice(SHARE_PREFIX.length).trim();
    if (!payload) {
      return decodeError('presetImport.error.missingSharePayload');
    }
    let parsed: unknown;
    try {
      const jsonStr = decodeBase64Utf8(payload, true);
      parsed = JSON.parse(jsonStr);
    } catch {
      return decodeError('presetImport.error.shareDecodeFailed');
    }
    const normalized = normalizePresetObject(parsed);
    if (!normalized.ok) return normalized;
    return { ok: true, format: 'share', preset: normalized.preset };
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return decodeError('presetImport.error.jsonParse');
    }
    const normalized = normalizePresetObject(parsed);
    if (!normalized.ok) return normalized;
    return { ok: true, format: 'json', preset: normalized.preset };
  }

  return parsePropPreset(trimmed, options);
}

export const PresetCodec = {
  encodePreset,
  decodePreset,
};
