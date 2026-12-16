// REQ-045 I22：分享模板白名单导入预览与安全恢复面板
// 覆盖：导出脱敏 JSON、导入合法包进入预览、展示被剥离敏感字段、
// 取消不触发 apply、确认触发 apply、非法输入显示错误且保留输入。
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { DashboardPrefs } from '../../../../api/types'
import {
  TEMPLATE_SHARE_FORMAT,
  type TemplateSharePackageV1
} from '../../../../utils/templateTransfer'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

import TemplateTransferPanel from '../TemplateTransferPanel.vue'

function makePrefs(): DashboardPrefs {
  return {
    v: 1,
    order: ['greet', 'plaque', 'stats', 'todo'],
    hidden: ['todo'],
    width: { greet: 'full' },
    density: { plaque: 3 },
    scheduleStyle: 'bars',
    greetStyle: 'plain',
    pageAlign: 'center',
    pageMax: 1350
  }
}

function mountPanel(
  showcaseConfig: Record<string, unknown> = { templateId: 'gallery', paletteId: 'ink' }
) {
  return mount(TemplateTransferPanel, {
    props: { dashboardPrefs: makePrefs(), showcaseConfig }
  })
}

function findBtn(wrapper: ReturnType<typeof mountPanel>, name: string) {
  const btn = wrapper.find(`[data-ttp="${name}"]`)
  expect(btn.exists()).toBe(true)
  return btn
}

describe('REQ-045 I22 TemplateTransferPanel', () => {
  it('导出脱敏：JSON 只含白名单字段，敏感键不进入产物且被记入剥离报告', async () => {
    const wrapper = mountPanel({ templateId: 'gallery', customerQQ: '123456', token: 'secret-token' })

    await findBtn(wrapper, 'export-btn').trigger('click')

    const jsonText = wrapper.find('[data-ttp="export-json"]').element as HTMLTextAreaElement
    const exported = JSON.parse(jsonText.value) as Record<string, unknown>

    expect(exported.format).toBe(TEMPLATE_SHARE_FORMAT)
    expect((exported.showcase as Record<string, unknown>).templateId).toBe('gallery')
    // 敏感键物理剥离：值与键名都不进入分享 JSON
    expect(jsonText.value).not.toContain('123456')
    expect(jsonText.value).not.toContain('secret-token')
    expect(exported.customerQQ).toBeUndefined()
    expect(exported.token).toBeUndefined()
    // dashboard 只携带白名单字段（内部 schema 版本 v 不外发）
    expect(Object.keys(exported.dashboard as object)).not.toContain('v')

    wrapper.unmount()
  })

  it('导入合法包：进入本地草稿预览态，展示将应用的设置，不自动 emit apply', async () => {
    const wrapper = mountPanel()
    const pkg = {
      format: TEMPLATE_SHARE_FORMAT,
      exportedAt: '2026-12-09T00:00:00.000Z',
      dashboard: { order: ['greet', 'stats'], pageAlign: 'left' },
      showcase: { templateId: 'folio', paletteId: 'dusk' }
    }

    await wrapper.find('[data-ttp="import-json"]').setValue(JSON.stringify(pkg))
    await findBtn(wrapper, 'preview-btn').trigger('click')

    expect(wrapper.find('.ttp-preview').exists()).toBe(true)
    // 预览行成对渲染：布局 + 配色字段标签都在
    const labels = wrapper.findAll('.ttp-k').map(k => k.text())
    expect(labels).toContain('templateTransfer.fieldOrder')
    expect(labels).toContain('templateTransfer.fieldPageAlign')
    expect(labels).toContain('templateTransfer.fieldTemplate')
    // 只进预览，不触发应用
    expect(wrapper.emitted('apply')).toBeUndefined()

    wrapper.unmount()
  })

  it('预览展示被安全剔除的未知/敏感键与未知板块提醒', async () => {
    const wrapper = mountPanel()
    const pkg = {
      format: TEMPLATE_SHARE_FORMAT,
      exportedAt: '2026-12-09T00:00:00.000Z',
      token: 'secret-token',
      dashboard: { order: ['greet', 'fakePanel'], secret: 'x' },
      showcase: { templateId: 'classic', contact: 'someone' }
    }

    await wrapper.find('[data-ttp="import-json"]').setValue(JSON.stringify(pkg))
    await findBtn(wrapper, 'preview-btn').trigger('click')

    const warnText = wrapper.findAll('.ttp-warn .ttp-v').map(v => v.text())
    // 只记字段名，不含敏感值
    expect(warnText).toContain('token')
    expect(warnText).toContain('dashboard.secret')
    expect(warnText).toContain('showcase.contact')
    expect(warnText).toContain('fakePanel')
    const rendered = wrapper.find('.ttp-preview').text()
    expect(rendered).not.toContain('secret-token')
    expect(rendered).not.toContain('someone')

    wrapper.unmount()
  })

  it('取消预览：预览清空且不触发 apply，用户输入保留', async () => {
    const wrapper = mountPanel()
    const pkg = { format: TEMPLATE_SHARE_FORMAT, dashboard: { order: ['greet'] } }
    const raw = JSON.stringify(pkg)

    await wrapper.find('[data-ttp="import-json"]').setValue(raw)
    await findBtn(wrapper, 'preview-btn').trigger('click')
    await findBtn(wrapper, 'cancel-btn').trigger('click')

    expect(wrapper.find('.ttp-preview').exists()).toBe(false)
    expect(wrapper.emitted('apply')).toBeUndefined()
    // 取消只清预览，原始粘贴文本不动
    expect((wrapper.find('[data-ttp="import-json"]').element as HTMLTextAreaElement).value).toBe(raw)

    wrapper.unmount()
  })

  it('确认应用：携带净化后的模板包 emit apply，预览随之关闭', async () => {
    const wrapper = mountPanel()
    const pkg = { format: TEMPLATE_SHARE_FORMAT, showcase: { templateId: 'atelier' } }

    await wrapper.find('[data-ttp="import-json"]').setValue(JSON.stringify(pkg))
    await findBtn(wrapper, 'preview-btn').trigger('click')
    await findBtn(wrapper, 'confirm-btn').trigger('click')

    const applyEvents = wrapper.emitted('apply')
    expect(applyEvents).toBeTruthy()
    expect(applyEvents).toHaveLength(1)
    const emittedPkg = applyEvents?.[0]?.[0] as TemplateSharePackageV1
    expect(emittedPkg.format).toBe(TEMPLATE_SHARE_FORMAT)
    expect(emittedPkg.showcase?.templateId).toBe('atelier')
    expect(wrapper.find('.ttp-preview').exists()).toBe(false)

    wrapper.unmount()
  })

  it('非法输入：显示错误原因并保留用户输入，不进入预览', async () => {
    const wrapper = mountPanel()
    const bad = '{ not valid json'

    await wrapper.find('[data-ttp="import-json"]').setValue(bad)
    await findBtn(wrapper, 'preview-btn').trigger('click')

    // 错误原因清晰展示（此处 t 直接回显词条键）
    expect(wrapper.find('.ttp-error').text()).toBe('templateTransfer.errorInvalidJson')
    expect(wrapper.find('.ttp-preview').exists()).toBe(false)
    expect(wrapper.emitted('apply')).toBeUndefined()
    // 用户输入保留，可修改后重试
    expect((wrapper.find('[data-ttp="import-json"]').element as HTMLTextAreaElement).value).toBe(bad)

    wrapper.unmount()
  })
})
