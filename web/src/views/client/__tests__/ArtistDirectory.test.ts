// B5 全部画师页：URL 状态 / 预览历史契约 / 空态与失败态分开
// 锁六条（对应用收清单 ②③⑤⑥）：
//  ① ?q= 与 ?status= 是唯一事实源：页面按 URL 渲染，写 URL 走 replace（不堆历史）；
//  ② URL 里的 status=hidden 之类非法值按「全部」处理，且 hidden 画师永不出现在列表；
//  ③ 预览打开 = router.push({hash:'#peek=slug'})（push 而非 replace，否则返回键关不掉）；
//     关闭 = router.back()（把自己压的那条退掉）；带 hash 冷启动 = 直接还原；
//  ④ 空态（搜不到）给清除按钮，失败态给重试按钮，两者文案/图标/操作都不同；
//  ⑤ 「前往主页」先 rememberLeave 再 push（画师主页据此决定是否显示「返回全部画师」）；
//  ⑥ 从列表返回不重复请求：60s 内复用列表缓存。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import { reactive } from 'vue'
// 源码级断言用 ?raw（同 LandingPage.hero.test.ts 口径）
import directorySource from '../ArtistDirectory.vue?raw'
import directoryStyleSource from '../artist-directory.css?raw'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

// ─── 路由桩：reactive route + 记录 push/replace/back ───
const routeState = vi.hoisted(() => ({
  path: '/artists',
  hash: '',
  query: {} as Record<string, string>,
  fullPath: '/artists'
}))
// push/replace 返回 Promise：生产代码按真实 router 的约定 .catch() 兜重复导航，mock 必须同形。
// 参数用 string | Record<string, unknown> 声明——否则 vi.fn(() => …) 推断出零参元组，
// mock.calls[0][0] 在类型层取不到（实测 TS2493）。
type NavTarget = string | Record<string, unknown>
const nav = vi.hoisted(() => ({
  push: vi.fn<(t: NavTarget) => Promise<void>>(() => Promise.resolve()),
  replace: vi.fn<(t: NavTarget) => Promise<void>>(() => Promise.resolve()),
  back: vi.fn<() => Promise<void>>(() => Promise.resolve())
}))
const capability = vi.hoisted(() => vi.fn().mockResolvedValue({ directoryEnabled: true }))
vi.mock('../../../api/modules/site-capabilities', () => ({
  siteCapabilitiesApi: { public: capability }
}))
vi.mock('vue-router', () => ({
  useRoute: () => reactive(routeState),
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: nav.back }),
  RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' }
}))

enableAutoUnmount(afterEach)
const getAll = vi.fn()
const getPublicGallery = vi.fn()
vi.mock('../../../api/index', () => ({
  authApi: { me: vi.fn().mockRejectedValue({ status: 401 }) },
  artistPublicApi: {
    getAll: (...a: unknown[]) => getAll(...a),
    getPublicGallery: (...a: unknown[]) => getPublicGallery(...a)
  }
}))
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return { ...actual, ElMessage: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }
})

import ArtistDirectory from '../ArtistDirectory.vue'
import { clearArtistListCache } from '../../../utils/artist-list-cache'
import { lastList, consumeLeave, consumeListScroll, rememberListScroll } from '../../../utils/navMemory'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}

const ARTISTS = [
  { id: 1, name: '墨白', subdomain: 'mobai', avatar: null, bio: '厚涂冷色 古风', status: 'open', customLinks: [] },
  { id: 2, name: '青栀', subdomain: 'qingzhi', avatar: 'a/2.png', bio: '水彩人物', status: 'full', customLinks: [] },
  { id: 3, name: '栖迟', subdomain: 'qichi', avatar: null, bio: '赛璐璐立绘', status: 'break', customLinks: [] },
  { id: 4, name: '隐形', subdomain: 'hidden1', avatar: null, bio: '不该出现', status: 'hidden', customLinks: [] }
]

function mountDir(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return mount(ArtistDirectory, {
    global: {
      plugins: [createPinia(), realI18n(locale)],
      stubs: {
        ClientFloatingActions: true,
        // RouterLink 在应用里由 app.use(router) 全局注册；本测试把 vue-router 整个 mock 掉了，
        // 不复用它导出的组件，直接给一个等价桩，避免 Vue 打「Failed to resolve component」
        RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' }
      }
    }
  })
}

function resetRoute(query: Record<string, string> = {}, hash = '') {
  routeState.path = '/artists'
  routeState.hash = hash
  routeState.query = query
  routeState.fullPath = '/artists' + (Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : '') + hash
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/artists')
  clearArtistListCache()
  resetRoute()
  getAll.mockResolvedValue(ARTISTS)
  getPublicGallery.mockResolvedValue({ artworks: [], filterSizes: [] })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('列表渲染与 hidden 过滤', () => {
  it('渲染全部可见画师，hidden 那位不出现（后端已滤，前端再兜一层）', async () => {
    const w = mountDir()
    await flushPromises()
    expect(w.findAll('.dir-grid > li')).toHaveLength(3)
    expect(w.text()).not.toContain('不该出现')
  })

  it('加载中显示骨架，不显示空态/失败态', async () => {
    getAll.mockReturnValue(new Promise(() => { /* 永不 resolve */ }))
    const w = mountDir()
    expect(w.findAll('.dir-skeleton')).toHaveLength(6)
    expect(w.find('.state-panel').exists()).toBe(false)
  })

  it('#145-26 请求在途时卸载：晚到的 restoreScroll 不滚新页面、不消费滚动记录', async () => {
    rememberListScroll('/artists', 480)
    let resolveList!: (v: unknown) => void
    getAll.mockReturnValue(new Promise((resolve) => { resolveList = resolve }))
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const w = mountDir()
    await flushPromises()

    w.unmount()
    resolveList(ARTISTS)
    await flushPromises()
    await Promise.resolve()

    expect(scrollTo).not.toHaveBeenCalled()
    // 记录仍在（未被晚到的 restoreScroll 消费）
    expect(consumeListScroll('/artists')).not.toBeNull()
    scrollTo.mockRestore()
  })
})

describe('?q= / ?status= 写进 URL，URL 也是唯一事实源', () => {
  it('带 status=open 进来：只渲染接稿中的，chip 计数仍按全量算', async () => {
    resetRoute({ status: 'open' })
    const w = mountDir()
    await flushPromises()
    expect(w.findAll('.dir-grid > li')).toHaveLength(1)
    expect(w.text()).toContain('墨白')
    const chips = w.findAll('.tb-chip')
    expect(chips[1].attributes('aria-pressed')).toBe('true')
    // 计数是「该状态有多少位」，不是「筛完显示几位」
    expect(chips[0].find('.tb-chip-n').text()).toBe('3')
  })

  it('带 q= 进来：按名字/bio/subdomain 匹配', async () => {
    resetRoute({ q: '水彩' })
    const w = mountDir()
    await flushPromises()
    expect(w.findAll('.dir-grid > li')).toHaveLength(1)
    expect(w.text()).toContain('青栀')
  })

  it('切换 chip 走 router.replace（不堆历史），且不带空参数', async () => {
    const w = mountDir()
    await flushPromises()
    await w.findAll('.tb-chip')[2].trigger('click')
    expect(nav.replace).toHaveBeenCalledWith({ path: '/artists', query: { status: 'full' } })
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('搜索走到工具栏 apply → replace 带 q', async () => {
    const w = mountDir()
    await flushPromises()
    w.findComponent({ name: 'ArtistDirectoryToolbar' }).vm.$emit('apply', '墨')
    await flushPromises()
    expect(nav.replace).toHaveBeenCalledWith({ path: '/artists', query: { q: '墨' } })
  })

  it('URL 里出现 status=hidden（手改链接）时按「全部」处理，hidden 仍不显示', async () => {
    resetRoute({ status: 'hidden' })
    const w = mountDir()
    await flushPromises()
    expect(w.findAll('.dir-grid > li')).toHaveLength(3)
    expect(w.findAll('.tb-chip')[0].attributes('aria-pressed')).toBe('true')
  })
})

describe('预览：push 一条历史，返回键关的是预览', () => {
  it('点「预览」= router.push({hash:#peek=slug})（push 而非 replace）', async () => {
    const w = mountDir()
    await flushPromises()
    await w.findAll('.card-actions button')[0].trigger('click')
    await flushPromises()
    expect(nav.push).toHaveBeenCalledTimes(1)
    const arg = nav.push.mock.calls[0][0] as { hash?: string }
    expect(arg.hash).toBe('#peek=mobai')
    expect(w.find('.peek-panel').exists()).toBe(true)
  })

  it('点关闭 = router.back()（把自己压的那条退掉，而不是留在历史里）', async () => {
    const w = mountDir()
    await flushPromises()
    await w.findAll('.card-actions button')[0].trigger('click')
    await flushPromises()
    await w.find('.peek-close').trigger('click')
    expect(nav.back).toHaveBeenCalledTimes(1)
    // 退掉后 hash 为空 → popstate/watch 把预览清掉
    routeState.hash = ''
    await flushPromises()
  })

  it('Esc 也能关（四条关闭路径之一）', async () => {
    const w = mountDir()
    await flushPromises()
    await w.findAll('.card-actions button')[0].trigger('click')
    await flushPromises()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(nav.back).toHaveBeenCalled()
  })

  it('带 #peek= 冷启动（刷新/分享）直接还原预览', async () => {
    resetRoute({}, '#peek=qingzhi')
    const w = mountDir()
    await flushPromises()
    expect(w.find('.peek-panel').exists()).toBe(true)
    expect(w.find('.peek-name').text()).toBe('青栀')
  })

  it('带 #peek= 冷启动后关闭：没有自己压的历史，走 replace 清 hash（不再多退一步）', async () => {
    resetRoute({}, '#peek=qingzhi')
    const w = mountDir()
    await flushPromises()
    await w.find('.peek-close').trigger('click')
    await flushPromises()
    expect(nav.back).not.toHaveBeenCalled()
    expect(nav.replace).toHaveBeenCalled()
  })

  it('预览里「前往主页」先 rememberLeave 再 push（画师主页据此决定显示返回按钮）', async () => {
    const w = mountDir()
    await flushPromises()
    await w.findAll('.card-actions button')[0].trigger('click')
    await flushPromises()
    await w.find('.peek-go').trigger('click')
    expect(consumeLeave('mobai')).toBe(true)
    expect(nav.push).toHaveBeenCalledWith('/artist/mobai')
  })
})

describe('空态与失败态分开（P0-1 口径）', () => {
  it('接口失败：失败面板 + 重试按钮，且不出现「没找到符合条件的画师」', async () => {
    getAll.mockRejectedValue(new Error('boom'))
    const w = mountDir()
    await flushPromises()
    const panel = w.find('.state-panel')
    expect(panel.classes()).toContain('state-panel--error')
    expect(panel.find('.state-title').text()).toBe(zhCN.artists.loadFailed)
    expect(panel.find('.state-retry').exists()).toBe(true)
    expect(w.text()).not.toContain(zhCN.artists.emptyFilteredTitle)
  })

  it('搜不到：空态面板 + 清除按钮，且不给重试（空不是错）', async () => {
    resetRoute({ q: '查无此人' })
    const w = mountDir()
    await flushPromises()
    const panel = w.find('.state-panel')
    expect(panel.classes()).toContain('state-panel--empty')
    expect(panel.find('.state-title').text()).toBe(zhCN.artists.emptyFilteredTitle)
    expect(panel.find('.state-retry').exists()).toBe(false)
    expect(w.find('.dir-clear-btn').exists()).toBe(true)
  })

  it('点「清除搜索与筛选」回到干净 URL', async () => {
    resetRoute({ q: '查无此人', status: 'full' })
    const w = mountDir()
    await flushPromises()
    await w.find('.dir-clear-btn').trigger('click')
    expect(nav.replace).toHaveBeenCalledWith({ path: '/artists', query: {} })
  })

  it('一位画师都没有：空态文案是「还没有画师入驻」，不是「搜不到」', async () => {
    getAll.mockResolvedValue([])
    const w = mountDir()
    await flushPromises()
    expect(w.find('.state-title').text()).toBe(zhCN.artists.emptyTitle)
    expect(w.find('.dir-clear-btn').exists()).toBe(false)
  })

  it('失败与空态的图标/操作三处都不同（同屏同形反模式）', async () => {
    getAll.mockRejectedValue(new Error('boom'))
    const fail = mountDir()
    await flushPromises()
    const failIcon = fail.find('.state-icon').html()

    clearArtistListCache()
    getAll.mockResolvedValue([])
    const empty = mountDir()
    await flushPromises()
    const emptyIcon = empty.find('.state-icon').html()

    expect(failIcon).not.toBe(emptyIcon)
    expect(fail.find('.state-retry').exists()).toBe(true)
    expect(empty.find('.state-retry').exists()).toBe(false)
  })
})

describe('返回列表的地址记忆与不重复请求', () => {
  it('挂载即把当前列表地址记进 navMemory（画师主页「返回」的兜底）', async () => {
    resetRoute({ q: '墨', status: 'open' })
    mountDir()
    await flushPromises()
    expect(lastList()).toBe('/artists?q=%E5%A2%A8&status=open')
  })

  it('60s 内返回列表复用缓存，不再打接口', async () => {
    const first = mountDir()
    await flushPromises()
    expect(getAll).toHaveBeenCalledTimes(1)
    first.unmount()

    const second = mountDir()
    await flushPromises()
    expect(getAll).toHaveBeenCalledTimes(1)
    expect(second.findAll('.dir-grid > li')).toHaveLength(3)
  })

  it('失败后重试强制绕过缓存', async () => {
    getAll.mockRejectedValueOnce(new Error('boom'))
    const w = mountDir()
    await flushPromises()
    expect(w.find('.state-retry').exists()).toBe(true)
    getAll.mockResolvedValue(ARTISTS)
    await w.find('.state-retry').trigger('click')
    await flushPromises()
    expect(getAll).toHaveBeenCalledTimes(2)
  })
})

describe('从列表进画师页打标记', () => {
  it('点卡片「前往主页」：rememberLeave + push 到 /artist/<subdomain>', async () => {
    const w = mountDir()
    await flushPromises()
    await w.findAll('.card-actions button')[1].trigger('click')
    // consumeLeave 读的就是本批 rememberLeave 写的那条
    expect(rememberLeaveProbe()).toBe(true)
    expect(nav.push).toHaveBeenCalledWith('/artist/mobai')
  })

  /** 取出即验：直接读 sessionStorage 里那条标记 */
  function rememberLeaveProbe(): boolean {
    return window.sessionStorage.getItem('ig:leave') === 'mobai'
  }
})

describe('en 词条', () => {
  it('失败态取英文词条', async () => {
    getAll.mockRejectedValue(new Error('boom'))
    const w = mountDir('en')
    await flushPromises()
    expect(w.find('.state-title').text()).toBe(en.artists.loadFailed)
  })
})
describe('筛选防抽搐（2026-12-08）：离场卡按 patch 前快照钉位，网格列宽与卡数无关', () => {
  it('同批多张离场：每张都钉在自己原来的格子（不是先钉那张脱流后的重排位置）', async () => {
    // 假布局：li 的格位按它在 ul 里的当前序号算（3 列、格宽 312 + 间距 16、行高 247 + 16）。
    // 先钉的卡一旦脱流，后面的卡序号前移——现场量就会量到错格，这正是旧缺陷。
    const COL = 328
    const ROW = 263
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const el = this as HTMLElement
      if (el.tagName === 'LI' && el.parentElement) {
        const flow = Array.from(el.parentElement.children).filter((c) => (c as HTMLElement).style.position !== 'absolute')
        const i = flow.indexOf(el)
        const left = (i % 3) * COL
        const top = Math.floor(i / 3) * ROW
        return { left, top, width: 312, height: 247, right: left + 312, bottom: top + 247, x: left, y: top, toJSON() {} } as DOMRect
      }
      return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} } as DOMRect
    })
    const offLeft = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getBoundingClientRect().left
    })

    const w = mount(ArtistDirectory, {
      attachTo: document.body,
      global: {
        plugins: [createPinia(), realI18n()],
        stubs: {
          ClientFloatingActions: true,
          RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' },
          // 用真 TransitionGroup，before-leave 钩子才会被调用
          'transition-group': false,
          TransitionGroup: false
        }
      }
    })
    await flushPromises()
    const lis = w.findAll('ul.dir-grid > li').map((x) => x.element as HTMLElement)
    expect(lis).toHaveLength(3)

    reactive(routeState).query = { status: 'break' }
    await flushPromises()

    // 离场的两张：墨白（原第 1 格）、青栀（原第 2 格）
    expect(lis[0].style.position).toBe('absolute')
    expect(lis[0].style.left).toBe('0px')
    expect(lis[1].style.position).toBe('absolute')
    expect(lis[1].style.left).toBe(COL + 'px')
    expect(lis[1].style.width).toBe('312px')

    w.unmount()
    rectSpy.mockRestore()
    offLeft.mockRestore()
  })

  it('网格用 auto-fill（不是 auto-fit）：筛到 1~2 位时卡宽不被撑大', () => {
    expect(directorySource).toContain('<style scoped src="./artist-directory.css"></style>')
    const src = directoryStyleSource
    const grid = src
      .slice(src.indexOf('.dir-grid {'), src.indexOf('}', src.indexOf('.dir-grid {')))
      .replace(/\/\*[\s\S]*?\*\//g, '') // 只看声明，注释里提到 auto-fit 不算
    expect(grid).toContain('repeat(auto-fill,')
    expect(grid).not.toContain('auto-fit')
  })
})

it('带筛选和预览进入指定作品，保留滚动，返回同一预览', async () => {
  resetRoute({ q: '墨', status: 'open', delivery: 'omit' }, '#peek=mobai')
  const url = '/artists?q=%E5%A2%A8&status=open#peek=mobai'
  getPublicGallery.mockResolvedValue({ artworks: [{ id: 38, image_path: 'art.png' }] })
  const w = mountDir()
  await flushPromises()
  const button = w.get('button.peek-open-work')
  expect(button.attributes('aria-label')).toContain('1')
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(468)
  window.dispatchEvent(new Event('scroll'))
  await button.trigger('click')
  expect(nav.push).toHaveBeenCalledWith('/artist/mobai?work=38')
  expect(lastList()).toBe(url)
  w.unmount()
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const back = mountDir()
  await flushPromises()
  expect(back.get('.peek-name').text()).toBe('墨白')
  expect(scroll).toHaveBeenCalledWith({ top: 468, behavior: 'auto' })
  back.unmount()
})

it('末端目录预览第二作品后返回，恢复滚动后的自动聚焦不请求再次滚动', async () => {
  resetRoute({ status: 'open' }, '#peek=mobai')
  getPublicGallery.mockResolvedValue({ artworks: [{ id: 38, image_path: 'one.png' }, { id: 39, image_path: 'two.png' }] })
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(5657)
  const first = mountDir()
  await flushPromises()
  window.dispatchEvent(new Event('scroll'))
  await first.findAll('.peek-open-work')[1].trigger('click')
  expect(nav.push).toHaveBeenLastCalledWith('/artist/mobai?work=39')
  first.unmount()
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const back = mountDir()
  await flushPromises()
  expect(back.get('.peek-name').text()).toBe('墨白')
  expect(scroll).toHaveBeenCalledWith({ top: 5657, behavior: 'auto' })
  const closeCall = focus.mock.contexts.reduce<number>((last, element, index) => element === back.get('.peek-close').element ? index : last, -1)
  expect(closeCall).toBeGreaterThanOrEqual(0)
  expect(focus.mock.calls[closeCall]).toEqual([{ preventScroll: true }])
  expect(focus.mock.invocationCallOrder[closeCall]).toBeGreaterThan(scroll.mock.invocationCallOrder[0])
  back.unmount()
})

it('能力失败可重试，关闭后清空目录缓存和预览，不请求列表或作品', async () => {
  resetRoute({}, '#peek=mobai')
  sessionStorage.setItem('ig:list', '/artists')
  capability.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ directoryEnabled: false })
  const w = mountDir()
  await flushPromises()
  await w.get('.state-retry').trigger('click')
  await flushPromises()
  expect(w.text()).toContain(zhCN.showcaseNav.disabled)
  expect(w.find('a[href="/"]').exists()).toBe(true)
  expect(lastList()).toBeNull()
  expect(getAll).not.toHaveBeenCalled()
  expect(getPublicGallery).not.toHaveBeenCalled()
  w.unmount()
})

it('同一预览重新核验后只采用最新画廊响应', async () => {
  resetRoute({}, '#peek=mobai')
  let finish!: (v: unknown) => void
  getPublicGallery.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce({ artworks: [{ id: 52, image_path: 'new.png' }] })
  const w = mountDir()
  await flushPromises()
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  finish({ artworks: [{ id: 41, image_path: 'old.png' }] })
  await flushPromises()
  await w.get('.peek-open-work').trigger('click')
  expect(nav.push).toHaveBeenCalledWith('/artist/mobai?work=52')
  w.unmount()
})
