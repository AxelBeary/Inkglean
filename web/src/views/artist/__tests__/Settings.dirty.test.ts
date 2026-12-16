// 围剿 a1-10: Settings showcase 保存不得把未保存的 rulesContent 计入基线（规则脏标记失守）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: h.onLeave,
  useRoute: () => ({ query: { tab: 'showcase' } })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const h = vi.hoisted(() => ({
  profile: {
    name: '画师A',
    bio: '',
    status: 'open',
    custom_links: '[]',
    inspiration_tags: '[]',
    contact_qq: '',
    artist_code: '',
    template_id: 'classic',
    palette_id: 'paper',
    accent_color: null as string | null,
    avatar: '',
    subdomain: 'alice',
    announcement: '',
    announcement_expires_at: null as string | null
  },
  onLeave: vi.fn(),
  confirm: vi.fn(() => Promise.resolve('confirm')),
  getProfile: vi.fn(),
  getRules: vi.fn(),
  getPlatforms: vi.fn(),
  updateProfile: vi.fn(),
  updateRules: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  msgWarning: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: h.msgWarning, info: vi.fn() },
  ElMessageBox: { confirm: h.confirm }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getProfile: h.getProfile,
    getRules: h.getRules,
    updateProfile: h.updateProfile,
    updateRules: h.updateRules
  },
  artistPublicApi: {
    getPlatforms: h.getPlatforms
  },
  uploadApi: {
    image: vi.fn()
  }
}))

vi.mock('../../../utils/track.js', () => ({
  trackEvent: vi.fn()
}))

// 规避 happy-dom 下 DOMPurify 环境差异：本用例只关心脏标记，不校验消毒结果
vi.mock('../../../utils/sanitize.js', () => ({
  sanitizeHtml: (html: string) => html || ''
}))

import Settings from '../Settings.vue'

// 被测组件仍为 JS script-setup：vm 暴露面以局部 interface 描述（最小必要断言）
interface SettingsVM {
  rulesLoaded: boolean
  rulesContent: string
  isTabDirty: (tab: string) => boolean
  save: () => Promise<void>
  saveRules: () => Promise<void>
  form: {
    customLinks: { url: string; platformId: number | null }[]
    inspirationTags: string[]
    announcement: string
  }
}

function mountSettings() {
  const wrapper = shallowMount(Settings, {
    global: {
      mocks: { $t: (key: string) => key, $tm: () => [] },
      directives: { loading: () => {} }
    }
  })
  return wrapper.vm as unknown as SettingsVM
}

describe('Settings 规则脏标记隔离（a1-10）', () => {
  beforeEach(() => {
    h.getProfile.mockReset()
    h.getRules.mockReset()
    h.getPlatforms.mockReset()
    h.updateProfile.mockReset()
    h.updateRules.mockReset()
    h.msgSuccess.mockClear()
    h.msgError.mockClear()
    h.msgWarning.mockClear()
  })

  it('showcase 保存只标记本次真保存字段：未保存的规则变更仍保持脏标记', async () => {
    h.getProfile.mockResolvedValue(h.profile)
    h.getRules.mockResolvedValue({ content: '初始规则' })
    h.getPlatforms.mockResolvedValue([])
    h.updateProfile.mockResolvedValue({})
    h.updateRules.mockResolvedValue({})

    const vm = mountSettings()
    await flushPromises()
    expect(vm.rulesLoaded).toBe(true)
    expect(vm.isTabDirty('showcase')).toBe(false)

    // 用户改了规则但没保存 → 脏
    vm.rulesContent = '未保存的规则'
    expect(vm.isTabDirty('showcase')).toBe(true)

    // 保存 showcase（profile 字段）→ 不得把未保存规则计入基线
    await vm.save()
    expect(h.updateProfile).toHaveBeenCalledTimes(1)
    expect(vm.isTabDirty('showcase')).toBe(true)

    // 侧栏跳转和关闭浏览器都需要保护未保存的规则。
    const leave = h.onLeave.mock.lastCall![0]
    h.confirm.mockRejectedValueOnce('cancel')
    expect(await leave()).toBe(false)
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false)

    // 规则真正保存后基线包含规则 → 不再脏
    await vm.saveRules()
    expect(h.updateRules).toHaveBeenCalledWith('未保存的规则')
    expect(await leave()).toBe(true)
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
    expect(vm.isTabDirty('showcase')).toBe(false)
  })
})

describe('#145-9 规则加载完成不得吞掉在途期间的未保存改动', () => {
  beforeEach(() => {
    h.getProfile.mockReset()
    h.getRules.mockReset()
    h.getPlatforms.mockReset()
    h.updateProfile.mockReset()
    h.updateRules.mockReset()
  })

  it('规则响应在途时改了公告/标签/链接：响应回来后仍判脏（旧实现重设整条基线）', async () => {
    h.getProfile.mockResolvedValue(h.profile)
    h.getPlatforms.mockResolvedValue([])
    // 规则请求挂起，模拟「加载中」
    let resolveRules: (v: unknown) => void = () => {}
    h.getRules.mockImplementation(() => new Promise(res => { resolveRules = res }))

    const vm = mountSettings()
    await flushPromises()
    expect(vm.isTabDirty('showcase')).toBe(false)

    // 加载完成前用户动了链接/标签/公告
    vm.form.customLinks.push({ url: 'https://example.com/alice', platformId: null })
    vm.form.inspirationTags.push('水彩')
    vm.form.announcement = '在途期间写的公告'
    expect(vm.isTabDirty('showcase')).toBe(true)

    // 规则请求回来 → 只应刷新规则基线，字段基线保持加载时那份
    resolveRules({ content: '初始规则' })
    await flushPromises()
    expect(vm.rulesLoaded).toBe(true)
    expect(vm.rulesContent).toBe('初始规则')
    expect(vm.isTabDirty('showcase')).toBe(true)
  })

  it('profile 加载失败（字段基线永不建立）时，规则自身的脏标记仍生效', async () => {
    h.getProfile.mockRejectedValue(new Error('profile boom'))
    h.getPlatforms.mockResolvedValue([])
    h.getRules.mockResolvedValue({ content: '初始规则' })

    const vm = mountSettings()
    await flushPromises()
    expect(vm.rulesLoaded).toBe(true)
    expect(vm.isTabDirty('showcase')).toBe(false)

    // 规则是独立写路径：字段基线缺失不该让规则脏标记一起失效
    vm.rulesContent = '改过的规则'
    expect(vm.isTabDirty('showcase')).toBe(true)
  })
})

describe('Settings showcase 保存后脏标记复位', () => {
  beforeEach(() => {
    h.getProfile.mockReset()
    h.getRules.mockReset()
    h.getPlatforms.mockReset()
    h.updateProfile.mockReset()
    h.updateRules.mockReset()
  })

  it('字段保存后、规则未改动时页签不再判脏（旧实现恒脏）', async () => {
    h.getProfile.mockResolvedValue(h.profile)
    h.getRules.mockResolvedValue({ content: '初始规则' })
    h.getPlatforms.mockResolvedValue([])
    h.updateProfile.mockResolvedValue({})

    const vm = mountSettings()
    await flushPromises()
    expect(vm.isTabDirty('showcase')).toBe(false)

    await vm.save()
    expect(h.updateProfile).toHaveBeenCalledTimes(1)
    expect(vm.isTabDirty('showcase')).toBe(false)
  })
})
