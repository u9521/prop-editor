import { LocalizedError, isLocalizedError } from '../i18n/core';
import type { I18nMessage, Locale } from '../i18n/types';
import { PresetCodec } from './codec';
import type { DevicePort } from './device';
import { PropEngine } from './engine';
import { findBuiltinTemplate, materializeTemplatePreset } from './templates';
import {
  STAGES,
  type CompiledStages,
  type LiveApplyResult,
  type LivePropOp,
  type LiveMatchStatus,
  type ManualRule,
  type OverriddenRule,
  type Preset,
  type PresetFormat,
  type PresetRule,
  type PropAction,
  type PropConfig,
  type PropDefaults,
  type PropEntry,
  type ResolvedRule,
  type Stage,
  type StageLogFile,
  type StageLogs,
  type StageOrigin,
  type StageResolution,
  type WorkspaceStageItem,
  type WorkspaceState,
} from './types';

export interface UpsertManualRuleInput {
  id?: string;
  stage: Stage;
  key: string;
  action: PropAction;
  value?: string;
  summary?: string;
  persist: boolean;
  priority?: number;
  enabled?: boolean;
}

export interface UpsertPresetInput {
  id?: string;
  name: string;
  description?: string;
  enabled?: boolean;
  rules: Array<{
    id?: string;
    stage: Stage;
    key: string;
    action: PropAction;
    value?: string;
    summary?: string;
    persist: boolean;
    priority?: number;
  }>;
}

export interface ImportPresetOptions {
  enable?: boolean;
  /** Locale used for the .prop fallback preset name. */
  locale?: Locale;
  /** Explicit fallback preset name for .prop input without a `# name:` header. */
  defaultName?: string;
}

function toWorkspaceError(err: unknown): I18nMessage | string {
  if (isLocalizedError(err)) return err.i18n;
  if (err instanceof Error) return err.message;
  return String(err);
}

function emptyOrigins(): Record<Stage, StageOrigin[]> {
  return {
    'post-fs-data': [],
    service: [],
    'boot-completed': [],
    'post-unlock': [],
  };
}

function emptyLogFile(error?: StageLogFile['error']): StageLogFile {
  return error ? { content: '', exists: false, size: 0, mtime: 0, error } : { content: '', exists: false, size: 0, mtime: 0 };
}

function emptyLogs(error?: StageLogFile['error']): Record<Stage, StageLogs> {
  return {
    'post-fs-data': { current: emptyLogFile(error), old: emptyLogFile(error) },
    service: { current: emptyLogFile(error), old: emptyLogFile(error) },
    'boot-completed': { current: emptyLogFile(error), old: emptyLogFile(error) },
    'post-unlock': { current: emptyLogFile(error), old: emptyLogFile(error) },
  };
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function computeLiveStatus(
  rule: ResolvedRule,
  liveExists: boolean,
  liveValue: string | undefined,
): LiveMatchStatus {
  switch (rule.action) {
    case 'delete':
      return !liveExists ? 'matched' : 'unmatched';
    case 'set':
      return liveExists && liveValue === rule.value ? 'matched' : 'unmatched';
    case 'modify':
      if (!liveExists) return 'skipped_not_exists';
      return liveValue === rule.value ? 'matched' : 'unmatched';
    case 'create':
      if (!liveExists) return 'unmatched';
      return liveValue === rule.value ? 'matched' : 'skipped_already_exists';
  }
}

function buildStageItems(
  resolvedStages: Record<Stage, StageResolution>,
  props: PropEntry[],
  origins: Record<Stage, StageOrigin[]>,
): Record<Stage, WorkspaceStageItem[]> {
  const liveMap = new Map(props.map((p) => [p.key, p.value]));
  const out = {} as Record<Stage, WorkspaceStageItem[]>;

  for (const stage of STAGES) {
    const resolution = resolvedStages[stage];
    const originMap = new Map(origins[stage].map((o) => [o.key, o]));
    const overriddenByKey = new Map<string, OverriddenRule[]>();
    for (const ov of resolution.overridden) {
      const list = overriddenByKey.get(ov.key);
      if (list) list.push(ov);
      else overriddenByKey.set(ov.key, [ov]);
    }

    out[stage] = resolution.active.map((rule) => {
      const liveExists = liveMap.has(rule.key);
      const liveValue = liveMap.get(rule.key);
      const liveStatus = computeLiveStatus(rule, liveExists, liveValue);
      const isLiveMatched = liveStatus === 'matched';

      return {
        rule,
        origin: originMap.get(rule.key),
        ...(liveExists ? { liveValue } : {}),
        liveExists,
        liveStatus,
        isLiveMatched,
        overriddenRules: overriddenByKey.get(rule.key) ?? [],
      };
    });
  }

  return out;
}

/**
 * Stateful domain orchestrator backed by a DevicePort seam.
 * Every config mutation automatically resolves, compiles all 4 stage scripts,
 * and persists both config.json and runtime scripts atomically in serialized order.
 */
export class PropWorkspace {
  private readonly device: DevicePort;
  private listeners = new Set<(state: WorkspaceState) => void>();
  private saveQueue: Promise<unknown> = Promise.resolve();
  private state: WorkspaceState;

  constructor(device: DevicePort) {
    this.device = device;
    const initialConfig = PropEngine.createDefaultConfig();
    const resolvedStages = PropEngine.resolveStages(initialConfig);
    const compiledScripts = PropEngine.compileStages(initialConfig);
    const origins = emptyOrigins();
    this.state = {
      loading: false,
      saving: false,
      error: null,
      config: initialConfig,
      props: [],
      resolvedStages,
      compiledScripts,
      origins,
      logs: emptyLogs(),
      stageItems: buildStageItems(resolvedStages, [], origins),
    };
  }

  getState(): WorkspaceState {
    return this.state;
  }

  subscribe(listener: (state: WorkspaceState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patchState(partial: Partial<WorkspaceState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private rebuildDerived(
    config: PropConfig,
    props: PropEntry[] = this.state.props,
    origins: Record<Stage, StageOrigin[]> = this.state.origins,
  ): {
    resolvedStages: Record<Stage, StageResolution>;
    compiledScripts: CompiledStages;
    stageItems: Record<Stage, WorkspaceStageItem[]>;
  } {
    const resolvedStages = PropEngine.resolveStages(config);
    const compiledScripts = PropEngine.compileStages(config);
    const stageItems = buildStageItems(resolvedStages, props, origins);
    return { resolvedStages, compiledScripts, stageItems };
  }

  /** Load config, live props, sampled stage origins, and two-generation logs. */
  async load(): Promise<WorkspaceState> {
    this.patchState({ loading: true, error: null });
    try {
      const [rawConfig, props, origins, logs] = await Promise.all([
        this.device.readConfig(),
        this.device.listProps(),
        this.device.readStageOrigins(),
        this.device.readStageLogs().catch((err) => {
          return emptyLogs(toWorkspaceError(err));
        }),
      ]);
      const config = PropEngine.parseConfig(rawConfig);
      const derived = this.rebuildDerived(config, props, origins);
      this.patchState({
        loading: false,
        config,
        props,
        origins,
        logs,
        ...derived,
      });
      return this.state;
    } catch (err) {
      this.patchState({ loading: false, error: toWorkspaceError(err) });
      throw err;
    }
  }

  async refreshProps(): Promise<PropEntry[]> {
    const props = await this.device.listProps();
    const stageItems = buildStageItems(
      this.state.resolvedStages,
      props,
      this.state.origins,
    );
    this.patchState({ props, stageItems });
    return props;
  }

  async refreshDiagnostics(): Promise<void> {
    const [origins, logs] = await Promise.all([
      this.device.readStageOrigins(),
      this.device.readStageLogs(),
    ]);
    const stageItems = buildStageItems(
      this.state.resolvedStages,
      this.state.props,
      origins,
    );
    this.patchState({ origins, logs, stageItems });
  }

  /** Serialize config mutations so rapid consecutive edits never interleave stale writes. */
  private commitConfig(transform: (current: PropConfig) => PropConfig): Promise<PropConfig> {
    const run = this.saveQueue.then(async () => {
      this.patchState({ saving: true, error: null });
      try {
        const nextConfig = transform(this.state.config);
        const derived = this.rebuildDerived(nextConfig);
        const serializedConfig = JSON.stringify(nextConfig, null, 2);
        const runtimeSettings = PropEngine.compileRuntimeSettings(nextConfig);
        await this.device.writeConfig(serializedConfig);
        await this.device.writeStageScripts(derived.compiledScripts);
        await this.device.writeRuntimeSettings(runtimeSettings);
        this.patchState({
          saving: false,
          config: nextConfig,
          ...derived,
        });
        return nextConfig;
      } catch (err) {
        this.patchState({ saving: false, error: toWorkspaceError(err) });
        throw err;
      }
    });
    this.saveQueue = run.catch(() => undefined);
    return run;
  }

  async updateDefaults(patch: Partial<PropDefaults>): Promise<PropConfig> {
    if (patch.unlockTimeoutSec !== undefined) {
      const check = PropEngine.validateUnlockTimeoutSec(patch.unlockTimeoutSec);
      if (check) {
        throw new LocalizedError(check);
      }
    }
    return this.commitConfig((current) => ({
      ...current,
      defaults: {
        ...current.defaults,
        ...(patch.persist !== undefined ? { persist: Boolean(patch.persist) } : {}),
        ...(patch.unlockTimeoutSec !== undefined
          ? { unlockTimeoutSec: patch.unlockTimeoutSec }
          : {}),
        ...(patch.compactAfterBoot !== undefined
          ? { compactAfterBoot: Boolean(patch.compactAfterBoot) }
          : {}),
      },
    }));
  }

  async upsertManualRule(input: UpsertManualRuleInput): Promise<ManualRule> {
    const keyCheck = PropEngine.validatePropKey(input.key);
    if (keyCheck) {
      throw new LocalizedError(keyCheck);
    }
    if (!PropEngine.isPropAction(input.action)) {
      throw new LocalizedError({
        key: 'error.rule.unsupportedAction',
        params: { action: String(input.action) },
      });
    }
    const ruleId = input.id?.trim() || generateId('r');
    const summary = PropEngine.normalizeSummary(input.summary);
    const normalized: ManualRule = {
      id: ruleId,
      stage: input.stage,
      key: input.key,
      action: input.action,
      ...(input.action !== 'delete' ? { value: input.value ?? '' } : {}),
      ...(summary !== undefined ? { summary } : {}),
      persist: input.persist,
      priority: Number.isFinite(input.priority) ? Math.trunc(Number(input.priority)) : 0,
      enabled: input.enabled ?? true,
    };

    await this.commitConfig((current) => {
      const idx = current.manualRules.findIndex((r) => r.id === ruleId);
      const manualRules = [...current.manualRules];
      if (idx >= 0) manualRules[idx] = normalized;
      else manualRules.push(normalized);
      return { ...current, manualRules };
    });

    return normalized;
  }

  async deleteManualRule(ruleId: string): Promise<void> {
    await this.commitConfig((current) => ({
      ...current,
      manualRules: current.manualRules.filter((r) => r.id !== ruleId),
    }));
  }

  async toggleManualRule(ruleId: string, enabled?: boolean): Promise<void> {
    await this.commitConfig((current) => ({
      ...current,
      manualRules: current.manualRules.map((r) =>
        r.id === ruleId ? { ...r, enabled: enabled ?? !r.enabled } : r,
      ),
    }));
  }

  /**
   * Revert a resolved rule in a stage: removes the winning rule from config,
   * recompiles & saves scripts, and restores the sampled original live value if available.
   */
  async revertResolvedRule(
    stage: Stage,
    key: string,
    options: { restoreLive?: boolean } = {},
  ): Promise<void> {
    const resolution = this.state.resolvedStages[stage];
    const target = resolution.active.find((r) => r.key === key);
    if (!target) {
      throw new LocalizedError({
        key: 'error.rule.notFound',
        params: { stage, key },
      });
    }

    await this.commitConfig((current) => {
      if (target.sourceKind === 'manual') {
        return {
          ...current,
          manualRules: current.manualRules.filter((r) => r.id !== target.id),
        };
      }
      return {
        ...current,
        presets: current.presets.map((p) =>
          p.id === target.sourceId
            ? { ...p, rules: p.rules.filter((r) => r.id !== target.id) }
            : p,
        ),
      };
    });

    const shouldRestore = options.restoreLive ?? true;
    if (shouldRestore) {
      const origin = this.state.origins[stage].find((o) => o.key === key);
      if (origin) {
        if (origin.exists) {
          await this.device.applyLiveProp({
            key,
            action: 'set',
            value: origin.value,
            persist: target.requestedPersist,
          });
        } else {
          await this.device.applyLiveProp({
            key,
            action: 'delete',
            persist: target.requestedPersist,
          });
        }
        await this.refreshProps();
      }
    }
  }

  async getPropContext(key: string): Promise<string | null> {
    return this.device.getPropContext(key);
  }

  /** Apply a live property operation and return structured result; UI renders feedback. */
  async applyLiveProp(op: LivePropOp): Promise<LiveApplyResult> {
    const keyCheck = PropEngine.validatePropKey(op.key);
    if (keyCheck) {
      throw new LocalizedError(keyCheck);
    }
    const result = await this.device.applyLiveProp(op);
    if (result.applied) {
      await this.refreshProps();
    }
    return result;
  }

  async applyRuleLive(rule: ResolvedRule): Promise<LiveApplyResult> {
    return this.applyLiveProp({
      key: rule.key,
      action: rule.action,
      value: rule.value,
      persist: rule.requestedPersist,
      stage: rule.stage,
    });
  }

  async upsertPreset(input: UpsertPresetInput): Promise<Preset> {
    const name = input.name.trim();
    if (!name) {
      throw new LocalizedError({ key: 'error.preset.nameRequired' });
    }
    const presetId = input.id?.trim() || generateId('preset');
    const rules: PresetRule[] = input.rules.map((r, idx) => {
      const keyCheck = PropEngine.validatePropKey(r.key);
      if (keyCheck) {
        throw new LocalizedError({
          key: 'error.preset.ruleInvalidKey',
          params: { index: idx + 1, key: r.key },
        });
      }
      if (!PropEngine.isPropAction(r.action)) {
        throw new LocalizedError({
          key: 'error.preset.ruleInvalidAction',
          params: { index: idx + 1, action: String(r.action) },
        });
      }
      const summary = PropEngine.normalizeSummary(r.summary);
      return {
        id: r.id?.trim() || generateId('pr'),
        stage: r.stage,
        key: r.key,
        action: r.action,
        ...(r.action !== 'delete' ? { value: r.value ?? '' } : {}),
        ...(summary !== undefined ? { summary } : {}),
        persist: r.persist,
        priority: Number.isFinite(r.priority) ? Math.trunc(Number(r.priority)) : 0,
      };
    });

    const preset: Preset = {
      id: presetId,
      name,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      enabled: input.enabled ?? true,
      rules,
    };

    await this.commitConfig((current) => {
      const idx = current.presets.findIndex((p) => p.id === presetId);
      const presets = [...current.presets];
      if (idx >= 0) presets[idx] = preset;
      else presets.push(preset);
      return { ...current, presets };
    });

    return preset;
  }

  async deletePreset(presetId: string): Promise<void> {
    await this.commitConfig((current) => ({
      ...current,
      presets: current.presets.filter((p) => p.id !== presetId),
    }));
  }

  async togglePreset(presetId: string, enabled?: boolean): Promise<void> {
    await this.commitConfig((current) => ({
      ...current,
      presets: current.presets.map((p) =>
        p.id === presetId ? { ...p, enabled: enabled ?? !p.enabled } : p,
      ),
    }));
  }

  exportPreset(presetId: string, format: PresetFormat): string {
    const preset = this.state.config.presets.find((p) => p.id === presetId);
    if (!preset) {
      throw new LocalizedError({
        key: 'error.preset.notFound',
        params: { id: presetId },
      });
    }
    return PresetCodec.encodePreset(preset, format);
  }

  async importPreset(rawInput: string, options: ImportPresetOptions = {}): Promise<Preset> {
    const decoded = PresetCodec.decodePreset(rawInput, {
      ...(options.locale ? { locale: options.locale } : {}),
      ...(options.defaultName ? { defaultName: options.defaultName } : {}),
    });
    if (!decoded.ok) {
      throw new LocalizedError(decoded.error);
    }

    const existingIds = new Set(this.state.config.presets.map((p) => p.id));
    let finalId = decoded.preset.id;
    if (existingIds.has(finalId)) {
      finalId = generateId(finalId);
    }

    const imported: Preset = {
      ...decoded.preset,
      id: finalId,
      enabled: options.enable ?? decoded.preset.enabled,
    };

    await this.commitConfig((current) => ({
      ...current,
      presets: [...current.presets, imported],
    }));

    return imported;
  }

  async importBuiltinTemplate(
    templateId: string,
    locale: Locale = 'en',
    options: { enable?: boolean } = {},
  ): Promise<Preset> {
    const template = findBuiltinTemplate(templateId);
    if (!template) {
      throw new LocalizedError({
        key: 'error.template.notFound',
        params: { id: templateId },
      });
    }
    const cloned = materializeTemplatePreset(template, locale);
    const existingIds = new Set(this.state.config.presets.map((p) => p.id));
    let finalId = cloned.id;
    if (existingIds.has(finalId)) {
      finalId = generateId(finalId);
    }
    const imported: Preset = {
      ...cloned,
      id: finalId,
      enabled: options.enable ?? cloned.enabled,
    };

    await this.commitConfig((current) => ({
      ...current,
      presets: [...current.presets, imported],
    }));

    return imported;
  }

  async exportToDownloads(filename: string, content: string): Promise<string> {
    return this.device.exportToDownloads(filename, content);
  }
}
