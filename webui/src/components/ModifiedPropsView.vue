<script setup lang="ts">
import { computed, reactive } from 'vue';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  MinusCircle,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Zap,
} from 'lucide-vue-next';
import {
  STAGES,
  type LiveMatchStatus,
  type ManualRule,
  type Preset,
  type PropAction,
  type ResolvedRule,
  type Stage,
  type WorkspaceStageItem,
} from '../core/types';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/types';
import { STAGE_META_MAP } from '../utils/stages';

const props = defineProps<{
  stageItems: Record<Stage, WorkspaceStageItem[]>;
  manualRules: ManualRule[];
  presets: Preset[];
  saving?: boolean;
}>();

const emit = defineEmits<{
  toggleManualRule: [ruleId: string];
  editManualRule: [rule: ManualRule];
  deleteManualRule: [ruleId: string];
  editPreset: [preset: Preset];
  revertRule: [stage: Stage, key: string];
  applyLive: [rule: ResolvedRule];
}>();

const { t } = useI18n();

const expandedStages = reactive<Record<Stage, boolean>>({
  'post-fs-data': true,
  service: true,
  'boot-completed': true,
  'post-unlock': true,
});

function toggleStageExpand(stage: Stage): void {
  expandedStages[stage] = !expandedStages[stage];
}

const manualRuleById = computed(() => {
  const map = new Map<string, ManualRule>();
  for (const r of props.manualRules) {
    map.set(r.id, r);
  }
  return map;
});

const presetById = computed(() => {
  const map = new Map<string, Preset>();
  for (const p of props.presets) {
    map.set(p.id, p);
  }
  return map;
});

const disabledManualByStage = computed(() => {
  const out: Record<Stage, ManualRule[]> = {
    'post-fs-data': [],
    service: [],
    'boot-completed': [],
    'post-unlock': [],
  };
  for (const r of props.manualRules) {
    if (!r.enabled) out[r.stage].push(r);
  }
  return out;
});

const totalActiveCount = computed(() =>
  STAGES.reduce((sum, s) => sum + props.stageItems[s].length, 0),
);

const totalDisabledCount = computed(() =>
  STAGES.reduce((sum, s) => sum + disabledManualByStage.value[s].length, 0),
);

const isAllEmpty = computed(
  () => totalActiveCount.value === 0 && totalDisabledCount.value === 0,
);

function formatOriginText(item: WorkspaceStageItem): string {
  if (!item.origin) return t('modified.originUnknown');
  if (!item.origin.exists) return t('modified.originAbsent');
  return item.origin.value === '' ? t('common.emptyValue') : item.origin.value;
}

function formatRuleTarget(rule: { action: string; value?: string }): string {
  if (rule.action === 'delete') return t('common.deleteProperty');
  return (rule.value ?? '') === '' ? t('common.emptyValue') : (rule.value ?? '');
}

const ACTION_LABEL_KEYS: Record<PropAction, MessageKey> = {
  set: 'common.action.set',
  modify: 'common.action.modify',
  create: 'common.action.create',
  delete: 'common.action.delete',
};

const LIVE_STATUS_META: Record<LiveMatchStatus, { labelKey: MessageKey; toneClass: string }> = {
  matched: { labelKey: 'modified.live.matched', toneClass: 'm3-tag-success' },
  skipped_not_exists: { labelKey: 'modified.live.skippedNotExists', toneClass: '' },
  skipped_already_exists: { labelKey: 'modified.live.skippedAlreadyExists', toneClass: '' },
  unmatched: { labelKey: 'modified.live.unmatched', toneClass: 'm3-tag-warning' },
};

function actionLabel(action: PropAction): string {
  return t(ACTION_LABEL_KEYS[action]);
}

function liveStatusMeta(status: LiveMatchStatus): { label: string; toneClass: string } {
  const meta = LIVE_STATUS_META[status];
  return { label: t(meta.labelKey), toneClass: meta.toneClass };
}

function formatSourceLabel(rule: ResolvedRule): string {
  if (rule.sourceKind === 'manual') return t('modified.sourceManual');
  return t('modified.sourcePreset', { name: rule.sourceName || rule.sourceId });
}

function handleEditWinner(rule: ResolvedRule): void {
  if (rule.sourceKind === 'manual') {
    const manual = manualRuleById.value.get(rule.id);
    if (manual) emit('editManualRule', manual);
    return;
  }
  const preset = presetById.value.get(rule.sourceId);
  if (preset) emit('editPreset', preset);
}
</script>

<template>
  <div class="h-full overflow-y-auto px-4 pt-4 pb-24 space-y-4" data-testid="view-modified-props">
    <!-- Empty State -->
    <div
      v-if="isAllEmpty"
      data-testid="modified-empty-state"
      class="m3-empty"
    >
      <div class="m3-empty-icon">
        <SlidersHorizontal />
      </div>
      <p class="m3-empty-title">{{ t('modified.emptyTitle') }}</p>
      <p class="m3-empty-text">
        {{ t('modified.emptyText') }}
      </p>
    </div>

    <template v-else>
      <!-- Summary -->
      <div class="flex items-center justify-between gap-3 px-4 py-3 rounded-m3-lg bg-surface-container-low">
        <p class="type-body-m text-on-surface-variant">
          {{ t('modified.activeCount', { count: totalActiveCount }) }}
        </p>
        <span v-if="totalDisabledCount > 0" class="type-body-s text-on-surface-variant tabular-nums">
          {{ t('modified.disabledCount', { count: totalDisabledCount }) }}
        </span>
      </div>

      <!-- 4 Collapsible Stage Groups -->
      <section
        v-for="stage in STAGES"
        :key="stage"
        :data-testid="`stage-group-${stage}`"
        class="space-y-2"
      >
        <button
          type="button"
          :data-testid="`stage-toggle-${stage}`"
          :aria-expanded="expandedStages[stage]"
          class="w-full px-4 py-3 rounded-m3-lgi bg-surface-container-low flex items-center justify-between gap-3 text-left m3-state transition-colors"
          @click="toggleStageExpand(stage)"
        >
          <div class="flex items-center gap-3 min-w-0">
            <ChevronDown
              v-if="expandedStages[stage]"
              class="size-5 text-on-surface-variant shrink-0"
            />
            <ChevronRight v-else class="size-5 text-on-surface-variant shrink-0" />
            <div class="min-w-0">
              <div class="type-title-m text-on-surface">
                {{ STAGE_META_MAP[stage].label }}
              </div>
              <p class="type-body-s text-on-surface-variant truncate mt-0.5">
                {{ t(STAGE_META_MAP[stage].descriptionKey) }}
              </p>
            </div>
          </div>
          <span
            class="m3-tag tabular-nums shrink-0"
            :class="stageItems[stage].length > 0 ? 'm3-tag-primary' : ''"
          >
            {{ stageItems[stage].length }}
          </span>
        </button>

        <div v-if="expandedStages[stage]" class="m3-list">
          <div
            v-if="stageItems[stage].length === 0 && disabledManualByStage[stage].length === 0"
            class="m3-list-item justify-center py-5 type-body-m text-on-surface-variant"
          >
            {{ t('modified.noChanges') }}
          </div>

          <!-- Active Winning Rules -->
          <div
            v-for="item in stageItems[stage]"
            :key="item.rule.id"
            :data-testid="`modified-rule-${item.rule.id}`"
            class="m3-list-item flex-col items-stretch gap-3"
          >
            <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div class="min-w-0 flex-1 space-y-1.5">
                <!-- Prop Key -->
                <div class="type-title-s font-mono text-on-surface break-all">
                  {{ item.rule.key }}
                </div>

                <p
                  v-if="item.rule.summary"
                  :data-testid="`rule-summary-${item.rule.id}`"
                  class="type-body-s text-on-surface-variant"
                >
                  {{ item.rule.summary }}
                </p>

                <!-- Origin -> Target Diff -->
                <div class="flex items-center gap-1.5 flex-wrap type-body-s font-mono">
                  <span
                    class="text-on-surface-variant break-all"
                    :class="{ italic: !item.origin || !item.origin.exists }"
                  >
                    {{ formatOriginText(item) }}
                  </span>
                  <ArrowRight class="size-3.5 text-on-surface-variant shrink-0" />
                  <span
                    class="font-semibold break-all"
                    :class="item.rule.action === 'delete' ? 'text-error' : 'text-primary'"
                  >
                    {{ formatRuleTarget(item.rule) }}
                  </span>
                </div>

                <!-- Tags Row -->
                <div class="flex items-center gap-1.5 flex-wrap pt-0.5">
                  <span
                    :data-testid="`rule-action-${item.rule.id}`"
                    class="m3-tag"
                  >
                    {{ actionLabel(item.rule.action) }}
                  </span>
                  <span
                    :data-testid="`rule-source-${item.rule.id}`"
                    class="m3-tag"
                    :class="item.rule.sourceKind === 'manual' ? 'm3-tag-secondary' : 'm3-tag-tertiary'"
                  >
                    {{ formatSourceLabel(item.rule) }}
                  </span>
                  <span
                    :data-testid="`rule-live-status-${item.rule.id}`"
                    class="m3-tag"
                    :class="liveStatusMeta(item.liveStatus).toneClass"
                  >
                    <CheckCircle2 v-if="item.liveStatus === 'matched'" />
                    <Clock v-else-if="item.liveStatus === 'unmatched'" />
                    <MinusCircle v-else />
                    <span>{{ liveStatusMeta(item.liveStatus).label }}</span>
                  </span>
                  <span
                    v-if="item.rule.priority !== 0"
                    :data-testid="`rule-priority-${item.rule.id}`"
                    class="m3-tag tabular-nums"
                  >
                    {{ t('modified.priority', { priority: item.rule.priority }) }}
                  </span>
                </div>
              </div>

              <!-- Actions -->
              <div class="flex items-center justify-end gap-1.5 shrink-0">
                <button
                  v-if="item.rule.sourceKind === 'manual'"
                  type="button"
                  role="switch"
                  :aria-checked="true"
                  :data-testid="`rule-toggle-${item.rule.id}`"
                  :title="t('modified.toggleDisable')"
                  :aria-label="t('modified.toggleDisable')"
                  class="m3-switch mr-1"
                  :disabled="saving"
                  @click="emit('toggleManualRule', item.rule.id)"
                >
                  <span class="m3-switch-thumb" />
                </button>

                <button
                  v-if="item.liveStatus === 'unmatched'"
                  type="button"
                  :data-testid="`rule-apply-live-${item.rule.id}`"
                  :title="t('modified.applyLive')"
                  :aria-label="t('modified.applyLive')"
                  class="m3-icon-btn m3-icon-btn-sm m3-icon-btn-tonal"
                  :disabled="saving"
                  @click="emit('applyLive', item.rule)"
                >
                  <Zap />
                </button>

                <button
                  type="button"
                  :data-testid="`rule-edit-${item.rule.id}`"
                  :title="item.rule.sourceKind === 'manual' ? t('modified.edit') : t('modified.editPreset')"
                  :aria-label="item.rule.sourceKind === 'manual' ? t('modified.edit') : t('modified.editPreset')"
                  class="m3-icon-btn m3-icon-btn-sm"
                  @click="handleEditWinner(item.rule)"
                >
                  <Edit3 />
                </button>

                <button
                  type="button"
                  :data-testid="`rule-revert-${item.rule.id}`"
                  :title="t('modified.revert')"
                  :aria-label="t('modified.revert')"
                  class="m3-icon-btn m3-icon-btn-sm m3-icon-btn-danger"
                  :disabled="saving"
                  @click="emit('revertRule', stage, item.rule.key)"
                >
                  <RotateCcw />
                </button>
              </div>
            </div>

            <!-- Overridden Conflict Notice -->
            <div
              v-if="item.overriddenRules.length > 0"
              :data-testid="`overridden-rules-${stage}-${item.rule.key}`"
              class="m3-note m3-note-warning"
            >
              <AlertTriangle />
              <div class="min-w-0 flex-1 space-y-1">
                <p class="type-label-l">
                  {{ t('modified.overriddenNotice', { count: item.overriddenRules.length }) }}
                </p>
                <div
                  v-for="ov in item.overriddenRules"
                  :key="ov.id"
                  class="flex items-center gap-2 flex-wrap type-body-s font-mono opacity-90"
                >
                  <span v-if="ov.priority !== 0">{{ t('modified.priority', { priority: ov.priority }) }}</span>
                  <span>{{ formatSourceLabel(ov) }}</span>
                  <span>→</span>
                  <span class="break-all">{{ formatRuleTarget(ov) }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Disabled Manual Rules in this Stage -->
          <div
            v-for="disabledRule in disabledManualByStage[stage]"
            :key="disabledRule.id"
            :data-testid="`disabled-rule-${disabledRule.id}`"
            class="m3-list-item !bg-surface-container-low opacity-75 flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <div class="type-title-s font-mono text-on-surface-variant break-all line-through">
                {{ disabledRule.key }}
              </div>
              <p
                v-if="disabledRule.summary"
                :data-testid="`rule-summary-${disabledRule.id}`"
                class="type-body-s text-on-surface-variant"
              >
                {{ disabledRule.summary }}
              </p>
              <div class="type-body-s font-mono text-on-surface-variant break-all">
                {{ formatRuleTarget(disabledRule) }}
              </div>
              <div class="flex items-center gap-1.5 flex-wrap pt-0.5">
                <span
                  :data-testid="`rule-action-${disabledRule.id}`"
                  class="m3-tag"
                >
                  {{ actionLabel(disabledRule.action) }}
                </span>
                <span class="m3-tag">{{ t('modified.disabledTag') }}</span>
                <span v-if="disabledRule.priority !== 0" class="m3-tag tabular-nums">
                  {{ t('modified.priority', { priority: disabledRule.priority }) }}
                </span>
              </div>
            </div>

            <div class="flex items-center justify-end gap-1.5 shrink-0">
              <button
                type="button"
                role="switch"
                :aria-checked="false"
                :data-testid="`rule-toggle-${disabledRule.id}`"
                :title="t('modified.reenable')"
                :aria-label="t('modified.reenable')"
                class="m3-switch mr-1"
                :disabled="saving"
                @click="emit('toggleManualRule', disabledRule.id)"
              >
                <span class="m3-switch-thumb" />
              </button>
              <button
                type="button"
                :data-testid="`rule-edit-${disabledRule.id}`"
                :title="t('modified.edit')"
                :aria-label="t('modified.edit')"
                class="m3-icon-btn m3-icon-btn-sm"
                @click="emit('editManualRule', disabledRule)"
              >
                <Edit3 />
              </button>
              <button
                type="button"
                :data-testid="`rule-delete-${disabledRule.id}`"
                :title="t('modified.delete')"
                :aria-label="t('modified.delete')"
                class="m3-icon-btn m3-icon-btn-sm m3-icon-btn-danger"
                :disabled="saving"
                @click="emit('deleteManualRule', disabledRule.id)"
              >
                <Trash2 />
              </button>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
