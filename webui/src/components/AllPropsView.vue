<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useVirtualizer } from '@tanstack/vue-virtual';
import { Check, CheckCircle2, ChevronRight, Regex, Search, X } from 'lucide-vue-next';
import { STAGES, type PropEntry, type Stage, type StageResolution } from '../core/types';
import { useI18n } from '../i18n';
import {
  buildDynamicPrefixFilters,
  matchesPrefixFilter,
  resolvePrefixFilterLabel,
} from '../utils/stages';

const props = defineProps<{
  items: PropEntry[];
  resolvedStages: Record<Stage, StageResolution>;
  loading?: boolean;
}>();

const emit = defineEmits<{
  selectProp: [entry: PropEntry];
}>();

const { t, formatError } = useI18n();

const searchQuery = ref('');
const regexMode = ref(false);
const prefixFilter = ref<string>('all');
const scrollParentRef = ref<HTMLElement | null>(null);

const prefixFilters = computed(() => buildDynamicPrefixFilters(props.items));

watch(prefixFilters, (filters) => {
  if (prefixFilter.value !== 'all' && !filters.some((f) => f.id === prefixFilter.value)) {
    prefixFilter.value = 'all';
  }
});

const compiledRegex = computed<{ regex: RegExp | null; error: string | null }>(() => {
  if (!regexMode.value) return { regex: null, error: null };
  const pattern = searchQuery.value.trim();
  if (!pattern) return { regex: null, error: null };
  try {
    return { regex: new RegExp(pattern, 'i'), error: null };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? formatError(err) : t('allProps.regexSyntaxError'),
    };
  }
});

const activeStageMap = computed(() => {
  const map = new Map<string, Stage[]>();
  for (const stage of STAGES) {
    for (const rule of props.resolvedStages[stage].active) {
      const list = map.get(rule.key);
      if (list) list.push(stage);
      else map.set(rule.key, [stage]);
    }
  }
  return map;
});

const filteredItems = computed<PropEntry[]>(() => {
  const query = searchQuery.value.trim();
  const lowerQuery = query.toLowerCase();
  const { regex, error } = compiledRegex.value;

  return props.items.filter((item) => {
    if (!matchesPrefixFilter(item.key, prefixFilter.value)) {
      return false;
    }
    if (!query) return true;
    if (regexMode.value) {
      if (error || !regex) return true;
      return regex.test(item.key) || regex.test(item.value);
    }
    return (
      item.key.toLowerCase().includes(lowerQuery) ||
      item.value.toLowerCase().includes(lowerQuery)
    );
  });
});

const virtualizerOptions = computed(() => ({
  count: filteredItems.value.length,
  getScrollElement: () => scrollParentRef.value,
  estimateSize: () => 70,
  overscan: 12,
}));

const rowVirtualizer = useVirtualizer(virtualizerOptions);

const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems());
const totalHeight = computed(() => rowVirtualizer.value.getTotalSize());

function measureRow(el: unknown): void {
  if (el instanceof HTMLElement) {
    rowVirtualizer.value.measureElement(el);
  }
}

function clearSearch(): void {
  searchQuery.value = '';
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0" data-testid="view-all-props">
    <!-- Search & Prefix Filters -->
    <div class="shrink-0 px-4 pt-3 pb-2 space-y-2.5 bg-surface">
      <div class="flex items-center gap-2">
        <div class="m3-search flex-1 min-w-0">
          <Search />
          <input
            v-model="searchQuery"
            type="text"
            data-testid="prop-search-input"
            :placeholder="regexMode ? t('allProps.regexPlaceholder') : t('allProps.searchPlaceholder')"
          />
          <button
            v-if="searchQuery"
            type="button"
            data-testid="prop-search-clear"
            class="m3-icon-btn -mr-2"
            :aria-label="t('allProps.clearSearch')"
            @click="clearSearch"
          >
            <X />
          </button>
        </div>

        <button
          type="button"
          data-testid="prop-regex-toggle"
          :aria-pressed="regexMode"
          :aria-label="t('allProps.regexToggle')"
          :title="t('allProps.regexToggleHint')"
          class="m3-icon-btn"
          @click="regexMode = !regexMode"
        >
          <Regex />
        </button>
      </div>

      <p
        v-if="compiledRegex.error"
        data-testid="prop-regex-error"
        class="type-body-s text-error px-1"
      >
        {{ t('allProps.regexError', { error: compiledRegex.error }) }}
      </p>

      <div class="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
        <button
          v-for="chip in prefixFilters"
          :key="chip.id"
          type="button"
          :data-testid="`prefix-filter-${chip.id}`"
          class="m3-chip"
          :class="{ 'is-selected': prefixFilter === chip.id }"
          :aria-pressed="prefixFilter === chip.id"
          @click="prefixFilter = chip.id"
        >
          <Check v-if="prefixFilter === chip.id" />
          <span>{{ resolvePrefixFilterLabel(chip, t) }}</span>
          <span class="type-label-m font-mono tabular-nums opacity-75">
            {{ chip.count }}
          </span>
        </button>
      </div>

      <div class="px-1">
        <span
          data-testid="prop-count-badge"
          class="type-body-s font-mono text-on-surface-variant tabular-nums"
        >
          {{ filteredItems.length }} / {{ items.length }}
        </span>
      </div>
    </div>

    <!-- Virtualized List -->
    <div
      ref="scrollParentRef"
      data-testid="props-virtual-list"
      class="flex-1 min-h-0 overflow-y-auto px-4 pt-1 pb-24"
    >
      <div
        v-if="loading && items.length === 0"
        class="flex flex-col items-center justify-center gap-4 py-16"
      >
        <div class="m3-loading-contained">
          <div class="m3-loading" />
        </div>
        <p class="type-body-m text-on-surface-variant">{{ t('allProps.loading') }}</p>
      </div>

      <div
        v-else-if="filteredItems.length === 0"
        data-testid="props-empty-state"
        class="m3-empty"
      >
        <div class="m3-empty-icon">
          <Search />
        </div>
        <h3 class="m3-empty-title">{{ t('allProps.emptyTitle') }}</h3>
        <p class="m3-empty-text">
          {{ t('allProps.emptyText') }}
        </p>
      </div>

      <div
        v-else
        class="relative w-full"
        :style="{ height: `${totalHeight}px` }"
      >
        <div
          v-for="vRow in virtualRows"
          :key="filteredItems[vRow.index]?.key ?? vRow.index"
          :ref="measureRow"
          :data-index="vRow.index"
          class="absolute top-0 left-0 w-full"
          :class="vRow.index < filteredItems.length - 1 ? 'pb-[2px]' : ''"
          :style="{ transform: `translateY(${vRow.start}px)` }"
        >
          <button
            v-if="filteredItems[vRow.index]"
            type="button"
            data-testid="prop-row"
            :data-prop-key="filteredItems[vRow.index].key"
            class="m3-list-item justify-between"
            :class="{
              'is-first': vRow.index === 0,
              'is-last': vRow.index === filteredItems.length - 1,
            }"
            @click="emit('selectProp', filteredItems[vRow.index])"
          >
            <div class="min-w-0 flex-1 space-y-0.5">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="type-body-m font-mono font-medium text-on-surface break-all">
                  {{ filteredItems[vRow.index].key }}
                </span>
                <span
                  v-if="activeStageMap.has(filteredItems[vRow.index].key)"
                  class="m3-tag m3-tag-primary"
                >
                  <CheckCircle2 />
                  <span>{{ t('allProps.modifiedTag') }}</span>
                </span>
              </div>
              <div class="type-body-s font-mono text-on-surface-variant truncate">
                {{ filteredItems[vRow.index].value === '' ? t('common.emptyValue') : filteredItems[vRow.index].value }}
              </div>
            </div>
            <ChevronRight class="w-5 h-5 text-on-surface-variant shrink-0" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
