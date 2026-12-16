<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Plus,
  Terminal,
  Trash2,
  X,
} from 'lucide-vue-next';
import { PropEngine } from '../../core/engine';
import type { Preset, PropAction, Stage } from '../../core/types';
import type { UpsertPresetInput } from '../../core/workspace';
import { useSheetDrag } from '../../composables/useSheetDrag';
import { copyToClipboard } from '../../utils/clipboard';
import { POST_FS_DATA_PERSIST_NOTICE_KEY, STAGE_META_LIST } from '../../utils/stages';
import { useI18n } from '../../i18n/index';
import type { I18nMessage } from '../../i18n/types';

interface DraftRule {
  uid: string;
  id?: string;
  stage: Stage;
  key: string;
  action: PropAction;
  value: string;
  summary: string;
  persist: boolean;
  priority: number;
}

const props = defineProps<{
  open: boolean;
  preset: Preset | null;
  defaultPersist: boolean;
  saving?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  submit: [input: UpsertPresetInput];
}>();

const { t, formatMessage } = useI18n();

const { sheetRef, sheetStyle, sheetClass, scrimStyle, scrimClass } = useSheetDrag({
  open: () => props.open,
  onClose: () => emit('close'),
});

const name = ref('');
const description = ref('');
const enabled = ref(true);
const rules = ref<DraftRule[]>([]);
const formError = ref<I18nMessage | null>(null);
const expandedCmds = ref<Record<string, boolean>>({});
const copiedCmdUid = ref<string | null>(null);
let nextUid = 1;

const formErrorText = computed(() =>
  formError.value ? formatMessage(formError.value) : '',
);

function stageMetaOf(stage: Stage) {
  return STAGE_META_LIST.find((meta) => meta.id === stage) ?? STAGE_META_LIST[0];
}

function makeDraftRule(partial?: Partial<DraftRule>): DraftRule {
  const stage = partial?.stage ?? 'service';
  const persist =
    stage === 'post-fs-data' ? false : (partial?.persist ?? props.defaultPersist);
  return {
    uid: `draft_${nextUid++}`,
    stage,
    key: '',
    action: 'set',
    value: '',
    summary: '',
    priority: 0,
    ...partial,
    persist,
  };
}

function handleRuleStageChange(rule: DraftRule): void {
  if (rule.stage === 'post-fs-data') {
    rule.persist = false;
  }
}

watch(
  () => [props.open, props.preset] as const,
  ([isOpen, preset]) => {
    if (!isOpen) return;
    formError.value = null;
    expandedCmds.value = {};
    copiedCmdUid.value = null;
    if (preset) {
      name.value = preset.name;
      description.value = preset.description ?? '';
      enabled.value = preset.enabled;
      rules.value = preset.rules.map((r) =>
        makeDraftRule({
          id: r.id,
          stage: r.stage,
          key: r.key,
          action: r.action,
          value: r.value ?? '',
          summary: r.summary ?? '',
          persist: r.persist,
          priority: r.priority,
        }),
      );
    } else {
      name.value = '';
      description.value = '';
      enabled.value = true;
      rules.value = [makeDraftRule()];
    }
  },
  { immediate: true },
);

function addRule(): void {
  rules.value = [...rules.value, makeDraftRule()];
}

function removeRule(uid: string): void {
  rules.value = rules.value.filter((r) => r.uid !== uid);
}

function toggleCmdPreview(uid: string): void {
  expandedCmds.value = {
    ...expandedCmds.value,
    [uid]: !expandedCmds.value[uid],
  };
}

async function copyPreviewCommand(rule: DraftRule): Promise<void> {
  const ok = await copyToClipboard(previewOf(rule));
  if (!ok) return;
  copiedCmdUid.value = rule.uid;
  setTimeout(() => {
    if (copiedCmdUid.value === rule.uid) {
      copiedCmdUid.value = null;
    }
  }, 1500);
}

function keyErrorOf(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed) return null;
  const error = PropEngine.validatePropKey(trimmed);
  return error ? formatMessage(error) : null;
}

function previewOf(r: DraftRule): string {
  return PropEngine.formatPreviewCommand({
    key: r.key.trim() || 'ro.example.prop',
    action: r.action,
    value: r.value,
    persist: r.persist,
    stage: r.stage,
  });
}

const hasInvalidRule = computed(() => {
  if (!name.value.trim()) return true;
  if (rules.value.length === 0) return true;
  return rules.value.some((r) => PropEngine.validatePropKey(r.key.trim()) !== null);
});

function handleSubmit(): void {
  const trimmedName = name.value.trim();
  if (!trimmedName) {
    formError.value = { key: 'presetEditor.error.nameRequired' };
    return;
  }
  if (rules.value.length === 0) {
    formError.value = { key: 'presetEditor.error.rulesRequired' };
    return;
  }
  for (let i = 0; i < rules.value.length; i += 1) {
    const key = rules.value[i].key.trim();
    const check = PropEngine.validatePropKey(key);
    if (check !== null) {
      formError.value = {
        key: 'presetEditor.error.invalidKey',
        params: { index: i + 1, reason: formatMessage(check) },
      };
      return;
    }
  }
  formError.value = null;
  emit('submit', {
    ...(props.preset?.id ? { id: props.preset.id } : {}),
    name: trimmedName,
    ...(description.value.trim() ? { description: description.value.trim() } : {}),
    enabled: enabled.value,
    rules: rules.value.map((r) => ({
      ...(r.id ? { id: r.id } : {}),
      stage: r.stage,
      key: r.key.trim(),
      action: r.action,
      ...(r.action !== 'delete' ? { value: r.value } : {}),
      summary: r.summary.trim() || undefined,
      persist: r.stage === 'post-fs-data' ? false : r.persist,
      priority: Number.isFinite(Number(r.priority)) ? Math.trunc(Number(r.priority)) : 0,
    })),
  });
}
</script>

<template>
  <Teleport to="body">
    <Transition name="m3-sheet">
      <div
        v-if="open"
        data-testid="preset-editor-modal"
        class="fixed inset-0 z-50 flex items-end md:items-center justify-center"
      >
        <div class="m3-scrim" :class="scrimClass" :style="scrimStyle" @click="emit('close')" />
        <section
          ref="sheetRef"
          class="m3-sheet md:max-w-2xl"
          :class="sheetClass"
          :style="sheetStyle"
          role="dialog"
          aria-modal="true"
        >
          <div class="m3-sheet-handle" />

          <header class="m3-sheet-header">
            <div class="flex-1 min-w-0">
              <h2 class="m3-sheet-title">
                {{ preset ? t('presetEditor.titleEdit') : t('presetEditor.titleNew') }}
              </h2>
              <p class="m3-sheet-subtitle">
                {{ t('presetEditor.subtitle') }}
              </p>
            </div>
            <button
              type="button"
              data-testid="preset-editor-close-btn"
              class="m3-icon-btn -mr-2"
              :aria-label="t('common.close')"
              @click="emit('close')"
            >
              <X />
            </button>
          </header>

          <div class="m3-sheet-body space-y-5">
            <!-- Name & Description -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label class="m3-field-label">{{ t('presetEditor.nameLabel') }}</label>
                <input
                  v-model="name"
                  type="text"
                  data-testid="preset-name-input"
                  :placeholder="t('presetEditor.namePlaceholder')"
                  :aria-invalid="formError && !name.trim() ? 'true' : undefined"
                  class="m3-field"
                />
              </div>
              <div>
                <label class="m3-field-label">{{ t('presetEditor.descLabel') }}</label>
                <input
                  v-model="description"
                  type="text"
                  data-testid="preset-desc-input"
                  :placeholder="t('presetEditor.descPlaceholder')"
                  class="m3-field"
                />
              </div>
            </div>

            <!-- Enabled Switch -->
            <div class="m3-list">
              <div class="m3-list-item justify-between">
                <div class="min-w-0 flex-1">
                  <div class="m3-list-headline">{{ t('presetEditor.enabledLabel') }}</div>
                  <div class="m3-list-supporting">
                    {{ t('presetEditor.enabledSupport') }}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="enabled"
                  data-testid="preset-enabled-toggle"
                  class="m3-switch"
                  @click="enabled = !enabled"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>
            </div>

            <!-- Rules List -->
            <div class="space-y-3">
              <div class="flex items-center justify-between gap-2">
                <span class="type-title-s text-primary">
                  {{ t('presetEditor.rulesTitle', { count: rules.length }) }}
                </span>
                <button
                  type="button"
                  data-testid="preset-add-rule-btn"
                  class="m3-btn m3-btn-tonal m3-btn-sm"
                  @click="addRule"
                >
                  <Plus />
                  <span>{{ t('presetEditor.addRule') }}</span>
                </button>
              </div>

              <div
                v-for="(rule, idx) in rules"
                :key="rule.uid"
                :data-testid="`preset-rule-item-${idx}`"
                class="rounded-m3-lgi bg-surface-container md:bg-surface-container-low p-4 space-y-3"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="type-label-l text-on-surface-variant">
                    {{ t('presetEditor.ruleIndex', { index: idx + 1 }) }}
                  </span>
                  <button
                    type="button"
                    :data-testid="`preset-rule-remove-${idx}`"
                    :disabled="rules.length <= 1"
                    class="m3-icon-btn m3-icon-btn-sm m3-icon-btn-danger"
                    :aria-label="t('presetEditor.removeRule')"
                    @click="removeRule(rule.uid)"
                  >
                    <Trash2 />
                  </button>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label class="m3-field-label">{{ t('presetEditor.keyLabel') }}</label>
                    <input
                      v-model="rule.key"
                      type="text"
                      :data-testid="`preset-rule-key-${idx}`"
                      :placeholder="t('presetEditor.keyPlaceholder')"
                      :aria-invalid="keyErrorOf(rule.key) ? 'true' : undefined"
                      class="m3-field m3-field-sm m3-field-mono"
                    />
                    <p
                      v-if="keyErrorOf(rule.key)"
                      class="m3-field-error"
                    >
                      {{ keyErrorOf(rule.key) }}
                    </p>
                  </div>

                  <div>
                    <label class="m3-field-label">{{ t('presetEditor.stageLabel') }}</label>
                    <select
                      v-model="rule.stage"
                      :data-testid="`preset-rule-stage-${idx}`"
                      class="m3-field m3-field-sm"
                      @change="handleRuleStageChange(rule)"
                    >
                      <option v-for="meta in STAGE_META_LIST" :key="meta.id" :value="meta.id">
                        {{ meta.label }}
                      </option>
                    </select>
                    <p class="m3-field-support">
                      {{ t(stageMetaOf(rule.stage).descriptionKey) }} - {{ t(stageMetaOf(rule.stage).timingHintKey) }}
                    </p>
                  </div>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  <div>
                    <label class="m3-field-label">{{ t('presetEditor.actionLabel') }}</label>
                    <div
                      :data-testid="`preset-rule-action-${idx}`"
                      class="m3-connected"
                      role="group"
                      :aria-label="t('presetEditor.actionGroupAria')"
                    >
                      <button
                        type="button"
                        :data-testid="`preset-rule-action-set-${idx}`"
                        :aria-pressed="rule.action === 'set'"
                        class="m3-connected-item"
                        @click="rule.action = 'set'"
                      >
                        {{ t('common.action.set') }}
                      </button>
                      <button
                        type="button"
                        :data-testid="`preset-rule-action-modify-${idx}`"
                        :aria-pressed="rule.action === 'modify'"
                        class="m3-connected-item"
                        @click="rule.action = 'modify'"
                      >
                        {{ t('common.action.modify') }}
                      </button>
                      <button
                        type="button"
                        :data-testid="`preset-rule-action-create-${idx}`"
                        :aria-pressed="rule.action === 'create'"
                        class="m3-connected-item"
                        @click="rule.action = 'create'"
                      >
                        {{ t('common.action.create') }}
                      </button>
                      <button
                        type="button"
                        :data-testid="`preset-rule-action-delete-${idx}`"
                        :aria-pressed="rule.action === 'delete'"
                        class="m3-connected-item"
                        :class="rule.action === 'delete' ? 'bg-error-container text-on-error-container' : ''"
                        @click="rule.action = 'delete'"
                      >
                        {{ t('common.action.delete') }}
                      </button>
                    </div>
                  </div>

                  <div v-if="rule.action !== 'delete'">
                    <label class="m3-field-label">{{ t('presetEditor.valueLabel') }}</label>
                    <input
                      v-model="rule.value"
                      type="text"
                      :data-testid="`preset-rule-value-${idx}`"
                      :placeholder="t('presetEditor.valuePlaceholder')"
                      class="m3-field m3-field-sm m3-field-mono"
                    />
                  </div>
                </div>

                <div>
                  <label class="m3-field-label">{{ t('presetEditor.summaryLabel') }}</label>
                  <input
                    v-model="rule.summary"
                    type="text"
                    :data-testid="`preset-rule-summary-${idx}`"
                    :placeholder="t('presetEditor.summaryPlaceholder')"
                    class="m3-field m3-field-sm"
                  />
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  <div>
                    <label class="m3-field-label">{{ t('presetEditor.priorityLabel') }}</label>
                    <input
                      v-model.number="rule.priority"
                      type="number"
                      step="1"
                      :data-testid="`preset-rule-priority-${idx}`"
                      class="m3-field m3-field-sm m3-field-mono"
                    />
                    <p class="m3-field-support">
                      {{ t('presetEditor.priorityHint') }}
                    </p>
                  </div>

                  <div>
                    <label class="m3-field-label">{{ t('presetEditor.persistLabel') }}</label>
                    <label
                      class="flex items-start gap-3 px-4 py-3 min-h-12 rounded-m3-md bg-surface-container-highest transition-opacity"
                      :class="
                        rule.stage === 'post-fs-data'
                          ? 'opacity-60 cursor-not-allowed'
                          : 'cursor-pointer'
                      "
                    >
                      <input
                        v-model="rule.persist"
                        type="checkbox"
                        :disabled="rule.stage === 'post-fs-data'"
                        :data-testid="`preset-rule-persist-${idx}`"
                        class="m3-checkbox mt-0.5"
                      />
                      <div class="min-w-0 flex-1">
                        <div class="type-body-m text-on-surface">
                          {{ rule.persist ? t('presetEditor.persistOn') : t('presetEditor.persistOff') }}
                        </div>
                        <div class="type-body-s text-on-surface-variant">
                          {{
                            rule.stage === 'post-fs-data'
                              ? t(POST_FS_DATA_PERSIST_NOTICE_KEY)
                              : rule.persist
                                ? t('common.persistHint.syncEnabled')
                                : t('common.persistHint.memoryOnly')
                          }}
                        </div>
                      </div>
                    </label>
                  </div>
                </div>

                <!-- Collapsible Command Preview -->
                <div class="pt-1">
                  <button
                    type="button"
                    class="m3-btn m3-btn-text m3-btn-sm -ml-2"
                    :aria-expanded="Boolean(expandedCmds[rule.uid])"
                    @click="toggleCmdPreview(rule.uid)"
                  >
                    <Terminal />
                    <span>{{ t('presetEditor.showCommand') }}</span>
                    <ChevronDown
                      class="transition-transform"
                      :class="expandedCmds[rule.uid] ? 'rotate-180' : ''"
                    />
                  </button>

                  <div
                    v-if="expandedCmds[rule.uid]"
                    class="m3-code mt-2 p-3 flex items-center justify-between gap-2"
                  >
                    <span class="min-w-0 flex-1">{{ previewOf(rule) }}</span>
                    <button
                      type="button"
                      class="m3-icon-btn m3-icon-btn-sm shrink-0"
                      :aria-label="t('presetEditor.copyCommand')"
                      @click="copyPreviewCommand(rule)"
                    >
                      <Check v-if="copiedCmdUid === rule.uid" />
                      <Copy v-else />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div
              v-if="formError"
              data-testid="preset-form-error"
              class="m3-note m3-note-error"
            >
              <AlertCircle />
              <span>{{ formErrorText }}</span>
            </div>
          </div>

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
              data-testid="preset-submit-btn"
              :disabled="saving || hasInvalidRule"
              class="m3-btn m3-btn-filled"
              @click="handleSubmit"
            >
              {{ saving ? t('presetEditor.submitSaving') : t('presetEditor.submit') }}
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
