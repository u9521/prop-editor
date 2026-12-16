<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { Check, Languages, MonitorSmartphone, X } from 'lucide-vue-next';
import { resolveSystemLocale } from '../../i18n/core';
import { useI18n } from '../../i18n/index';
import type { Locale, LocaleOption, LocalePreference, MessageKey } from '../../i18n/types';
import { useSheetDrag } from '../../composables/useSheetDrag';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const { t, localePreference, supportedLocales, setLocalePreference } = useI18n();

const { sheetRef, sheetStyle, sheetClass, scrimStyle, scrimClass } = useSheetDrag({
  open: () => props.open,
  onClose: () => emit('close'),
});

const LOCALE_NAME_KEYS: Record<Locale, MessageKey> = {
  'zh-CN': 'language.zhCN',
  en: 'language.en',
};

const systemLocale = ref<Locale>(resolveSystemLocale());

function refreshSystemLocale(): void {
  systemLocale.value = resolveSystemLocale();
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open) {
    emit('close');
  }
}

function handleLanguageChange(): void {
  refreshSystemLocale();
}

watch(
  () => props.open,
  (isOpen) => {
    if (typeof window === 'undefined') return;
    if (isOpen) {
      refreshSystemLocale();
      window.addEventListener('keydown', handleKeydown);
      window.addEventListener('languagechange', handleLanguageChange);
    } else {
      window.removeEventListener('keydown', handleKeydown);
      window.removeEventListener('languagechange', handleLanguageChange);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown);
    window.removeEventListener('languagechange', handleLanguageChange);
  }
});

function nativeNameOf(code: Locale): string {
  return supportedLocales.find((option) => option.code === code)?.nativeName ?? code;
}

const systemSubtitle = computed(() =>
  t('language.systemCurrent', { language: nativeNameOf(systemLocale.value) }),
);

function optionSubtitle(option: LocaleOption): string {
  const localized = t(LOCALE_NAME_KEYS[option.code]);
  return localized === option.nativeName ? '' : localized;
}

function isSelected(value: LocalePreference): boolean {
  return localePreference.value === value;
}

function selectPreference(value: LocalePreference): void {
  setLocalePreference(value);
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <Transition name="m3-sheet">
      <div
        v-if="open"
        data-testid="language-picker-modal"
        class="fixed inset-0 z-[60] flex items-end md:items-center justify-center"
      >
        <div class="m3-scrim" :class="scrimClass" :style="scrimStyle" @click="emit('close')" />
        <section
          ref="sheetRef"
          class="m3-sheet"
          :class="sheetClass"
          :style="sheetStyle"
          role="dialog"
          aria-modal="true"
          aria-labelledby="language-picker-title"
        >
          <div class="m3-sheet-handle" />
          <header class="m3-sheet-header">
            <div class="flex-1 min-w-0">
              <h2 id="language-picker-title" class="m3-sheet-title">
                {{ t('language.title') }}
              </h2>
              <p class="m3-sheet-subtitle">
                {{ t('language.subtitle') }}
              </p>
            </div>
            <button
              type="button"
              data-testid="language-picker-close-btn"
              class="m3-icon-btn -mr-2"
              :aria-label="t('common.close')"
              @click="emit('close')"
            >
              <X />
            </button>
          </header>

          <div class="m3-sheet-body pb-6">
            <div class="m3-list" role="radiogroup" aria-labelledby="language-picker-title">
              <button
                type="button"
                role="radio"
                :aria-checked="isSelected('system')"
                data-testid="language-option-system"
                class="m3-list-item justify-between gap-3"
                :class="
                  isSelected('system')
                    ? 'bg-secondary-container text-on-secondary-container'
                    : ''
                "
                @click="selectPreference('system')"
              >
                <div class="flex items-center gap-3 min-w-0 flex-1">
                  <MonitorSmartphone class="w-5 h-5 shrink-0" />
                  <div class="flex-1 min-w-0">
                    <div
                      class="type-body-l font-medium"
                      :class="
                        isSelected('system')
                          ? 'text-on-secondary-container'
                          : 'text-on-surface'
                      "
                    >
                      {{ t('language.system') }}
                    </div>
                    <div
                      class="type-body-s mt-0.5"
                      :class="
                        isSelected('system')
                          ? 'text-on-secondary-container/80'
                          : 'text-on-surface-variant'
                      "
                    >
                      {{ systemSubtitle }}
                    </div>
                  </div>
                </div>
                <span
                  class="inline-flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors"
                  :class="
                    isSelected('system')
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline text-transparent'
                  "
                  aria-hidden="true"
                >
                  <Check v-if="isSelected('system')" class="size-3.5" />
                </span>
              </button>

              <button
                v-for="option in supportedLocales"
                :key="option.code"
                type="button"
                role="radio"
                :aria-checked="isSelected(option.code)"
                :data-testid="`language-option-${option.code}`"
                class="m3-list-item justify-between gap-3"
                :class="
                  isSelected(option.code)
                    ? 'bg-secondary-container text-on-secondary-container'
                    : ''
                "
                @click="selectPreference(option.code)"
              >
                <div class="flex items-center gap-3 min-w-0 flex-1">
                  <Languages class="w-5 h-5 shrink-0" />
                  <div class="flex-1 min-w-0">
                    <div
                      class="type-body-l font-medium"
                      :class="
                        isSelected(option.code)
                          ? 'text-on-secondary-container'
                          : 'text-on-surface'
                      "
                    >
                      {{ option.nativeName }}
                    </div>
                    <div
                      v-if="optionSubtitle(option)"
                      class="type-body-s mt-0.5"
                      :class="
                        isSelected(option.code)
                          ? 'text-on-secondary-container/80'
                          : 'text-on-surface-variant'
                      "
                    >
                      {{ optionSubtitle(option) }}
                    </div>
                  </div>
                </div>
                <span
                  class="inline-flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors"
                  :class="
                    isSelected(option.code)
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline text-transparent'
                  "
                  aria-hidden="true"
                >
                  <Check v-if="isSelected(option.code)" class="size-3.5" />
                </span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
