<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import {
  Check,
  ChevronDown,
  Copy,
  Layers,
  Terminal,
  X,
  Zap,
} from 'lucide-vue-next';
import { PropEngine } from '../../core/engine';
import type { LivePropOp, ManualRule, PropAction, Stage } from '../../core/types';
import type { UpsertManualRuleInput } from '../../core/workspace';
import { POST_FS_DATA_PERSIST_NOTICE_KEY, STAGE_META_LIST } from '../../utils/stages';
import { useSheetDrag } from '../../composables/useSheetDrag';
import { useI18n } from '../../i18n/index';
import { copyToClipboard } from '../../utils/clipboard';

export type PropEditorTarget = 'live' | Stage;

export interface PropEditorSeed {
  mode: 'create' | 'prop' | 'rule';
  key: string;
  value: string;
  summary?: string;
  liveValue?: string;
  liveExists?: boolean;
  rule?: ManualRule;
  defaultPersist: boolean;
}

const props = defineProps<{
  open: boolean;
  seed: PropEditorSeed | null;
  saving?: boolean;
  getPropContext?: (key: string) => Promise<string | null>;
}>();

const emit = defineEmits<{
  close: [];
  submitLive: [op: LivePropOp];
  submitRule: [input: UpsertManualRuleInput, applyLiveNow: boolean, compactAfterDelete: boolean];
  toast: [message: string, tone?: 'info' | 'success' | 'error'];
}>();

const { t, formatMessage } = useI18n();

const { sheetRef, sheetStyle, sheetClass, scrimStyle, scrimClass } = useSheetDrag({
  open: () => props.open,
  onClose: () => emit('close'),
});

const keyInput = ref('');
const target = ref<PropEditorTarget>('live');
const action = ref<PropAction>('set');
const valueInput = ref('');
const summaryInput = ref('');
const persist = ref(false);
const priority = ref(0);
const enabled = ref(true);
const applyLiveNow = ref(false);
const compactAfterDelete = ref(true);
const touchedKey = ref(false);
const copiedCmd = ref(false);
const showCommand = ref(false);

const contextValue = ref<string | null>(null);
const contextLoading = ref(false);
const contextQueried = ref(false);
let contextSeq = 0;
let contextTimer: ReturnType<typeof setTimeout> | null = null;

function clearContextTimer(): void {
  if (contextTimer !== null) {
    clearTimeout(contextTimer);
    contextTimer = null;
  }
}

function resetContext(): void {
  clearContextTimer();
  contextSeq += 1;
  contextLoading.value = false;
  contextQueried.value = false;
  contextValue.value = null;
}

async function fetchContext(key: string): Promise<void> {
  const getter = props.getPropContext;
  if (!getter || PropEngine.validatePropKey(key) !== null) {
    resetContext();
    return;
  }
  const seq = ++contextSeq;
  contextLoading.value = true;
  contextQueried.value = false;
  contextValue.value = null;
  try {
    const raw = await getter(key);
    if (seq !== contextSeq) return;
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    contextValue.value = trimmed.length > 0 ? trimmed : null;
    contextQueried.value = true;
  } catch {
    if (seq !== contextSeq) return;
    contextValue.value = null;
    contextQueried.value = true;
  } finally {
    if (seq === contextSeq) {
      contextLoading.value = false;
    }
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open) {
    emit('close');
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (typeof window === 'undefined') return;
    if (isOpen) {
      window.addEventListener('keydown', handleKeydown);
    } else {
      window.removeEventListener('keydown', handleKeydown);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown);
  }
  resetContext();
});

watch(
  () => [props.open, props.seed] as const,
  ([isOpen, seed]) => {
    if (!isOpen || !seed) return;
    touchedKey.value = false;
    copiedCmd.value = false;
    showCommand.value = false;
    if (seed.rule) {
      keyInput.value = seed.rule.key;
      target.value = seed.rule.stage;
      action.value = seed.rule.action;
      valueInput.value = seed.rule.value ?? '';
      summaryInput.value = seed.summary ?? seed.rule.summary ?? '';
      persist.value = seed.rule.stage === 'post-fs-data' ? false : seed.rule.persist;
      priority.value = seed.rule.priority;
      enabled.value = seed.rule.enabled;
      applyLiveNow.value = false;
      compactAfterDelete.value = true;
    } else {
      keyInput.value = seed.key;
      target.value = seed.mode === 'create' ? 'service' : 'live';
      action.value = 'set';
      valueInput.value = seed.value;
      summaryInput.value = seed.summary ?? '';
      persist.value = seed.defaultPersist;
      priority.value = 0;
      enabled.value = true;
      applyLiveNow.value = false;
      compactAfterDelete.value = true;
    }
  },
  { immediate: true },
);

watch(target, (nextTarget) => {
  if (nextTarget === 'post-fs-data') {
    persist.value = false;
  }
});

const trimmedKey = computed(() => keyInput.value.trim());
const keyValidation = computed(() => {
  const error = PropEngine.validatePropKey(trimmedKey.value);
  return error ? { valid: false, error: formatMessage(error) } : { valid: true, error: '' };
});
const showKeyError = computed(
  () => (touchedKey.value || trimmedKey.value.length > 0) && !keyValidation.value.valid,
);

const isEditingExistingRule = computed(() => Boolean(props.seed?.rule));
const isKeyReadonly = computed(
  () => props.seed?.mode === 'rule' || props.seed?.mode === 'prop',
);

const isPostFsData = computed(() => target.value === 'post-fs-data');
const isPersistKey = computed(() => trimmedKey.value.startsWith('persist.'));

const showCompactOption = computed(
  () => action.value === 'delete' && (target.value === 'live' || applyLiveNow.value),
);

const previewCommand = computed(() => {
  const key = trimmedKey.value || 'ro.example.prop';
  const stage = target.value === 'live' ? undefined : target.value;
  const mode = PropEngine.resolveResetpropMode({
    action: action.value,
    stage,
    key,
    persist: persist.value,
  }).mode;
  return PropEngine.formatPreviewCommand(
    action.value,
    mode,
    key,
    valueInput.value,
    showCompactOption.value && compactAfterDelete.value,
  );
});

const contextDisplay = computed(() => {
  if (contextLoading.value) return t('propEditor.contextLoading');
  if (contextValue.value) return contextValue.value;
  if (contextQueried.value) return t('propEditor.contextUnknown');
  return t('propEditor.contextUnavailable');
});

const currentValueRaw = computed(() => props.seed?.liveValue ?? '');
const currentValueText = computed(() => {
  const value = currentValueRaw.value;
  return value === '' ? t('common.emptyValue') : value;
});
const showCurrentValue = computed(() => props.seed?.mode === 'prop' && Boolean(props.seed?.liveExists));
const canCopyCurrentValue = computed(() => currentValueRaw.value !== '');
const canCopyContext = computed(() => !contextLoading.value && contextValue.value !== null);

watch(
  [() => props.open, trimmedKey],
  ([isOpen, key], oldValues) => {
    if (!isOpen) {
      resetContext();
      return;
    }
    if (!key || PropEngine.validatePropKey(key) !== null) {
      resetContext();
      return;
    }
    const openedNow = !oldValues || oldValues[0] !== true;
    clearContextTimer();
    contextSeq += 1;
    contextLoading.value = false;
    contextQueried.value = false;
    contextValue.value = null;
    if (openedNow) {
      void fetchContext(key);
    } else {
      contextTimer = setTimeout(() => {
        contextTimer = null;
        void fetchContext(key);
      }, 250);
    }
  },
  { immediate: true },
);

const persistHint = computed(() => {
  if (isPostFsData.value) {
    return t(POST_FS_DATA_PERSIST_NOTICE_KEY);
  }
  if (action.value === 'delete') {
    if (!persist.value) {
      return t('common.persistHint.deleteMemoryOnly');
    }
    if (isPersistKey.value) {
      return t('common.persistHint.deletePermanent');
    }
    return t('common.persistHint.deleteSync');
  }
  if (persist.value) {
    return t('common.persistHint.syncEnabled');
  }
  return t('common.persistHint.memoryOnly');
});

async function handleCopyCommand(): Promise<void> {
  const ok = await copyToClipboard(previewCommand.value);
  if (ok) {
    copiedCmd.value = true;
    emit('toast', t('toast.commandCopied'), 'success');
    setTimeout(() => {
      copiedCmd.value = false;
    }, 1500);
  } else {
    emit('toast', t('toast.commandCopyFailed'), 'error');
  }
}

async function handleCopyKey(): Promise<void> {
  if (!trimmedKey.value) return;
  const ok = await copyToClipboard(trimmedKey.value);
  emit('toast', ok ? t('toast.keyCopied') : t('toast.copyFailed'), ok ? 'success' : 'error');
}

async function handleCopyCurrentValue(): Promise<void> {
  if (!currentValueRaw.value) return;
  const ok = await copyToClipboard(currentValueRaw.value);
  emit(
    'toast',
    ok ? t('toast.currentValueCopied') : t('toast.copyFailed'),
    ok ? 'success' : 'error',
  );
}

async function handleCopyContext(): Promise<void> {
  if (!contextValue.value || contextLoading.value) return;
  const ok = await copyToClipboard(contextValue.value);
  emit(
    'toast',
    ok ? t('toast.selinuxContextCopied') : t('toast.copyFailed'),
    ok ? 'success' : 'error',
  );
}

function handleSubmit(): void {
  touchedKey.value = true;
  if (!keyValidation.value.valid) {
    return;
  }

  if (target.value === 'live') {
    emit('submitLive', {
      key: trimmedKey.value,
      action: action.value,
      ...(action.value !== 'delete' ? { value: valueInput.value } : {}),
      persist: persist.value,
      ...(action.value === 'delete' ? { compactAfterDelete: compactAfterDelete.value } : {}),
    });
    return;
  }

  const normalizedPriority = Number.isFinite(Number(priority.value))
    ? Math.trunc(Number(priority.value))
    : 0;

  emit(
    'submitRule',
    {
      ...(props.seed?.rule?.id ? { id: props.seed.rule.id } : {}),
      stage: target.value,
      key: trimmedKey.value,
      action: action.value,
      ...(action.value !== 'delete' ? { value: valueInput.value } : {}),
      summary: summaryInput.value.trim() || undefined,
      persist: persist.value,
      priority: normalizedPriority,
      enabled: enabled.value,
    },
    applyLiveNow.value,
    action.value === 'delete' ? compactAfterDelete.value : false,
  );
}
</script>

<template>
  <Teleport to="body">
    <Transition name="m3-sheet">
      <div
        v-if="open && seed"
        data-testid="prop-editor-modal"
        class="fixed inset-0 z-50 flex items-end md:items-center justify-center"
      >
        <div class="m3-scrim" :class="scrimClass" :style="scrimStyle" @click="emit('close')" />
        <section
          ref="sheetRef"
          class="m3-sheet"
          :class="sheetClass"
          :style="sheetStyle"
          role="dialog"
          aria-modal="true"
          aria-labelledby="prop-editor-title"
        >
          <div class="m3-sheet-handle" />
          <header class="m3-sheet-header">
            <div class="flex-1 min-w-0">
              <h2 id="prop-editor-title" class="m3-sheet-title">
                {{
                  seed.mode === 'rule'
                    ? t('propEditor.titleEditRule')
                    : seed.mode === 'prop'
                      ? t('propEditor.titleEditProp')
                      : t('propEditor.titleCreate')
                }}
              </h2>
              <p class="m3-sheet-subtitle">
                {{ t('propEditor.subtitle') }}
              </p>
            </div>
            <button
              type="button"
              data-testid="editor-close-btn"
              class="m3-icon-btn -mr-2"
              :aria-label="t('common.close')"
              @click="emit('close')"
            >
              <X />
            </button>
          </header>

          <form class="m3-sheet-body space-y-5" @submit.prevent="handleSubmit">
            <!-- Property Key -->
            <div>
              <label class="m3-field-label" for="editor-key-input">
                {{ t('propEditor.keyLabel') }}
              </label>
              <div class="flex items-center gap-2">
                <input
                  id="editor-key-input"
                  v-model="keyInput"
                  type="text"
                  data-testid="editor-key-input"
                  :readonly="isKeyReadonly"
                  :aria-invalid="showKeyError && !keyValidation.valid ? 'true' : undefined"
                  :placeholder="t('propEditor.keyPlaceholder')"
                  class="m3-field m3-field-mono flex-1 min-w-0"
                  :class="isKeyReadonly ? 'opacity-75' : ''"
                  @blur="touchedKey = true"
                />
                <button
                  v-if="trimmedKey"
                  type="button"
                  class="m3-icon-btn m3-icon-btn-sm m3-icon-btn-tonal"
                  :aria-label="t('propEditor.copyKey')"
                  :title="t('propEditor.copyKey')"
                  @click="handleCopyKey"
                >
                  <Copy />
                </button>
              </div>
              <p
                v-if="showKeyError && !keyValidation.valid"
                data-testid="editor-key-error"
                class="m3-field-error"
              >
                {{ keyValidation.error }}
              </p>
              <div v-if="showCurrentValue" class="mt-4">
                <label class="m3-field-label" for="editor-current-value-input">
                  {{ t('propEditor.currentValueLabel') }}
                </label>
                <div class="flex items-center gap-2">
                  <input
                    id="editor-current-value-input"
                    :value="currentValueText"
                    type="text"
                    readonly
                    data-testid="editor-current-value"
                    class="m3-field m3-field-mono flex-1 min-w-0 opacity-75"
                  />
                  <button
                    type="button"
                    data-testid="editor-copy-current-value-btn"
                    class="m3-icon-btn m3-icon-btn-sm m3-icon-btn-tonal"
                    :disabled="!canCopyCurrentValue"
                    :aria-label="t('propEditor.copyCurrentValue')"
                    :title="t('propEditor.copyCurrentValue')"
                    @click="handleCopyCurrentValue"
                  >
                    <Copy />
                  </button>
                </div>
              </div>
              <div data-testid="editor-selinux-context" class="mt-4">
                <label class="m3-field-label" for="editor-selinux-context-input">
                  {{ t('propEditor.selinuxContext') }}
                </label>
                <div class="flex items-center gap-2">
                  <input
                    id="editor-selinux-context-input"
                    :value="contextDisplay"
                    type="text"
                    readonly
                    data-testid="editor-selinux-context-value"
                    class="m3-field m3-field-mono flex-1 min-w-0 opacity-75"
                  />
                  <button
                    type="button"
                    data-testid="editor-copy-selinux-context-btn"
                    class="m3-icon-btn m3-icon-btn-sm m3-icon-btn-tonal"
                    :disabled="!canCopyContext"
                    :aria-label="t('propEditor.copySelinuxContext')"
                    :title="t('propEditor.copySelinuxContext')"
                    @click="handleCopyContext"
                  >
                    <Copy />
                  </button>
                </div>
              </div>
            </div>

            <!-- Timing -->
            <div>
              <span class="m3-field-label">{{ t('propEditor.timingLabel') }}</span>
              <div class="m3-list" role="radiogroup" :aria-label="t('propEditor.timingLabel')">
                <button
                  v-if="!isEditingExistingRule"
                  type="button"
                  role="radio"
                  :aria-checked="target === 'live'"
                  data-testid="editor-target-live"
                  class="m3-list-item"
                  :class="
                    target === 'live'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : ''
                  "
                  @click="target = 'live'"
                >
                  <Zap class="w-5 h-5 shrink-0" />
                  <div class="flex-1 min-w-0">
                    <div
                      class="type-body-l font-medium"
                      :class="target === 'live' ? 'text-on-secondary-container' : 'text-on-surface'"
                    >
                      {{ t('propEditor.targetLive') }}
                    </div>
                    <div
                      class="type-body-s mt-0.5"
                      :class="target === 'live' ? 'text-on-secondary-container/80' : 'text-on-surface-variant'"
                    >
                      {{ t('propEditor.targetLiveDescription') }}
                    </div>
                  </div>
                  <Check v-if="target === 'live'" class="w-5 h-5 shrink-0" />
                </button>

                <button
                  v-for="stageMeta in STAGE_META_LIST"
                  :key="stageMeta.id"
                  type="button"
                  role="radio"
                  :aria-checked="target === stageMeta.id"
                  :data-testid="`editor-target-${stageMeta.id}`"
                  class="m3-list-item"
                  :class="
                    target === stageMeta.id
                      ? 'bg-secondary-container text-on-secondary-container'
                      : ''
                  "
                  @click="target = stageMeta.id"
                >
                  <Layers class="w-5 h-5 shrink-0" />
                  <div class="flex-1 min-w-0">
                    <div
                      class="type-body-l font-medium"
                      :class="target === stageMeta.id ? 'text-on-secondary-container' : 'text-on-surface'"
                    >
                      {{ stageMeta.label }}
                    </div>
                    <div
                      class="type-body-s mt-0.5"
                      :class="target === stageMeta.id ? 'text-on-secondary-container/80' : 'text-on-surface-variant'"
                    >
                      {{ t(stageMeta.descriptionKey) }} - {{ t(stageMeta.timingHintKey) }}
                    </div>
                  </div>
                  <Check v-if="target === stageMeta.id" class="w-5 h-5 shrink-0" />
                </button>
              </div>
            </div>

            <!-- Action & Value -->
            <div class="space-y-4">
              <div>
                <span class="m3-field-label">{{ t('propEditor.actionLabel') }}</span>
                <div class="m3-connected" role="group" :aria-label="t('propEditor.actionLabel')">
                  <button
                    type="button"
                    data-testid="editor-action-set"
                    class="m3-connected-item"
                    :aria-pressed="action === 'set'"
                    @click="action = 'set'"
                  >
                    <span>{{ t('common.action.set') }}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="editor-action-modify"
                    class="m3-connected-item"
                    :aria-pressed="action === 'modify'"
                    @click="action = 'modify'"
                  >
                    <span>{{ t('common.action.modify') }}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="editor-action-create"
                    class="m3-connected-item"
                    :aria-pressed="action === 'create'"
                    @click="action = 'create'"
                  >
                    <span>{{ t('common.action.create') }}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="editor-action-delete"
                    class="m3-connected-item"
                    :class="action === 'delete' ? 'bg-error-container text-on-error-container' : ''"
                    :aria-pressed="action === 'delete'"
                    @click="action = 'delete'"
                  >
                    <span>{{ t('common.action.delete') }}</span>
                  </button>
                </div>
              </div>

              <div v-if="action !== 'delete'">
                <label class="m3-field-label" for="editor-value-input">
                  {{ t('propEditor.valueLabel') }}
                </label>
                <textarea
                  id="editor-value-input"
                  v-model="valueInput"
                  data-testid="editor-value-input"
                  rows="2"
                  :placeholder="t('propEditor.valuePlaceholder')"
                  class="m3-field m3-field-mono"
                />
              </div>

              <div v-if="target !== 'live'">
                <label class="m3-field-label" for="editor-summary-input">
                  {{ t('propEditor.summaryLabel') }}
                </label>
                <input
                  id="editor-summary-input"
                  v-model="summaryInput"
                  type="text"
                  data-testid="editor-summary-input"
                  :placeholder="t('propEditor.summaryPlaceholder')"
                  class="m3-field"
                />
              </div>
            </div>

            <!-- Sync & Apply options -->
            <div class="m3-list">
              <div class="m3-list-item justify-between">
                <div class="flex-1 min-w-0">
                  <div class="m3-list-headline">{{ t('propEditor.persistLabel') }}</div>
                  <p class="m3-list-supporting type-body-s mt-0.5">
                    {{ persistHint }}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="persist"
                  :disabled="isPostFsData"
                  data-testid="editor-persist-toggle"
                  class="m3-switch"
                  @click="!isPostFsData && (persist = !persist)"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>

              <div
                v-if="target !== 'live'"
                class="m3-list-item justify-between"
              >
                <div class="flex-1 min-w-0">
                  <div class="m3-list-headline">{{ t('propEditor.applyLiveLabel') }}</div>
                  <p class="m3-list-supporting type-body-s mt-0.5">
                    {{ t('propEditor.applyLiveSupport') }}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="applyLiveNow"
                  data-testid="editor-apply-live-toggle"
                  class="m3-switch"
                  @click="applyLiveNow = !applyLiveNow"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>

              <div
                v-if="showCompactOption"
                class="m3-list-item justify-between"
              >
                <div class="flex-1 min-w-0">
                  <div class="m3-list-headline">{{ t('propEditor.compactLabel') }}</div>
                  <p class="m3-list-supporting type-body-s mt-0.5">
                    {{ t('propEditor.compactSupport') }}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="compactAfterDelete"
                  data-testid="editor-compact-after-delete-toggle"
                  class="m3-switch"
                  @click="compactAfterDelete = !compactAfterDelete"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>
            </div>

            <!-- Priority -->
            <div v-if="target !== 'live'">
              <label class="m3-field-label" for="editor-priority-input">
                {{ t('propEditor.priorityLabel') }}
              </label>
              <input
                id="editor-priority-input"
                v-model.number="priority"
                type="number"
                step="1"
                data-testid="editor-priority-input"
                class="m3-field m3-field-mono w-full"
              />
              <p class="m3-field-support">
                {{ t('propEditor.priorityHint') }}
              </p>
            </div>

            <!-- Collapsible command preview -->
            <div class="rounded-m3-lg bg-surface-container p-3">
              <button
                type="button"
                class="flex items-center justify-between w-full text-left type-label-l text-on-surface-variant py-1"
                :aria-expanded="showCommand"
                @click="showCommand = !showCommand"
              >
                <span class="inline-flex items-center gap-2">
                  <Terminal class="w-4 h-4" />
                  <span>{{ t('propEditor.showCommand') }}</span>
                </span>
                <ChevronDown
                  class="w-4 h-4 transition-transform duration-200"
                  :class="showCommand ? 'rotate-180' : ''"
                />
              </button>
              <div v-if="showCommand" class="mt-2.5 space-y-2">
                <div class="flex items-center justify-end">
                  <button
                    type="button"
                    data-testid="editor-copy-cmd-btn"
                    class="m3-btn m3-btn-sm m3-btn-tonal"
                    @click="handleCopyCommand"
                  >
                    <Check v-if="copiedCmd" />
                    <Copy v-else />
                    <span>{{ copiedCmd ? t('common.copied') : t('common.copy') }}</span>
                  </button>
                </div>
                <pre
                  data-testid="editor-command-preview"
                  class="m3-code p-3.5"
                >{{ previewCommand }}</pre>
              </div>
            </div>
          </form>

          <footer class="m3-sheet-actions">
            <button
              type="button"
              class="m3-btn m3-btn-text"
              @click="emit('close')"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              type="button"
              data-testid="editor-submit-btn"
              :disabled="saving || !keyValidation.valid"
              class="m3-btn m3-btn-filled"
              @click="handleSubmit"
            >
              {{
                saving
                  ? t('propEditor.submitSaving')
                  : target === 'live'
                    ? t('propEditor.submitLive')
                    : t('propEditor.submitSave')
              }}
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
