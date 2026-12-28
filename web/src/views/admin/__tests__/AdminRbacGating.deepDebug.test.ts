import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { defineComponent } from 'vue'
import zhCN from '../../../locales/zh-CN'

const h = vi.hoisted(() => ({
  getStats: vi.fn(),
  getArtists: vi.fn(),
  getHealth: vi.fn(),
  getMessages: vi.fn(),
  deleteMessage: vi.fn(),
  lookupDelivery: vi.fn(),
  getTrackingSummary: vi.fn(),
  getTrackingConfig: vi.fn(),
  setTrackingConfig: vi.fn(),
  setStatsEnabled: vi.fn(),
  stepUpStatus: vi.fn(),
  validateSession: vi.fn(),
  push: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  ElMessageBox: { confirm: vi.fn(() => Promise.resolve('confirm')) }
}))

vi.mock('../../../api/index', () => ({
  adminApi: {
    getStats: h.getStats,
    getArtists: h.getArtists,
    getHealth: h.getHealth,
    getMessages: h.getMessages,
    deleteMessage: h.deleteMessage,
    lookupDelivery: h.lookupDelivery,
    getTrackingSummary: h.getTrackingSummary,
    getTrackingConfig: h.getTrackingConfig,
    setTrackingConfig: h.setTrackingConfig,
    setStatsEnabled: h.setStatsEnabled
  },
  stepUpApi: {
    status: h.stepUpStatus
  }
}))

vi.mock('../../../composables/useSessionGuard', () => ({
  useSessionGuard: () => ({ validateSession: h.validateSession })
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/admin/roles', meta: { adminPermission: 'roles:manage' } }),
  useRouter: () => ({ push: h.push })
}))

vi.mock('../../../components/admin/ActivityFeed.vue', () => ({
  default: { name: 'ActivityFeed', template: '<div class="activity-feed-stub" />' }
}))

vi.mock('../../../components/admin/StepUpDialog.vue', () => ({
  default: {
    name: 'StepUpDialog',
    props: { modelValue: Boolean },
    template: '<div class="stepup-stub" />'
  }
}))

import AdminDashboard from '../AdminDashboard.vue'
import AdminDelivery from '../AdminDelivery.vue'
import TrackingAnalytics from '../TrackingAnalytics.vue'
import AdminLayout from '../../../components/admin/AdminLayout.vue'
import { useArtistStore } from '../../../stores/artist'
import type { AdminPermission, AdminPrivacyScopes, AdminRole } from '../../../api/types'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

const globalStubs = {
  'el-card': { template: '<section class="el-card-stub"><slot name="header" /><slot /></section>' },
  'el-button': {
    props: { disabled: Boolean, loading: Boolean, nativeType: String },
    emits: ['click'],
    template: '<button :type="nativeType || \'button\'" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  'el-input': {
    props: { modelValue: String, disabled: Boolean },
    emits: ['update:modelValue'],
    template: '<input :value="modelValue" :disabled="disabled" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  'el-switch': {
    props: { modelValue: Boolean, disabled: Boolean },
    template: '<input type="checkbox" class="el-switch-stub" :checked="modelValue" :disabled="disabled" />'
  },
  'el-radio-group': {
    props: { modelValue: String, disabled: Boolean },
    template: '<div class="el-radio-group-stub" :data-disabled="String(disabled)"><slot /></div>'
  },
  'el-radio': { template: '<span class="el-radio-stub"><slot /></span>' },
  'el-select': { template: '<select><slot /></select>' },
  'el-option': { template: '<option />' },
  'el-table': { template: '<div class="el-table-stub"><slot /></div>' },
  'el-table-column': { template: '<div />' },
  'el-tag': { template: '<span class="el-tag-stub"><slot /></span>' },
  'el-empty': { template: '<div class="el-empty-stub" />' },
  'el-skeleton': { template: '<div class="el-skeleton-stub" />' },
  'el-pagination': { template: '<div />' },
  'el-container': { template: '<div><slot /></div>' },
  'el-aside': { template: '<aside><slot /></aside>' },
  'el-header': { template: '<header><slot /></header>' },
  'el-main': { template: '<main><slot /></main>' },
  'el-drawer': { template: '<div><slot /></div>' },
  'el-icon': { template: '<i />' }
}

function seedRole(role: AdminRole, permissions: AdminPermission[], privacy: AdminPrivacyScopes, sessionVerified = true) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useArtistStore()
  store.isAdmin = true
  store.loggedIn = true
  store.sessionVerified = sessionVerified
  store.setAdminAccess({ role, permissions, privacy })
  return { pinia, store }
}

describe('深度 Debug 第一批：前端 RBAC 竞态消除与权限门控回归', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }))
    })
    h.getStats.mockResolvedValue({ totalArtists: 2, totalOrders: 10, activeOrders: 3, totalRevenueCents: 0 })
    h.getArtists.mockResolvedValue([])
    h.getHealth.mockResolvedValue({ checks: [], generatedAt: new Date().toISOString() })
    h.getMessages.mockResolvedValue([
      { id: 1, artist_id: 2, artist_name: '画师甲', nickname: '访客', content: '加油', status: 'approved', created_at: '2026-12-27 10:00:00' }
    ])
    h.getTrackingSummary.mockResolvedValue({ total: 10, funnel: [], byName: [], byDay: [] })
    h.getTrackingConfig.mockResolvedValue({ statsMode: 'hidden', statsEnabled: true })
    h.stepUpStatus.mockResolvedValue({ verified: true })
    h.validateSession.mockResolvedValue(true)
  })

  it('P1-9(AdminDashboard): sysadmin 不拉留言、operator 不拉健康检查、observer 看留言但不渲染删除按钮', async () => {
    // sysadmin：有 system:health，无 reports:read/content:moderate
    const sys = seedRole('sysadmin', ['dashboard:read', 'artists:read', 'system:health'], { privateOrders: false, contacts: false, files: false })
    const wSys = mount(AdminDashboard, { global: { plugins: [sys.pinia, i18n], stubs: globalStubs, mocks: { $router: { push: h.push } } } })
    await flushPromises()
    expect(h.getHealth).toHaveBeenCalledTimes(1)
    expect(h.getMessages).not.toHaveBeenCalled()
    expect(wSys.find('.gb-card').exists()).toBe(false)
    wSys.unmount()

    vi.clearAllMocks()
    h.getStats.mockResolvedValue({ totalArtists: 2, totalOrders: 10, activeOrders: 3, totalRevenueCents: 0 })
    h.getArtists.mockResolvedValue([])
    h.getMessages.mockResolvedValue([
      { id: 1, artist_id: 2, artist_name: '画师甲', nickname: '访客', content: '加油', status: 'approved', created_at: '2026-12-27 10:00:00' }
    ])

    // operator：有 reports:read + content:moderate，无 system:health
    const op = seedRole('operator', ['dashboard:read', 'artists:read', 'reports:read', 'content:moderate'], { privateOrders: false, contacts: false, files: false })
    const wOp = mount(AdminDashboard, { global: { plugins: [op.pinia, i18n], stubs: globalStubs, mocks: { $router: { push: h.push } } } })
    await flushPromises()
    expect(h.getHealth).not.toHaveBeenCalled()
    expect(h.getMessages).toHaveBeenCalledTimes(1)
    expect(wOp.find('.health-sum-card').exists()).toBe(false)
    expect(wOp.find('.gb-row button').exists()).toBe(true)
    wOp.unmount()

    vi.clearAllMocks()
    h.getStats.mockResolvedValue({ totalArtists: 2, totalOrders: 10, activeOrders: 3, totalRevenueCents: 0 })
    h.getArtists.mockResolvedValue([])
    h.getHealth.mockResolvedValue({ checks: [], generatedAt: new Date().toISOString() })
    h.getMessages.mockResolvedValue([
      { id: 1, artist_id: 2, artist_name: '画师甲', nickname: '访客', content: '加油', status: 'approved', created_at: '2026-12-27 10:00:00' }
    ])

    // observer：有 reports:read 但无 content:moderate → 看列表不渲染删除按钮
    const obs = seedRole('observer', ['dashboard:read', 'artists:read', 'reports:read', 'system:health'], { privateOrders: false, contacts: false, files: false })
    const wObs = mount(AdminDashboard, { global: { plugins: [obs.pinia, i18n], stubs: globalStubs, mocks: { $router: { push: h.push } } } })
    await flushPromises()
    expect(wObs.find('.gb-card').exists()).toBe(true)
    expect(wObs.find('.gb-row button').exists()).toBe(false)
    wObs.unmount()
  })

  it('P1-8(AdminLayout): 冷刷新 stepUp 早于 validateSession 返回时，不得抢先挂载无权子路由', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useArtistStore()
    store.isAdmin = true
    store.loggedIn = true
    store.sessionVerified = false // 冷刷新未水合

    let resolveValidate!: (v: boolean) => void
    h.validateSession.mockImplementation(() => new Promise<boolean>(r => { resolveValidate = r }))
    h.stepUpStatus.mockResolvedValue({ verified: true })

    const childMounted = vi.fn()
    const DummyProtectedChild = defineComponent({
      setup() {
        childMounted()
        return () => null
      }
    })

    const w = mount(AdminLayout, {
      global: {
        plugins: [pinia, i18n],
        stubs: {
          ...globalStubs,
          'router-view': {
            template: '<div><slot :Component="child" /></div>',
            data: () => ({ child: DummyProtectedChild })
          }
        },
        mocks: { $route: { path: '/admin/roles', meta: { adminPermission: 'roles:manage' } }, $router: { push: h.push } }
      }
    })

    // stepUp 已经完成，但 validateSession 尚在途中：子路由绝不可挂载
    await flushPromises()
    expect(childMounted).not.toHaveBeenCalled()
    expect(w.find('.stepup-probe-pending').exists()).toBe(true)

    // validateSession 返回 observer（无 roles:manage）：子路由仍不可挂载
    store.setAdminAccess({ role: 'observer', permissions: ['dashboard:read'], privacy: { privateOrders: false, contacts: false, files: false } })
    store.sessionVerified = true
    resolveValidate(true)
    await flushPromises()
    expect(childMounted).not.toHaveBeenCalled()
    w.unmount()
  })

  it('P1-11 & P2-9: TrackingAnalytics 对无 analytics:write 角色禁用开关；AdminDelivery 明确提示缺少 files 隐私边界', async () => {
    const obs = seedRole('observer', ['dashboard:read', 'analytics:read'], { privateOrders: false, contacts: false, files: false })
    const wTrack = mount(TrackingAnalytics, { global: { plugins: [obs.pinia, i18n], stubs: globalStubs } })
    await flushPromises()
    expect((wTrack.find('.el-switch-stub').element as HTMLInputElement).disabled).toBe(true)
    expect(wTrack.find('.el-radio-group-stub').attributes('data-disabled')).toBe('true')
    wTrack.unmount()

    const supNoFiles = seedRole('support', ['dashboard:read', 'delivery:read', 'delivery:reissue'], { privateOrders: false, contacts: false, files: false })
    const wDel = mount(AdminDelivery, { global: { plugins: [supNoFiles.pinia, i18n], stubs: globalStubs } })
    await flushPromises()
    expect(wDel.text()).toContain(zhCN.errors.ADMIN_PRIVACY_SCOPE_REQUIRED)
    await wDel.find('input').setValue('ORD-001')
    await wDel.find('form').trigger('submit')
    await flushPromises()
    expect(h.lookupDelivery).not.toHaveBeenCalled()
    wDel.unmount()
  })
})
