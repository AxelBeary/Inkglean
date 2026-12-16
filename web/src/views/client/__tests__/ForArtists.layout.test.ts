// B6 画师介绍页 /for-artists · 布局与文案契约
// 锁五条（对应卡面验收清单）：
//   ① 页头 sticky 且始终含登录按钮；登录目标就是既有 /login（本卡不改它的逻辑）
//   ② REQ-044:27 定稿话术逐字出现在首屏，且**引用** landing.artistBannerText 单一词条（不复制第二份）
//   ③ 结构六段齐全：页头 / 首屏 / 三步 / 细节 / 对比 / 结尾 CTA（2026-12-08 P4 加「细节」陈列段，原五段→六段）
//   ④ CTA 只出现两次（顶部 + 结尾），中间不插（制作人拍板「非注册漏斗」）
//   ⑤ 标题两行各自成块（视觉稿第一版把「我们」拆到两行的回归点）
// 2026-12-05（D-01 研判）：原⑤「界面」截图占位区已删除——每格净宽仅 296×185px 看不清，
//   与上方 4 大真实互动沙盒 70%~85% 重复；本文件改为「占位区不得回潮」的负向守卫。
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

const readCapability = vi.hoisted(() => vi.fn().mockResolvedValue({ directoryEnabled: true }))
vi.mock('../../../api/modules/site-capabilities', () => ({ siteCapabilitiesApi: { public: readCapability } }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

import ForArtists from '../ForArtists.vue'
// 源码级断言：渲染面被桩替换后测不出「引用同一条词条 / 没用占位组件」这类结构
import source from '../ForArtists.vue?raw'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { en, 'zh-CN': zhCN } })
}

function mountPage(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return mount(ForArtists, {
    global: {
      plugins: [realI18n(locale)],
      stubs: {
        ClientFloatingActions: true,
        ComplianceFooterLinks: true,
        Disclaimer: true,
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('页头：sticky + 始终有登录按钮', () => {
  it('页头带吸顶类，且登录链接指向 /login', () => {
    const wrapper = mountPage()
    const head = wrapper.find('.fa-head')
    expect(head.exists()).toBe(true)
    const login = head.find('a.fa-login')
    expect(login.exists()).toBe(true)
    expect(login.attributes('href')).toBe('/login')
    expect(login.text()).toBe(zhCN.forArtists.navLogin)
  })

  it('页头 sticky 写在样式里（不是靠父层 overflow 撑出来的假吸顶）', () => {
    const style = source.slice(source.indexOf('<style'))
    expect(style).toMatch(/\.fa-head\s*\{[^}]*position:\s*sticky/)
    expect(style).toMatch(/\.fa-head\s*\{[^}]*top:\s*0/)
  })

  it('/login 零改动：本页不含任何登录表单或 auth 调用', () => {
    // 本卡只做介绍页；出现 authApi / 登录表单就是越界（登录逻辑在 views/artist/Login.vue）
    expect(source).not.toContain('authApi')
    expect(source).not.toContain('useArtistStore')
    expect(source).not.toMatch(/<el-form/)
  })
})

describe('REQ-044:27 定稿话术：逐字 + 单一词条', () => {
  it('首屏逐字渲染定稿话术（与 LandingArtistBanner 同一条中文）', () => {
    const wrapper = mountPage()
    const lead = wrapper.find('.fa-lead')
    expect(lead.exists()).toBe(true)
    // REQ-044:37 已拍板「不得自行改动此句」——这里锁死逐字一致
    expect(lead.text()).toBe('把 QQ 接单、Excel 记账、备忘录排期，换成一个网站——客户自助下单查单，你只管画。')
    expect(lead.text()).toBe(zhCN.landing.artistBannerText)
  })

  it('引用同一词条而不是复制第二份（源码里只能有 key，不能有那句原文）', () => {
    expect(source).toContain("$t('landing.artistBannerText')")
    expect(source).not.toContain('把 QQ 接单')
  })

  it('英文态引用的也是同一条词条（两语言共用一份，不各译各的）', () => {
    const wrapper = mountPage('en')
    expect(wrapper.find('.fa-lead').text()).toBe(en.landing.artistBannerText)
  })

  it('解释性正文与定稿话术是两条独立词条（改它不算改定稿）', () => {
    const wrapper = mountPage()
    const detail = wrapper.find('.fa-lead-detail')
    expect(detail.exists()).toBe(true)
    expect(detail.text()).toBe(zhCN.forArtists.heroLeadDetail)
    // 两条不得是同一句（哪天被合并成一句，说明定稿又被顺手改了）
    expect(detail.text()).not.toBe(wrapper.find('.fa-lead').text())
  })

  it('新增段落全部走 forArtists.* 新 key（与定稿话术分开，可自由改写）', () => {
    expect(source).toContain("$t('forArtists.heroTitleLine1')")
    expect(source).toContain("$t('forArtists.stepsTitle')")
    expect(source).toContain("$t('forArtists.whyTitle')")
    expect(source).toContain("$t('forArtists.endTitle')")
    // 定稿话术那条 key 不许被搬进 forArtists 命名空间（搬进去就等于有第二份）
    expect(Object.keys(zhCN.forArtists)).not.toContain('artistBannerText')
  })
})

describe('结构六段与 CTA 次数', () => {
  it('六段齐全：页头 / 首屏 / 三步 / 细节 / 对比 / 结尾 CTA', () => {
    const wrapper = mountPage()
    expect(wrapper.find('.fa-head').exists()).toBe(true)     // 页头
    expect(wrapper.find('.fa-hero').exists()).toBe(true)     // 首屏
    expect(wrapper.find('#steps').exists()).toBe(true)       // 三步（同时是「看看怎么用」锚点）
    expect(wrapper.find('#details').exists()).toBe(true)     // 细节（P4 新增，纯陈列）
    expect(wrapper.find('.fa-compare').exists()).toBe(true)  // 对比
    expect(wrapper.find('.fa-endcta').exists()).toBe(true)   // 结尾 CTA
    // 三步是 3 条，对比是两栏
    expect(wrapper.findAll('.fa-step')).toHaveLength(3)
    expect(wrapper.findAll('.fa-cmp')).toHaveLength(2)
    // 对比两栏条数必须相等（逐条配对高亮靠下标对齐）
    const cols = wrapper.findAll('.fa-cmp')
    expect(cols[0].findAll('li').length).toBe(cols[1].findAll('li').length)
    expect(cols[0].findAll('li')).toHaveLength(6)
  })

  it('CTA 恰好两次：页头登录 + 首屏一对 + 结尾一对', async () => {
    const wrapper = mountPage()
    await flushPromises()
    // 正文里带 .fa-btn 的按钮只应出现在首屏与结尾两块
    const ctaBlocks = ['fa-hero', 'fa-endcta']
    const btnCount = wrapper.findAll('.fa-btn').length
    expect(btnCount).toBe(4) // 首屏 2（登录 / 看看怎么用）+ 结尾 2（登录 / 看看别人的主页）
    for (const cls of ctaBlocks) {
      expect(wrapper.find('.' + cls + ' .fa-btn').exists()).toBe(true)
    }
    // 三步与对比区里不许插按钮（中间不插 CTA 的机械判据）
    expect(wrapper.find('#steps .fa-btn').exists()).toBe(false)
    expect(wrapper.find('.fa-compare .fa-btn').exists()).toBe(false)
    expect(wrapper.find('#details .fa-btn').exists()).toBe(false)
  })

  it('结尾 CTA 指向 /login 与 /artists（先介绍再登录 / 先看别人的主页）', async () => {
    const wrapper = mountPage()
    await flushPromises()
    const hrefs = wrapper.findAll('.fa-endcta a').map(a => a.attributes('href'))
    expect(hrefs).toContain('/login')
    expect(hrefs).toContain('/artists')
  })
})

describe('第⑤节「界面」占位区已删除（2026-12-05 研判 D-01，不得回潮）', () => {
  it('页面不再渲染截图位，也不再依赖 ArtistShotPlaceholder', () => {
    const wrapper = mountPage()
    expect(wrapper.find('.fa-shots').exists()).toBe(false)
    expect(source).not.toContain('ArtistShotPlaceholder')
    // 词条也一并下线：留着就是下一次被拿回去重建占位区的钩子
    expect(Object.keys(zhCN.forArtists)).not.toContain('lookEyebrow')
    expect(Object.keys(zhCN.forArtists)).not.toContain('shotHint')
  })

  it('源码里仍然没有内联假截图（占位删了，图更不能乱塞）', () => {
    expect(source).not.toMatch(/<img\s/)
    expect(source).not.toContain('screenshot')
    expect(source).not.toContain('/uploads/')
  })
})

describe('标题断行（视觉稿第一版「我们」被拆到两行的回归点）', () => {
  it('标题拆成两条独立的行块，不做自动折行', () => {
    const wrapper = mountPage()
    const lines = wrapper.findAll('.fa-h1-line')
    expect(lines).toHaveLength(2)
    expect(lines[0].text()).toBe(zhCN.forArtists.heroTitleLine1)
    expect(lines[1].text()).toBe(zhCN.forArtists.heroTitleLine2)
    // 「我们」两字必须完整落在第二行内（回归点：曾把它拆到两行）
    expect(lines[1].text()).toContain('我们')
  })

  it('行块是 display:block，且 h1 带 text-wrap:balance 双保险', () => {
    const style = source.slice(source.indexOf('<style'))
    expect(style).toMatch(/\.fa-h1-line\s*\{\s*display:\s*block/)
    expect(style).toMatch(/\.fa-h1\s*\{[^}]*text-wrap:\s*balance/)
  })
})

describe('移动端单列与触控目标', () => {
  it('两处容器都用 minmax(min(100%, …)) —— 窄屏自然落单列，不写死列数', () => {
    const style = source.slice(source.indexOf('<style'))
    // 三步 / 对比两处（第⑤节截图位已删）
    expect((style.match(/minmax\(min\(100%,/g) || []).length).toBeGreaterThanOrEqual(2)
  })

  it('主按钮 min-height 不低于 44px 触控下限', () => {
    const style = source.slice(source.indexOf('<style'))
    const m = /\.fa-btn\s*\{[^}]*min-height:\s*(\d+)px/.exec(style)
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBeGreaterThanOrEqual(44)
  })
})

it('关闭目录时页头与结尾均隐藏发现入口，仍可登录', async () => {
  readCapability.mockResolvedValueOnce({ directoryEnabled: false })
  const w = mountPage()
  await flushPromises()
  expect(w.findAll('a[href="/artists"]')).toHaveLength(0)
  expect(w.find('a[href="/login"]').exists()).toBe(true)
  w.unmount()
})
