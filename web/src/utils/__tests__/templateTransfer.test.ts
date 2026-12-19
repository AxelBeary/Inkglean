// utils/templateTransfer 单测（REQ-045 I14+I22 核心安全层 T20/T21）
// 覆盖：白名单导出 / 正常往返一致 / 敏感字段 100% 剥离（导出+导入两向）/
//       原型污染 payload / 非法 JSON / 超大文本 / 非法枚举与超界 pageMax 钳制 /
//       未知板块 id 安全记录且不污染渲染列表
import { describe, it, expect } from 'vitest'
import type { DashboardPrefs } from '../../api/types'
import { DASHBOARD_PANEL_IDS, resolveDashboardLayout } from '../dashboard-layout'
import {
  exportTemplatePackage,
  parseTemplatePackage,
  TEMPLATE_SHARE_FORMAT,
  MAX_TEMPLATE_PACKAGE_CHARS,
  SHOWCASE_ACCENT_HEXES
} from '../templateTransfer'
import type { TemplateExportInput } from '../templateTransfer'

/** 合法 dashboard 输入（夹带非白名单键 v/announcement/clientQq，用于断言剥离记名） */
function validDashboardInput(): Record<string, unknown> {
  return {
    v: 1,
    order: ['greet', 'stats', 'todo', 'schedule'],
    hidden: ['announcement'],
    width: { greet: 'half', stats: 'full', todo: 'half' },
    density: { todo: 3, guestbook: 5, activity: 0 },
    scheduleStyle: 'ledger',
    greetStyle: 'seal',
    pageAlign: 'left',
    pageMax: 1200,
    // 夹带的非白名单字段（应进脱敏报告，值不落产物）
    announcement: '公告正文：本周不接急单',
    clientQq: '12345678'
  }
}

/** 导出期望的纯净 dashboard（恰好白名单 8 字段，全部合法值） */
function expectedCleanDashboard(): Record<string, unknown> {
  return {
    order: ['greet', 'stats', 'todo', 'schedule'],
    hidden: ['announcement'],
    width: { greet: 'half', stats: 'full', todo: 'half' },
    density: { todo: 3, guestbook: 5, activity: 0 },
    scheduleStyle: 'ledger',
    greetStyle: 'seal',
    pageAlign: 'left',
    pageMax: 1200
  }
}

describe('exportTemplatePackage：白名单导出 + 脱敏报告', () => {
  it('合法输入 → 只提取白名单字段，exportedAt 为 ISO UTC', () => {
    const out = exportTemplatePackage({
      dashboard: validDashboardInput(),
      showcase: { templateId: 'atelier', paletteId: 'dusk', accentColor: '#5E5494' }
    })

    expect(Object.keys(out.pkg)).toEqual(['format', 'exportedAt', 'dashboard', 'showcase'])
    expect(out.pkg.format).toBe(TEMPLATE_SHARE_FORMAT)
    expect(out.pkg.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(out.pkg.dashboard).toEqual(expectedCleanDashboard())
    expect(out.pkg.showcase).toEqual({ templateId: 'atelier', paletteId: 'dusk', accentColor: '#5E5494' })
    // 非白名单的 dashboard 键只记名进报告
    expect(out.strippedFields).toEqual(expect.arrayContaining(['dashboard.v', 'dashboard.announcement', 'dashboard.clientQq']))
    expect(out.unknownPanelIds).toEqual([])
  })

  it('夹带敏感字段（客户名/QQ/token/作品 URL/公告正文/脚本）→ 产物 100% 剔除，报告只记字段名', () => {
    const out = exportTemplatePackage({
      clientName: '客户甲',
      clientQq: '10086',
      trackToken: 'tok-abc123',
      artworkUrl: 'https://cdn.example.com/secret.png',
      contact: 'QQ 10086 私聊',
      artistNote: '<script>alert(1)</script>',
      orderNo: 'ORD-2026-001',
      announcement: '公告正文',
      dashboard: validDashboardInput(),
      showcase: {
        templateId: 'folio',
        paletteId: 'paper',
        contactQq: '95533',
        note: '<script>evil()</script>'
      }
    })

    // 顶层未知键全部记名
    expect(out.strippedFields).toEqual(
      expect.arrayContaining([
        'clientName', 'clientQq', 'trackToken', 'artworkUrl', 'contact', 'artistNote', 'orderNo', 'announcement',
        'showcase.contactQq', 'showcase.note'
      ])
    )
    const text = JSON.stringify(out.pkg)
    expect(text).not.toContain('客户甲')
    expect(text).not.toContain('10086')
    expect(text).not.toContain('tok-abc123')
    expect(text).not.toContain('cdn.example.com')
    expect(text).not.toContain('公告正文')
    expect(text).not.toContain('<script>')
    expect(out.pkg.showcase).toEqual({ templateId: 'folio', paletteId: 'paper' })
  })

  it('非法枚举剔除、超界 pageMax 钳制、旧模板 id 归一、未知板块 id 兜底剔除', () => {
    const out = exportTemplatePackage({
      dashboard: {
        order: ['greet', 'evilPanel', 'greet'],
        hidden: ['ghostPanel', 'todo'],
        width: { greet: 'wide', stats: 'full', evilPanel: 'half' },
        density: { todo: 7, guestbook: 5 },
        scheduleStyle: 'neon',
        pageAlign: 'middle',
        pageMax: 99999
      },
      showcase: { templateId: 'dark-gallery', paletteId: 'paper', accentColor: '#5e5494' }
    })

    expect(out.pkg.dashboard).toEqual({
      order: ['greet'],
      hidden: ['todo'],
      width: { stats: 'full' },
      density: { guestbook: 5 },
      pageMax: 1680
    })
    expect(out.pkg.showcase).toEqual({ templateId: 'gallery', paletteId: 'paper', accentColor: '#5E5494' })
    expect(out.strippedFields).toEqual(
      expect.arrayContaining([
        'dashboard.order', 'dashboard.hidden', 'dashboard.width', 'dashboard.density',
        'dashboard.scheduleStyle', 'dashboard.pageAlign'
      ])
    )
    expect(out.unknownPanelIds).toEqual(['evilPanel', 'ghostPanel'])
    // 小写 hex 收口到登记写法
    expect(out.pkg.showcase?.accentColor).toBe('#5E5494')
  })

  it('空输入 / 非对象输入 → 永不抛错，产出只有 format+exportedAt 的空壳包', () => {
    for (const input of [null, undefined, 'junk', 42]) {
      const out = exportTemplatePackage(input as unknown as TemplateExportInput)
      expect(Object.keys(out.pkg)).toEqual(['format', 'exportedAt'])
      expect(out.pkg.dashboard).toBeUndefined()
      expect(out.pkg.showcase).toBeUndefined()
    }
  })
})

describe('parseTemplatePackage：安全导入解析', () => {
  it('正常导出 → 导入往返一致（droppedKeys / unknownPanelIds 全空）', () => {
    const { pkg } = exportTemplatePackage({
      dashboard: validDashboardInput(),
      showcase: { templateId: 'classic', paletteId: 'moss', accentColor: SHOWCASE_ACCENT_HEXES[0] }
    })
    const res = parseTemplatePackage(JSON.stringify(pkg))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.pkg).toEqual(pkg)
    expect(res.droppedKeys).toEqual([])
    expect(res.unknownPanelIds).toEqual([])
  })

  it('恶意夹带文本 → ok 且未知键记入 droppedKeys，敏感值 100% 不落 pkg', () => {
    const res = parseTemplatePackage(JSON.stringify({
      format: TEMPLATE_SHARE_FORMAT,
      exportedAt: '2026-12-09T00:00:00.000Z',
      clientName: '客户乙',
      clientQq: '10000',
      trackToken: 'tok-xyz',
      artworkUrl: 'https://cdn.example.com/x.png',
      artistNote: '<script>evil()</script>',
      dashboard: {
        order: ['todo', 'evilPanel', 'greet'],
        hidden: ['ghostPanel'],
        pageMax: 99999,
        scheduleStyle: 'neon'
      },
      showcase: {
        templateId: 'single-page',
        paletteId: 'neon',
        accentColor: '#FF0000',
        evilScript: '<script>y</script>'
      }
    }))

    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.droppedKeys).toEqual(
      expect.arrayContaining([
        'clientName', 'clientQq', 'trackToken', 'artworkUrl', 'artistNote',
        'dashboard.order', 'dashboard.hidden', 'dashboard.scheduleStyle',
        'showcase.paletteId', 'showcase.accentColor', 'showcase.evilScript'
      ])
    )
    expect(res.unknownPanelIds).toEqual(['evilPanel', 'ghostPanel'])
    expect(res.pkg.dashboard).toEqual({ order: ['todo', 'greet'], hidden: [], pageMax: 1680 })
    expect(res.pkg.showcase).toEqual({ templateId: 'folio' })

    const text = JSON.stringify(res.pkg)
    expect(text).not.toContain('客户乙')
    expect(text).not.toContain('10000')
    expect(text).not.toContain('tok-xyz')
    expect(text).not.toContain('cdn.example.com')
    expect(text).not.toContain('<script>')
  })

  it('原型污染 payload（顶层/嵌套 constructor）→ 整包拒绝，且不污染 Object.prototype', () => {
    const top = `{"format":"${TEMPLATE_SHARE_FORMAT}","__proto__":{"polluted":"yes"}}`
    expect(parseTemplatePackage(top)).toEqual({ ok: false, errorCode: 'proto-pollution' })

    const nested = JSON.stringify({
      format: TEMPLATE_SHARE_FORMAT,
      dashboard: { order: ['greet'], width: { greet: 'half', constructor: 'half' } }
    })
    expect(parseTemplatePackage(nested)).toEqual({ ok: false, errorCode: 'proto-pollution' })

    // 拒绝之外再核验运行时环境未被污染（不依赖断言顺序）
    const probe: Record<string, unknown> = {}
    expect(probe.polluted).toBeUndefined()
    expect(Object.prototype).not.toHaveProperty('polluted')
  })

  it('非法 JSON / 非对象 / 版本不匹配 / 超大文本 → 对应 errorCode', () => {
    expect(parseTemplatePackage('{oops')).toEqual({ ok: false, errorCode: 'invalid-json' })
    expect(parseTemplatePackage('"just a string"')).toEqual({ ok: false, errorCode: 'not-object' })
    expect(parseTemplatePackage('[1,2,3]')).toEqual({ ok: false, errorCode: 'not-object' })
    expect(parseTemplatePackage('null')).toEqual({ ok: false, errorCode: 'not-object' })
    expect(parseTemplatePackage(JSON.stringify({ format: 'inkglean-layout-template-v2' })))
      .toEqual({ ok: false, errorCode: 'format-mismatch' })

    const huge = JSON.stringify({ format: TEMPLATE_SHARE_FORMAT, junk: 'x'.repeat(MAX_TEMPLATE_PACKAGE_CHARS) })
    expect(huge.length).toBeGreaterThan(MAX_TEMPLATE_PACKAGE_CHARS)
    expect(parseTemplatePackage(huge)).toEqual({ ok: false, errorCode: 'too-large' })
  })

  it('非法枚举剔除、超界 pageMax 钳制到 1000–1680 且吸附 20px 档', () => {
    const res = parseTemplatePackage(JSON.stringify({
      format: TEMPLATE_SHARE_FORMAT,
      dashboard: { pageMax: 500, greetStyle: 'hologram', pageAlign: 'middle' }
    }))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.pkg.dashboard?.pageMax).toBe(1000)
    expect(res.pkg.dashboard?.greetStyle).toBeUndefined()
    expect(res.pkg.dashboard?.pageAlign).toBeUndefined()
    expect(res.droppedKeys).toEqual(expect.arrayContaining(['dashboard.greetStyle', 'dashboard.pageAlign']))
    // 1000 下界、1680 上界、20px 吸附（1347 → 1340）
    expect(parsePageMax(99999)).toBe(1680)
    expect(parsePageMax(1347)).toBe(1340)
    expect(parsePageMax(1200)).toBe(1200)
  })

  it('未知板块 id 只记录不渲染：草稿预览接入 resolveDashboardLayout 后仍全为合法板块', () => {
    const res = parseTemplatePackage(JSON.stringify({
      format: TEMPLATE_SHARE_FORMAT,
      dashboard: { order: ['todo', 'evilPanel', 'greet', 'evilPanel'], hidden: ['ghostPanel'] }
    }))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.unknownPanelIds).toEqual(['evilPanel', 'ghostPanel']) // 去重 + 记名
    expect(res.pkg.dashboard?.order).toEqual(['todo', 'greet']) // 未知 id 不进合法渲染列表

    // 草稿预览对象仅作渲染参考：合并默认值后走既有解析层，产出必须全部是登记板块
    const parsedDash = res.pkg.dashboard ?? {}
    const draft: DashboardPrefs = {
      v: 1,
      order: parsedDash.order ?? [...DASHBOARD_PANEL_IDS],
      hidden: parsedDash.hidden ?? [],
      width: parsedDash.width ?? {},
      density: parsedDash.density ?? {},
      scheduleStyle: parsedDash.scheduleStyle ?? 'bars',
      greetStyle: parsedDash.greetStyle ?? 'plain',
      pageAlign: parsedDash.pageAlign ?? 'center',
      pageMax: parsedDash.pageMax ?? 1350
    }
    const panels = resolveDashboardLayout(draft)
    expect(panels.length).toBeGreaterThan(0)
    expect(panels.map(p => p.id)).not.toContain('evilPanel')
    expect(panels.every(p => (DASHBOARD_PANEL_IDS as readonly string[]).includes(p.id))).toBe(true)
  })

  it('exportedAt 缺失/非法 → 记入 droppedKeys 并以空串占位，不影响草稿预览', () => {
    const res = parseTemplatePackage(`{"format":"${TEMPLATE_SHARE_FORMAT}"}`)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.pkg.exportedAt).toBe('')
    expect(res.droppedKeys).toEqual([])

    const bad = parseTemplatePackage(`{"format":"${TEMPLATE_SHARE_FORMAT}","exportedAt":42}`)
    expect(bad.ok).toBe(true)
    if (!bad.ok) return
    expect(bad.pkg.exportedAt).toBe('')
    expect(bad.droppedKeys).toContain('exportedAt')
  })
})

/** 构造只含 pageMax 的最小包并读取钳制结果（钳制口径单点复用断言） */
function parsePageMax(value: number): number {
  const res = parseTemplatePackage(JSON.stringify({ format: TEMPLATE_SHARE_FORMAT, dashboard: { pageMax: value } }))
  expect(res.ok).toBe(true)
  if (!res.ok) throw new Error('parse failed')
  const pageMax = res.pkg.dashboard?.pageMax
  if (typeof pageMax !== 'number') throw new Error('pageMax missing')
  return pageMax
}
