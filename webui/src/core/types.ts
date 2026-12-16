import type { I18nMessage, MessageKey } from '../i18n/types';

/** Supported Android boot execution stages in lifecycle order. */
export const STAGES = [
  'post-fs-data',
  'service',
  'boot-completed',
  'post-unlock',
] as const;

export type Stage = (typeof STAGES)[number];

export type PropAction = 'set' | 'modify' | 'create' | 'delete';

/**
 * Concrete resetprop execution mode selected from (action, stage, persist, key).
 * - `n`: `resetprop -n`
 * - `np`: `resetprop -n -p`
 * - `default`: `resetprop`
 * - `d`: `resetprop -d`
 * - `dp`: `resetprop -d -p`
 */
export type ResetpropMode = 'n' | 'np' | 'default' | 'd' | 'dp';

export interface PropRuleBase {
  id: string;
  stage: Stage;
  key: string;
  action: PropAction;
  value?: string;
  persist: boolean;
  priority: number;
  summary?: string;
}

export interface ManualRule extends PropRuleBase {
  enabled: boolean;
}

export type PresetRule = PropRuleBase;

export interface Preset {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  rules: PresetRule[];
}

export interface PropDefaults {
  persist: boolean;
  unlockTimeoutSec: number;
  compactAfterBoot: boolean;
}

export interface PropConfig {
  version: 1;
  defaults: PropDefaults;
  manualRules: ManualRule[];
  presets: Preset[];
}

export type RuleSourceKind = 'manual' | 'preset';

export interface ResolvedRule {
  id: string;
  sourceKind: RuleSourceKind;
  sourceId: string;
  sourceName?: string;
  stage: Stage;
  key: string;
  action: PropAction;
  value: string;
  requestedPersist: boolean;
  effectivePersist: boolean;
  mode: ResetpropMode;
  priority: number;
  commandPreview: string;
  summary?: string;
}

export interface OverriddenRule extends ResolvedRule {
  overriddenBy: {
    id: string;
    sourceKind: RuleSourceKind;
    sourceId: string;
    sourceName?: string;
    priority: number;
  };
}

export interface StageResolution {
  stage: Stage;
  active: ResolvedRule[];
  overridden: OverriddenRule[];
}

export interface StageOrigin {
  key: string;
  exists: boolean;
  value: string;
}

export interface StageLogFile {
  content: string;
  exists: boolean;
  size: number;
  mtime: number;
  /** Structured i18n error, or a raw native error message from the device bridge. */
  error?: I18nMessage | string;
}

export interface StageLogs {
  current: StageLogFile;
  old: StageLogFile;
}

export interface PropEntry {
  key: string;
  value: string;
}

export interface LivePropOp {
  key: string;
  action: PropAction;
  value?: string;
  persist: boolean;
  stage?: Stage;
  compactAfterDelete?: boolean;
}

export type LiveSkipReason = 'not_exists' | 'already_exists' | 'unchanged';

/** Structured result of a live property apply operation; callers render their own feedback. */
export interface LiveApplyResult {
  applied: boolean;
  skippedReason?: LiveSkipReason;
  compactWarning?: string;
}

/** Backwards-compatible alias for LiveApplyResult. */
export type LivePropResult = LiveApplyResult;

export type LiveMatchStatus =
  | 'matched'
  | 'skipped_not_exists'
  | 'skipped_already_exists'
  | 'unmatched';

export type PresetFormat = 'share' | 'json' | 'prop';

export type DecodePresetResult =
  | { ok: true; preset: Preset; format: PresetFormat }
  | { ok: false; error: I18nMessage };

export type CompiledStages = Record<Stage, string>;

export interface WorkspaceStageItem {
  rule: ResolvedRule;
  origin?: StageOrigin;
  liveValue?: string;
  liveExists: boolean;
  liveStatus: LiveMatchStatus;
  isLiveMatched: boolean;
  overriddenRules: OverriddenRule[];
}

export interface BuiltinTemplate {
  id: string;
  nameKey: MessageKey;
  descriptionKey: MessageKey;
  enabled: boolean;
  rules: readonly BuiltinTemplateRule[];
}

export interface BuiltinTemplateRule {
  id: string;
  stage: Stage;
  key: string;
  action: PropAction;
  value?: string;
  persist: boolean;
  priority: number;
  summaryKey: MessageKey;
}

export interface WorkspaceState {
  loading: boolean;
  saving: boolean;
  /** Structured localized error, or raw device/bridge error text. */
  error: I18nMessage | string | null;
  config: PropConfig;
  props: PropEntry[];
  resolvedStages: Record<Stage, StageResolution>;
  compiledScripts: CompiledStages;
  origins: Record<Stage, StageOrigin[]>;
  logs: Record<Stage, StageLogs>;
  stageItems: Record<Stage, WorkspaceStageItem[]>;
}
