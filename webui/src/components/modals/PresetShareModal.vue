<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { Check, Copy, Download, FolderDown, X } from 'lucide-vue-next';
import { PresetCodec } from '../../core/codec';
import type { Preset, PresetFormat } from '../../core/types';
import { useSheetDrag } from '../../composables/useSheetDrag';
import { useI18n } from '../../i18n/index';
import type { MessageKey } from '../../i18n/types';
import { copyToClipboard } from '../../utils/clipboard';

const props = defineProps<{
  open: boolean;
  preset: Preset | null;
  exportToDownloads: (filename: string, content: string) => Promise<string>;
}>();

const emit = defineEmits<{
  close: [];
  toast: [message: string, tone?: 'info' | 'success' | 'error'];
}>();

const { t, formatError } = useI18n();

const { sheetRef, sheetStyle, sheetClass, scrimStyle, scrimClass } = useSheetDrag({
  open: () => props.open,
  onClose: () => emit('close'),
});

const format = ref<PresetFormat>('share');
const copied = ref(false);
const exportingDevice = ref(false);
const blobUrl = ref<string>('');

const FORMAT_OPTIONS: Array<{ id: PresetFormat; labelKey: MessageKey; ext: string }> = [
  { id: 'share', labelKey: 'presetShare.format.share', ext: 'share.txt' },
  { id: 'json', labelKey: 'presetShare.format.json', ext: 'json' },
  { id: 'prop', labelKey: 'presetShare.format.prop', ext: 'prop' },
];

const exportedText = computed(() => {
  if (!props.preset) return '';
  return PresetCodec.encodePreset(props.preset, format.value);
});

const filename = computed(() => {
  const base = (props.preset?.id || 'preset').replace(/[^a-zA-Z0-9._-]+/g, '_');
  const ext = FORMAT_OPTIONS.find((f) => f.id === format.value)?.ext ?? 'txt';
  return `${base}.${ext}`;
});

function revokeBlob(): void {
  if (blobUrl.value && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    URL.revokeObjectURL(blobUrl.value);
    blobUrl.value = '';
  }
}

watch(
  () => [props.open, exportedText.value] as const,
  ([isOpen, content]) => {
    revokeBlob();
    if (!isOpen || !content || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return;
    }
    const mime = format.value === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8';
    blobUrl.value = URL.createObjectURL(new Blob([content], { type: mime }));
  },
  { immediate: true },
);

onUnmounted(() => {
  revokeBlob();
});

async function handleCopy(): Promise<void> {
  if (!exportedText.value) return;
  const ok = await copyToClipboard(exportedText.value);
  if (ok) {
    copied.value = true;
    emit('toast', t('presetShare.copied'), 'success');
    setTimeout(() => {
      copied.value = false;
    }, 1500);
  } else {
    emit('toast', t('toast.copyFailedManual'), 'error');
  }
}

async function handleDeviceExport(): Promise<void> {
  if (!exportedText.value || exportingDevice.value) return;
  exportingDevice.value = true;
  try {
    await props.exportToDownloads(filename.value, exportedText.value);
    emit('toast', t('toast.savedToDownloads'), 'success');
  } catch (err) {
    const msg = formatError(err);
    emit('toast', t('toast.presetShareSaveFailed', { message: msg }), 'error');
  } finally {
    exportingDevice.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="m3-sheet">
      <div
        v-if="open && preset"
        data-testid="preset-share-modal"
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
              <h2 class="m3-sheet-title">{{ t('presetShare.title') }}</h2>
              <p class="m3-sheet-subtitle truncate">
                {{ t('presetShare.subtitle', { name: preset.name, count: preset.rules.length }) }}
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

          <div
            class="m3-sheet-body space-y-4"
            style="padding-bottom: calc(20px + var(--safe-bottom, 0px))"
          >
            <!-- Format Switcher -->
            <div class="m3-connected" role="group" :aria-label="t('presetShare.formatAria')">
              <button
                v-for="opt in FORMAT_OPTIONS"
                :key="opt.id"
                type="button"
                :data-testid="`export-format-${opt.id}`"
                :aria-pressed="format === opt.id"
                class="m3-connected-item"
                @click="format = opt.id"
              >
                {{ t(opt.labelKey) }}
              </button>
            </div>

            <!-- Read-only Content Preview -->
            <textarea
              :value="exportedText"
              readonly
              rows="8"
              data-testid="export-content-preview"
              class="m3-code w-full p-4 border-0 outline-none resize-none select-all focus:shadow-[inset_0_0_0_2px_var(--md-primary)]"
            />

            <!-- Actions -->
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="export-copy-btn"
                class="m3-btn m3-btn-filled flex-1"
                @click="handleCopy"
              >
                <Check v-if="copied" />
                <Copy v-else />
                <span>{{ copied ? t('presetShare.copied') : t('presetShare.copy') }}</span>
              </button>

              <button
                type="button"
                data-testid="export-device-btn"
                :disabled="exportingDevice"
                class="m3-btn m3-btn-tonal flex-1"
                @click="handleDeviceExport"
              >
                <FolderDown />
                <span>{{ exportingDevice ? t('presetShare.saving') : t('presetShare.saveToDownloads') }}</span>
              </button>

              <a
                :href="blobUrl || '#'"
                :download="filename"
                data-testid="export-download-link"
                class="m3-btn m3-btn-outlined"
              >
                <Download />
                <span>{{ t('presetShare.downloadFile') }}</span>
              </a>
            </div>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
