<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { Check, ChevronRight, Monitor, Moon, Sun, X } from 'lucide-vue-next';
import { PropEngine } from '../../core/engine';
import type { PropDefaults } from '../../core/types';
import { useSheetDrag } from '../../composables/useSheetDrag';
import { useTheme, type ThemePreference } from '../../composables/useTheme';
import { useI18n } from '../../i18n/index';
import type { Locale, MessageKey } from '../../i18n/types';
import LanguagePickerModal from './LanguagePickerModal.vue';

const THEME_OPTIONS: { value: ThemePreference; labelKey: MessageKey; icon: typeof Monitor }[] = [
  { value: 'system', labelKey: 'settings.theme.system', icon: Monitor },
  { value: 'light', labelKey: 'settings.theme.light', icon: Sun },
  { value: 'dark', labelKey: 'settings.theme.dark', icon: Moon },
];

const TIMEOUT_PRESETS: { value: number; labelKey: MessageKey }[] = [
  { value: 60, labelKey: 'settings.unlockTimeout.preset.1m' },
  { value: 180, labelKey: 'settings.unlockTimeout.preset.3m' },
  { value: 300, labelKey: 'settings.unlockTimeout.preset.5m' },
  { value: 600, labelKey: 'settings.unlockTimeout.preset.10m' },
  { value: 0, labelKey: 'settings.unlockTimeout.preset.forever' },
];

const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';
const appVersionCode = typeof __APP_VERSION_CODE__ === 'string' ? __APP_VERSION_CODE__ : '';
const moduleId = typeof __MODULE_ID__ === 'string' ? __MODULE_ID__ : '';

const props = defineProps<{
  open: boolean;
  defaults: PropDefaults;
  saving?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  save: [patch: PropDefaults];
}>();

const { t, formatMessage, activeLocale, localePreference, supportedLocales } = useI18n();

const { sheetRef, sheetStyle, sheetClass, scrimStyle, scrimClass } = useSheetDrag({
  open: () => props.open,
  onClose: () => emit('close'),
});

const unlockTimeoutInput = ref<number | string>(180);
const persistInput = ref(false);
const compactAfterBootInput = ref(true);
const languagePickerOpen = ref(false);

const {
  preference,
  monetEnabled,
  monetAvailable,
  monetActive,
  matchesSystemScheme,
  setTheme,
  setMonetEnabled,
} = useTheme();

const monetStatus = computed(() => {
  if (monetActive.value) {
    return {
      text: t('settings.monet.status.active'),
      toneClass: 'm3-tag-primary',
    };
  }
  if (!monetEnabled.value) {
    return {
      text: t('settings.monet.status.disabled'),
      toneClass: '',
    };
  }
  if (!monetAvailable.value) {
    return {
      text: t('settings.monet.status.unsupported'),
      toneClass: '',
    };
  }
  if (!matchesSystemScheme.value) {
    return {
      text: t('settings.monet.status.mismatch'),
      toneClass: 'm3-tag-warning',
    };
  }
  return {
    text: t('settings.monet.status.disabled'),
    toneClass: '',
  };
});

function localeNativeName(code: Locale): string {
  return supportedLocales.find((option) => option.code === code)?.nativeName ?? code;
}

const currentLanguageLabel = computed(() => {
  if (localePreference.value === 'system') {
    return `${t('language.system')} (${localeNativeName(activeLocale.value)})`;
  }
  return localeNativeName(localePreference.value);
});

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open && !languagePickerOpen.value) {
    emit('close');
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      languagePickerOpen.value = false;
    }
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
});

watch(
  () => [props.open, props.defaults] as const,
  ([isOpen, defaults]) => {
    if (!isOpen) return;
    unlockTimeoutInput.value = defaults.unlockTimeoutSec;
    persistInput.value = defaults.persist;
    compactAfterBootInput.value = defaults.compactAfterBoot;
  },
  { immediate: true },
);

const timeoutValidation = computed(() => {
  const error = PropEngine.validateUnlockTimeoutSec(
    typeof unlockTimeoutInput.value === 'number' ? unlockTimeoutInput.value : Number.NaN,
  );
  if (error) {
    return { valid: false, error: formatMessage(error) };
  }
  return { valid: true, error: '' };
});

function handleSave(): void {
  if (!timeoutValidation.value.valid) return;
  emit('save', {
    persist: persistInput.value,
    unlockTimeoutSec: Number(unlockTimeoutInput.value),
    compactAfterBoot: compactAfterBootInput.value,
  });
}
</script>

<template>
  <Teleport to="body">
    <Transition name="m3-sheet">
      <div
        v-if="open"
        data-testid="settings-modal"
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
          aria-labelledby="settings-modal-title"
        >
          <div class="m3-sheet-handle" />
          <header class="m3-sheet-header">
            <div class="flex-1 min-w-0">
              <h2 id="settings-modal-title" class="m3-sheet-title">
                {{ t('settings.title') }}
              </h2>
            </div>
            <button
              type="button"
              data-testid="settings-close-btn"
              class="m3-icon-btn -mr-2"
              :aria-label="t('common.close')"
              @click="emit('close')"
            >
              <X />
            </button>
          </header>

          <form class="m3-sheet-body space-y-2" @submit.prevent="handleSave">
            <!-- Appearance -->
            <h3 class="m3-section-title">{{ t('settings.section.appearance') }}</h3>
            <div class="m3-list">
              <div class="m3-list-item flex-col items-stretch gap-3">
                <div class="m3-list-headline">{{ t('settings.theme.label') }}</div>
                <div class="m3-connected" role="group" :aria-label="t('settings.theme.aria')">
                  <button
                    v-for="opt in THEME_OPTIONS"
                    :key="opt.value"
                    type="button"
                    :data-testid="`settings-theme-${opt.value}`"
                    class="m3-connected-item"
                    :aria-pressed="preference === opt.value"
                    @click="setTheme(opt.value)"
                  >
                    <component :is="opt.icon" />
                    <span>{{ t(opt.labelKey) }}</span>
                  </button>
                </div>
              </div>

              <div class="m3-list-item justify-between">
                <div class="flex-1 min-w-0 space-y-1.5">
                  <div class="m3-list-headline">{{ t('settings.monet.label') }}</div>
                  <p class="m3-list-supporting type-body-s">
                    {{ t('settings.monet.support') }}
                  </p>
                  <div>
                    <span
                      data-testid="settings-monet-status"
                      class="m3-tag"
                      :class="monetStatus.toneClass"
                    >
                      {{ monetStatus.text }}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="monetEnabled"
                  data-testid="settings-monet-toggle"
                  class="m3-switch"
                  @click="setMonetEnabled(!monetEnabled)"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>

              <button
                type="button"
                data-testid="settings-language-button"
                class="m3-list-item justify-between gap-3"
                :aria-label="t('settings.language.label')"
                @click="languagePickerOpen = true"
              >
                <div class="flex-1 min-w-0">
                  <div class="m3-list-headline">{{ t('settings.language.label') }}</div>
                  <p class="m3-list-supporting type-body-s mt-0.5">
                    {{ t('settings.language.support') }}
                  </p>
                </div>
                <span
                  data-testid="settings-language-current"
                  class="type-body-m text-on-surface-variant truncate max-w-[55%] text-right"
                >
                  {{ currentLanguageLabel }}
                </span>
                <ChevronRight class="w-5 h-5 shrink-0 text-on-surface-variant" />
              </button>
            </div>

            <!-- Defaults -->
            <h3 class="m3-section-title">{{ t('settings.section.defaults') }}</h3>
            <div class="m3-list">
              <div class="m3-list-item justify-between">
                <div class="flex-1 min-w-0">
                  <div class="m3-list-headline">{{ t('settings.defaultPersist.label') }}</div>
                  <p class="m3-list-supporting type-body-s mt-0.5">
                    {{ t('settings.defaultPersist.support') }}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="persistInput"
                  data-testid="settings-default-persist-toggle"
                  class="m3-switch"
                  @click="persistInput = !persistInput"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>
            </div>

            <!-- Boot -->
            <h3 class="m3-section-title">{{ t('settings.section.boot') }}</h3>
            <div class="m3-list">
              <div class="m3-list-item flex-col items-stretch gap-3">
                <div>
                  <div class="m3-list-headline">{{ t('settings.unlockTimeout.label') }}</div>
                  <p class="m3-list-supporting type-body-s mt-0.5">
                    {{ t('settings.unlockTimeout.support') }}
                  </p>
                </div>

                <div class="flex flex-wrap gap-2" role="group" :aria-label="t('settings.unlockTimeout.presetsAria')">
                  <button
                    v-for="preset in TIMEOUT_PRESETS"
                    :key="preset.value"
                    type="button"
                    :data-testid="`settings-timeout-preset-${preset.value}`"
                    class="m3-chip"
                    :aria-pressed="unlockTimeoutInput === preset.value"
                    @click="unlockTimeoutInput = preset.value"
                  >
                    <Check v-if="unlockTimeoutInput === preset.value" />
                    <span>{{ t(preset.labelKey) }}</span>
                  </button>
                </div>

                <div>
                  <div class="flex items-center gap-2.5">
                    <input
                      v-model.number="unlockTimeoutInput"
                      type="number"
                      min="0"
                      max="3600"
                      step="1"
                      data-testid="settings-timeout-input"
                      :aria-invalid="!timeoutValidation.valid ? 'true' : undefined"
                      :aria-label="t('settings.unlockTimeout.inputAria')"
                      class="m3-field m3-field-sm m3-field-mono w-32"
                    />
                    <span class="type-body-m text-on-surface-variant">
                      {{ unlockTimeoutInput === 0 ? t('settings.unlockTimeout.secondsForever') : t('settings.unlockTimeout.seconds') }}
                    </span>
                  </div>
                  <p
                    v-if="!timeoutValidation.valid"
                    data-testid="settings-timeout-error"
                    class="m3-field-error"
                  >
                    {{ timeoutValidation.error }}
                  </p>
                  <p v-else class="m3-field-support">
                    {{ t('settings.unlockTimeout.rangeHint') }}
                  </p>
                </div>
              </div>

              <div class="m3-list-item justify-between">
                <div class="flex-1 min-w-0">
                  <div class="m3-list-headline">{{ t('settings.compactAfterBoot.label') }}</div>
                  <p class="m3-list-supporting type-body-s mt-0.5">
                    {{ t('settings.compactAfterBoot.support') }}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="compactAfterBootInput"
                  data-testid="settings-compact-after-boot-toggle"
                  class="m3-switch"
                  @click="compactAfterBootInput = !compactAfterBootInput"
                >
                  <span class="m3-switch-thumb" />
                </button>
              </div>
            </div>

            <!-- About -->
            <h3 class="m3-section-title">{{ t('settings.section.about') }}</h3>
            <div class="m3-list" data-testid="settings-about-section">
              <div class="m3-list-item flex-col items-stretch gap-2.5">
                <div class="flex items-center justify-between gap-3 flex-wrap">
                  <div class="m3-list-headline">{{ t('common.appName') }}</div>
                  <span
                    data-testid="settings-about-version"
                    class="m3-tag m3-tag-secondary tabular-nums"
                  >
                    {{ appVersion }} ({{ appVersionCode }})
                  </span>
                </div>
                <p class="m3-list-supporting type-body-s">
                  {{ t('settings.about.description') }}
                </p>
                <div class="flex items-center justify-between gap-3 type-body-s">
                  <span class="text-on-surface-variant">{{ t('settings.about.moduleId') }}</span>
                  <span class="font-mono text-on-surface break-all">{{ moduleId }}</span>
                </div>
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
              data-testid="settings-save-btn"
              :disabled="saving || !timeoutValidation.valid"
              class="m3-btn m3-btn-filled"
              @click="handleSave"
            >
              {{ saving ? t('common.saving') : t('common.save') }}
            </button>
          </footer>
        </section>

        <LanguagePickerModal
          :open="languagePickerOpen"
          @close="languagePickerOpen = false"
        />
      </div>
    </Transition>
  </Teleport>
</template>
