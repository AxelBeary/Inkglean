// DetailStep #145-25：未勾出境同意时，键盘门禁只拦上传触发瓦片，
// 不能连文件列表 × 的键盘删除一起拦掉（EP 给 close 图标挂了 role=button + keydown）。
// 回归口径：撤掉 .el-upload-list 放行后，列表内 keydown 被 preventDefault（本用例转红）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../locales/zh-CN'
import DetailStep from '../DetailStep.vue'
import { ElMessage } from 'element-plus'
import type { RefFileItem } from '../types'

vi.mock('../../../../api/index', () => ({
  artistPublicApi: {},
  legalApi: { getInfo: () => Promise.resolve(null), getVersion: () => Promise.resolve(null) },
  uploadApi: { reference: vi.fn() }
}))
vi.mock('../../../../utils/sanitize', () => ({ sanitizeHtml: (html: string) => html || '' }))
vi.mock('../../../../utils/track', () => ({
  getAnonToken: () => Promise.resolve('tok'),
  getFreshAnonToken: () => Promise.resolve('tok')
}))
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return { ...actual, ElMessage: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }
})

const i18n = createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN } })

const FILE_ITEM: RefFileItem = {
  name: 'picked.png',
  url: 'blob:http://localhost/u-1',
  uid: 'u-1',
  status: 'success'
}

function mountStep() {
  return mount(DetailStep, {
    props: {
      inspireTags: [],
      workflowStages: [],
      revisionNote: '',
      uploadRequest: () => Promise.resolve(),
      refFileList: [FILE_ITEM],
      crossBorderAgreed: false
    },
    global: { plugins: [ElementPlus, i18n] }
  })
}

function pressKeyOn(el: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  el.dispatchEvent(event)
  return event
}

describe('DetailStep 未同意时键盘门禁范围（#145-25）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('上传触发瓦片 Enter → 拦截并提示', () => {
    const w = mountStep()
    // 真实焦点目标是 EP 的上传瓦片本身（tabindex=0），不是里面的 disabled 按钮
    const trigger = w.get('.el-upload--picture-card').element
    const event = pressKeyOn(trigger, 'Enter')

    expect(event.defaultPrevented).toBe(true)
    expect(ElMessage.warning).toHaveBeenCalledWith(zhCN.legal.crossBorder.uploadLocked)
  })

  it('文件列表内的 × 删除按钮 Enter → 不拦（EP 自己的键盘删除照常到达）', () => {
    const w = mountStep()
    const item = w.get('.el-upload-list__item').element
    // EP 的键盘删除目标是列表项里的 close 图标（role=button/tabindex=0，自带 keydown 处理）
    const target = item.querySelector('.el-icon--close[role="button"]') ?? item
    pressKeyOn(target, 'Enter')

    // 关键回归：门禁不抢事件 → 不弹「未同意」提示（撤掉放行后这里会收到 warning，用例转红）
    expect(ElMessage.warning).not.toHaveBeenCalled()
  })
})
