<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertCircle, CheckCircle2, FileUp, Upload, X } from 'lucide-vue-next';
import { useSheetDrag } from '../../composables/useSheetDrag';
import { PresetCodec } from '../../core/codec';
import {
  BUILTIN_TEMPLATES,
  materializeTemplatePreset,
  resolveTemplateMeta,
} from '../../core/templates';
import type { PresetFormat, PropAction } from '../../core/types';
import { useI18n } from '../../i18n/index';
import type { MessageKey } from '../../i18n/types';

type ImportTab = 'builtin' | 'text';

const props = defineProps<{
  open: boolean;
  saving?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  import: [rawText: string, enableAfterImport: boolean];
  importTemplate: [templateId: string, enableAfterImport: boolean];
  toast: [message: string, tone?: 'info' | 'success' | 'error'];
}>();

const { t, formatMessage, activeLocale } = useI18n();

const { sheetRef, sheetStyle, sheetClass, scrimStyle, scrimClass } = useSheetDrag({
  open: () => props.open,
  onClose: () => emit('close'),
});

const activeTab = ref<ImportTab>('builtin');
const selectedTemplateId = ref(BUILTIN_TEMPLATES[0]?.id ?? '');
const rawInput = ref('');
const enableAfterImport = ref(true);
const fileInputRef = ref<HTMLInputElement | null>(null);

const FORMAT_LABEL_KEYS: Record<PresetFormat, MessageKey> = {
  share: 'presetImport.format.share',
  json: 'presetImport.format.json',
  prop: 'presetImport.format.prop',
};

const ACTION_LABEL_KEYS: Record<PropAction, MessageKey> = {
  set: 'common.action.set',
  modify: 'common.action.modify',
  create: 'common.action.create',
  delete: 'common.action.delete',
};

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    activeTab.value = 'builtin';
    selectedTemplateId.value = BUILTIN_TEMPLATES[0]?.id ?? '';
    rawInput.value = '';
    enableAfterImport.value = true;
  },
);

const templateItems = computed(() =>
  BUILTIN_TEMPLATES.map((template) => ({
    template,
    meta: resolveTemplateMeta(template, activeLocale.value),
  })),
);

const selectedTemplate = computed(
  () =>
    BUILTIN_TEMPLATES.find((template) => template.id === selectedTemplateId.value) ??
    BUILTIN_TEMPLATES[0] ??
    null,
);

const selectedTemplatePreview = computed(() =>
  selectedTemplate.value
    ? materializeTemplatePreset(selectedTemplate.value, activeLocale.value)
    : null,
);

const decodePreview = computed(() => {
  if (!rawInput.value.trim()) return null;
  return PresetCodec.decodePreset(rawInput.value, { locale: activeLocale.value });
});

const decodeErrorText = computed(() =>
  decodePreview.value && !decodePreview.value.ok
    ? formatMessage(decodePreview.value.error)
    : '',
);

const canSubmit = computed(() => {
  if (activeTab.value === 'builtin') return Boolean(selectedTemplate.value);
  return Boolean(decodePreview.value?.ok);
});

function actionLabel(action: PropAction): string {
  return t(ACTION_LABEL_KEYS[action]);
}

function ruleTarget(rule: { action: PropAction; value?: string }): string {
  if (rule.action === 'delete') return t('common.deleteProperty');
  return (rule.value ?? '') === '' ? t('common.emptyValue') : (rule.value ?? '');
}

async function handleFileSelect(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    rawInput.value = await file.text();
    emit('toast', t('toast.fileLoaded', { name: file.name }), 'info');
  } catch {
    emit('toast', t('toast.fileReadFailed'), 'error');
  } finally {
    input.value = '';
  }
}

function handleSubmit(): void {
  if (activeTab.value === 'builtin') {
    const template = selectedTemplate.value;
    if (!template) return;
    emit('importTemplate', template.id, enableAfterImport.value);
    return;
  }
  if (!decodePreview.value?.ok) return;
  emit('import', rawInput.value, enableAfterImport.value);
}
</script>

<template>
  <Teleport to="body">
    <Transition name="m3-sheet">
      <div
        v-if="open"
        data-testid="preset-import-modal"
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
        >
          <div class="m3-sheet-handle" />

          <header class="m3-sheet-header">
            <div class="flex-1 min-w-0">
              <h2 class="m3-sheet-title">{{ t('presetImport.title') }}</h2>
              <p class="m3-sheet-subtitle">
                {{ t('presetImport.subtitle') }}
              </p>
            </div>
            <button
              type="button"
              class="m3-icon-btn -mr-2"
              :aria-label="t('common.close')"
              @click="emit('close')"
            >
              <X />
            </button>
          </header>

          <div class="m3-sheet-body space-y-4">
            <!-- Import mode tabs -->
            <div class="m3-connected" role="tablist" :aria-label="t('presetImport.tabsAria')">
              <button
                type="button"
                role="tab"
                :aria-selected="activeTab === 'builtin'"
                data-testid="import-tab-builtin"
                class="m3-connected-item"
                @click="activeTab = 'builtin'"
              >
                <span>{{ t('presetImport.tabBuiltin') }}</span>
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="activeTab === 'text'"
                data-testid="import-tab-text"
                class="m3-connected-item"
                @click="activeTab = 'text'"
              >
                <span>{{ t('presetImport.tabText') }}</span>
              </button>
            </div>

            <!-- Built-in templates -->
            <template v-if="activeTab === 'builtin'">
              <div v-if="BUILTIN_TEMPLATES.length === 0" class="m3-note">
                <span>{{ t('presetImport.noTemplates') }}</span>
              </div>
              <div
                v-else
                data-testid="import-template-list"
                class="space-y-2 max-h-60 overflow-y-auto pr-1"
              >
                <button
                  v-for="item in templateItems"
                  :key="item.template.id"
                  type="button"
                  :data-testid="`import-template-${item.template.id}`"
                  :aria-pressed="selectedTemplateId === item.template.id"
                  class="m3-state w-full text-left rounded-m3-lgi p-4 transition-colors"
                  :class="
                    selectedTemplateId === item.template.id
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'bg-surface-container text-on-surface'
                  "
                  @click="selectedTemplateId = item.template.id"
                >
                  <div class="flex items-start gap-3">
                    <div class="flex-1 min-w-0 space-y-1">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="type-title-s font-medium">{{ item.meta.name }}</span>
                        <span
                          class="m3-tag tabular-nums"
                          :class="selectedTemplateId === item.template.id ? 'm3-tag-secondary' : ''"
                        >
                          {{ t('presetImport.ruleCount', { count: item.meta.ruleCount }) }}
                        </span>
                      </div>
                      <p class="type-body-s opacity-80">{{ item.meta.description }}</p>
                    </div>
                    <CheckCircle2
                      v-if="selectedTemplateId === item.template.id"
                      class="size-5 shrink-0 mt-0.5"
                    />
                  </div>
                </button>
              </div>

              <div
                v-if="selectedTemplatePreview"
                data-testid="import-template-preview"
                class="rounded-m3-lg bg-surface-container md:bg-surface-container-low p-4 space-y-3"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="type-label-l text-on-surface-variant">{{ t('presetImport.rulesPreview') }}</span>
                  <span class="type-body-s text-on-surface-variant tabular-nums">
                    {{ t('presetImport.ruleCountShort', { count: selectedTemplatePreview.rules.length }) }}
                  </span>
                </div>
                <div class="max-h-64 overflow-y-auto space-y-2 pr-1">
                  <div
                    v-for="rule in selectedTemplatePreview.rules"
                    :key="rule.id"
                    class="rounded-m3-md bg-surface-container-highest px-3 py-2 space-y-1"
                  >
                    <div class="flex items-center gap-2 flex-wrap">
                      <span
                        class="m3-tag"
                        :class="rule.action === 'delete' ? 'm3-tag-error' : 'm3-tag-primary'"
                      >
                        {{ actionLabel(rule.action) }}
                      </span>
                      <span class="type-body-s font-mono break-all">{{ rule.key }}</span>
                    </div>
                    <div class="type-body-s font-mono text-on-surface-variant break-all">
                      {{ ruleTarget(rule) }}
                    </div>
                    <p v-if="rule.summary" class="type-body-s text-on-surface-variant">
                      {{ rule.summary }}
                    </p>
                  </div>
                </div>
              </div>
            </template>

            <!-- Text / file input -->
            <template v-else>
              <!-- File upload trigger -->
              <div class="flex items-center justify-between gap-2">
                <label class="m3-field-label mb-0">
                  {{ t('presetImport.contentLabel') }}
                </label>
                <button
                  type="button"
                  data-testid="import-file-btn"
                  class="m3-btn m3-btn-tonal m3-btn-sm"
                  @click="fileInputRef?.click()"
                >
                  <FileUp />
                  <span>{{ t('presetImport.chooseFile') }}</span>
                </button>
                <input
                  ref="fileInputRef"
                  type="file"
                  accept=".json,.prop,.txt,text/plain,application/json"
                  data-testid="import-file-input"
                  class="hidden"
                  @change="handleFileSelect"
                />
              </div>

              <textarea
                v-model="rawInput"
                rows="7"
                data-testid="import-textarea"
                :placeholder="t('presetImport.textareaPlaceholder')"
                :aria-invalid="decodePreview && !decodePreview.ok ? 'true' : undefined"
                class="m3-field m3-field-mono"
              />

              <!-- Auto-detection result -->
              <div
                v-if="decodePreview && decodePreview.ok"
                data-testid="import-preview-ok"
                class="rounded-m3-lg bg-surface-container md:bg-surface-container-low p-4 space-y-3"
              >
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="m3-tag m3-tag-success">
                    <CheckCircle2 />
                    <span>
                      {{ t('presetImport.detectedAs', { format: t(FORMAT_LABEL_KEYS[decodePreview.format]) }) }}
                    </span>
                  </span>
                </div>
                <div class="type-body-m text-on-surface">
                  <span class="font-medium">{{ decodePreview.preset.name }}</span>
                  <span class="text-on-surface-variant">
                    - {{ t('presetImport.previewRuleCount', { count: decodePreview.preset.rules.length }) }}
                  </span>
                </div>
                <div
                  v-if="decodePreview.preset.rules.length > 0"
                  data-testid="import-rules-preview"
                  class="max-h-56 overflow-y-auto space-y-2 pr-1"
                >
                  <div
                    v-for="(rule, idx) in decodePreview.preset.rules"
                    :key="rule.id || idx"
                    class="rounded-m3-md bg-surface-container-highest px-3 py-2 space-y-1"
                  >
                    <div class="flex items-center gap-2 flex-wrap">
                      <span
                        class="m3-tag"
                        :class="rule.action === 'delete' ? 'm3-tag-error' : 'm3-tag-primary'"
                      >
                        {{ actionLabel(rule.action) }}
                      </span>
                      <span class="type-body-s font-mono break-all">{{ rule.key }}</span>
                    </div>
                    <div class="type-body-s font-mono text-on-surface-variant break-all">
                      {{ ruleTarget(rule) }}
                    </div>
                    <p v-if="rule.summary" class="type-body-s text-on-surface-variant">
                      {{ rule.summary }}
                    </p>
                  </div>
                </div>
              </div>

              <div
                v-else-if="decodePreview && !decodePreview.ok"
                data-testid="import-error"
                class="m3-note m3-note-error"
              >
                <AlertCircle />
                <span>{{ decodeErrorText }}</span>
              </div>
            </template>

            <!-- Enable after import -->
            <div class="m3-list">
              <div class="m3-list-item justify-between">
                <div class="min-w-0 flex-1">
                  <div class="m3-list-headline">{{ t('presetImport.enableLabel') }}</div>
                  <div class="m3-list-supporting">
                    {{ t('presetImport.enableSupport') }}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="enableAfterImport"
                  data-testid="import-enable-toggle"
                  class="m3-switch"
                  @click="enableAfterImport = !enableAfterImport"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>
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
              data-testid="import-submit-btn"
              :disabled="saving || !canSubmit"
              class="m3-btn m3-btn-filled"
              @click="handleSubmit"
            >
              <Upload />
              <span>{{ saving ? t('presetImport.submitSaving') : t('presetImport.submit') }}</span>
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
