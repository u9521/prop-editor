import { translate } from '../i18n/core';
import type { Locale, MessageKey } from '../i18n/types';
import type { BuiltinTemplate, BuiltinTemplateRule, Preset, PresetRule } from './types';

const HIDE_BOOTLOADER_STATUS_ID = 'hide_bootloader_status';

interface TemplateRuleSeed {
  key: string;
  value: string;
  summaryKey: MessageKey;
}

const HIDE_BOOTLOADER_STATUS_RULE_SEEDS: readonly TemplateRuleSeed[] = [
  {
    key: 'ro.boot.vbmeta.device_state',
    value: 'locked',
    summaryKey: 'template.hideBootloaderStatus.rule.vbmetaDeviceState',
  },
  {
    key: 'ro.boot.verifiedbootstate',
    value: 'green',
    summaryKey: 'template.hideBootloaderStatus.rule.verifiedBootState',
  },
  {
    key: 'ro.boot.flash.locked',
    value: '1',
    summaryKey: 'template.hideBootloaderStatus.rule.flashLocked',
  },
  {
    key: 'ro.boot.veritymode',
    value: 'enforcing',
    summaryKey: 'template.hideBootloaderStatus.rule.verityMode',
  },
  {
    key: 'ro.boot.warranty_bit',
    value: '0',
    summaryKey: 'template.hideBootloaderStatus.rule.bootWarrantyBit',
  },
  {
    key: 'ro.warranty_bit',
    value: '0',
    summaryKey: 'template.hideBootloaderStatus.rule.systemWarrantyBit',
  },
  {
    key: 'ro.debuggable',
    value: '0',
    summaryKey: 'template.hideBootloaderStatus.rule.debuggable',
  },
  {
    key: 'ro.force.debuggable',
    value: '0',
    summaryKey: 'template.hideBootloaderStatus.rule.forceDebuggable',
  },
  {
    key: 'ro.secure',
    value: '1',
    summaryKey: 'template.hideBootloaderStatus.rule.secure',
  },
  {
    key: 'ro.adb.secure',
    value: '1',
    summaryKey: 'template.hideBootloaderStatus.rule.adbSecure',
  },
  {
    key: 'ro.build.type',
    value: 'user',
    summaryKey: 'template.hideBootloaderStatus.rule.buildType',
  },
  {
    key: 'ro.build.tags',
    value: 'release-keys',
    summaryKey: 'template.hideBootloaderStatus.rule.buildTags',
  },
  {
    key: 'ro.vendor.boot.warranty_bit',
    value: '0',
    summaryKey: 'template.hideBootloaderStatus.rule.vendorBootWarrantyBit',
  },
  {
    key: 'ro.vendor.warranty_bit',
    value: '0',
    summaryKey: 'template.hideBootloaderStatus.rule.vendorWarrantyBit',
  },
  {
    key: 'vendor.boot.vbmeta.device_state',
    value: 'locked',
    summaryKey: 'template.hideBootloaderStatus.rule.vendorVbmetaDeviceState',
  },
  {
    key: 'vendor.boot.verifiedbootstate',
    value: 'green',
    summaryKey: 'template.hideBootloaderStatus.rule.vendorVerifiedBootState',
  },
  {
    key: 'sys.oem_unlock_allowed',
    value: '0',
    summaryKey: 'template.hideBootloaderStatus.rule.oemUnlockAllowed',
  },
  {
    key: 'ro.secureboot.lockstate',
    value: 'locked',
    summaryKey: 'template.hideBootloaderStatus.rule.miuiSecureBootLockState',
  },
  {
    key: 'ro.boot.realmebootstate',
    value: 'green',
    summaryKey: 'template.hideBootloaderStatus.rule.realmeBootState',
  },
  {
    key: 'ro.boot.realme.lockstate',
    value: '1',
    summaryKey: 'template.hideBootloaderStatus.rule.realmeLockState',
  },
  {
    key: 'ro.bootmode',
    value: 'unknown',
    summaryKey: 'template.hideBootloaderStatus.rule.bootMode',
  },
  {
    key: 'ro.boot.bootmode',
    value: 'unknown',
    summaryKey: 'template.hideBootloaderStatus.rule.bootBootMode',
  },
  {
    key: 'vendor.boot.bootmode',
    value: 'unknown',
    summaryKey: 'template.hideBootloaderStatus.rule.vendorBootMode',
  },
];

const HIDE_BOOTLOADER_STATUS_RULES: readonly BuiltinTemplateRule[] =
  HIDE_BOOTLOADER_STATUS_RULE_SEEDS.map((seed, index) => ({
    id: `${HIDE_BOOTLOADER_STATUS_ID}_r_${String(index + 1).padStart(2, '0')}`,
    stage: 'boot-completed',
    key: seed.key,
    action: 'modify',
    value: seed.value,
    persist: false,
    priority: 0,
    summaryKey: seed.summaryKey,
  }));

/** Extensible catalog of built-in preset templates with locale-independent message keys. */
export const BUILTIN_TEMPLATES: readonly BuiltinTemplate[] = [
  {
    id: HIDE_BOOTLOADER_STATUS_ID,
    nameKey: 'template.hideBootloaderStatus.name',
    descriptionKey: 'template.hideBootloaderStatus.description',
    enabled: true,
    rules: HIDE_BOOTLOADER_STATUS_RULES,
  },
];

export interface TemplateMeta {
  id: string;
  name: string;
  description: string;
  ruleCount: number;
}

/** Find a built-in template by id. */
export function findBuiltinTemplate(templateId: string): BuiltinTemplate | undefined {
  return BUILTIN_TEMPLATES.find((item) => item.id === templateId);
}

/** Resolve localized template name/description/rule count for list previews. */
export function resolveTemplateMeta(template: BuiltinTemplate, locale: Locale): TemplateMeta {
  return {
    id: template.id,
    name: translate(locale, template.nameKey),
    description: translate(locale, template.descriptionKey),
    ruleCount: template.rules.length,
  };
}

/** Materialize a built-in template into an independent, editable Preset in the given locale. */
export function materializeTemplatePreset(template: BuiltinTemplate, locale: Locale): Preset {
  const name = translate(locale, template.nameKey);
  const description = translate(locale, template.descriptionKey);
  const rules: PresetRule[] = template.rules.map((rule) => ({
    id: rule.id,
    stage: rule.stage,
    key: rule.key,
    action: rule.action,
    ...(rule.action !== 'delete' ? { value: rule.value ?? '' } : {}),
    persist: rule.persist,
    priority: rule.priority,
    summary: translate(locale, rule.summaryKey),
  }));
  return {
    id: template.id,
    name,
    description,
    enabled: template.enabled,
    rules,
  };
}

/** Alias for materializeTemplatePreset; returns a deep-cloned editable Preset. */
export function cloneTemplatePreset(template: BuiltinTemplate, locale: Locale): Preset {
  return materializeTemplatePreset(template, locale);
}
