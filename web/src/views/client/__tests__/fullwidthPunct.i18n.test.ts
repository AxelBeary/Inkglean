// issue #54-2: 插值外的硬编码全角标点（英文态仍显示「（）：」）
// 本批把标点收进 i18n 词条——英文态必须是半角。既有基座（AddonStep.priceorder / PaymentPanel）
// 都 mock 了 vue-i18n，测不到真实英文文案，故这里用真实 i18n 插件按 en 渲染三个代表位：
// 客服下单增项行/折扣行、画师节点差额行、法务页「更新日期」行。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import en from '../../../locales/en'
import zh from '../../../locales/zh-CN'
import AddonStep from '../order-form/AddonStep.vue'
import LegalDoc from '../LegalDoc.vue'
import LegalDocSource from '../LegalDoc.vue?raw'
import { resetLegalInfoCache } from '../../../composables/useLegalInfo'
import PaymentPanel from '../../../components/artist/order/PaymentPanel.vue'
import type { StylePricePreview } from '../order-form/types'

// 2026-11-29：法务页动态注入用例需要切换路由名（PrivacyPolicy / TermsOfService）
const routeState = vi.hoisted(() => ({ name: 'PrivacyPolicy' as 'PrivacyPolicy' | 'TermsOfService' }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ name: routeState.name, params: {}, query: {} })
}))

/** 真实 i18n（en）：插件自带 $t，组件内 useI18n() 也拿到同一份消息 */
function realI18n(locale: 'en' | 'zh-CN') {
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'zh-CN',
    messages: { en, 'zh-CN': zh }
  })
}

/** 全角标点（这批的真问题：英文态不该出现） */
const FULLWIDTH = /[（）：]/

const previewWithDiscount: StylePricePreview = {
  sizeName: '半身',
  baseCents: 10000,
  fixedAddonItems: [],
  percentAddonItems: [{ name: '渐变', percent: 20, amountCents: 2000 }],
  subtotalCents: 12000,
  usage: null,
  rush: null,
  discount: { code: 'SALE', amountCents: 1000 },
  totalCents: 11000
}

function mountAddonStep(locale: 'en' | 'zh-CN') {
  return mount(AddonStep, {
    props: {
      regularAddons: [],
      usageAddons: [],
      rushAddons: [],
      hasAddons: false,
      addonSelections: {},
      selectedUsageId: null,
      selectedRushId: null,
      priceText: () => '',
      preview: previewWithDiscount,
      styleCalcError: '',
      installments: [],
      discountEnabled: true,
      discountValidating: false,
      discountResult: null,
      discountError: ''
    },
    global: {
      plugins: [realI18n(locale)],
      stubs: {
        'el-button': { template: '<button><slot /></button>' },
        'el-input': { template: '<input />' },
        'el-input-number': { template: '<input />' },
        'el-switch': { template: '<input type="checkbox" />' },
        'el-empty': { template: '<div />' }
      }
    }
  })
}

describe('英文态标点：增项/折扣行（issue #54-2）', () => {
  it('英文：百分比增项注与折扣行都用半角括号', () => {
    const wrapper = mountAddonStep('en')
    expect(wrapper.find('.price-line-note').text()).toBe('(of base price)')
    expect(wrapper.find('.price-line.discount').text()).toContain('Est. discount (SALE)')
    expect(wrapper.find('.price-preview').text()).not.toMatch(FULLWIDTH)
  })

  it('中文：仍显示全角括号（词条两侧各自成句，不是一刀切去标点）', () => {
    const wrapper = mountAddonStep('zh-CN')
    expect(wrapper.find('.price-line-note').text()).toBe('（按基础价计算）')
    expect(wrapper.find('.price-line.discount').text()).toContain('预估折扣（SALE）')
  })
})

describe('英文态标点：节点差额行（issue #54-2）', () => {
  it('英文：差额行是半角括号整句', () => {
    const wrapper = mount(PaymentPanel, {
      props: {
        payments: [],
        poolPaidCents: 12000,
        poolFinalCents: 15000,
        poolRemainingCents: 3000,
        installments: [],
        installmentRefs: [{ id: 7, name: '线稿', status: 'partial', paidCents: 12000, amountCents: 15000, remainingCents: 3000 }],
        isTerminal: false,
        revokeSubmitting: false
      },
      global: {
        plugins: [realI18n('en')],
        stubs: {
          'el-card': { template: '<div><slot /><slot name="header" /></div>' },
          'el-button': { template: '<button><slot /></button>' },
          'el-progress': { template: '<div />' },
          'el-tag': { template: '<span><slot /></span>' }
        }
      }
    })
    expect(wrapper.find('.pool-ref-remain').text()).toBe('(Remaining ¥30.00)')
    expect(wrapper.find('.pool-ref').text()).not.toMatch(FULLWIDTH)
  })
})

describe('英文态标点：法务页更新日期（issue #54-2 / 2026-11-29 合规整改）', () => {
  it('英文：接口不可用时回退 i18n 的版本日期，仍是半角冒号整句', async () => {
    resetLegalInfoCache()
    stubLegalInfo(null)
    const wrapper = mount(LegalDoc, { global: { plugins: [realI18n('en')] } })
    await flushPromises()
    expect(wrapper.find('.legal-updated').text()).toBe('Last updated: 2026-11-29')
  })
})

// 后台三处 + 手工下单两处未单独挂载（物料重、且与本批标点改法同形），
// 这里锁词条本身的字符集：英文侧不许出现全角标点，中文侧必须保留（两侧成对不塌成同一句）。
describe('英文态标点：其余词条字符集（issue #54-2）', () => {
  it.each([
    ['styleManage.styleInactiveInParens', en.styleManage.styleInactiveInParens, zh.styleManage.styleInactiveInParens],
    ['admin.greetingPreviewLine', en.admin.greetingPreviewLine, zh.admin.greetingPreviewLine],
    ['dashboard.guestbookReplyLabel', en.dashboard.guestbookReplyLabel, zh.dashboard.guestbookReplyLabel],
    ['orderForm.multOptionalHintInParens', en.orderForm.multOptionalHintInParens, zh.orderForm.multOptionalHintInParens],
    ['orderForm.pctOfBaseInParens', en.orderForm.pctOfBaseInParens, zh.orderForm.pctOfBaseInParens],
    ['orderForm.discountEstimateWithCode', en.orderForm.discountEstimateWithCode, zh.orderForm.discountEstimateWithCode],
    ['orderDetail.payNodeRemainInParens', en.orderDetail.payNodeRemainInParens, zh.orderDetail.payNodeRemainInParens],
    ['compliance.common.updatedOn', en.compliance.common.updatedOn, zh.compliance.common.updatedOn]
  ])('%s 英文半角、中文全角', (_key, enValue, zhValue) => {
    expect(enValue).not.toMatch(FULLWIDTH)
    expect(zhValue).toMatch(FULLWIDTH)
  })
})


// ── 2026-11-29 合规整改：站方信息/出境章由 GET /api/legal/info 动态注入 ──
/** 请求核只用到 ok/status/text；payload=null 表示接口不可用（404），用于验证「未填全即隐藏」 */
function stubLegalInfo(payload: Record<string, unknown> | null): void {
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (payload === null) throw Object.assign(new Error('offline'), { status: 503 }) // 接口未部署/未配置
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) }
  }))
}

// 生效日故意与 i18n 的 2026-11-29 不同，用来证明页头日期取自接口而不是词条
const legalInfo = {
  agreementVersion: '2026-11-30',
  effectiveAt: '2026-11-30',
  operatorName: '拾绘 · 个人运营',
  contactEmail: 'legal@example.com',
  serverRegion: '美国',
  cloudProvider: 'Hetzner'
}

async function mountLegalPage(
  name: 'PrivacyPolicy' | 'TermsOfService',
  locale: 'zh-CN' | 'en',
  payload: Record<string, unknown> | null
) {
  routeState.name = name
  stubLegalInfo(payload)
  const wrapper = mount(LegalDoc, { global: { plugins: [realI18n(locale)] } })
  await flushPromises()
  return wrapper
}

describe('法务页：站方信息与出境章动态注入（2026-11-29）', () => {
  // 其余用例不关心接口：统一给 404，走「未填全」回退，避免真实网络
  beforeEach(() => {
    resetLegalInfoCache()
    stubLegalInfo(null)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('四个字段齐全：注入运营者/邮箱/地区/云商、版本与生效日，并渲染出境章全文', async () => {
    const wrapper = await mountLegalPage('PrivacyPolicy', 'zh-CN', legalInfo)
    expect(wrapper.find('.legal-updated').text()).toBe('更新日期：2026-11-30')
    const site = wrapper.find('.legal-site-info').text()
    expect(site).toContain('拾绘 · 个人运营')
    expect(site).toContain('legal@example.com')
    expect(site).toContain('美国')
    expect(site).toContain('Hetzner')
    const cross = wrapper.find('.legal-cross-border').text()
    expect(cross).toContain('QQ')
    expect(cross).toContain('参考图')
    expect(cross).toContain('技术与日志信息')
    expect(cross).toContain('撤回')
    expect(cross).toContain('2026-11-30')
  })

  it('四个字段任一为 null：整章隐藏，站方信息只显示已填的行', async () => {
    const wrapper = await mountLegalPage('PrivacyPolicy', 'zh-CN', { ...legalInfo, cloudProvider: null })
    expect(wrapper.find('.legal-cross-border').exists()).toBe(false)
    const site = wrapper.find('.legal-site-info').text()
    expect(site).toContain('拾绘 · 个人运营')
    expect(site).not.toContain('Hetzner')
  })

  it('接口不可用 / 未配置：站方信息与出境章都不渲染，日期回退 i18n 值', async () => {
    const wrapper = await mountLegalPage('PrivacyPolicy', 'zh-CN', null)
    expect(wrapper.find('.legal-site-info').exists()).toBe(false)
    expect(wrapper.find('.legal-cross-border').exists()).toBe(false)
    expect(wrapper.find('.legal-updated').text()).toBe('更新日期：2026-11-29')
  })

  it('免责节 emphasis：12px --ink3 + 左 2px --line 夹注，且不出现 --zs 朱砂', async () => {
    const wrapper = await mountLegalPage('TermsOfService', 'zh-CN', legalInfo)
    const warning = wrapper.find('.legal-section--warning')
    expect(warning.exists()).toBe(true)
    expect(warning.text()).toContain('依法承担相应责任')
    // scoped CSS 不进 DOM，样式口径直接对组件源码断言
    expect(LegalDocSource).toMatch(/\.legal-section--warning[\s\S]{0,200}font-size: 12px[\s\S]{0,200}var\(--ink3\)[\s\S]{0,200}2px solid var\(--line\)/)
    expect(LegalDocSource).not.toContain('var(--zs)')
  })
})
