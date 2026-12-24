import { describe, it, expect } from 'vitest'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { dumpLocalPrefs } from '../tools/exportData'
import { restorePrefs } from '../tools/importData'
import { HOST_VERSION, parseManifest } from '../modules/manifest'
import OrdersPanel from '../panels/OrdersPanel.vue'

function makeMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial))
  return {
    get length() { return map.size },
    clear() { map.clear() },
    getItem(k: string) { return map.has(k) ? map.get(k)! : null },
    key(i: number) { return [...map.keys()][i] ?? null },
    removeItem(k: string) { map.delete(k) },
    setItem(k: string, v: string) { map.set(k, v) }
  }
}

describe('Audit P1 Hotfix Desktop 回归（2026-12-23）', () => {
  it('dumpLocalPrefs 与 restorePrefs 排除跨窗瞬时广播键 shihui-desktop-auth-changed', () => {
    const srcStorage = makeMemoryStorage({
      'shihui-desktop-auth-changed': '1700000000',
      'shihui-desktop-prefs-v1': '{"theme":"ink"}'
    })
    const exported = dumpLocalPrefs(srcStorage)
    expect(exported).not.toHaveProperty('shihui-desktop-auth-changed')
    expect(exported['shihui-desktop-prefs-v1']).toBe('{"theme":"ink"}')

    const dstStorage = makeMemoryStorage({ 'shihui-desktop-prefs-v1': '{"theme":"paper"}' })
    restorePrefs({
      'shihui-desktop-auth-changed': '999',
      'shihui-desktop-prefs-v1': '{"theme":"ink"}'
    }, dstStorage)
    expect(dstStorage.getItem('shihui-desktop-auth-changed')).toBeNull()
    expect(dstStorage.getItem('shihui-desktop-prefs-v1')).toBe('{"theme":"ink"}')
  })

  it('HOST_VERSION 与桌面端 0.4.0 对齐，合法 minHost=0.4.0 模块可通过校验', () => {
    expect(HOST_VERSION).toBe('0.4.0')
    const res = parseManifest(JSON.stringify({
      id: 'mod-v04',
      name: '测试模块',
      version: '1.0.0',
      spec: '1.0',
      api: 'panel@1',
      minHost: '0.4.0',
      entry: 'panel.js',
      data: { views: ['time'] }
    }))
    expect(res.ok).toBe(true)
  })

  it('OrdersPanel 将 delivered 状态正确渲染为「已交付」而非「待交付」', () => {
    const pinia = createPinia()
    const el = document.createElement('div')
    const app = createApp(OrdersPanel, {
      mode: 'cloud',
      failed: false,
      tornDeadline: false,
      deadlines: [],
      orders: [{
        id: 1,
        order_no: 'ORD-DEL-1',
        client_name: '客户甲',
        status: 'delivered',
        tier_name: '头像',
        created_at: '2026-12-20T00:00:00Z'
      }]
    })
    app.use(pinia).mount(el)
    try {
      expect(el.textContent).toContain('已交付')
      expect(el.textContent).not.toContain('待交付')
      expect(el.querySelector('.ord.sl')).not.toBeNull()
    } finally {
      app.unmount()
    }
  })
})
