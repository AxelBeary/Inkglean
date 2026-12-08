// /for-artists 订单推进面板「节点话术 · 一键复制」（2026-12-08 P3）
// 走真实 LabSyncPanel + LabSpeechCard（mount + trigger）；剪贴板工具 vi.mock
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../locales/zh-CN'
import en from '../../../../locales/en'

const fakes = vi.hoisted(() => ({ copy: vi.fn(async (_text: string) => true) }))
vi.mock('../../../../utils/clipboard', () => ({ copyText: fakes.copy }))

import LabSyncPanel from '../LabSyncPanel.vue'

function i18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}
const lab = zhCN.forArtists.lab
const mountPanel = (locale: 'zh-CN' | 'en' = 'zh-CN') => mount(LabSyncPanel, { global: { plugins: [i18n(locale)] } })
const speech = (w: ReturnType<typeof mountPanel>) => w.find('.speech-text').text()

beforeEach(() => {
  fakes.copy.mockReset()
  fakes.copy.mockResolvedValue(true)
})

describe('LabSyncPanel 节点话术', () => {
  it('初始（线稿）话术已填好变量：客户名、节点名、已付 ¥300、待付 ¥500', () => {
    const w = mountPanel()
    const s = speech(w)
    expect(s).toContain(lab.speechClient)
    expect(s).toContain(zhCN.forArtists.desk.stepLine)
    expect(s).toContain('¥300')
    expect(s).toContain('¥500')
    expect(s).not.toMatch(/[{}]/)
    expect(w.findAll('.speech-var').length).toBeGreaterThanOrEqual(4)
  })

  it('推进到铺色 → 话术切到铺色那条（含截稿日）', async () => {
    const w = mountPanel()
    await w.find('.od-btn--primary').trigger('click')
    const s = speech(w)
    expect(s).toContain(lab.stepColor)
    expect(s).toContain(lab.speechDue)
  })

  it('记一笔尾款 → 已付 ¥800 / 待付 ¥0', async () => {
    const w = mountPanel()
    await w.find('.od-btn--pay').trigger('click')
    const s = speech(w)
    expect(s).toContain('¥800')
    expect(s).toContain('¥0')
    expect(s).not.toContain('¥500')
  })

  it('复制：调用公共 clipboard 工具，参数是填好变量的纯文本；成功后按钮显示已复制', async () => {
    const w = mountPanel()
    await w.find('.speech-raw-toggle input').setValue(true) // 正在看模板原文时复制的仍是成品
    await w.find('.speech-copy').trigger('click')
    await flushPromises()
    expect(fakes.copy).toHaveBeenCalledTimes(1)
    const text = fakes.copy.mock.calls[0][0]
    expect(text).toContain(lab.speechClient)
    expect(text).toContain('¥300')
    expect(text).not.toMatch(/[{}<>]/)
    expect(w.find('.speech-copy').text()).toBe(lab.speechCopied)
  })

  it('复制失败（非安全上下文）显示提示，不抛错', async () => {
    fakes.copy.mockResolvedValue(false)
    const w = mountPanel()
    await w.find('.speech-copy').trigger('click')
    await flushPromises()
    expect(w.find('.speech-fail').text()).toBe(lab.speechCopyFailed)
  })

  it('看模板原文 → 出现真实后台中文 token（如 {客户名}{已付}）', async () => {
    const w = mountPanel()
    await w.find('.speech-raw-toggle input').setValue(true)
    const s = speech(w)
    expect(s).toContain('{' + lab.speechTok.client + '}')
    expect(s).toContain('{' + lab.speechTok.paid + '}')
    expect(s).not.toContain('¥300')
  })

  it('英文界面：五条话术全部能填满变量（无残留花括号）', async () => {
    const w = mountPanel('en')
    for (let i = 0; i < 4; i += 1) {
      expect(speech(w)).not.toMatch(/[{}]/)
      await w.find('.od-btn--primary').trigger('click')
    }
    expect(speech(w)).not.toMatch(/[{}]/)
  })
})
