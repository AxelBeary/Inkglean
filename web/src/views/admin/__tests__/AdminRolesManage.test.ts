import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'

const h = vi.hoisted(() => ({
  getRoles: vi.fn(),
  upsertRole: vi.fn(),
  revokeRole: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  confirm: vi.fn(() => Promise.resolve('confirm'))
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: vi.fn(), info: vi.fn() },
  ElMessageBox: { confirm: h.confirm }
}))

vi.mock('../../../api/index', () => ({
  adminApi: {
    getRoles: h.getRoles,
    upsertRole: h.upsertRole,
    revokeRole: h.revokeRole
  }
}))

vi.mock('../../../components/admin/StepUpDialog.vue', () => ({
  default: {
    name: 'StepUpDialog',
    props: { modelValue: Boolean, actionMode: Boolean },
    emits: ['update:modelValue', 'verified', 'cancel'],
    template: '<div class="stepup-stub" :data-open="String(modelValue)" />'
  }
}))

import AdminRolesManage from '../AdminRolesManage.vue'
import { useArtistStore } from '../../../stores/artist'
import type { AdminRolesSnapshot } from '../../../api/types'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

const SNAPSHOT: AdminRolesSnapshot = {
  roles: [
    { role: 'owner', assignable: false, permissions: ['dashboard:read', 'roles:manage'], defaultPrivacy: { privateOrders: true, contacts: true, files: true } },
    { role: 'sysadmin', assignable: true, permissions: ['dashboard:read', 'system:health'], defaultPrivacy: { privateOrders: false, contacts: false, files: false } },
    { role: 'operator', assignable: true, permissions: ['dashboard:read', 'content:manage'], defaultPrivacy: { privateOrders: false, contacts: false, files: false } },
    { role: 'user_manager', assignable: true, permissions: ['dashboard:read', 'artists:manage'], defaultPrivacy: { privateOrders: false, contacts: false, files: false } },
    { role: 'support', assignable: true, permissions: ['dashboard:read', 'orders:read'], defaultPrivacy: { privateOrders: false, contacts: false, files: false } },
    { role: 'observer', assignable: true, permissions: ['dashboard:read'], defaultPrivacy: { privateOrders: false, contacts: false, files: false } }
  ],
  owner: {
    artistId: 1,
    name: '站长大人',
    subdomain: 'owner',
    role: 'owner',
    isSiteOwner: true,
    privacy: { privateOrders: true, contacts: true, files: true },
    note: null,
    grantedBy: null,
    updatedAt: '2026-12-24T00:00:00Z'
  },
  members: [
    {
      artistId: 2,
      name: '客服同学',
      subdomain: 'support',
      role: 'support',
      isSiteOwner: false,
      privacy: { privateOrders: false, contacts: false, files: false },
      note: '周末值班',
      grantedBy: 1,
      updatedAt: '2026-12-24T00:00:00Z'
    }
  ],
  candidates: [
    { artistId: 3, name: '候选画师', subdomain: 'cand' }
  ]
}

const stubs = {
  'el-button': {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  'el-skeleton': { template: '<div class="skeleton" />' },
  'el-dialog': {
    props: ['modelValue', 'title'],
    template: '<div v-if="modelValue" class="dialog-stub"><slot /><slot name="footer" /></div>'
  },
  'el-form': { template: '<form><slot /></form>' },
  'el-form-item': { template: '<div class="form-item"><slot /></div>' },
  'el-select': {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<select :value="modelValue" @change="$emit(\'update:modelValue\', Number($event.target.value) || $event.target.value)"><slot /></select>'
  },
  'el-option': {
    props: ['label', 'value'],
    template: '<option :value="value">{{ label }}</option>'
  },
  'el-switch': {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
  },
  'el-input': {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  }
}

describe('REQ-045 Wave 8 (T16): AdminRolesManage 与前端 RBAC 权限过滤', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    h.getRoles.mockReset().mockResolvedValue(SNAPSHOT)
    h.upsertRole.mockReset()
    h.revokeRole.mockReset()
    h.msgSuccess.mockClear()
    h.msgError.mockClear()
    h.confirm.mockClear()
  })

  it('渲染六类预设角色卡、固定所有者卡与已授权成员隐私边界', async () => {
    const w = mount(AdminRolesManage, {
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()

    expect(w.findAll('[data-role-card]')).toHaveLength(6)
    expect(w.find('[data-testid="arm-owner-card"]').text()).toContain('站长大人')
    const memberCard = w.find('[data-member-id="2"]')
    expect(memberCard.exists()).toBe(true)
    expect(memberCard.text()).toContain('客服同学')
    expect(memberCard.findAll('.arm-chip--on')).toHaveLength(0)
    w.unmount()
  })

  it('授予角色遇到 401 STEP_UP_REQUIRED 时弹出二次验证并在验证后自动重试', async () => {
    const stepUpErr = Object.assign(new Error('need reauth'), { status: 401, code: 'STEP_UP_REQUIRED' })
    h.upsertRole
      .mockRejectedValueOnce(stepUpErr)
      .mockResolvedValueOnce({ member: SNAPSHOT.members[0], snapshot: SNAPSHOT })

    const w = mount(AdminRolesManage, {
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()

    await w.get('[data-testid="arm-add-btn"]').trigger('click')
    const saveBtn = w.findAll('.dialog-stub button').find(b => b.text() === zhCN.common.save)!
    await saveBtn.trigger('click')
    await flushPromises()

    expect(h.upsertRole).toHaveBeenCalledTimes(1)
    expect(h.upsertRole).toHaveBeenCalledWith(3, {
      role: 'observer',
      privacy: { privateOrders: false, contacts: false, files: false },
      note: null
    })
    expect(w.get('.stepup-stub').attributes('data-open')).toBe('true')

    w.findComponent({ name: 'StepUpDialog' }).vm.$emit('verified')
    await flushPromises()

    expect(h.upsertRole).toHaveBeenCalledTimes(2)
    expect(h.msgSuccess).toHaveBeenCalledWith(zhCN.admin.roles.savedSuccess)
    w.unmount()
  })

  it('useArtistStore.hasAdminPermission 按服务端下发角色严格收口（观察员无权进角色页与写功能）', () => {
    const store = useArtistStore()
    store.applySession(
      { id: 5, name: '观察员', subdomain: 'obs', qqNumber: '300003' },
      true,
      false,
      {
        role: 'observer',
        permissions: ['dashboard:read', 'artists:read', 'reports:read', 'analytics:read', 'audit:read', 'system:health'],
        privacy: { privateOrders: false, contacts: false, files: false }
      }
    )

    expect(store.hasAdminPermission('dashboard:read')).toBe(true)
    expect(store.hasAdminPermission('reports:read')).toBe(true)
    expect(store.hasAdminPermission('roles:manage')).toBe(false)
    expect(store.hasAdminPermission('delivery:read')).toBe(false)
    expect(store.hasAdminPermission('content:manage')).toBe(false)
    expect(store.isSiteOwner).toBe(false)

    // 登出后权限清零
    store.resetSession()
    expect(store.hasAdminPermission('dashboard:read')).toBe(false)
    expect(store.adminRole).toBeNull()

    // 切会话时若调用方未传 adminAccess（例如旧路径），不得残留上一会话的 owner 身份
    store.applySession(
      { id: 1, name: '站长', subdomain: 'owner', qqNumber: '100001' },
      true,
      false,
      { role: 'owner', permissions: ['roles:manage'], privacy: { privateOrders: true, contacts: true, files: true } }
    )
    expect(store.isSiteOwner).toBe(true)
    store.applySession({ id: 5, name: '观察员', subdomain: 'obs', qqNumber: '300003' }, true, false)
    expect(store.adminRole).toBeNull()
    expect(store.isSiteOwner).toBe(false)
  })

  it.each([
    ['banned', zhCN.admin.roles.accountStatus.banned],
    ['deleted', zhCN.admin.roles.accountStatus.deleted]
  ] as const)('停用账号（%s）显示状态徽章与说明、禁用编辑但保留撤销', async (accountStatus, statusLabel) => {
    const inactiveMember = {
      ...SNAPSHOT.members[0],
      artistId: 22,
      name: '停用客服',
      accountStatus
    }
    const inactiveSnapshot: AdminRolesSnapshot = {
      ...SNAPSHOT,
      members: [inactiveMember]
    }
    h.getRoles.mockResolvedValueOnce(inactiveSnapshot)
    h.revokeRole.mockResolvedValueOnce({ snapshot: { ...SNAPSHOT, members: [] } })

    const w = mount(AdminRolesManage, {
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()

    const card = w.get('[data-member-id="22"]')
    expect(card.classes()).toContain('arm-member-card--inactive')
    expect(card.get(`[data-account-status="${accountStatus}"]`).text()).toBe(statusLabel)
    expect(card.get('.arm-inactive-hint').text()).toBe(
      zhCN.admin.roles.inactiveEditHint.replace('{status}', statusLabel)
    )

    const editBtn = card.get('[data-testid="arm-edit-btn"]')
    expect(editBtn.attributes('disabled')).toBeDefined()
    expect(editBtn.attributes('title')).toBe(zhCN.admin.roles.inactiveEditDisabledTitle)
    await editBtn.trigger('click')
    await flushPromises()
    expect(w.find('.dialog-stub').exists()).toBe(false)
    expect(h.upsertRole).not.toHaveBeenCalled()

    const revokeBtn = card.get('[data-testid="arm-revoke-btn"]')
    expect(revokeBtn.attributes('disabled')).toBeUndefined()
    await revokeBtn.trigger('click')
    await flushPromises()
    expect(h.confirm).toHaveBeenCalledTimes(1)
    expect(h.revokeRole).toHaveBeenCalledWith(22)
    expect(h.msgSuccess).toHaveBeenCalledWith(zhCN.admin.roles.revokedSuccess)
    w.unmount()
  })

  it('正常在册成员保持编辑按钮可用并可打开编辑弹窗', async () => {
    const w = mount(AdminRolesManage, {
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()

    const card = w.get('[data-member-id="2"]')
    expect(card.find('[data-account-status]').exists()).toBe(false)
    expect(card.find('.arm-inactive-hint').exists()).toBe(false)

    const editBtn = card.get('[data-testid="arm-edit-btn"]')
    expect(editBtn.attributes('disabled')).toBeUndefined()
    await editBtn.trigger('click')
    await flushPromises()
    expect(w.find('.dialog-stub').exists()).toBe(true)
    w.unmount()
  })
})
