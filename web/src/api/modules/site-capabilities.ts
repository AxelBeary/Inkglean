import { getJson, putJson } from './http'

interface SiteCapabilities {
  directoryEnabled: boolean
}

type CapabilityListener = (capabilities: SiteCapabilities) => void
const listeners = new Set<CapabilityListener>()
let publicRequest: Promise<SiteCapabilities> | undefined
let revision = 0
let latest: SiteCapabilities | undefined

function validate(value: SiteCapabilities): SiteCapabilities {
  if (typeof value?.directoryEnabled !== 'boolean') throw new Error('Invalid site capabilities')
  return value
}

function publicCapabilities(): Promise<SiteCapabilities> {
  if (publicRequest) return publicRequest
  const started = revision
  const request = getJson<SiteCapabilities>('/public/capabilities', { redirectOnUnauthorized: false })
    .then(value => {
      // 管理员保存后的响应优先。旧请求的成功或失败都不能覆盖更新后的开关。
      if (started !== revision && latest) return latest
      latest = validate(value)
      return latest
    }, error => {
      if (started !== revision && latest) return latest
      throw error
    })
  publicRequest = request
  void request.then(() => {
    // 仅复用在途及当前任务的结果，合并同次恢复事件。下一目的地仍重新请求。
    setTimeout(() => { if (publicRequest === request) publicRequest = undefined }, 0)
  }, () => {
    if (publicRequest === request) publicRequest = undefined
  })
  return request
}

export type SitePresetId = 'personal' | 'studio' | 'platform'
export type SitePresetResolution = SitePresetId | 'custom'
export type SiteStatsMode = 'off' | 'hidden' | 'on'
export type SiteOnboardingMode = 'invite' | 'manual'

export interface SiteConfigValues {
  directoryEnabled: boolean
  onboardingMode: SiteOnboardingMode
  statsMode: SiteStatsMode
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

function broadcastDirectoryCapability(directoryEnabled: boolean): SiteCapabilities {
  const value = validate({ directoryEnabled })
  ++revision
  latest = value
  publicRequest = undefined
  for (const listener of listeners) listener(value)
  return value
}

export const siteCapabilitiesApi = {
  public: publicCapabilities,
  get: () => getJson<SiteCapabilities>('/admin/site-capabilities'),
  async update(directoryEnabled: boolean) {
    const value = validate(await putJson<SiteCapabilities>('/admin/site-capabilities', { directoryEnabled }))
    return broadcastDirectoryCapability(value.directoryEnabled)
  },
  subscribe(listener: CapabilityListener) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
}

export const siteConfigApi = {
  get: () => getJson<SiteConfigSnapshot>('/admin/site-config'),
  async applyPreset(preset: SitePresetId) {
    const snapshot = await putJson<SiteConfigSnapshot>('/admin/site-config/preset', { preset })
    broadcastDirectoryCapability(snapshot.values.directoryEnabled)
    return snapshot
  },
  async reset() {
    const snapshot = await putJson<SiteConfigSnapshot>('/admin/site-config/reset', {})
    broadcastDirectoryCapability(snapshot.values.directoryEnabled)
    return snapshot
  }
}

export const publicStatusApi = {
  get: () => getJson<import('../types/admin').PublicStatusSnapshot>('/public/status', { redirectOnUnauthorized: false })
}
