import db from '../../db/connection.js'
import { getSiteCapabilities, setDirectoryEnabled } from './site-capabilities.service.js'
import { isInviteOnboardingEnabled } from '../invite/invite.service.js'
import { getStatsEnabled, getStatsMode, setStatsEnabled, setStatsMode, type StatsMode } from '../tracking/tracking.service.js'
import { writeAdminAction } from '../compliance/compliance.service.js'
import type { OnboardingMode } from '../setup/setup.service.js'

// ============================================
// REQ-045 §7 / T17：站长站点预设与站点配置中心服务
//
// 安全铁律：
// - 预设切换与恢复默认仅更新站点级能力键（directory_enabled / onboarding_mode /
//   stats_mode / stats_enabled / site_preset），绝不改动既有画师账号、成员资格、
//   公开主页可见性或管理员归属。
// - 每次变更在单事务内写 admin_actions 审计留痕（带前后值差），可追踪可回退。
// - 当前 preset 由实时能力值交叉匹配得出，绝不伪报已失效的预设名。
// ============================================

export const SITE_PRESET_IDS = ['personal', 'studio', 'platform'] as const
export type SitePresetId = (typeof SITE_PRESET_IDS)[number]
export type SitePresetResolution = SitePresetId | 'custom'

export interface SiteConfigValues {
  directoryEnabled: boolean
  onboardingMode: OnboardingMode
  statsMode: StatsMode
  statsEnabled: boolean
}

export interface SitePresetDefinition {
  id: SitePresetId
  values: SiteConfigValues
}

export interface SiteConfigItemDescriptor {
  key: keyof SiteConfigValues
  current: boolean | string
  defaultValue: boolean | string
  effectiveTiming: 'immediate'
  isDefault: boolean
}

export interface SiteConfigSnapshot {
  preset: SitePresetResolution
  values: SiteConfigValues
  defaults: SiteConfigValues
  items: SiteConfigItemDescriptor[]
  presets: SitePresetDefinition[]
}

export const SITE_CONFIG_DEFAULTS: Readonly<SiteConfigValues> = Object.freeze({
  directoryEnabled: true,
  onboardingMode: 'invite',
  statsMode: 'hidden',
  statsEnabled: false
})

export const SITE_PRESETS: readonly SitePresetDefinition[] = Object.freeze([
  {
    id: 'personal',
    values: { directoryEnabled: false, onboardingMode: 'manual', statsMode: 'off', statsEnabled: false }
  },
  {
    id: 'studio',
    values: { directoryEnabled: true, onboardingMode: 'invite', statsMode: 'hidden', statsEnabled: false }
  },
  {
    id: 'platform',
    values: { directoryEnabled: true, onboardingMode: 'invite', statsMode: 'on', statsEnabled: true }
  }
])

function upsertPlatformConfig(key: string, value: string): void {
  db.prepare(`
    INSERT INTO platform_config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value)
}

function readCurrentValues(): SiteConfigValues {
  const { directoryEnabled } = getSiteCapabilities()
  const onboardingMode: OnboardingMode = isInviteOnboardingEnabled() ? 'invite' : 'manual'
  const statsMode = getStatsMode()
  const statsEnabled = getStatsEnabled()
  return { directoryEnabled, onboardingMode, statsMode, statsEnabled }
}

function valuesMatch(a: SiteConfigValues, b: SiteConfigValues): boolean {
  return a.directoryEnabled === b.directoryEnabled
    && a.onboardingMode === b.onboardingMode
    && a.statsMode === b.statsMode
    && a.statsEnabled === b.statsEnabled
}

function resolvePreset(values: SiteConfigValues): SitePresetResolution {
  const matched = SITE_PRESETS.find(item => valuesMatch(item.values, values))
  return matched ? matched.id : 'custom'
}

function formatDiff(before: SiteConfigValues, after: SiteConfigValues): string {
  const keys: Array<keyof SiteConfigValues> = ['directoryEnabled', 'onboardingMode', 'statsMode', 'statsEnabled']
  const diffs: string[] = []
  for (const key of keys) {
    if (before[key] !== after[key]) {
      diffs.push(`${key}: ${String(before[key])} → ${String(after[key])}`)
    }
  }
  return diffs.length ? diffs.join('; ') : 'no-op'
}

function writeValues(next: SiteConfigValues, presetTag: SitePresetResolution): void {
  setDirectoryEnabled(next.directoryEnabled)
  upsertPlatformConfig('onboarding_mode', next.onboardingMode)
  setStatsMode(next.statsMode)
  setStatsEnabled(next.statsEnabled)
  upsertPlatformConfig('site_preset', presetTag)
}

export function getSiteConfigSnapshot(): SiteConfigSnapshot {
  const values = readCurrentValues()
  const keys: Array<keyof SiteConfigValues> = ['directoryEnabled', 'onboardingMode', 'statsMode', 'statsEnabled']
  const items: SiteConfigItemDescriptor[] = keys.map(key => ({
    key,
    current: values[key],
    defaultValue: SITE_CONFIG_DEFAULTS[key],
    effectiveTiming: 'immediate',
    isDefault: values[key] === SITE_CONFIG_DEFAULTS[key]
  }))
  return {
    preset: resolvePreset(values),
    values,
    defaults: { ...SITE_CONFIG_DEFAULTS },
    items,
    presets: SITE_PRESETS.map(p => ({ id: p.id, values: { ...p.values } }))
  }
}

export function applySitePreset(
  presetId: SitePresetId,
  actorArtistId: number,
  ip: string
): SiteConfigSnapshot {
  const target = SITE_PRESETS.find(item => item.id === presetId)
  if (!target) {
    throw new Error(`Unknown site preset: ${presetId}`)
  }
  return db.transaction(() => {
    const before = readCurrentValues()
    writeValues(target.values, presetId)
    writeAdminAction(
      actorArtistId,
      'site_preset_apply',
      'site',
      0,
      `preset=${presetId} | ${formatDiff(before, target.values)}`,
      ip
    )
    return getSiteConfigSnapshot()
  })()
}

export function resetSiteConfigToDefaults(actorArtistId: number, ip: string): SiteConfigSnapshot {
  return db.transaction(() => {
    const before = readCurrentValues()
    const defaults = { ...SITE_CONFIG_DEFAULTS }
    writeValues(defaults, resolvePreset(defaults))
    writeAdminAction(
      actorArtistId,
      'site_config_reset',
      'site',
      0,
      formatDiff(before, defaults),
      ip
    )
    return getSiteConfigSnapshot()
  })()
}
