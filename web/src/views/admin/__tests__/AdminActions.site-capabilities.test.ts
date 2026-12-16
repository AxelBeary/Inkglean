import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import ElementPlus from 'element-plus'
import AdminActions from '../AdminActions.vue'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'
import type { AdminActionItem } from '../../../api/types'

vi.mock('../../../api/index', async () => ({ complianceApi: (await import('../../../api/modules/compliance')).complianceApi }))
vi.mock('../../../stores/artist', () => ({ useArtistStore: () => ({ resetSession: vi.fn() }) }))
enableAutoUnmount(afterEach)

const rows: AdminActionItem[] = [
  { id: 1, admin_id: 1, action: 'site_capabilities_set', target_type: 'site', target_id: 0, reason: 'directory disabled', admin_ip: null, created_at: '2026-12-16T01:00:00Z' },
  { id: 2, admin_id: 1, action: 'artist_status_set', target_type: 'artist', target_id: 7, reason: 'status changed', admin_ip: null, created_at: '2026-12-16T01:01:00Z' },
  { id: 3, admin_id: 1, action: 'admin_actions_export', target_type: 'admin_action', target_id: 0, reason: 'export', admin_ip: null, created_at: '2026-12-16T01:02:00Z' }
]
const requests: URL[] = []
beforeEach(() => {
  requests.length = 0
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost')
    requests.push(url)
    // 筛选夹具按收到的真实 URL 过滤，混合记录保证漏参会泄入其他动作。
    const filtered = rows.filter(row => (!url.searchParams.get('action') || row.action === url.searchParams.get('action')) && (!url.searchParams.get('targetType') || row.target_type === url.searchParams.get('targetType')))
    if (url.pathname.endsWith('/export')) return new Response('fixture unavailable', { status: 400 })
    return new Response(JSON.stringify({ rows: filtered, total: filtered.length }), { status: 200 })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

describe('站点能力留痕真实组件、双语与 HTTP 筛选', () => {
  it.each(['zh-CN', 'en'] as const)('%s 混合表格显示友好标签，动作和对象精确筛选并传给导出', async locale => {
    const words = locale === 'zh-CN' ? { action: '设置站点能力', target: '站点' } : { action: 'Update site capabilities', target: 'Site' }
    const page = mount(AdminActions, { attachTo: document.body, global: {
      plugins: [ElementPlus, createI18n({ legacy: false, locale, messages: { 'zh-CN': zhCN, en } })]
    } })
    await flushPromises()
    expect(page.findAll('.el-table__body tbody tr')).toHaveLength(3)
    expect(page.get('.el-table__body').text()).toContain(words.action)
    expect(page.get('.el-table__body').text()).toContain(words.target)
    expect(page.get('.el-table__body').text()).not.toContain('site_capabilities_set')
    const selects = page.findAllComponents({ name: 'ElSelect' })
    await selects[0].get('.el-select__wrapper').trigger('click')
    await flushPromises()
    const actionOption = [...document.querySelectorAll<HTMLElement>('.el-select-dropdown__item')].find(element => element.textContent === words.action)
    expect(actionOption).toBeDefined()
    actionOption!.click()
    await flushPromises()
    expect(Object.fromEntries(requests.at(-1)!.searchParams)).toEqual({ limit: '100', action: 'site_capabilities_set' })
    await selects[1].get('.el-select__wrapper').trigger('click')
    await flushPromises()
    const targetOption = [...document.querySelectorAll<HTMLElement>('.el-select-dropdown__item')].find(element => element.textContent === words.target)
    expect(targetOption).toBeDefined()
    targetOption!.click()
    await flushPromises()
    expect(Object.fromEntries(requests.at(-1)!.searchParams)).toEqual({ limit: '100', action: 'site_capabilities_set', targetType: 'site' })
    expect(page.findAll('.el-table__body tbody tr')).toHaveLength(1)
    expect(page.get('.el-table__body').text()).toContain('directory disabled')
    expect(page.get('.el-table__body').text()).not.toContain('status changed')
    await page.get('.filter-controls button').trigger('click')
    await flushPromises()
    expect(requests.at(-1)!.pathname).toBe('/api/admin/admin-actions/export')
    expect(Object.fromEntries(requests.at(-1)!.searchParams)).toEqual({ action: 'site_capabilities_set', targetType: 'site' })
  })
})
