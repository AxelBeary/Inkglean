// REQ-041 AdminLayout 入口级守卫单测（812-chores C3）
// 覆盖：step-up 窗口内免弹；401 STEP_UP_REQUIRED → 弹 StepUpDialog；
//       验证通过关闭；取消验证跳回画师后台
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { markRaw } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import AdminLayout from '../AdminLayout.vue'

const h = vi.hoisted(() => ({
  status: vi.fn(),
  push: vi.fn(),
  validateSession: vi.fn(),
  enterArtistScope: vi.fn(),
  // issue #49-1：路由必须是响应式的，才能验「子路由切换即重探」
  routePath: null as unknown as { value: string }
}))

vi.mock('vue-router', async () => {
  const { ref } = await import('vue')
  h.routePath = ref('/admin')
  return {
    useRoute: () => ({ get path() { return h.routePath.value } }),
    useRouter: () => ({ push: h.push })
  }
})

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

// 注意：__tests__ 在 admin/ 下，到 src 需三级 ../（上一轮两级 ../ 全部解析到不存在的
// components/{stores,composables,api}，mock 未拦截 → 真实 theme store 报 getActivePinia 错误、
// 真实 api 发出 HTTP 请求）
vi.mock('../../../stores/theme.js', () => ({
  useThemeStore: () => ({ enterArtistScope: h.enterArtistScope })
}))

vi.mock('../../../composables/useSessionGuard', () => ({
  useSessionGuard: () => ({ validateSession: h.validateSession })
}))

vi.mock('../../../api/index.js', () => ({
  stepUpApi: { status: h.status }
}))

// api 响应拦截器动态 import i18n/index.js（真实模块会调 createI18n）；
// 按 layouts.session.test.js 先例 mock 实例模块，避免 vue-i18n mock 缺 createI18n 报错
vi.mock('../../../i18n/index.js', () => ({
  i18n: { global: { t: (key: string) => key } },
  setLocale: vi.fn()
}))

vi.mock('../StepUpDialog.vue', () => ({
  default: {
    name: 'StepUpDialog',
    props: ['modelValue'],
    emits: ['verified', 'cancel'],
    template: '<div v-if="modelValue" class="stepup-stub">stepup</div>'
  }
}))

const EP_STUBS = {
  'el-container': { template: '<div><slot /></div>' },
  'el-aside': { template: '<aside><slot /></aside>' },
  'el-main': { template: '<main><slot /></main>' },
  'el-tooltip': { template: '<span><slot /></span>' },
  'el-icon': { template: '<i><slot /></i>' },
  'el-drawer': { template: '<div><slot /><slot name="header" /></div>' },
  'el-button': { template: '<button type="button" @click="$emit(\'click\')"><slot /></button>' },
  'el-skeleton': {
    name: 'ElSkeleton',
    props: ['rows', 'animated'],
    template: '<div class="skeleton-stub" :data-rows="rows" />'
  },
  // #188-2：替身必须把默认 slot 渲染出来，否则骨架/子路由两个分支都观测不到
  'router-view': {
    name: 'RouterView',
    data: () => ({ RoutedPage: markRaw({ name: 'RoutedPage', template: '<div class="routed-page-stub" />' }) }),
    template: '<div class="router-view-stub"><slot :Component="RoutedPage" /></div>'
  }
}

const mountedWrappers: ReturnType<typeof mount>[] = []

function mountLayout() {
  const wrapper = mount(AdminLayout, {
    global: {
      mocks: { $t: (key: string) => key, $route: { path: '/admin' } },
      stubs: EP_STUBS
    }
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function stepUpRequiredError() {
  return Object.assign(new Error('need step-up'), { status: 401, code: 'STEP_UP_REQUIRED' })
}

beforeEach(() => {
  h.status.mockReset()
  h.push.mockReset()
  h.validateSession.mockReset()
  h.enterArtistScope.mockReset()
  h.routePath.value = '/admin'
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('AdminLayout 入口级 step-up 守卫（REQ-041）', () => {
  it('step-up 窗口内（status 成功）→ 不弹验证框', async () => {
    h.status.mockResolvedValue({ upgraded: true })
    const wrapper = mountLayout()
    await flushPromises()

    expect(h.status).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.stepup-stub').exists()).toBe(false)
    expect(wrapper.find('.router-view-stub').exists()).toBe(true)
  })

  it('运营菜单可打开管理交付取件页', async () => {
    h.status.mockResolvedValue({ upgraded: true })
    const wrapper = mountLayout()
    await flushPromises()
    const link = wrapper.findAll('nav [role="link"]').find(item => item.text() === 'admin.delivery.title')
    expect(link).toBeDefined()
    await link?.trigger('click')
    expect(h.push).toHaveBeenCalledWith('/admin/delivery')
  })

  it('401 STEP_UP_REQUIRED → 弹出 StepUpDialog', async () => {
    h.status.mockRejectedValue(stepUpRequiredError())
    const wrapper = mountLayout()
    await flushPromises()

    expect(h.status).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.stepup-stub').exists()).toBe(true)
  })

  it('验证通过（verified）→ 关闭验证框', async () => {
    h.status.mockRejectedValue(stepUpRequiredError())
    const wrapper = mountLayout()
    await flushPromises()
    expect(wrapper.find('.stepup-stub').exists()).toBe(true)

    wrapper.getComponent({ name: 'StepUpDialog' }).vm.$emit('verified')
    await flushPromises()

    expect(wrapper.find('.stepup-stub').exists()).toBe(false)
    // 验证后不再重复探测，直接放行后续 admin API
    expect(h.status).toHaveBeenCalledTimes(1)
  })

  it('取消验证 → 关闭并跳回画师后台', async () => {
    h.status.mockRejectedValue(stepUpRequiredError())
    const wrapper = mountLayout()
    await flushPromises()
    expect(wrapper.find('.stepup-stub').exists()).toBe(true)

    wrapper.getComponent({ name: 'StepUpDialog' }).vm.$emit('cancel')
    await flushPromises()

    expect(wrapper.find('.stepup-stub').exists()).toBe(false)
    expect(h.push).toHaveBeenCalledWith('/dashboard')
  })

  it('issue #49-1：子路由切换即重探（窗口过期后不必整页刷新才有恢复出口）', async () => {
    h.status.mockResolvedValue({ upgraded: true })
    mountLayout()
    await flushPromises()
    expect(h.status).toHaveBeenCalledTimes(1)

    h.routePath.value = '/admin/actions'
    await flushPromises()

    expect(h.status).toHaveBeenCalledTimes(2)
  })

  it('issue #49-1：验证框已弹出时切路由不重复探测', async () => {
    h.status.mockRejectedValue(stepUpRequiredError())
    const wrapper = mountLayout()
    await flushPromises()
    expect(wrapper.find('.stepup-stub').exists()).toBe(true)

    h.routePath.value = '/admin/actions'
    await flushPromises()

    expect(h.status).toHaveBeenCalledTimes(1)
  })

  it('issue #49-1：切路由撞上窗口过期 → 补弹验证框', async () => {
    h.status.mockResolvedValue({ upgraded: true })
    const wrapper = mountLayout()
    await flushPromises()
    expect(wrapper.find('.stepup-stub').exists()).toBe(false)

    h.status.mockRejectedValue(stepUpRequiredError())
    h.routePath.value = '/admin/invite'
    await flushPromises()

    expect(wrapper.find('.stepup-stub').exists()).toBe(true)
  })
})

// #188-2：探测期不再整块空白——骨架 + 4s 独立超时 + 重试出口（超时态仍不渲染子路由）
describe('#188-2 step-up 探测期骨架 / 超时重试', () => {
  it('探针 pending 时渲染骨架，子路由不可见', async () => {
    h.status.mockImplementation(() => new Promise(() => {}))
    const wrapper = mountLayout()
    await flushPromises()

    expect(wrapper.find('.stepup-probe-pending').exists()).toBe(true)
    expect(wrapper.find('.stepup-probe-pending').attributes('aria-busy')).toBe('true')
    expect(wrapper.find('.skeleton-stub').exists()).toBe(true)
    expect(wrapper.find('.routed-page-stub').exists()).toBe(false)
    expect(wrapper.find('.stepup-probe-error').exists()).toBe(false)
  })

  it('4s 探针超时 → 提示 + 重试按钮，子路由仍不可见', async () => {
    vi.useFakeTimers()
    h.status.mockImplementation(() => new Promise(() => {}))
    const wrapper = mountLayout()
    await vi.advanceTimersByTimeAsync(0)
    expect(wrapper.find('.stepup-probe-pending').exists()).toBe(true)

    await vi.advanceTimersByTimeAsync(3999)
    expect(wrapper.find('.stepup-probe-error').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.find('.stepup-probe-pending').exists()).toBe(false)
    const banner = wrapper.find('.stepup-probe-error')
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('admin.stepUpProbeTimeout')
    expect(banner.find('button').text()).toBe('common.loadRetry')
    expect(wrapper.find('.routed-page-stub').exists()).toBe(false)
  })

  it('点重试 → 恢复骨架并再次探测', async () => {
    vi.useFakeTimers()
    h.status.mockImplementation(() => new Promise(() => {}))
    const wrapper = mountLayout()
    await vi.advanceTimersByTimeAsync(4000)
    expect(wrapper.find('.stepup-probe-error').exists()).toBe(true)
    expect(h.status).toHaveBeenCalledTimes(1)

    await wrapper.find('.stepup-probe-error button').trigger('click')
    await vi.advanceTimersByTimeAsync(0)

    expect(h.status).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.stepup-probe-pending').exists()).toBe(true)
    expect(wrapper.find('.stepup-probe-error').exists()).toBe(false)
    expect(wrapper.find('.routed-page-stub').exists()).toBe(false)
  })

  it('已验证 → 骨架消失、子路由渲染', async () => {
    h.status.mockResolvedValue({ upgraded: true })
    const wrapper = mountLayout()
    await flushPromises()

    expect(wrapper.find('.stepup-probe-pending').exists()).toBe(false)
    expect(wrapper.find('.stepup-probe-error').exists()).toBe(false)
    expect(wrapper.find('.routed-page-stub').exists()).toBe(true)
  })

  it('401 STEP_UP_REQUIRED → 骨架消失并弹验证框，子路由不可见', async () => {
    h.status.mockRejectedValue(stepUpRequiredError())
    const wrapper = mountLayout()
    await flushPromises()

    expect(wrapper.find('.stepup-probe-pending').exists()).toBe(false)
    expect(wrapper.find('.stepup-probe-error').exists()).toBe(false)
    expect(wrapper.find('.stepup-stub').exists()).toBe(true)
    expect(wrapper.find('.routed-page-stub').exists()).toBe(false)
  })
})
