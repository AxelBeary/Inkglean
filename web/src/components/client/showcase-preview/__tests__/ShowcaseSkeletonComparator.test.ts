// REQ-045 I08 / T14：ShowcaseSkeletonComparator 关键断言
// 覆盖：三种骨架切换后结构特征不同，但作品数量与套餐价格数值完全一致；
//       键盘切换（方向键）、减少动效开关、脱敏样本无私密字段。
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ShowcaseSkeletonComparator from '../ShowcaseSkeletonComparator.vue'
import { SHOWCASE_SAMPLE } from '../sampleFixture'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: unknown) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

/** 与组件模板一致的 $t mock：键回显，便于断言零硬编码文案 */
function mountComparator() {
  return mount(ShowcaseSkeletonComparator, {
    global: {
      mocks: {
        $t: (key: string, params?: unknown) => (params ? `${key}:${JSON.stringify(params)}` : key)
      }
    }
  })
}

/** 收集当前面板内所有 [data-price-cents] 数值的去重升序集合 */
function priceCentsOf(wrapper: ReturnType<typeof mountComparator>): string[] {
  return Array.from(
    new Set(wrapper.findAll('[data-price-cents]').map(node => node.attributes('data-price-cents') ?? ''))
  ).sort((a, b) => Number(a) - Number(b))
}

const EXPECTED_PRICES = ['12800', '25600', '48000']

describe('ShowcaseSkeletonComparator（REQ-045 I08）', () => {
  it('脱敏样本不含真实联系方式或私密字段', () => {
    const serialized = JSON.stringify(SHOWCASE_SAMPLE)
    expect(serialized).not.toMatch(
      /@|qq|微信|weixin|whatsapp|telegram|phone|tel[:s]|email|查单|订单查询|联系方式|contact|token|secret/i
    )
    // 素材形状红线：状态固定 open、4 幅作品、3 个套餐、无 http(s) 外链
    expect(SHOWCASE_SAMPLE.status).toBe('open')
    expect(SHOWCASE_SAMPLE.artworks).toHaveLength(4)
    expect(SHOWCASE_SAMPLE.tiers).toHaveLength(3)
    expect(serialized).not.toMatch(/https?:\/\//)
    expect(SHOWCASE_SAMPLE.artworks.every(a => a.image.startsWith('data:image/svg+xml,'))).toBe(true)
  })

  it('默认渲染画廊骨架：大幅主视觉 + 画册网格，其余两种未渲染', () => {
    const wrapper = mountComparator()
    const panel = wrapper.find('[data-active-skeleton]')
    expect(panel.attributes('data-active-skeleton')).toBe('gallery')
    // 画廊结构特征：主视觉按钮 + 画册网格 + 报价行
    expect(wrapper.find('.skg-hero').exists()).toBe(true)
    expect(wrapper.findAll('.skg-item')).toHaveLength(3)
    expect(wrapper.findAll('.skg-quote-row')).toHaveLength(3)
    expect(wrapper.find('.skb-root').exists()).toBe(false)
    expect(wrapper.find('.skm-root').exists()).toBe(false)
    // tablist：三个 role="tab"，当前 gallery 选中
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs).toHaveLength(3)
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(tabs[1].attributes('aria-selected')).toBe('false')
  })

  it('点击切换品牌骨架：左右分屏首屏 + 章节锚点导航 + 流程/规则章节', async () => {
    const wrapper = mountComparator()
    await wrapper.find('[role="tab"][data-skeleton="brand"]').trigger('click')
    expect(wrapper.find('[data-active-skeleton]').attributes('data-active-skeleton')).toBe('brand')
    // 品牌结构特征：分屏首屏（文案列 + 图像列）与四个章节锚点
    expect(wrapper.find('.skb-hero-copy').exists()).toBe(true)
    expect(wrapper.find('.skb-hero-art').exists()).toBe(true)
    const navLinks = wrapper.findAll('.skb-nav-link')
    expect(navLinks).toHaveLength(4)
    expect(wrapper.find('#skb-process').exists()).toBe(true)
    expect(wrapper.find('#skb-rules').exists()).toBe(true)
    expect(wrapper.findAll('.skb-step')).toHaveLength(4)
    expect(wrapper.findAll('.skb-rule')).toHaveLength(3)
    expect(wrapper.find('.skg-hero').exists()).toBe(false)
  })

  it('点击切换橱窗骨架：分类筛选 + 套餐价格卡片 + 起价/排期/立即选款入口', async () => {
    const wrapper = mountComparator()
    await wrapper.find('[role="tab"][data-skeleton="shop"]').trigger('click')
    expect(wrapper.find('[data-active-skeleton]').attributes('data-active-skeleton')).toBe('shop')
    // 橱窗结构特征：全部 + 3 个分类 chip、3 张价格卡、入口条 CTA
    expect(wrapper.findAll('.skm-chip')).toHaveLength(4)
    expect(wrapper.findAll('.skm-card')).toHaveLength(3)
    expect(wrapper.find('.skm-entry-cta').exists()).toBe(true)
    // 分类筛选联动：只看人物后剩 1 张卡、2 幅作品
    await wrapper.find('[data-category="portrait"]').trigger('click')
    expect(wrapper.findAll('.skm-card')).toHaveLength(1)
    expect(wrapper.findAll('[data-artwork-id]')).toHaveLength(2)
  })

  it('三种骨架的作品数量与套餐价格数值完全一致', async () => {
    const wrapper = mountComparator()
    const artworkIds = new Set(SHOWCASE_SAMPLE.artworks.map(a => a.id))

    const perSkeletonArtworks: number[] = []
    const tabIds = ['gallery', 'brand', 'shop'] as const
    for (const id of tabIds) {
      await wrapper.find(`[role="tab"][data-skeleton="${id}"]`).trigger('click')
      const ids = wrapper.findAll('[data-artwork-id]').map(node => node.attributes('data-artwork-id') ?? '')
      // 同一骨架内无重复展示，且与素材集合完全一致
      expect(new Set(ids).size).toBe(ids.length)
      ids.forEach(v => expect(artworkIds.has(v)).toBe(true))
      perSkeletonArtworks.push(ids.length)
      // 价格数值集合与素材严格一致
      expect(priceCentsOf(wrapper)).toEqual(EXPECTED_PRICES)
    }
    // 三种骨架的作品数量完全一致（均为 4）
    expect(perSkeletonArtworks.every(n => n === SHOWCASE_SAMPLE.artworks.length)).toBe(true)
  })

  it('方向键可在 tablist 内切换骨架，Enter/点击可达', async () => {
    const wrapper = mountComparator()
    const tablist = wrapper.find('[role="tablist"]')
    // ArrowRight：gallery → brand
    await tablist.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.find('[data-active-skeleton]').attributes('data-active-skeleton')).toBe('brand')
    expect(wrapper.find('[role="tab"][data-skeleton="brand"]').attributes('tabindex')).toBe('0')
    // ArrowRight：brand → shop；ArrowLeft 回退；Home 回到首个
    await tablist.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.find('[data-active-skeleton]').attributes('data-active-skeleton')).toBe('shop')
    await tablist.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.find('[data-active-skeleton]').attributes('data-active-skeleton')).toBe('brand')
    await tablist.trigger('keydown', { key: 'Home' })
    expect(wrapper.find('[data-active-skeleton]').attributes('data-active-skeleton')).toBe('gallery')
    // Tab/Enter：button role=tab 天生纳入 Tab 序列，Enter 原生触发 click；这里验证点击路径切到 shop
    await wrapper.find('[role="tab"][data-skeleton="shop"]').trigger('click')
    expect(wrapper.find('[data-active-skeleton]').attributes('data-active-skeleton')).toBe('shop')
  })

  it('减少动效开关：一键关闭/恢复，挂载点同步 data-motion', async () => {
    const wrapper = mountComparator()
    const root = wrapper.find('.skc-root')
    expect(root.attributes('data-motion')).toBe('on')
    const toggle = wrapper.find('.skc-motion')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    await toggle.trigger('click')
    expect(root.attributes('data-motion')).toBe('off')
    expect(toggle.attributes('aria-pressed')).toBe('true')
    expect(toggle.text()).toBe('showcasePreview.motion.on')
    await toggle.trigger('click')
    expect(root.attributes('data-motion')).toBe('on')
    expect(toggle.attributes('aria-pressed')).toBe('false')
  })
})
