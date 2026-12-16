import { LocalizedError } from '../i18n/core';
import type { I18nMessage } from '../i18n/types';
import {
  STAGES,
  type CompiledStages,
  type LivePropOp,
  type ManualRule,
  type OverriddenRule,
  type Preset,
  type PresetRule,
  type PropAction,
  type PropConfig,
  type PropRuleBase,
  type ResetpropMode,
  type ResolvedRule,
  type Stage,
  type StageResolution,
} from './types';

const STAGE_SET = new Set<string>(STAGES);
const CONTROL_OR_SPACE_RE = /[\s\x00-\x1f\x7f]/;
const ALLOWED_KEY_RE = /^[A-Za-z0-9._\-:/@]+$/;

export const DEFAULT_UNLOCK_TIMEOUT_SEC = 180;
export const MIN_UNLOCK_TIMEOUT_SEC = 10;
export const MAX_UNLOCK_TIMEOUT_SEC = 3600;
export const DEFAULT_COMPACT_AFTER_BOOT = true;

const PROP_ACTION_SET = new Set<string>(['set', 'modify', 'create', 'delete']);

export function isStage(value: unknown): value is Stage {
  return typeof value === 'string' && STAGE_SET.has(value);
}

export function isPropAction(value: unknown): value is PropAction {
  return typeof value === 'string' && PROP_ACTION_SET.has(value);
}

/** Normalize a rule summary: replace newlines with spaces and trim; empty becomes undefined. */
export function normalizeSummary(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/\r\n|\r|\n/g, ' ').trim();
  return normalized.length > 0 ? normalized : undefined;
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Wrap a string in POSIX single quotes with safe inner single-quote escaping. */
export function quotePosix(value: string): string {
  const safe = value.replace(/\0/g, '');
  return `'${safe.replace(/'/g, "'\\''")}'`;
}

/** Validate an Android property key against whitespace, control chars, and invalid symbols. */
export function validatePropKey(key: string): I18nMessage | null {
  if (typeof key !== 'string' || key.length === 0) {
    return { key: 'error.propKey.empty' };
  }
  if (CONTROL_OR_SPACE_RE.test(key)) {
    return { key: 'error.propKey.whitespace' };
  }
  if (!ALLOWED_KEY_RE.test(key)) {
    return { key: 'error.propKey.invalidChars' };
  }
  if (key.startsWith('.') || key.endsWith('.') || key.includes('..')) {
    return { key: 'error.propKey.dots' };
  }
  return null;
}

/** Validate unlockTimeoutSec: 0 (unlimited) or an integer in 10..3600 seconds. */
export function validateUnlockTimeoutSec(value: unknown): I18nMessage | null {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (value === 0 || (value >= MIN_UNLOCK_TIMEOUT_SEC && value <= MAX_UNLOCK_TIMEOUT_SEC))
  ) {
    return null;
  }
  return {
    key: 'error.unlockTimeout.invalid',
    params: { min: MIN_UNLOCK_TIMEOUT_SEC, max: MAX_UNLOCK_TIMEOUT_SEC },
  };
}

function normalizeUnlockTimeoutSec(value: unknown): number {
  return validateUnlockTimeoutSec(value) === null
    ? (value as number)
    : DEFAULT_UNLOCK_TIMEOUT_SEC;
}

/** Create a clean default PropConfig (schema v1). */
export function createDefaultConfig(): PropConfig {
  return {
    version: 1,
    defaults: {
      persist: false,
      unlockTimeoutSec: DEFAULT_UNLOCK_TIMEOUT_SEC,
      compactAfterBoot: DEFAULT_COMPACT_AFTER_BOOT,
    },
    manualRules: [],
    presets: [],
  };
}

function normalizePriority(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function normalizeAction(value: unknown): PropAction {
  return isPropAction(value) ? value : 'set';
}

function normalizeBaseRule(
  raw: unknown,
  fallbackId: string,
  defaultPersist: boolean,
): PropRuleBase | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (!isStage(rec.stage)) return null;
  if (typeof rec.key !== 'string' || validatePropKey(rec.key) !== null) return null;

  const action = normalizeAction(rec.action);
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : fallbackId;
  const persist = typeof rec.persist === 'boolean' ? rec.persist : defaultPersist;
  const priority = normalizePriority(rec.priority);
  const summary = normalizeSummary(rec.summary);
  const value =
    action === 'delete'
      ? undefined
      : typeof rec.value === 'string'
        ? rec.value
        : rec.value == null
          ? ''
          : String(rec.value);

  return {
    id,
    stage: rec.stage,
    key: rec.key,
    action,
    ...(value !== undefined ? { value } : {}),
    persist,
    priority,
    ...(summary !== undefined ? { summary } : {}),
  };
}

/** Fault-tolerant parser for raw config.json text or partial objects. */
export function parseConfig(raw: unknown): PropConfig {
  const fallback = createDefaultConfig();
  if (raw == null || raw === '') {
    return fallback;
  }

  let data: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return fallback;
    }
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return fallback;
  }

  const root = data as Record<string, unknown>;
  const rawDefaults =
    root.defaults && typeof root.defaults === 'object'
      ? (root.defaults as Record<string, unknown>)
      : {};
  const defaultPersist = Boolean(rawDefaults.persist);
  const unlockTimeoutSec = normalizeUnlockTimeoutSec(rawDefaults.unlockTimeoutSec);
  const compactAfterBoot =
    typeof rawDefaults.compactAfterBoot === 'boolean'
      ? rawDefaults.compactAfterBoot
      : DEFAULT_COMPACT_AFTER_BOOT;

  const manualRules: ManualRule[] = [];
  if (Array.isArray(root.manualRules)) {
    root.manualRules.forEach((item, index) => {
      const base = normalizeBaseRule(item, `r_${index + 1}`, defaultPersist);
      if (!base) return;
      const rec = item as Record<string, unknown>;
      manualRules.push({
        ...base,
        enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
      });
    });
  }

  const presets: Preset[] = [];
  if (Array.isArray(root.presets)) {
    root.presets.forEach((item, pIndex) => {
      if (!item || typeof item !== 'object') return;
      const rec = item as Record<string, unknown>;
      const id =
        typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim()
          : `preset_${pIndex + 1}`;
      const name =
        typeof rec.name === 'string' && rec.name.trim()
          ? rec.name.trim()
          : id;
      const description =
        typeof rec.description === 'string' && rec.description.length > 0
          ? rec.description
          : undefined;
      const enabled = typeof rec.enabled === 'boolean' ? rec.enabled : true;
      const rules: PresetRule[] = [];
      if (Array.isArray(rec.rules)) {
        rec.rules.forEach((ruleItem, rIndex) => {
          const base = normalizeBaseRule(ruleItem, `${id}_r_${rIndex + 1}`, defaultPersist);
          if (base) rules.push(base);
        });
      }
      presets.push({
        id,
        name,
        ...(description !== undefined ? { description } : {}),
        enabled,
        rules,
      });
    });
  }

  return {
    version: 1,
    defaults: {
      persist: defaultPersist,
      unlockTimeoutSec,
      compactAfterBoot,
    },
    manualRules,
    presets,
  };
}

/** Map rule semantics to the exact resetprop mode required by SPEC §4.1. */
export function resolveResetpropMode(op: {
  action: PropAction;
  stage?: Stage;
  key: string;
  persist: boolean;
}): { mode: ResetpropMode; effectivePersist: boolean } {
  const isPersistKey = op.key.startsWith('persist.');
  if (op.action === 'delete') {
    if (op.persist && isPersistKey) {
      return { mode: 'dp', effectivePersist: true };
    }
    return { mode: 'd', effectivePersist: false };
  }

  if (!op.persist) {
    return { mode: 'n', effectivePersist: false };
  }

  if (op.stage === 'post-fs-data') {
    // post-fs-data runs before property_service: always force -n to prevent deadlock.
    return isPersistKey
      ? { mode: 'np', effectivePersist: true }
      : { mode: 'n', effectivePersist: false };
  }

  return { mode: 'default', effectivePersist: true };
}

/** Format the exact POSIX resetprop command preview from an operation object. */
export function formatPreviewCommand(op: LivePropOp): string;
/** Format the exact POSIX resetprop command preview from explicit action/mode/key parts. */
export function formatPreviewCommand(
  action: PropAction,
  mode: ResetpropMode,
  key: string,
  value?: string,
  compactAfterDelete?: boolean,
): string;
export function formatPreviewCommand(
  actionOrOp: PropAction | LivePropOp,
  mode?: ResetpropMode,
  key?: string,
  value = '',
  compactAfterDelete = false,
): string {
  let action: PropAction;
  let resolvedMode: ResetpropMode;
  let propKey: string;
  let propValue = value;
  let compact = compactAfterDelete;

  if (typeof actionOrOp === 'object') {
    action = actionOrOp.action;
    propKey = actionOrOp.key;
    propValue = actionOrOp.value ?? '';
    compact = actionOrOp.compactAfterDelete ?? false;
    resolvedMode = resolveResetpropMode(actionOrOp).mode;
  } else {
    action = actionOrOp;
    resolvedMode = mode ?? 'default';
    propKey = key ?? '';
  }

  const qKey = quotePosix(propKey);
  const qVal = quotePosix(propValue);

  if (action === 'delete') {
    const delCmd = resolvedMode === 'dp' ? `resetprop -d -p ${qKey}` : `resetprop -d ${qKey}`;
    return compact ? `${delCmd} && resetprop -c` : delCmd;
  }

  const setCmd =
    resolvedMode === 'n'
      ? `resetprop -n ${qKey} ${qVal}`
      : resolvedMode === 'np'
        ? `resetprop -n -p ${qKey} ${qVal}`
        : `resetprop ${qKey} ${qVal}`;

  if (action === 'modify') {
    return `resetprop ${qKey} >/dev/null 2>&1 && ${setCmd}`;
  }
  if (action === 'create') {
    return `! resetprop ${qKey} >/dev/null 2>&1 && ${setCmd}`;
  }
  return setCmd;
}

function toResolvedRule(
  base: PropRuleBase,
  sourceKind: 'manual' | 'preset',
  sourceId: string,
  sourceName?: string,
): ResolvedRule {
  const value = base.action === 'delete' ? '' : (base.value ?? '');
  const summary = normalizeSummary(base.summary);
  const { mode, effectivePersist } = resolveResetpropMode({
    action: base.action,
    stage: base.stage,
    key: base.key,
    persist: base.persist,
  });
  const commandPreview = formatPreviewCommand(base.action, mode, base.key, value);

  return {
    id: base.id,
    sourceKind,
    sourceId,
    ...(sourceName !== undefined ? { sourceName } : {}),
    stage: base.stage,
    key: base.key,
    action: base.action,
    value,
    requestedPersist: base.persist,
    effectivePersist,
    mode,
    priority: base.priority,
    commandPreview,
    ...(summary !== undefined ? { summary } : {}),
  };
}

function compareConflictCandidates(a: ResolvedRule, b: ResolvedRule): number {
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (a.sourceKind !== b.sourceKind) return a.sourceKind === 'manual' ? -1 : 1;
  const srcCmp = compareAscii(a.sourceId, b.sourceId);
  if (srcCmp !== 0) return srcCmp;
  return compareAscii(a.id, b.id);
}

function compareExecutionOrder(a: ResolvedRule, b: ResolvedRule): number {
  if (a.priority !== b.priority) return b.priority - a.priority;
  return compareAscii(a.key, b.key);
}

/**
 * Merge enabled manualRules and enabled presets per stage, resolve same-(stage, key)
 * conflicts deterministically, and return both winning and overridden rules.
 */
export function resolveStages(config: PropConfig): Record<Stage, StageResolution> {
  const candidatesByStage: Record<Stage, ResolvedRule[]> = {
    'post-fs-data': [],
    service: [],
    'boot-completed': [],
    'post-unlock': [],
  };

  for (const rule of config.manualRules) {
    if (!rule.enabled || !isStage(rule.stage) || validatePropKey(rule.key) !== null) continue;
    candidatesByStage[rule.stage].push(toResolvedRule(rule, 'manual', rule.id));
  }

  for (const preset of config.presets) {
    if (!preset.enabled) continue;
    for (const rule of preset.rules) {
      if (!isStage(rule.stage) || validatePropKey(rule.key) !== null) continue;
      candidatesByStage[rule.stage].push(
        toResolvedRule(rule, 'preset', preset.id, preset.name),
      );
    }
  }

  const result = {} as Record<Stage, StageResolution>;

  for (const stage of STAGES) {
    const byKey = new Map<string, ResolvedRule[]>();
    for (const candidate of candidatesByStage[stage]) {
      const bucket = byKey.get(candidate.key);
      if (bucket) {
        bucket.push(candidate);
      } else {
        byKey.set(candidate.key, [candidate]);
      }
    }

    const active: ResolvedRule[] = [];
    const overridden: OverriddenRule[] = [];

    for (const bucket of byKey.values()) {
      bucket.sort(compareConflictCandidates);
      const [winner, ...losers] = bucket;
      active.push(winner);
      for (const loser of losers) {
        overridden.push({
          ...loser,
          overriddenBy: {
            id: winner.id,
            sourceKind: winner.sourceKind,
            sourceId: winner.sourceId,
            ...(winner.sourceName !== undefined ? { sourceName: winner.sourceName } : {}),
            priority: winner.priority,
          },
        });
      }
    }

    active.sort(compareExecutionOrder);
    overridden.sort((a, b) => {
      const baseCmp = compareExecutionOrder(a, b);
      if (baseCmp !== 0) return baseCmp;
      return compareConflictCandidates(a, b);
    });

    result[stage] = {
      stage,
      active,
      overridden,
    };
  }

  return result;
}

/** Compile a single stage's resolved rules into a pure POSIX shell script per SPEC §4.3. */
export function compileStageScript(stage: Stage, rules: readonly ResolvedRule[]): string {
  const lines: string[] = [
    '#!/system/bin/sh',
    '# Generated by Prop Editor WebUI - DO NOT EDIT MANUALLY',
    `STAGE=${quotePosix(stage)}`,
    `ORIG_FILE="$MODDIR/data/logs/orig_${stage}.tsv"`,
    '. "$MODDIR/util.sh"',
    ': > "$ORIG_FILE"',
    '',
    `log_stage_start ${rules.length}`,
  ];

  for (const rule of rules) {
    const invalid = validatePropKey(rule.key);
    if (invalid) {
      throw new LocalizedError(invalid);
    }
    const sourceTag =
      rule.sourceKind === 'manual' ? 'manual' : `preset:${rule.sourceId}`;
    const ctx = `[P${rule.priority}] ${sourceTag}`;
    const summary = normalizeSummary(rule.summary);
    const qCtx = quotePosix(ctx);
    const qKey = quotePosix(rule.key);
    lines.push('');
    lines.push(summary !== undefined ? `# ${ctx} - ${summary}` : `# ${ctx}`);
    if (rule.action === 'delete') {
      const delMode = rule.mode === 'dp' ? 'dp' : 'd';
      lines.push(`del_prop ${delMode} ${qKey} ${qCtx}`);
    } else if (rule.action === 'modify') {
      lines.push(
        `modify_prop ${rule.mode} ${qKey} ${quotePosix(rule.value)} ${qCtx}`,
      );
    } else if (rule.action === 'create') {
      lines.push(
        `create_prop ${rule.mode} ${qKey} ${quotePosix(rule.value)} ${qCtx}`,
      );
    } else {
      lines.push(
        `set_prop ${rule.mode} ${qKey} ${quotePosix(rule.value)} ${qCtx}`,
      );
    }
  }

  lines.push('');
  lines.push('log_stage_done');

  return `${lines.join('\n')}\n`;
}

/** Compile all 4 boot stage scripts from a PropConfig. */
export function compileStages(config: PropConfig): CompiledStages {
  const resolved = resolveStages(config);
  return {
    'post-fs-data': compileStageScript('post-fs-data', resolved['post-fs-data'].active),
    service: compileStageScript('service', resolved.service.active),
    'boot-completed': compileStageScript('boot-completed', resolved['boot-completed'].active),
    'post-unlock': compileStageScript('post-unlock', resolved['post-unlock'].active),
  };
}

/** Compile pure POSIX shell runtime settings (data/runtime/settings.sh) from PropConfig. */
export function compileRuntimeSettings(config: PropConfig): string {
  const timeout = normalizeUnlockTimeoutSec(config.defaults?.unlockTimeoutSec);
  const compactAfterBoot = config.defaults?.compactAfterBoot === false ? 0 : 1;
  return [
    '#!/system/bin/sh',
    '# Generated by Prop Editor WebUI - DO NOT EDIT MANUALLY',
    `UNLOCK_TIMEOUT_SEC=${timeout}`,
    `COMPACT_AFTER_BOOT=${compactAfterBoot}`,
    '',
  ].join('\n');
}

export const PropEngine = {
  validatePropKey,
  validateUnlockTimeoutSec,
  isPropAction,
  normalizeSummary,
  DEFAULT_COMPACT_AFTER_BOOT,
  createDefaultConfig,
  parseConfig,
  resolveResetpropMode,
  formatPreviewCommand,
  resolveStages,
  compileStageScript,
  compileStages,
  compileRuntimeSettings,
  quotePosix,
};
