<script setup lang="ts">
import { ref } from 'vue';
import { Edit3, Layers, Plus, Share2, Trash2, Upload } from 'lucide-vue-next';
import { STAGES, type Preset, type Stage } from '../core/types';
import { useI18n } from '../i18n';
import { STAGE_META_MAP } from '../utils/stages';

defineProps<{
  presets: Preset[];
  saving?: boolean;
}>();

const emit = defineEmits<{
  createPreset: [];
  importPreset: [];
  togglePreset: [presetId: string];
  editPreset: [preset: Preset];
  sharePreset: [preset: Preset];
  deletePreset: [presetId: string];
}>();

const { t } = useI18n();

const confirmDeleteId = ref<string | null>(null);

function summarizeStages(preset: Preset): Array<{ stage: Stage; count: number }> {
  const counts = new Map<Stage, number>();
  for (const r of preset.rules) {
    counts.set(r.stage, (counts.get(r.stage) ?? 0) + 1);
  }
  return STAGES.filter((s) => (counts.get(s) ?? 0) > 0).map((s) => ({
    stage: s,
    count: counts.get(s) ?? 0,
  }));
}

function confirmDelete(presetId: string): void {
  confirmDeleteId.value = null;
  emit('deletePreset', presetId);
}
</script>

<template>
  <div class="h-full overflow-y-auto px-4 pt-4 pb-24 space-y-4" data-testid="view-presets">
    <!-- Action Toolbar -->
    <div class="flex items-center justify-between gap-3">
      <div class="type-body-m text-on-surface-variant">
        {{ t('presets.count', { count: presets.length }) }}
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          data-testid="import-preset-btn"
          class="m3-btn m3-btn-tonal"
          @click="emit('importPreset')"
        >
          <Upload />
          <span>{{ t('presets.import') }}</span>
        </button>
        <button
          type="button"
          data-testid="new-preset-btn"
          class="m3-btn m3-btn-filled"
          @click="emit('createPreset')"
        >
          <Plus />
          <span>{{ t('presets.new') }}</span>
        </button>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-if="presets.length === 0"
      data-testid="presets-empty-state"
      class="m3-empty"
    >
      <div class="m3-empty-icon">
        <Layers />
      </div>
      <p class="m3-empty-title">{{ t('presets.emptyTitle') }}</p>
      <p class="m3-empty-text">
        {{ t('presets.emptyText') }}
      </p>
      <div class="flex items-center justify-center gap-3 mt-2 flex-wrap">
        <button
          type="button"
          class="m3-btn m3-btn-tonal"
          @click="emit('importPreset')"
        >
          <Upload />
          <span>{{ t('presets.import') }}</span>
        </button>
        <button
          type="button"
          class="m3-btn m3-btn-filled"
          @click="emit('createPreset')"
        >
          <Plus />
          <span>{{ t('presets.new') }}</span>
        </button>
      </div>
    </div>

    <!-- Preset Cards -->
    <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <article
        v-for="preset in presets"
        :key="preset.id"
        :data-testid="`preset-card-${preset.id}`"
        class="m3-card p-4 flex flex-col gap-3 transition-colors"
        :class="preset.enabled ? '!bg-surface-container-high' : 'opacity-85'"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="type-title-m text-on-surface truncate">
                {{ preset.name }}
              </h3>
              <span
                class="m3-tag tabular-nums"
                :class="preset.enabled ? 'm3-tag-secondary' : ''"
              >
                {{ t('presets.ruleCount', { count: preset.rules.length }) }}
              </span>
            </div>
            <p class="type-body-m text-on-surface-variant mt-1 line-clamp-2">
              {{ preset.description || t('presets.noDescription') }}
            </p>
          </div>

          <!-- Enable Toggle -->
          <button
            type="button"
            role="switch"
            :aria-checked="preset.enabled"
            :aria-label="preset.enabled ? t('presets.disableAria', { name: preset.name }) : t('presets.enableAria', { name: preset.name })"
            :data-testid="`preset-toggle-${preset.id}`"
            :disabled="saving"
            class="m3-switch"
            @click="emit('togglePreset', preset.id)"
          >
            <span class="m3-switch-thumb" />
          </button>
        </div>

        <!-- Stage Breakdown Tags -->
        <div v-if="preset.rules.length > 0" class="flex items-center gap-1.5 flex-wrap">
          <span
            v-for="item in summarizeStages(preset)"
            :key="item.stage"
            class="m3-tag tabular-nums"
          >
            {{ STAGE_META_MAP[item.stage].shortLabel }} ×{{ item.count }}
          </span>
        </div>

        <!-- Card Actions -->
        <div class="pt-1 flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1">
            <button
              type="button"
              :data-testid="`preset-edit-${preset.id}`"
              class="m3-btn m3-btn-text"
              @click="emit('editPreset', preset)"
            >
              <Edit3 />
              <span>{{ t('presets.edit') }}</span>
            </button>
            <button
              type="button"
              :data-testid="`preset-share-${preset.id}`"
              class="m3-btn m3-btn-text"
              @click="emit('sharePreset', preset)"
            >
              <Share2 />
              <span>{{ t('presets.share') }}</span>
            </button>
          </div>

          <div v-if="confirmDeleteId === preset.id" class="flex items-center gap-1.5">
            <button
              type="button"
              class="m3-btn m3-btn-sm m3-btn-text"
              @click="confirmDeleteId = null"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              type="button"
              :data-testid="`preset-delete-confirm-${preset.id}`"
              :disabled="saving"
              class="m3-btn m3-btn-sm m3-btn-danger"
              @click="confirmDelete(preset.id)"
            >
              {{ t('presets.confirmDelete') }}
            </button>
          </div>
          <button
            v-else
            type="button"
            :data-testid="`preset-delete-${preset.id}`"
            class="m3-btn m3-btn-danger-text"
            @click="confirmDeleteId = preset.id"
          >
            <Trash2 />
            <span>{{ t('presets.delete') }}</span>
          </button>
        </div>
      </article>
    </div>
  </div>
</template>
