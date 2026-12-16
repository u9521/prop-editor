<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  AlertCircle,
  FileText,
  Layers,
  List,
  PencilLine,
  Plus,
  RefreshCw,
  Settings,
  X,
} from 'lucide-vue-next';
import AllPropsView from './components/AllPropsView.vue';
import ModifiedPropsView from './components/ModifiedPropsView.vue';
import PresetsView from './components/PresetsView.vue';
import LogsScriptsView from './components/LogsScriptsView.vue';
import PropEditorModal, { type PropEditorSeed } from './components/modals/PropEditorModal.vue';
import PresetEditorModal from './components/modals/PresetEditorModal.vue';
import PresetShareModal from './components/modals/PresetShareModal.vue';
import PresetImportModal from './components/modals/PresetImportModal.vue';
import SettingsModal from './components/modals/SettingsModal.vue';
import { useToast } from './composables/useToast';
import { useI18n } from './i18n';
import {
  STAGES,
  type LiveApplyResult,
  type LivePropOp,
  type ManualRule,
  type Preset,
  type PropDefaults,
  type PropEntry,
  type ResolvedRule,
  type Stage,
  type WorkspaceState,
} from './core/types';
import { PropWorkspace, type UpsertManualRuleInput, type UpsertPresetInput } from './core/workspace';
import { createDeviceAdapter } from './utils/env';
import { STAGE_META_MAP } from './utils/stages';

type ActiveTab = 'all' | 'modified' | 'presets' | 'logs';

const { adapter, isMock } = createDeviceAdapter();
const workspace = new PropWorkspace(adapter);

const state = ref<WorkspaceState>(workspace.getState());
const activeTab = ref<ActiveTab>('all');
const refreshing = ref(false);
const refreshingDiagnostics = ref(false);

const { toasts, pushToast, dismissToast } = useToast();
const { t, activeLocale, formatError, formatMessage } = useI18n();

// Modal states
const propEditorOpen = ref(false);
const propEditorSeed = ref<PropEditorSeed | null>(null);

const presetEditorOpen = ref(false);
const editingPreset = ref<Preset | null>(null);

const presetShareOpen = ref(false);
const sharingPreset = ref<Preset | null>(null);

const presetImportOpen = ref(false);
const settingsOpen = ref(false);

let unsubscribe: (() => void) | null = null;

onMounted(() => {
  unsubscribe = workspace.subscribe((next) => {
    state.value = next;
  });
  void workspace.load().catch((err) => {
    notify(formatError(err), 'error');
  });
});

onUnmounted(() => {
  unsubscribe?.();
});

function notify(message: string, tone: 'info' | 'success' | 'error' = 'info'): void {
  pushToast(message, tone);
}

/**
 * Render the unified snackbar feedback for a LiveApplyResult.
 * Returns true when the caller should show its own success message (plain applied result).
 */
function notifyLiveResult(result: LiveApplyResult, op: LivePropOp): boolean {
  if (!result.applied) {
    if (result.skippedReason === 'not_exists') {
      notify(t('toast.live.skippedNotExists'), 'info');
    } else if (result.skippedReason === 'already_exists') {
      notify(t('toast.live.skippedAlreadyExists'), 'info');
    } else if (result.skippedReason === 'unchanged') {
      notify(t('toast.live.skippedUnchanged'), 'info');
    } else {
      notify(t('error.apply.failed'), 'error');
    }
    return false;
  }
  if (op.action === 'delete' && op.compactAfterDelete) {
    if (result.compactWarning) {
      notify(t('toast.live.deletedCompactFailed', { error: result.compactWarning }), 'error');
    } else {
      notify(t('toast.live.deletedCompacted'), 'success');
    }
    return false;
  }
  return true;
}

const activeRuleCount = computed(() =>
  STAGES.reduce((sum, stage) => sum + state.value.resolvedStages[stage].active.length, 0),
);

const navItems = computed(() => [
  { id: 'all' as const, label: t('nav.allProps'), icon: List, testId: 'tab-all-props', badge: 0 },
  { id: 'modified' as const, label: t('nav.modified'), icon: PencilLine, testId: 'tab-modified', badge: activeRuleCount.value },
  { id: 'presets' as const, label: t('nav.presets'), icon: Layers, testId: 'tab-presets', badge: 0 },
  { id: 'logs' as const, label: t('nav.logs'), icon: FileText, testId: 'tab-logs', badge: 0 },
]);

const summaryText = computed(() => {
  const parts = [t('nav.summary.props', { count: state.value.props.length })];
  if (activeRuleCount.value > 0) {
    parts.push(t('nav.summary.activeRules', { count: activeRuleCount.value }));
  }
  return parts.join(' · ');
});

async function handleRefreshAll(): Promise<void> {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    await Promise.all([workspace.refreshProps(), workspace.refreshDiagnostics()]);
    notify(t('toast.refreshed'), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  } finally {
    refreshing.value = false;
  }
}

async function handleRefreshDiagnostics(silent = false): Promise<void> {
  refreshingDiagnostics.value = true;
  try {
    await workspace.refreshDiagnostics();
    if (!silent) notify(t('toast.logsRefreshed'), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  } finally {
    refreshingDiagnostics.value = false;
  }
}

watch(activeTab, (tab) => {
  if (tab === 'logs') void handleRefreshDiagnostics(true);
});

async function handleRetryLoad(): Promise<void> {
  try {
    await workspace.load();
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

// Prop Editor handlers
function openCreatePropModal(): void {
  propEditorSeed.value = {
    mode: 'create',
    key: '',
    value: '',
    defaultPersist: state.value.config.defaults.persist,
  };
  propEditorOpen.value = true;
}

function openEditPropModal(entry: PropEntry): void {
  propEditorSeed.value = {
    mode: 'prop',
    key: entry.key,
    value: entry.value,
    liveValue: entry.value,
    liveExists: true,
    defaultPersist: state.value.config.defaults.persist,
  };
  propEditorOpen.value = true;
}

function openEditManualRuleModal(rule: ManualRule): void {
  propEditorSeed.value = {
    mode: 'rule',
    key: rule.key,
    value: rule.value ?? '',
    summary: rule.summary ?? '',
    rule,
    defaultPersist: state.value.config.defaults.persist,
  };
  propEditorOpen.value = true;
}

function handleGetPropContext(key: string): Promise<string | null> {
  return workspace.getPropContext(key);
}

async function handleSubmitLiveProp(op: LivePropOp): Promise<void> {
  try {
    const result = await workspace.applyLiveProp(op);
    propEditorOpen.value = false;
    if (notifyLiveResult(result, op)) {
      notify(
        op.action === 'delete'
          ? t('toast.propDeleted', { key: op.key })
          : t('toast.propModified', { key: op.key }),
        'success',
      );
    }
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleSubmitManualRule(
  input: UpsertManualRuleInput,
  applyLiveNow: boolean,
  compactAfterDelete: boolean,
): Promise<void> {
  try {
    await workspace.upsertManualRule(input);
    const liveOp: LivePropOp = {
      key: input.key,
      action: input.action,
      value: input.value,
      persist: input.persist,
      stage: input.stage,
      compactAfterDelete,
    };
    let showDefaultSuccess = true;
    if (applyLiveNow) {
      const result = await workspace.applyLiveProp(liveOp);
      showDefaultSuccess = notifyLiveResult(result, liveOp);
    }
    propEditorOpen.value = false;
    if (!showDefaultSuccess) return;
    notify(
      applyLiveNow
        ? t('toast.ruleSavedLive')
        : t('toast.ruleSavedForStage', { stage: STAGE_META_MAP[input.stage].label }),
      'success',
    );
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

// Modified View handlers
async function handleToggleManualRule(ruleId: string): Promise<void> {
  try {
    await workspace.toggleManualRule(ruleId);
    notify(t('toast.updated'), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleDeleteManualRule(ruleId: string): Promise<void> {
  try {
    await workspace.deleteManualRule(ruleId);
    notify(t('toast.deleted'), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleRevertRule(stage: Stage, key: string): Promise<void> {
  try {
    await workspace.revertResolvedRule(stage, key);
    notify(t('toast.reverted', { key }), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleApplyRuleLive(rule: ResolvedRule): Promise<void> {
  try {
    const op: LivePropOp = {
      key: rule.key,
      action: rule.action,
      value: rule.value,
      persist: rule.requestedPersist,
      stage: rule.stage,
    };
    const result = await workspace.applyRuleLive(rule);
    if (notifyLiveResult(result, op)) {
      notify(t('toast.ruleApplied', { key: rule.key }), 'success');
    }
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

// Preset handlers
function openCreatePresetModal(): void {
  editingPreset.value = null;
  presetEditorOpen.value = true;
}

function openEditPresetModal(preset: Preset): void {
  editingPreset.value = preset;
  presetEditorOpen.value = true;
}

function openSharePresetModal(preset: Preset): void {
  sharingPreset.value = preset;
  presetShareOpen.value = true;
}

async function handleSubmitPreset(input: UpsertPresetInput): Promise<void> {
  try {
    const saved = await workspace.upsertPreset(input);
    presetEditorOpen.value = false;
    notify(t('toast.presetSaved', { name: saved.name }), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleTogglePreset(presetId: string): Promise<void> {
  try {
    await workspace.togglePreset(presetId);
    notify(t('toast.presetUpdated'), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleDeletePreset(presetId: string): Promise<void> {
  try {
    await workspace.deletePreset(presetId);
    notify(t('toast.presetDeleted'), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleImportPreset(rawText: string, enableAfterImport: boolean): Promise<void> {
  try {
    const imported = await workspace.importPreset(rawText, {
      enable: enableAfterImport,
      locale: activeLocale.value,
    });
    presetImportOpen.value = false;
    notify(t('toast.presetImported', { name: imported.name }), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleImportTemplate(
  templateId: string,
  enableAfterImport: boolean,
): Promise<void> {
  try {
    const imported = await workspace.importBuiltinTemplate(
      templateId,
      activeLocale.value,
      { enable: enableAfterImport },
    );
    presetImportOpen.value = false;
    notify(t('toast.presetImported', { name: imported.name }), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}

async function handleSaveSettings(patch: PropDefaults): Promise<void> {
  try {
    await workspace.updateDefaults(patch);
    settingsOpen.value = false;
    notify(t('toast.settingsSaved'), 'success');
  } catch (err) {
    notify(formatError(err), 'error');
  }
}
</script>

<template>
  <div
    class="h-dvh flex flex-col bg-surface text-on-surface overflow-hidden select-none sm:select-auto"
    style="padding-left: var(--safe-left, 0px); padding-right: var(--safe-right, 0px)"
  >
    <!-- Top App Bar -->
    <header class="m3-top-bar">
      <div class="h-16 pl-4 pr-2 flex items-center gap-2">
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2">
            <h1 class="type-title-l truncate">{{ t('common.appName') }}</h1>
            <span v-if="isMock" data-testid="mock-mode-badge" class="m3-tag m3-tag-tertiary">{{ t('common.demoData') }}</span>
          </div>
          <p class="type-body-s text-on-surface-variant truncate">{{ summaryText }}</p>
        </div>

        <button
          type="button"
          data-testid="refresh-workspace-btn"
          :title="t('nav.refresh')"
          :aria-label="t('nav.refresh')"
          class="m3-icon-btn"
          @click="handleRefreshAll"
        >
          <RefreshCw :class="{ 'animate-spin': refreshing || state.loading }" />
        </button>
        <button
          type="button"
          data-testid="settings-btn"
          :title="t('nav.settings')"
          :aria-label="t('nav.settings')"
          class="m3-icon-btn"
          @click="settingsOpen = true"
        >
          <Settings />
        </button>
      </div>

      <div v-if="state.error" data-testid="workspace-error-banner" class="px-4 pb-3">
        <div class="m3-note m3-note-error items-center">
          <AlertCircle />
          <span class="flex-1 min-w-0 truncate">{{ typeof state.error === 'string' ? state.error : formatMessage(state.error) }}</span>
          <button type="button" class="m3-btn m3-btn-sm m3-btn-danger" @click="handleRetryLoad">{{ t('common.retry') }}</button>
        </div>
      </div>
    </header>

    <div class="flex-1 min-h-0 flex flex-col md:flex-row">
      <!-- Navigation rail (>= md) -->
      <nav :aria-label="t('nav.main')" class="m3-rail hidden md:flex">
        <button
          type="button"
          class="m3-fab m3-fab-lowered mb-4 !px-0 w-14"
          :title="t('nav.addProp')"
          :aria-label="t('nav.addProp')"
          @click="openCreatePropModal"
        >
          <Plus />
        </button>
        <button
          v-for="item in navItems"
          :key="item.id"
          type="button"
          class="m3-nav-item"
          :aria-current="activeTab === item.id ? 'page' : undefined"
          @click="activeTab = item.id"
        >
          <span class="m3-nav-indicator">
            <component :is="item.icon" />
            <span v-if="item.badge > 0" class="m3-badge m3-nav-badge">{{ item.badge }}</span>
          </span>
          <span>{{ item.label }}</span>
        </button>
      </nav>

      <main class="relative flex-1 min-h-0 overflow-hidden">
        <AllPropsView
          v-if="activeTab === 'all'"
          :items="state.props"
          :resolved-stages="state.resolvedStages"
          :loading="state.loading"
          @select-prop="openEditPropModal"
        />

        <ModifiedPropsView
          v-else-if="activeTab === 'modified'"
          :stage-items="state.stageItems"
          :manual-rules="state.config.manualRules"
          :presets="state.config.presets"
          :saving="state.saving"
          @toggle-manual-rule="handleToggleManualRule"
          @edit-manual-rule="openEditManualRuleModal"
          @delete-manual-rule="handleDeleteManualRule"
          @edit-preset="openEditPresetModal"
          @revert-rule="handleRevertRule"
          @apply-live="handleApplyRuleLive"
        />

        <PresetsView
          v-else-if="activeTab === 'presets'"
          :presets="state.config.presets"
          :saving="state.saving"
          @create-preset="openCreatePresetModal"
          @import-preset="presetImportOpen = true"
          @toggle-preset="handleTogglePreset"
          @edit-preset="openEditPresetModal"
          @share-preset="openSharePresetModal"
          @delete-preset="handleDeletePreset"
        />

        <LogsScriptsView
          v-show="activeTab === 'logs'"
          :logs="state.logs"
          :compiled-scripts="state.compiledScripts"
          :refreshing="refreshingDiagnostics"
          :export-to-downloads="(f, c) => workspace.exportToDownloads(f, c)"
          @refresh="handleRefreshDiagnostics(false)"
          @toast="notify"
        />

        <!-- Extended FAB (compact layouts) -->
        <Transition name="m3-snackbar">
          <button
            v-if="activeTab === 'all' || activeTab === 'modified'"
            type="button"
            data-testid="add-prop-btn"
            class="m3-fab absolute right-4 bottom-4 z-10 md:hidden"
            @click="openCreatePropModal"
          >
            <Plus />
            <span>{{ t('nav.addProp') }}</span>
          </button>
        </Transition>
      </main>

      <!-- Navigation bar (compact) -->
      <nav data-testid="main-nav" :aria-label="t('nav.main')" class="m3-navbar md:hidden z-20">
        <button
          v-for="item in navItems"
          :key="item.id"
          type="button"
          :data-testid="item.testId"
          class="m3-nav-item"
          :aria-current="activeTab === item.id ? 'page' : undefined"
          @click="activeTab = item.id"
        >
          <span class="m3-nav-indicator">
            <component :is="item.icon" />
            <span v-if="item.badge > 0" class="m3-badge m3-nav-badge">{{ item.badge }}</span>
          </span>
          <span>{{ item.label }}</span>
        </button>
      </nav>
    </div>

    <!-- Snackbar host -->
    <div
      data-testid="toast-container"
      class="fixed left-1/2 -translate-x-1/2 bottom-24 md:bottom-6 z-60 flex flex-col items-center gap-2 w-full max-w-md px-4 pointer-events-none"
      style="margin-bottom: var(--safe-bottom, 0px)"
    >
      <TransitionGroup name="m3-snackbar">
        <div
          v-for="toast in toasts"
          :key="toast.id"
          data-testid="toast-item"
          role="status"
          class="m3-snackbar pointer-events-auto"
        >
          <AlertCircle v-if="toast.tone === 'error'" class="size-5 shrink-0 text-error-container" />
          <span class="flex-1 min-w-0 break-words py-1.5">{{ toast.message }}</span>
          <button type="button" class="m3-icon-btn m3-icon-btn-sm" :aria-label="t('common.close')" @click="dismissToast(toast.id)">
            <X />
          </button>
        </div>
      </TransitionGroup>
    </div>

    <!-- Modals -->
    <PropEditorModal
      :open="propEditorOpen"
      :seed="propEditorSeed"
      :saving="state.saving"
      :get-prop-context="handleGetPropContext"
      @close="propEditorOpen = false"
      @submit-live="handleSubmitLiveProp"
      @submit-rule="handleSubmitManualRule"
      @toast="notify"
    />

    <PresetEditorModal
      :open="presetEditorOpen"
      :preset="editingPreset"
      :default-persist="state.config.defaults.persist"
      :saving="state.saving"
      @close="presetEditorOpen = false"
      @submit="handleSubmitPreset"
    />

    <PresetShareModal
      :open="presetShareOpen"
      :preset="sharingPreset"
      :export-to-downloads="(f, c) => workspace.exportToDownloads(f, c)"
      @close="presetShareOpen = false"
      @toast="notify"
    />

    <PresetImportModal
      :open="presetImportOpen"
      :saving="state.saving"
      @close="presetImportOpen = false"
      @import="handleImportPreset"
      @import-template="handleImportTemplate"
      @toast="notify"
    />

    <SettingsModal
      :open="settingsOpen"
      :defaults="state.config.defaults"
      :saving="state.saving"
      @close="settingsOpen = false"
      @save="handleSaveSettings"
    />
  </div>
</template>
