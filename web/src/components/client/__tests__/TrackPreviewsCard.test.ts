// D2 拆卡：客户查单页过程稿卡（TrackPreviewsCard）组件级回归
// 覆盖：空列表整块不渲染 / 排序口径 / 缩略图开灯箱且当前图正确 / 关闭后消失 /
//      ≥2 张出对比入口并展开同一组件 / 裂图把 src 冒泡给页面换签
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  ElImageViewer: {
    name: 'ElImageViewer',
    props: {
      urlList: { type: Array, default: () => [] },
      initialIndex: { type: Number, default: 0 }
    },
    emits: ['close', 'switch', 'error'],
    methods: {
      setActiveItem(this: { $emit: (event: string, value: unknown) => void }, index: number) {
        this.$emit('switch', index)
      }
    },
    template: '<div class="viewer-stub" :data-total="urlList.length" :data-index="initialIndex"><slot name="viewer-error" src="" /><slot /></div>'
  }
}))

vi.mock('element-plus', () => ({ ElImageViewer: h.ElImageViewer }))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

import TrackPreviewsCard from '../TrackPreviewsCard.vue'
import PreviewCompare from '../../order/PreviewCompare.vue'

type Row = { id: number; url: string; caption: string | null; createdAt: string }

const ROWS: Row[] = [
  { id: 11, url: '/p/a.png', caption: '线稿', createdAt: '2026-11-01T10:00:00Z' },
  { id: 12, url: '/p/b.png', caption: null, createdAt: '2026-11-03T10:00:00Z' }
]

function mountCard(previews: Row[] = ROWS) {
  return mount(TrackPreviewsCard, {
    props: { previews },
    global: { mocks: { $t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) } }
  })
}

function viewer(wrapper: ReturnType<typeof mountCard>) {
  return wrapper.findComponent({ name: 'ElImageViewer' })
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('TrackPreviewsCard 客户侧过程稿卡', () => {
  it('没有过程稿时整块不渲染（与拆前一致）', () => {
    const wrapper = mountCard([])
    expect(wrapper.find('.preview-block').exists()).toBe(false)
    expect(wrapper.find('.preview-ref').exists()).toBe(false)
    wrapper.unmount()
  })

  it('沿用迁移 v81 排序口径：时间倒序、同刻按 id 倒序', () => {
    const same = mountCard([
      { id: 21, url: '/p/s1.png', caption: null, createdAt: '2026-11-05T10:00:00Z' },
      { id: 22, url: '/p/s2.png', caption: null, createdAt: '2026-11-05T10:00:00Z' }
    ])
    expect(same.findAll('.preview-ref-img').map(img => img.attributes('src'))).toEqual(['/p/s2.png', '/p/s1.png'])
    same.unmount()

    const wrapper = mountCard()
    expect(wrapper.findAll('.preview-ref-img').map(img => img.attributes('src'))).toEqual(['/p/b.png', '/p/a.png'])
    expect(wrapper.findAll('.preview-ref-caption')).toHaveLength(1)
    wrapper.unmount()
  })

  it('点击缩略图（按钮）打开灯箱，当前图 = 被点的那张；关闭后消失', async () => {
    const wrapper = mountCard()
    expect(viewer(wrapper).exists()).toBe(false)

    await wrapper.findAll('.preview-ref-btn')[1].trigger('click')
    expect(viewer(wrapper).exists()).toBe(true)
    // 第 2 张是排序后的 /p/a.png（11-01），索引 1
    expect(viewer(wrapper).attributes('data-index')).toBe('1')
    expect(viewer(wrapper).attributes('data-total')).toBe('2')

    await wrapper.get('button[aria-label="preview.lightboxClose"]').trigger('click')
    expect(viewer(wrapper).exists()).toBe(false)
    wrapper.unmount()
  })

  it('≥2 张才出对比入口；展开的是同一个 PreviewCompare 组件', async () => {
    const single = mountCard([ROWS[0]])
    expect(single.find('.preview-compare-btn').exists()).toBe(false)
    expect(single.find('.cmp').exists()).toBe(false)
    single.unmount()

    const wrapper = mountCard()
    const entry = wrapper.get('.preview-compare-btn')
    expect(entry.attributes('aria-expanded')).toBe('false')
    await entry.trigger('click')

    expect(wrapper.get('.preview-compare-btn').attributes('aria-expanded')).toBe('true')
    const compare = wrapper.findComponent(PreviewCompare)
    expect(compare.exists()).toBe(true)
    expect(compare.props('previews')).toHaveLength(2)
    // 默认最新两版：A=11-03、B=11-01
    expect(wrapper.findAll('.cmp-img')[0].attributes('src')).toBe('/p/b.png')
    wrapper.unmount()
  })

  it('裂图：把失败图 src 冒泡给页面（由既有 onTrackImgError 换签，不另造机制）', async () => {
    const wrapper = mountCard()
    await wrapper.findAll('.preview-ref-img')[0].trigger('error')
    expect(wrapper.emitted('image-error')).toEqual([['/p/b.png']])
    wrapper.unmount()
  })
})
