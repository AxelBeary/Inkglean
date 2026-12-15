// 门户下滑区 · 组件与数据层单测（B4 / t-mwzxh6rj-udf24b）
// 锁六条（对应卡片验收清单）：
//   ① 作品墙按 rank 排序（mock 已故意打乱，组件必须自己排）
//   ② 桌面 9 条 / 手机 6 条：多的走 CSS 隐藏类而不是 v-if（DOM 里必须仍 9 条）
//   ③ 空态与断网态：文案不同、出口不同、断网态给重试
//   ④ 双栏能力各 4 条，且不出现未上线措辞
//   ⑤ 开源条版本号来自接口：live:false / 失败都显示「—」，源码里不出现硬编码版本号
//   ⑥ LandingArtistBanner 定稿话术一字不动，且仍在下滑区之后

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

const getShowcase = vi.fn()
const getGithubVersion = vi.fn()
vi.mock('../../../api/index', () => ({
  portalApi: {
    getShowcase: (...a: unknown[]) => getShowcase(...a),
    getGithubVersion: (...a: unknown[]) => getGithubVersion(...a)
  },
  artistPublicApi: { getAll: vi.fn().mockResolvedValue([]) }
}))

import PortalShowcaseWall from '../PortalShowcaseWall.vue'
import PortalShowcaseTile from '../PortalShowcaseTile.vue'
import PortalCapabilityColumns from '../PortalCapabilityColumns.vue'
import PortalOpenSourceStrip from '../PortalOpenSourceStrip.vue'
import LandingArtistBanner from '../../client/LandingArtistBanner.vue'
import { usePortalShowcase, useGithubVersion } from '../../../composables/usePortalShowcase'
import type { PortalDataSource } from '../../../composables/usePortalShowcase'
import wallSource from '../PortalShowcaseWall.vue?raw'
import tileSource from '../PortalShowcaseTile.vue?raw'
import stripSource from '../PortalOpenSourceStrip.vue?raw'
import pageSource from '../../../views/client/LandingPage.vue?raw'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { en, 'zh-CN': zhCN } })
}

/** 9 条展示位：**故意按乱序给**，rank 才是唯一顺序依据 */
function ruffle(): Array<Record<string, unknown>> {
  const base = Array.from({ length: 9 }, (_, i) => ({
    id: i + 1,
    subdomain: 'artist' + (i + 1),
    name: '画师' + (i + 1),
    avatar: null,
    bio: '风格' + (i + 1),
    status: 'open',
    customLinks: [],
    rank: i
  }))
  return [base[4], base[0], base[8], base[2], base[6], base[1], base[7], base[3], base[5]] as Array<Record<string, unknown>>
}

function mountWall(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN') {
  return mount(PortalShowcaseWall, {
    props: { items: [], ...props },
    global: {
      plugins: [createPinia(), realI18n(locale)],
      stubs: {
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        'el-icon': { template: '<span class="el-icon"><slot /></span>' }
      }
    }
  })
}

beforeEach(() => vi.clearAllMocks())

describe('① 作品墙按 rank 排序', () => {
  // 排序是**单一落点**：usePortalShowcase 里排（后端返回序不可信），墙是纯展示组件。
  // 故这里锁两件事：墙按传入序原样渲染 + 排序确实发生在数据层（下方 composable 用例锁死）。
  it('墙按传入顺序原样渲染（不做二道排序，避免两处规则打架）', () => {
    const items = [...ruffle()].sort((a, b) => (a.rank as number) - (b.rank as number))
    const wrapper = mountWall({ items })
    const names = wrapper.findAll('.tile-name span').map((n) => n.text())
    expect(names).toEqual(['画师1', '画师2', '画师3', '画师4', '画师5', '画师6', '画师7', '画师8', '画师9'])
  })

  it('乱序输入不会被组件擅自重排（排序只认数据层那一处）', () => {
    const shuffled = ruffle()
    const wrapper = mountWall({ items: shuffled })
    const names = wrapper.findAll('.tile-name span').map((n) => n.text())
    expect(names).toEqual(shuffled.map((it) => it.name))
    // 且与 rank 升序不同 → 证明这条用例的输入确实是乱的
    expect(names).not.toEqual(['画师1', '画师2', '画师3', '画师4', '画师5', '画师6', '画师7', '画师8', '画师9'])
  })
})

describe('② 桌面 9 条 / 手机 6 条：多的隐藏不删', () => {
  it('9 条全部在 DOM 里，第 7 条起带手机隐藏类', () => {
    const wrapper = mountWall({ items: [...ruffle()].sort((a, b) => (a.rank as number) - (b.rank as number)) })
    const tiles = wrapper.findAllComponents(PortalShowcaseTile)
    expect(tiles).toHaveLength(9)
    // 前 6 条不隐藏，后 3 条隐藏
    expect(tiles.slice(0, 6).every((t) => t.props('hideOnPhone') === false)).toBe(true)
    expect(tiles.slice(6).every((t) => t.props('hideOnPhone') === true)).toBe(true)
  })

  it('隐藏用的是 CSS 类而非 v-if（v-if 会让 DOM 只剩 6 条）', () => {
    // 墙把序号传下去（:hide-on-phone），真正隐藏发生在块的 CSS 类里
    expect(wallSource).toContain(':hide-on-phone="i >= PHONE_LIMIT"')
    expect(wallSource).toContain('const PHONE_LIMIT = 6')
    expect(tileSource).toContain('tile--hide-sm')
    // 块内必须是 display:none 而不是条件渲染
    expect(tileSource).toContain('.tile--hide-sm { display: none; }')
  })

  it('桌面三列瀑布流 / 手机两列等高网格（两条断点都在源码里）', () => {
    expect(wallSource).toContain('columns: 3')
    expect(wallSource).toContain('grid-template-columns: 1fr 1fr')
  })
})

describe('③ 空态与断网态：文案 + 出口 + 重试三处都不同', () => {
  it('断网态：失败文案 + 重试按钮，且不出现「暂时还没有展示位」', () => {
    const wrapper = mountWall({ error: true })
    const panel = wrapper.find('.state-panel')
    expect(panel.exists()).toBe(true)
    expect(panel.classes()).toContain('state-panel--error')
    expect(panel.find('.state-title').text()).toBe(zhCN.portal.showcase.loadFailed)
    expect(panel.find('.state-retry').exists()).toBe(true)
    expect(wrapper.text()).not.toContain(zhCN.portal.showcase.empty)
  })

  it('空态：明确文案 + 去 /artists 的按钮，且**不给**重试（空不是错）', () => {
    const wrapper = mountWall({ items: [] })
    expect(wrapper.find('.showcase-empty').exists()).toBe(true)
    expect(wrapper.find('.empty-title').text()).toBe(zhCN.portal.showcase.empty)
    expect(wrapper.findAll('a[href="/artists"]')).toHaveLength(1)
    expect(wrapper.find('.showcase-empty a').attributes('href')).toBe('/artists')
    expect(wrapper.find('.state-retry').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(zhCN.portal.showcase.loadFailed)
  })

  it('空态与断网态都不留白屏：底部「查看全部画师」出口任何状态都在', () => {
    for (const props of [{ items: [] }, { error: true }, { items: ruffle() }]) {
      const wrapper = mountWall(props)
      const foot = wrapper.find('.wall-foot a')
      expect(foot.exists()).toBe(true)
      expect(foot.attributes('href')).toBe('/artists')
    }
  })

  it('点重试会向上抛 retry 事件', async () => {
    const wrapper = mountWall({ error: true })
    await wrapper.find('.state-retry').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it('en 下空态取英文词条', () => {
    const wrapper = mountWall({ items: [] }, 'en')
    expect(wrapper.find('.empty-title').text()).toBe(en.portal.showcase.empty)
  })
})

describe('④ 双栏能力各 4 条', () => {
  function mountWhy(locale: 'zh-CN' | 'en' = 'zh-CN') {
    return mount(PortalCapabilityColumns, {
      global: { plugins: [createPinia(), realI18n(locale)] }
    })
  }

  it('两栏各 4 条，共 8 条', () => {
    const wrapper = mountWhy()
    const cols = wrapper.findAll('.col')
    expect(cols).toHaveLength(2)
    expect(cols[0].findAll('li')).toHaveLength(4)
    expect(cols[1].findAll('li')).toHaveLength(4)
  })

  it('左栏「对画师」四条标题与卡面一致', () => {
    const wrapper = mountWhy()
    const titles = wrapper.findAll('.col')[0].findAll('li b').map((b) => b.text())
    expect(titles).toEqual([
      zhCN.portal.why.artistScheduleTitle,
      zhCN.portal.why.artistFlowTitle,
      zhCN.portal.why.artistMoneyTitle,
      zhCN.portal.why.artistShowcaseTitle
    ])
  })

  it('右栏「对客户」四条标题与卡面一致', () => {
    const wrapper = mountWhy()
    const titles = wrapper.findAll('.col')[1].findAll('li b').map((b) => b.text())
    expect(titles).toEqual([
      zhCN.portal.why.clientOrderTitle,
      zhCN.portal.why.clientTrackTitle,
      zhCN.portal.why.clientDownloadTitle,
      zhCN.portal.why.clientGuestbookTitle
    ])
  })

  it('不把未上线能力写成现在时（REQ-044 拍板）：公开展示位一条不得提「首页/管理员选中」', () => {
    // 首页运营展示位靠 B1 卡（未落地）→ 该条只能描述画师自己的公开主页
    const desc = zhCN.portal.why.artistShowcaseDesc
    expect(desc).not.toContain('管理员')
    expect(desc).not.toContain('首页')
    expect(desc).not.toContain('前面')
    // 全组文案不许出现「即将/计划/未来/暂未上线」这类时间承诺
    const all = JSON.stringify(zhCN.portal.why)
    for (const bad of ['即将', '计划', '未来', '暂未上线', '将支持']) expect(all).not.toContain(bad)
  })
})

describe('⑤ 开源条：一句 + 一个按钮，版本号绝不硬编码', () => {
  function mountStrip(props: Record<string, unknown> = {}, locale: 'zh-CN' | 'en' = 'zh-CN') {
    return mount(PortalOpenSourceStrip, {
      props,
      global: { plugins: [createPinia(), realI18n(locale)] }
    })
  }

  it('只有一个 GitHub 按钮，且不带 star 数', () => {
    const wrapper = mountStrip()
    const links = wrapper.findAll('a')
    // 两个 a：标题不是链接，唯一 a 就是 GitHub 按钮（本组件不含其它出口）
    expect(links).toHaveLength(1)
    expect(links[0].attributes('href')).toBe('https://github.com/AxelBeary/Inkglean')
    expect(links[0].attributes('target')).toBe('_blank')
    expect(links[0].attributes('rel')).toContain('noopener')
    // 已明确否掉 star 数
    expect(wrapper.text().toLowerCase()).not.toContain('star')
  })

  it('live:false 时显示「—」', () => {
    const wrapper = mountStrip({ version: { live: false, tag: null, publishedAt: null, url: null } })
    expect(wrapper.find('.oss-ver').text()).toBe('—')
  })

  it('接口失败（version=null）时也显示「—」', () => {
    const wrapper = mountStrip({ version: null })
    expect(wrapper.find('.oss-ver').text()).toBe('—')
  })

  it('live:true 且有 tag 时原样显示接口值', () => {
    const wrapper = mountStrip({ version: { live: true, tag: 'v9.9.9', publishedAt: null, url: null } })
    expect(wrapper.find('.oss-ver').text()).toBe('v9.9.9')
  })

  it('源码里不出现任何 x.y.z 形态的硬编码版本号', () => {
    // 制作人：硬编码版本号就要回来维护，正是要避免的
    expect(stripSource).not.toMatch(/['"`]v?d+.d+.d+['"`]/)
  })

  it('不开代码块（已拍板整块删掉）：只留一句 + 一个按钮', () => {
    expect(stripSource).not.toContain('<pre')
    expect(stripSource).not.toContain('<code')
    expect(stripSource).not.toContain('npm i')
    expect(stripSource).not.toContain('docker run')
  })
})

describe('⑥ LandingArtistBanner 定稿话术一字不动，且位置在下滑区之后', () => {
  it('正文逐字等于 REQ-044:27 A 项定稿话术', () => {
    const wrapper = mount(LandingArtistBanner, {
      global: {
        plugins: [createPinia(), realI18n()],
        stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } }
      }
    })
    expect(wrapper.find('.banner-desc').text()).toBe(
      '把 QQ 接单、Excel 记账、备忘录排期，换成一个网站——客户自助下单查单，你只管画。'
    )
  })

  it('英文词条同样一字未改', () => {
    expect(en.landing.artistBannerText).toBe(
      'Trade your QQ order chats, Excel ledgers and memo schedules for one website — clients order and track by themselves, you just draw.'
    )
  })

  it('页序：展示位 → 双栏能力 → 开源条 → 定稿横幅 → Disclaimer', () => {
    const order = ['PortalShowcaseWall', 'PortalCapabilityColumns', 'PortalOpenSourceStrip', 'LandingArtistBanner', 'Disclaimer']
    let last = -1
    for (const name of order) {
      const at = pageSource.indexOf('<' + name)
      expect(at, name + ' 必须出现在 LandingPage').toBeGreaterThan(-1)
      expect(at, name + ' 的位置顺序不对').toBeGreaterThan(last)
      last = at
    }
  })

  it('页脚合规入口仍挂着（ComplianceFooterLinks 不因本卡被挤掉）', () => {
    expect(pageSource).toContain('<ComplianceFooterLinks')
  })
})

describe('门户默认数据源', () => {
  it('作品墙和版本号都使用接口响应', async () => {
    const items = [ruffle()[0]]
    const version = { live: true, tag: 'v4.3.2', publishedAt: null, url: null }
    getShowcase.mockResolvedValueOnce({ items })
    getGithubVersion.mockResolvedValueOnce(version)
    const showcase = usePortalShowcase()
    const github = useGithubVersion()

    await Promise.all([showcase.load(), github.load()])

    expect(getShowcase).toHaveBeenCalledTimes(1)
    expect(getGithubVersion).toHaveBeenCalledTimes(1)
    expect(showcase.items.value).toEqual(items)
    expect(github.result.value).toEqual(version)
  })

  it('使用公开的展示位和版本端点', async () => {
    const modules = await import('../../../api/modules/portal.ts?raw')
    expect(modules.default).toContain("getJson('/public/showcase')")
    expect(modules.default).toContain("getJson('/public/github-version')")

    // 端点契约（web 侧单一事实源）。服务端路由「真的挂了」由 server 侧测试看守
    // （server/tests/portal-showcase.test.ts / github-version.test.ts），不在 web 测试里越界读盘——
    // web/tsconfig.json 只有 "types": ["vite/client"]，用 node:fs / process 会 vue-tsc 报 TS2307/TS2591。
    expect(modules.default).toContain("'/public/showcase'")
    expect(modules.default).toContain("'/public/github-version'")
  })
})

describe('composable：展示位按 rank 排序、两路失败互不影响', () => {
  const OK: PortalDataSource = {
    getShowcase: () => Promise.resolve({ items: ruffle() as never }),
    getGithubVersion: () => Promise.resolve({ live: true, tag: 'v1.2.0', publishedAt: null, url: null })
  }

  it('数据源返回乱序 → composable 排成 rank 升序', async () => {
    const c = usePortalShowcase(OK)
    await c.load()
    expect(c.items.value.map((i) => i.rank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('展示位请求抛错 → error=true 且 items 清空（断网态，不是空态）', async () => {
    const failing: PortalDataSource = {
      getShowcase: () => Promise.reject(new Error('offline')),
      getGithubVersion: OK.getGithubVersion
    }
    const c = usePortalShowcase(failing)
    await c.load()
    expect(c.error.value).toBe(true)
    expect(c.items.value).toEqual([])
    expect(c.loading.value).toBe(false)
  })

  it('版本号接口抛错 → result=null（渲染成「—」），不伪造版本号', async () => {
    const failing: PortalDataSource = {
      getShowcase: OK.getShowcase,
      getGithubVersion: () => Promise.reject(new Error('offline'))
    }
    const v = useGithubVersion(failing)
    await v.load()
    expect(v.result.value).toBeNull()
    expect(v.loading.value).toBe(false)
  })

  it('两路互不影响：版本号挂了展示位照常出数', async () => {
    const partial: PortalDataSource = {
      getShowcase: OK.getShowcase,
      getGithubVersion: () => Promise.reject(new Error('offline'))
    }
    const c = usePortalShowcase(partial)
    const v = useGithubVersion(partial)
    await Promise.all([c.load(), v.load()])
    expect(c.error.value).toBe(false)
    expect(c.items.value).toHaveLength(9)
    expect(v.result.value).toBeNull()
  })
})
