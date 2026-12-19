// REQ-045 I06: HealthCheck 新鲜度 / 检查来源 / 未覆盖占位 / 加载失败态
// 铁律用例：未覆盖能力恒 unknown 绝不显示为 ok；快照超过 5 分钟翻牌为已过期。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const hoisted = vi.hoisted(() => ({
  getHealth: vi.fn(),
  getSystemVersion: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  resetSession: vi.fn()
}))

vi.mock('../../../api/index.js', () => ({
  adminApi: { getHealth: hoisted.getHealth, getSystemVersion: hoisted.getSystemVersion }
}))
vi.mock('../../../stores/artist.js', () => ({ useArtistStore: () => ({ resetSession: hoisted.resetSession }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({ ElMessage: { success: hoisted.msgSuccess, error: hoisted.msgError } }))

import HealthCheck from '../HealthCheck.vue'

const STUBS = {
  'el-card': { template: '<div><slot name="header" /><slot /></div>' },
  'el-button': {
    props: ['loading', 'disabled', 'type', 'text', 'size'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  'el-tag': { template: '<span><slot /></span>' },
  'el-empty': { props: ['description'], template: '<div class="stub-empty">{{ description }}</div>' },
  'el-icon': { template: '<i><slot /></i>' },
  'el-collapse-transition': { template: '<div><slot /></div>' }
}

function mountPage() {
  return mount(HealthCheck, { global: { stubs: STUBS, mocks: { $t: (key: string) => key } } })
}

/** 跑一次自检（点击「开始检查」按钮并等结果渲染） */
async function runOnce(wrapper: ReturnType<typeof mountPage>) {
  await wrapper.findAll('button').find(b => b.text().includes('admin.health.start'))!.trigger('click')
  await flushPromises()
}

const SAMPLE_CHECKS = [
  { id: 'db', name: 'DB', status: 'ok', summary: 'ok', detail: {} },
  { id: 'disk', name: 'Disk', status: 'warn', summary: 'low', detail: {} },
  { id: 'integrity', name: 'Integrity', status: 'fail', summary: 'orphan', detail: {} },
  // 备份项 detail.state === 'stale'：即便快照刚检查也要明确标过期
  { id: 'backup', name: 'Backup', status: 'ok', summary: 'old', detail: { state: 'stale' } }
]

describe('HealthCheck 新鲜度与来源呈现（REQ-045 I06）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    hoisted.getSystemVersion.mockReset().mockRejectedValue(new Error('offline'))
    hoisted.getHealth.mockReset().mockResolvedValue({ checks: SAMPLE_CHECKS, timestamp: new Date().toISOString() })
    hoisted.msgSuccess.mockReset()
    hoisted.msgError.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('未检查时：不显示检查时点行，未覆盖能力恒为未知（绝无 ok 读数）', () => {
    const wrapper = mountPage()
    // 时点行未出现（没有快照谈不上新鲜度）
    expect(wrapper.find('.checked-at-val').exists()).toBe(false)
    // 未覆盖能力：两条占位，状态恒 unknown、来源恒未覆盖
    const items = wrapper.findAll('.uncovered-item')
    expect(items).toHaveLength(2)
    const uncoveredText = wrapper.find('.uncovered-list').text()
    expect(uncoveredText).toContain('admin.health.uncovered.notify.name')
    expect(uncoveredText).toContain('admin.health.uncovered.externalProbe.name')
    expect(uncoveredText).toContain('admin.health.sourceUncovered')
    expect(uncoveredText).not.toContain('admin.health.sourceInternal')
    expect(uncoveredText.match(/admin\.health\.statusUnknown/g)).toHaveLength(2)
    // 未测过的东西没有健康结论：未覆盖区不出现 ok/warn/fail
    expect(uncoveredText).not.toContain('admin.health.statusOk')
    wrapper.unmount()
  })

  it('检查后：时点 + 刚检查标签 + 站内来源随卡呈现', async () => {
    const wrapper = mountPage()
    await runOnce(wrapper)
    // 时点行出现，标签为「刚检查」
    expect(wrapper.find('.checked-at-val').exists()).toBe(true)
    expect(wrapper.find('.checked-at-val').text()).toContain('admin.health.freshTag')
    // 每张卡可见来源与动作键；备份项 detail.state=stale 即刻标过期
    const cards = wrapper.findAll('.health-card')
    expect(cards).toHaveLength(4)
    const gridText = wrapper.find('.health-grid').text()
    expect(gridText).toContain('admin.health.sourceInternal')
    expect(gridText).toContain('admin.health.impact.db')
    expect(gridText).toContain('admin.health.action.db')
    expect(gridText).toContain('admin.health.statusOk')
    expect(gridText).toContain('admin.health.statusWarn')
    expect(gridText).toContain('admin.health.statusFail')
    expect(gridText).toContain('admin.health.statusStale')
    expect(gridText).not.toContain('admin.health.statusUnknown')
    wrapper.unmount()
  })

  it('快照超过 5 分钟：顶部翻「已过期」，旧 ok 读数同步降为已过期（warn/fail 保留）', async () => {
    const wrapper = mountPage()
    await runOnce(wrapper)
    // 30s 心跳推进 6 分钟（触发 12 次翻牌 tick）
    vi.advanceTimersByTime(6 * 60 * 1000)
    await flushPromises()
    expect(wrapper.find('.checked-at-val').text()).toContain('admin.health.staleTag')
    const statuses = wrapper.findAll('.health-card-head').map(n => n.text())
    // db 的旧 ok → stale；disk/integrity 原态保留；backup 本就 stale
    expect(statuses.filter(s => s.includes('admin.health.statusStale'))).toHaveLength(2)
    expect(statuses.some(s => s.includes('admin.health.statusWarn'))).toBe(true)
    expect(statuses.some(s => s.includes('admin.health.statusFail'))).toBe(true)
    expect(statuses.some(s => s.includes('admin.health.statusOk'))).toBe(false)
    wrapper.unmount()
  })

  it('加载失败：报错 + 空态提示，不给任何伪读数', async () => {
    hoisted.getHealth.mockReset().mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await runOnce(wrapper)
    expect(hoisted.msgError).toHaveBeenCalledWith('boom')
    // 无结果卡、无时点行；空态提示可见
    expect(wrapper.findAll('.health-card')).toHaveLength(0)
    expect(wrapper.find('.checked-at-val').exists()).toBe(false)
    expect(wrapper.text()).toContain('admin.health.emptyHint')
    // 未覆盖占位仍在（失败不能把未覆盖区也藏掉）
    expect(wrapper.findAll('.uncovered-item')).toHaveLength(2)
    wrapper.unmount()
  })
})
