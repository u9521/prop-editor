<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlertCircle, Check, Code2, Copy, Download, FileText, RefreshCw } from 'lucide-vue-next';
import {
  STAGES,
  type CompiledStages,
  type Stage,
  type StageLogFile,
  type StageLogs,
} from '../core/types';
import { useI18n } from '../i18n';
import { STAGE_META_MAP } from '../utils/stages';
import { copyToClipboard } from '../utils/clipboard';

const props = defineProps<{
  logs: Record<Stage, StageLogs>;
  compiledScripts: CompiledStages;
  refreshing?: boolean;
  exportToDownloads?: (filename: string, content: string) => Promise<string>;
}>();

const emit = defineEmits<{
  refresh: [];
  toast: [message: string, tone?: 'info' | 'success' | 'error'];
}>();

const { t, formatError, formatMessage } = useI18n();

const selectedStage = ref<Stage>('post-fs-data');
const viewMode = ref<'logs' | 'script'>('logs');
const logGeneration = ref<'current' | 'old'>('current');
const copied = ref(false);
const exporting = ref(false);

const selectedLogFile = computed<StageLogFile>(() => {
  const stageLog = props.logs[selectedStage.value];
  return logGeneration.value === 'current' ? stageLog.current : stageLog.old;
});

const displayedText = computed(() => {
  if (viewMode.value === 'script') {
    return props.compiledScripts[selectedStage.value] || '';
  }
  return selectedLogFile.value.content;
});

const contentError = computed<string>(() => {
  if (viewMode.value !== 'logs') return '';
  const err = selectedLogFile.value.error;
  if (!err) return '';
  return typeof err === 'string' ? err : formatMessage(err);
});

const exportFilename = computed(() => {
  if (viewMode.value === 'script') return `${selectedStage.value}.sh`;
  return logGeneration.value === 'current'
    ? `${selectedStage.value}.log`
    : `${selectedStage.value}.log.old`;
});

const logFileMeta = computed(() => {
  if (viewMode.value !== 'logs' || !selectedLogFile.value.exists) return '';
  const parts = [formatFileSize(selectedLogFile.value.size)];
  if (selectedLogFile.value.mtime > 0) parts.push(formatMtime(selectedLogFile.value.mtime));
  return parts.join(' · ');
});

function trimTrailingZero(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${trimTrailingZero(kb)} KB`;
  return `${trimTrailingZero(kb / 1024)} MB`;
}

function formatMtime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function handleCopy(): Promise<void> {
  if (!displayedText.value) {
    emit('toast', t('toast.nothingToCopy'), 'info');
    return;
  }
  const ok = await copyToClipboard(displayedText.value);
  if (ok) {
    copied.value = true;
    emit(
      'toast',
      viewMode.value === 'logs' ? t('toast.logCopied') : t('toast.scriptCopied'),
      'success',
    );
    setTimeout(() => {
      copied.value = false;
    }, 1500);
  } else {
    emit('toast', t('toast.copyFailed'), 'error');
  }
}

async function handleExport(): Promise<void> {
  if (exporting.value) return;
  if (!displayedText.value) {
    emit('toast', t('toast.nothingToExport'), 'info');
    return;
  }
  if (!props.exportToDownloads) {
    emit('toast', t('toast.exportUnsupported'), 'error');
    return;
  }
  exporting.value = true;
  try {
    await props.exportToDownloads(exportFilename.value, displayedText.value);
    emit('toast', t('toast.savedToDownloads'), 'success');
  } catch (err) {
    emit('toast', formatError(err), 'error');
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0 px-4 pt-3 pb-4 gap-3" data-testid="view-logs-scripts">
    <!-- Stage Switcher -->
    <div class="shrink-0 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
      <button
        v-for="stage in STAGES"
        :key="stage"
        type="button"
        :data-testid="`log-stage-${stage}`"
        class="m3-chip"
        :class="{ 'is-selected': selectedStage === stage }"
        :aria-pressed="selectedStage === stage"
        @click="selectedStage = stage"
      >
        <Check v-if="selectedStage === stage" />
        <span>{{ STAGE_META_MAP[stage].label }}</span>
      </button>
    </div>

    <!-- Mode & Actions Bar -->
    <div class="shrink-0 flex flex-wrap items-center justify-between gap-2">
      <div class="m3-connected" role="group" :aria-label="t('logs.viewModeAria')">
        <button
          type="button"
          data-testid="mode-logs"
          class="m3-connected-item"
          :aria-pressed="viewMode === 'logs'"
          @click="viewMode = 'logs'"
        >
          <FileText />
          <span>{{ t('logs.modeLogs') }}</span>
        </button>
        <button
          type="button"
          data-testid="mode-script"
          class="m3-connected-item"
          :aria-pressed="viewMode === 'script'"
          @click="viewMode = 'script'"
        >
          <Code2 />
          <span>{{ t('logs.modeScript') }}</span>
        </button>
      </div>

      <div class="flex items-center gap-2 ml-auto">
        <button
          type="button"
          data-testid="logs-refresh-btn"
          class="m3-icon-btn m3-icon-btn-tonal"
          :aria-label="t('common.refresh')"
          :title="t('common.refresh')"
          :disabled="props.refreshing"
          @click="emit('refresh')"
        >
          <RefreshCw :class="{ 'animate-spin': props.refreshing }" />
        </button>

        <button
          type="button"
          data-testid="logs-copy-btn"
          class="m3-icon-btn m3-icon-btn-tonal"
          :aria-label="copied ? t('common.copied') : t('common.copy')"
          :title="copied ? t('common.copied') : t('common.copy')"
          @click="handleCopy"
        >
          <Check v-if="copied" />
          <Copy v-else />
        </button>

        <button
          type="button"
          data-testid="logs-export-btn"
          class="m3-icon-btn m3-icon-btn-tonal"
          :aria-label="t('common.export')"
          :title="t('common.export')"
          :disabled="exporting"
          @click="handleExport"
        >
          <Download />
        </button>
      </div>
    </div>

    <!-- Boot Generation Switcher -->
    <div v-if="viewMode === 'logs'" class="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1">
      <div class="m3-connected max-w-xs" role="group" :aria-label="t('logs.bootGroupAria')">
        <button
          type="button"
          data-testid="log-gen-current"
          class="m3-connected-item"
          :aria-pressed="logGeneration === 'current'"
          @click="logGeneration = 'current'"
        >
          {{ t('logs.currentBoot') }}
        </button>
        <button
          type="button"
          data-testid="log-gen-old"
          class="m3-connected-item"
          :aria-pressed="logGeneration === 'old'"
          @click="logGeneration = 'old'"
        >
          {{ t('logs.previousBoot') }}
        </button>
      </div>
      <span
        v-if="logFileMeta"
        data-testid="log-file-meta"
        class="type-label-s text-on-surface-variant tabular-nums"
      >{{ logFileMeta }}</span>
    </div>

    <!-- Content Viewer -->
    <pre
      v-if="!contentError && displayedText"
      :data-testid="viewMode === 'logs' ? 'log-content' : 'script-content'"
      class="m3-code flex-1 min-h-0 overflow-auto p-4 m-0"
    >{{ displayedText }}</pre>

    <div
      v-else-if="contentError"
      data-testid="log-content"
      class="m3-card m3-empty flex-1 min-h-0"
    >
      <div class="m3-empty-icon">
        <AlertCircle />
      </div>
      <h3 class="m3-empty-title">{{ t('logs.readFailedTitle') }}</h3>
      <p class="m3-empty-text break-words">{{ contentError }}</p>
    </div>

    <div
      v-else-if="viewMode === 'logs' && !selectedLogFile.exists"
      data-testid="log-content"
      class="m3-card m3-empty flex-1 min-h-0"
    >
      <div class="m3-empty-icon">
        <FileText />
      </div>
      <h3 class="m3-empty-title">{{ t('logs.missingTitle') }}</h3>
      <p class="m3-empty-text">
        {{ t('logs.missingText', { stage: STAGE_META_MAP[selectedStage].label }) }}
      </p>
    </div>

    <div
      v-else-if="viewMode === 'logs'"
      data-testid="log-content"
      class="m3-card m3-empty flex-1 min-h-0"
    >
      <div class="m3-empty-icon">
        <FileText />
      </div>
      <h3 class="m3-empty-title">{{ t('logs.emptyTitle') }}</h3>
      <p class="m3-empty-text">
        {{ t('logs.emptyText', { stage: STAGE_META_MAP[selectedStage].label }) }}
      </p>
    </div>

    <div
      v-else
      data-testid="script-content"
      class="m3-card m3-empty flex-1 min-h-0"
    >
      <div class="m3-empty-icon">
        <Code2 />
      </div>
      <h3 class="m3-empty-title">{{ t('logs.scriptEmptyTitle') }}</h3>
      <p class="m3-empty-text">
        {{ t('logs.scriptEmptyText', { stage: STAGE_META_MAP[selectedStage].label }) }}
      </p>
    </div>
  </div>
</template>
