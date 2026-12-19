// REQ-045 W7B（I07 通知通道诚实化）：OrderInfoCard 通知诚实状态条回归
// 1) 诚实条展示 common.notifyDevTag 灰标 + common.notifyOrderSavedHonesty 事实文案，
//    且条内唯一按钮是「复制客户追踪链接」——绝不伪造发送成功/失败/重试等假状态；
// 2) 点击条内按钮正确 emit regenerate-link（复用既有补发链路，不新增假 API）；
// 3) regeneratingToken 在途时按钮进入 loading 态（真实在途标记，非假状态）。
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../../locales/zh-CN'
import OrderInfoCard from '../OrderInfoCard.vue'

// 真实词条渲染：证明画师看到的是译后文案，且与偏好页/录单页同一个键源
const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  globalInjection: true,
  messages: { 'zh-CN': zhCN }
})

const ORDER = {
  order_no: 'A-2026-001',
  status: 'pending',
  priority: 'medium',
  source: 'self',
  client_qq: '10001',
  client_name: '小笔',
  tier_name: null,
  description: null,
  created_at: '2026-12-01T10:00:00+08:00'
}

function mountCard(regeneratingToken = false) {
  return mount(OrderInfoCard, {
    props: {
      order: { ...ORDER },
      regeneratingToken,
      formatDate: (v: string | null | undefined) => v ?? '-'
    },
    global: { plugins: [ElementPlus, i18n] }
  })
}

describe('OrderInfoCard 通知诚实状态条（REQ-045 W7B）', () => {
  it('诚实条展示开发中灰标与事实文案，绝不含假送达/重试按钮', () => {
    const wrapper = mountCard()
    const bar = wrapper.find('.od-notify-honesty')
    expect(bar.exists()).toBe(true)

    expect(bar.find('.el-tag--info').exists()).toBe(true)
    expect(bar.text()).toContain(zhCN.common.notifyDevTag)
    expect(bar.text()).toContain(zhCN.common.notifyOrderSavedHonesty)

    // 条内唯一按钮 = 复制客户追踪链接；不出现任何伪造的发送成功/失败/重试假状态
    const buttons = bar.findAll('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].text()).toContain(zhCN.orderDetail.copyTrackLink)
    for (const fake of ['发送成功', '发送失败', '重试发送', '已通知买家']) {
      expect(bar.text()).not.toContain(fake)
    }
    wrapper.unmount()
  })

  it('点击条内复制查单链接按钮 → 正确 emit regenerate-link（复用既有补发链路）', () => {
    const wrapper = mountCard()
    const bar = wrapper.find('.od-notify-honesty')
    const btn = bar.findAll('button')[0]
    expect(btn.attributes('disabled')).toBeUndefined()

    btn.trigger('click')
    expect(wrapper.emitted('regenerate-link')).toHaveLength(1)
    wrapper.unmount()
  })

  it('regeneratingToken 在途时按钮进入 loading 态（真实在途标记，非假状态）', () => {
    const wrapper = mountCard(true)
    const btn = wrapper.find('.od-notify-honesty').findAll('button')[0]
    expect(btn.classes()).toContain('is-loading')
    wrapper.unmount()
  })
})
