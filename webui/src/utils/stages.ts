import type { MessageKey } from '../i18n/types';
import { STAGES, type PropEntry, type Stage } from '../core/types';

export interface StageMeta {
  id: Stage;
  /** Canonical English stage name shown to users. */
  label: string;
  /** Compact name for chips / tags. */
  shortLabel: string;
  /** Message key for the one-sentence explanation of when this stage runs. */
  descriptionKey: MessageKey;
  /** Message key for what this timing is typically good for. */
  timingHintKey: MessageKey;
}

export const STAGE_META_MAP: Record<Stage, StageMeta> = {
  'post-fs-data': {
    id: 'post-fs-data',
    label: 'post-fs-data',
    shortLabel: 'post-fs-data',
    descriptionKey: 'stages.postFsData.description',
    timingHintKey: 'stages.postFsData.timingHint',
  },
  service: {
    id: 'service',
    label: 'service',
    shortLabel: 'service',
    descriptionKey: 'stages.service.description',
    timingHintKey: 'stages.service.timingHint',
  },
  'boot-completed': {
    id: 'boot-completed',
    label: 'boot-completed',
    shortLabel: 'boot-completed',
    descriptionKey: 'stages.bootCompleted.description',
    timingHintKey: 'stages.bootCompleted.timingHint',
  },
  'post-unlock': {
    id: 'post-unlock',
    label: 'post-unlock',
    shortLabel: 'post-unlock',
    descriptionKey: 'stages.postUnlock.description',
    timingHintKey: 'stages.postUnlock.timingHint',
  },
};

/** Alias kept for callers that refer to the stage metadata map as STAGE_META. */
export const STAGE_META = STAGE_META_MAP;

export const STAGE_META_LIST: StageMeta[] = STAGES.map((stage) => STAGE_META_MAP[stage]);

/** Message key for the notice shown when persist is forced off in post-fs-data. */
export const POST_FS_DATA_PERSIST_NOTICE_KEY: MessageKey = 'stages.postFsDataPersistNotice';

export const ALL_PREFIX_ID = 'all';
export const OTHER_PREFIX_ID = '__other__';

export interface PrefixFilterOption {
  id: string;
  /** Fallback label (English); UI should prefer labelKey when present. */
  label: string;
  /** Message key for labels that require localization (all / other). */
  labelKey?: MessageKey;
  prefix: string;
  count: number;
}

export type DynamicPrefixFilter = PrefixFilterOption;

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Resolve a prefix filter chip label using the provided translator. */
export function resolvePrefixFilterLabel(
  filter: PrefixFilterOption,
  translateKey: (key: MessageKey) => string,
): string {
  return filter.labelKey ? translateKey(filter.labelKey) : filter.label;
}

/** Build dynamic first-level prefix filter chips from available properties. */
export function buildDynamicPrefixFilters(
  items: readonly PropEntry[],
): DynamicPrefixFilter[] {
  const counts = new Map<string, number>();
  let otherCount = 0;

  for (const item of items) {
    const dotIdx = item.key.indexOf('.');
    if (dotIdx === -1) {
      otherCount += 1;
    } else {
      const prefix = item.key.slice(0, dotIdx + 1);
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
  }

  const dynamic: DynamicPrefixFilter[] = Array.from(counts.entries()).map(
    ([prefix, count]) => ({
      id: prefix,
      label: prefix,
      prefix,
      count,
    }),
  );

  if (otherCount > 0) {
    dynamic.push({
      id: OTHER_PREFIX_ID,
      label: 'Other',
      labelKey: 'allProps.filterOther',
      prefix: '',
      count: otherCount,
    });
  }

  dynamic.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    const aOther = a.id === OTHER_PREFIX_ID;
    const bOther = b.id === OTHER_PREFIX_ID;
    if (aOther !== bOther) return aOther ? 1 : -1;
    return compareAscii(a.label, b.label);
  });

  return [
    {
      id: ALL_PREFIX_ID,
      label: 'All',
      labelKey: 'allProps.filterAll',
      prefix: '',
      count: items.length,
    },
    ...dynamic,
  ];
}

export function matchesPrefixFilter(key: string, filterId: string): boolean {
  if (filterId === ALL_PREFIX_ID) return true;
  if (filterId === OTHER_PREFIX_ID) return !key.includes('.');
  return key.startsWith(filterId);
}
