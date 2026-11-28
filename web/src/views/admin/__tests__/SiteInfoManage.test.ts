// 2026-11-29 合规整改：后台「站方信息」编辑页（GET/PUT /api/admin/site-info）
// 覆盖：四字段回显 / 未填全提示 / 保存载荷（空串 → null 清空）/ 邮箱格式前端拦截 / 加载失败态
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'

const h = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), error: vi.fn(), success: vi.fn() }))

vi.mock('../../../api/index.js', () => ({
  adminSiteInfoApi: { get: h.get, update: h.update },
  legalApi: { getInfo: vi.fn(), getVersion: vi.fn() }
}))

vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    ElMessage: { error: h.error, success: h.success, warning: vi.fn(), info: vi.fn() }
  }
})

import SiteInfoManage from '../SiteInfoManage.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

const FULL = {
  operatorName: '拾绘 · 个人运营',
  contactEmail: 'hi@example.com',
  serverRegion: '美国',
  cloudProvider: 'Hetzner'
}

function mountPage() {
  return mount(SiteInfoManage, { global: { plugins: [ElementPlus, i18n] } })
}

/** 四个输入框（按渲染顺序：运营者/邮箱/地区/云商） */
function inputs(wrapper: ReturnType<typeof mountPage>) {
  return wrapper.findAll('.field-input input')
}

beforeEach(() => {
  vi.clearAllMocks()
  h.get.mockResolvedValue(FULL)
  h.update.mockImplementation((data: unknown) => Promise.resolve(data))
})

describe('站方信息编辑页', () => {
  it('回显四字段；填全时不出「未填写」提示', async () => {
    const wrapper = mountPage()
    await flushPromises()
    const values = inputs(wrapper).map(i => (i.element as HTMLInputElement).value)
    expect(values).toEqual([FULL.operatorName, FULL.contactEmail, FULL.serverRegion, FULL.cloudProvider])
    expect(wrapper.find('.incomplete-hint').exists()).toBe(false)
    wrapper.unmount()
  })

  it('未填全时显示「合规信息未填写」，保存把四个空串转成 null（清空）', async () => {
    h.get.mockResolvedValue({ operatorName: '拾绘', contactEmail: null, serverRegion: null, cloudProvider: null })
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('.incomplete-hint').exists()).toBe(true)

    const save = wrapper.findAll('button').find(b => b.text() === zhCN.admin.siteInfo.save)
    expect(save).toBeTruthy()
    await save!.trigger('click')
    await flushPromises()

    expect(h.update).toHaveBeenCalledWith({
      operatorName: '拾绘', contactEmail: null, serverRegion: null, cloudProvider: null
    })
    expect(h.success).toHaveBeenCalledWith(zhCN.admin.siteInfo.saved)
    wrapper.unmount()
  })

  it('邮箱格式非法：前端拦截，不发请求', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await inputs(wrapper)[1].setValue('not-an-email')
    const save = wrapper.findAll('button').find(b => b.text() === zhCN.admin.siteInfo.save)
    await save!.trigger('click')
    await flushPromises()

    expect(h.update).not.toHaveBeenCalled()
    expect(h.error).toHaveBeenCalledWith(zhCN.admin.siteInfo.emailInvalid)
    wrapper.unmount()
  })

  it('加载失败：提示 + 保存按钮禁用（防空值覆盖已填内容）', async () => {
    h.get.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('.load-error-banner').exists()).toBe(true)
    const save = wrapper.findAll('button').find(b => b.text() === zhCN.admin.siteInfo.save)
    expect((save!.element as HTMLButtonElement).disabled).toBe(true)
    wrapper.unmount()
  })
})
