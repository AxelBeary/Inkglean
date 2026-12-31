// 本地核心环波10 测试：数据导入——解包预检/设置恢复/字节转换 + 导出导入成环（zip 往返）。
// 波2 DSK-08：本地数据判定扩面（档案/模板/工时任一有数据即算「有」）；
// 波2 DSK-09：跨窗广播关连接 + 原生恢复桥的纯浏览器逃生门。
import { describe, it, expect, beforeEach } from 'vitest'
import { makeZipBase64 } from './zipTestHelper'
import { b64ToBytes, hasLocalData, hasSqliteHeader, parseBackup, restorePrefs, runImport } from '../tools/importData'
import { countZipEntries, inspectBackup } from '../tools/backupPreview'
import type { LocalDataParts } from '../tools/importData'
import { backupFileName, dumpLocalPrefs } from '../tools/exportData'
import { broadcastCloseAllDb, restoreBackupDb, DB_CLOSE_ALL_EVENT } from '../bridge/db'
import { BridgeUnavailableError } from '../bridge'

beforeEach(() => localStorage.clear())

/** #22-2：预检开始校验文件头，夹具必须是真 SQLite 主库前 16 字节 + 填充 */
const SQLITE_DB_TEXT = 'SQLite format 3\0' + 'pad'.repeat(32)

describe('b64ToBytes / backupFileName（纯函数）', () => {
  it('base64 往返一致', () => {
    const src = new Uint8Array([0, 1, 2, 250, 255])
    const b64 = btoa(String.fromCharCode(...src))
    expect(Array.from(b64ToBytes(b64))).toEqual([0, 1, 2, 250, 255])
  })

  it('备份文件名带日期戳与 .zip', () => {
    const name = backupFileName(new Date(2026, 7, 26))
    expect(name).toBe('拾绘备份-20260826.zip')
  })
})

describe('hasLocalData（DSK-08：本地数据判定不再只看 orders）', () => {
  const empty: LocalDataParts = { orders: 0, files: 0, hasProfile: false, templates: 0, timeLogDays: 0 }

  it('五类全空才算「无本地数据」', () => {
    expect(hasLocalData(empty)).toBe(false)
  })

  it('无账目但已建档案 → 有数据（旧口径 orders.length>0 漏判，会被无备份清空）', () => {
    expect(hasLocalData({ ...empty, hasProfile: true })).toBe(true)
  })

  it('无账目但有模板绑定 → 有数据', () => {
    expect(hasLocalData({ ...empty, templates: 2 })).toBe(true)
  })

  it('无账目但有工时累计 → 有数据', () => {
    expect(hasLocalData({ ...empty, timeLogDays: 1 })).toBe(true)
  })

  it('无账目但有文件关联 → 有数据', () => {
    expect(hasLocalData({ ...empty, files: 1 })).toBe(true)
  })

  it('有账目 → 有数据（旧口径唯一命中项仍命中）', () => {
    expect(hasLocalData({ ...empty, orders: 3 })).toBe(true)
  })
})

describe('restorePrefs（替换口径：先清后写）', () => {
  it.each(['null', '[]', '{"shihui-a":1}', '{"huiyue_a":null}', '{"shihui-a":"new","huiyue_b":[]}'])(
    '直接恢复非法快照 %s 也要先拒绝，原设置一个键都不动', raw => {
      localStorage.setItem('shihui-a', 'original')
      localStorage.setItem('huiyue_b', 'keep')
      expect(() => restorePrefs(JSON.parse(raw), localStorage)).toThrow(/设置/)
      expect(localStorage.getItem('shihui-a')).toBe('original')
      expect(localStorage.getItem('huiyue_b')).toBe('keep')
    }
  )

  it('清掉现有前缀键再回写快照', () => {
    localStorage.setItem('shihui-desktop-prefs-v1', 'old')
    localStorage.setItem('huiyue_price_card_draft', 'old')
    localStorage.setItem('other-key', 'keep')
    restorePrefs({ 'shihui-desktop-prefs-v1': 'new' }, localStorage)
    expect(localStorage.getItem('shihui-desktop-prefs-v1')).toBe('new')
    expect(localStorage.getItem('huiyue_price_card_draft')).toBeNull() // 快照里没有即清除
    expect(localStorage.getItem('other-key')).toBe('keep') // 无关键不动
  })
})

describe('模块设置迁移', () => {
  const prefs = 'shihui-module-prefs-v1'
  const packs = 'shihui-module-packs-v1'
  const violations = { paint: { count: 3, firstAt: 1234 } }
  const settings = { paint: { ink: 'blue' } }

  beforeEach(() => {
    localStorage.setItem(packs, 'local')
    localStorage.setItem(prefs, JSON.stringify({ disabled: ['draw'], settings, violations }))
  })

  it('只导出可迁移的设置和手动停用记录', () => {
    const snapshot = dumpLocalPrefs(localStorage)
    expect(snapshot[packs]).toBeUndefined()
    expect(JSON.parse(snapshot[prefs])).toEqual({ disabled: ['draw'], settings })
  })

  it('导入旧包时只替换模块设置，不信任包内安装来源和违规记录', () => {
    restorePrefs({ [packs]: 'other', [prefs]: JSON.stringify({ settings, violations: {} }) }, localStorage)
    expect(localStorage.getItem(packs)).toBe('local')
    expect(JSON.parse(localStorage.getItem(prefs)!)).toEqual({ settings, violations })
  })

  it('空快照清除设置后仍保留本机记录，回滚后恢复可迁移设置', () => {
    const original = dumpLocalPrefs(localStorage)
    restorePrefs({}, localStorage)
    expect(localStorage.getItem(packs)).toBe('local')
    expect(JSON.parse(localStorage.getItem(prefs)!)).toEqual({ violations })
    restorePrefs(original, localStorage, 'rollback')
    expect(JSON.parse(localStorage.getItem(prefs)!)).toEqual({ disabled: ['draw'], settings, violations })
  })

  it('全新设备也不从旧包建立安装和违规记录', () => {
    localStorage.clear()
    restorePrefs({ [packs]: 'other', [prefs]: JSON.stringify({ settings, violations }) }, localStorage)
    expect(localStorage.getItem(packs)).toBeNull()
    expect(JSON.parse(localStorage.getItem(prefs)!)).toEqual({ settings })
  })
})

describe('备份包 ZIP 注释', () => {
  it('只识别注释长度与文件末尾一致的目录结束记录', async () => {
    const bytes = b64ToBytes(await makeZipBase64([{ name: 'local.db', text: SQLITE_DB_TEXT }]))
    const commented = new Uint8Array(bytes.length + 3)
    commented.set(bytes)
    commented.set([65, 66, 67], bytes.length)
    expect(countZipEntries(commented)).toBe(0)
    expect((await inspectBackup(btoa(String.fromCharCode(...commented)))).ok).toBe(false)
    commented[bytes.length - 2] = 3
    expect(countZipEntries(commented)).toBe(1)
    expect((await inspectBackup(btoa(String.fromCharCode(...commented)))).ok).toBe(true)
  })
})

describe('inspectBackup（解包预检）', () => {
  it('条目数超过上限时在解析前拒绝（防百万空条目撑爆内存）', async () => {
    const b64 = await makeZipBase64([
      { name: 'local.db', text: SQLITE_DB_TEXT },
      ...Array.from({ length: 20 }, (_, i) => ({ name: `extra-${i}.txt`, text: 'x' }))
    ])
    const r = await inspectBackup(b64)
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('条目过多')
  })

  it('Worker 不可用时回退主线程预检（不把整个导入功能锁死）', async () => {
    const b64 = await makeZipBase64([{ name: 'local.db', text: SQLITE_DB_TEXT }])
    const r = await parseBackup(b64)
    expect(r.ok).toBe(true)
  })

  it('缺 local.db 判非法并给原因', async () => {
    const b64 = await makeZipBase64([{ name: 'prefs.json', text: '{}' }])
    const r = await inspectBackup(b64)
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('local.db')
  })

  it('坏 zip 判非法不抛', async () => {
    const r = await inspectBackup(btoa('not-a-zip'))
    expect(r.ok).toBe(false)
    expect(r.reason.length).toBeGreaterThan(0)
  })

  it('包内 local.db 不是 SQLite 主库 → 预检即拒（#22-2 防覆写坏库）', async () => {
    const b64 = await makeZipBase64([{ name: 'local.db', text: '这张图片被我改名成了 local.db' }])

    const r = await inspectBackup(b64)
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('文件头不符')
    expect(r.dbB64).toBeNull()
  })

  it('有效包：取出 db/设置/清单条数', async () => {
    const b64 = await makeZipBase64([
      { name: 'local.db', text: SQLITE_DB_TEXT },
      { name: 'prefs.json', text: JSON.stringify({ 'shihui-desktop-prefs-v1': '{}' }) },
      { name: 'manifest.json', text: JSON.stringify([{ path: 'a' }, { path: 'b' }]) }
    ])
    const r = await inspectBackup(b64)
    expect(r.ok).toBe(true)
    expect(r.dbB64).toBeTruthy()
    expect(r.prefs?.['shihui-desktop-prefs-v1']).toBe('{}')
    expect(r.manifestCount).toBe(2)
  })

  it.each(['local.db', 'prefs.json', 'manifest.json'])('按实际解压字节限制 %s', async (entry) => {
    const entries = entry === 'local.db'
      ? [{ name: 'local.db', text: SQLITE_DB_TEXT + ' '.repeat(2048) }]
      : [
          { name: 'local.db', text: SQLITE_DB_TEXT },
          { name: entry, text: ' '.repeat(2048) }
        ]
    const b64 = await makeZipBase64(entries, { level: 6 })

    expect(b64ToBytes(b64).byteLength).toBeLessThan(1024)
    expect(await inspectBackup(b64, 1024)).toMatchObject({
      ok: false, reason: `备份包解压后超过大小上限（${entry}）`,
      dbB64: null, prefs: null, manifestCount: null
    })
  })

  it('三件共用解压预算，恰好用完可导入，未知条目不计入', async () => {
    const prefs = '{"shihui-pref":"绘"}'
    const manifest = '[{"path":"工程"}]'
    const b64 = await makeZipBase64([
      { name: 'local.db', text: SQLITE_DB_TEXT },
      { name: 'prefs.json', text: prefs },
      { name: 'manifest.json', text: manifest },
      { name: 'other.txt', text: ' '.repeat(2048) }
    ], { level: 6 })
    const limit = new TextEncoder().encode(SQLITE_DB_TEXT + prefs + manifest).byteLength

    expect(await inspectBackup(b64, limit)).toEqual({
      ok: true, reason: '', dbB64: btoa(SQLITE_DB_TEXT), prefs: { 'shihui-pref': '绘' }, manifestCount: 1
    })
    expect(await inspectBackup(b64, limit - 1)).toMatchObject({
      ok: false, reason: '备份包解压后超过大小上限（manifest.json）'
    })
  })

  it.each([
    '{', 'null', '0', 'false', '"text"', '[]', '["value"]', '{"other-key":"value"}',
    '{"shihui-x":1}', '{"shihui-x":null}', '{"huiyue_x":false}', '{"shihui-x":[]}', '{"huiyue_x":{}}'
  ])('存在设置文件但快照非法时拒绝整个包：%s', async raw => {
    const b64 = await makeZipBase64([
      { name: 'local.db', text: SQLITE_DB_TEXT },
      { name: 'prefs.json', text: raw }
    ])
    const preview = await inspectBackup(b64)
    expect(preview).toMatchObject({ ok: false, prefs: null, dbB64: null })
    expect(preview.reason).toContain('设置')
  })

  it('旧包没有设置文件时，预算内的坏清单 JSON 仍可跳过', async () => {
    const b64 = await makeZipBase64([
      { name: 'local.db', text: SQLITE_DB_TEXT },
      { name: 'manifest.json', text: '[' }
    ])
    expect(await inspectBackup(b64)).toMatchObject({ ok: true, prefs: null, manifestCount: null })
  })

  it('并发读包使用引用计数，先结束的读包不会提前释放仍在途读包的 1KB 限流块', async () => {
    const { withBoundedZipRead, activeBoundedZipReaderCount } = await import('../tools/zipConfig')
    const events: string[] = []
    let releaseSecond!: () => void
    const secondGate = new Promise<void>(resolve => { releaseSecond = resolve })

    const p1 = withBoundedZipRead(async () => {
      events.push(`p1-start:${activeBoundedZipReaderCount()}`)
      return 'one'
    })
    const p2 = withBoundedZipRead(async () => {
      events.push(`p2-start:${activeBoundedZipReaderCount()}`)
      await secondGate
      events.push(`p2-before-end:${activeBoundedZipReaderCount()}`)
      return 'two'
    })

    expect(await p1).toBe('one')
    // p1 结束后 p2 仍在途，引用计数必须仍为 1
    expect(activeBoundedZipReaderCount()).toBe(1)
    releaseSecond()
    expect(await p2).toBe('two')
    expect(activeBoundedZipReaderCount()).toBe(0)
    expect(events).toEqual(['p1-start:1', 'p2-start:2', 'p2-before-end:1'])
  })
})

describe('runImport（校验顺序与纯浏览器环境降级）', () => {
  it('非法预览直接返原因（先于环境检查）', async () => {
    const r = await runImport([], [], { ok: false, reason: '包坏了', dbB64: null, prefs: null, manifestCount: null })
    expect(r.ok).toBe(false)
    expect(r.reason).toBe('包坏了')
  })

  it('合法预览但浏览器环境报壳层限制', async () => {
    // 夹具改用真文件头：#22-2 后坏包原因会先于壳层检查返回，这里要测的是壳层那一层
    const r = await runImport([], [], { ok: true, reason: '', dbB64: btoa(SQLITE_DB_TEXT), prefs: null, manifestCount: null })
    expect(r.ok).toBe(false)
    expect(r.reason).toBe('导入仅在桌面壳内可用')
  })

  it('合法预览但载荷不是 SQLite 主库 → 先于壳层检查拒（#22-2）', async () => {
    const r = await runImport([], [], { ok: true, reason: '', dbB64: btoa('not-a-database-at-all'), prefs: null, manifestCount: null })
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('文件头不符')
    expect(r.backupPath).toBe('')
  })
})

describe('hasSqliteHeader（#22-2 文件头校验纯函数）', () => {
  it('前 16 字节为 SQLite format 3\\0 → 合法', () => {
    expect(hasSqliteHeader(btoa(SQLITE_DB_TEXT))).toBe(true)
  })

  it('空串 / 短于 16 字节 / 非 base64 → 一律非法且不抛', () => {
    expect(hasSqliteHeader('')).toBe(false)
    expect(hasSqliteHeader(btoa('too-short'))).toBe(false)
    expect(hasSqliteHeader('@@@@不是base64@@@@@@@@@@@@')).toBe(false)
  })

  it('长度够但魔数不符 → 非法（只看前 16 字节）', () => {
    expect(hasSqliteHeader(btoa('PNG\r\n\x1a\n' + 'x'.repeat(40)))).toBe(false)
  })

  it('0 字节库按非法处理：作为备份必然意味着丢数据', () => {
    expect(hasSqliteHeader('')).toBe(false)
  })

  it('大文件只解前 24 字符：超长载荷同样判得快', () => {
    const huge = btoa(SQLITE_DB_TEXT) + 'A'.repeat(2_000_000)
    expect(hasSqliteHeader(huge)).toBe(true)
  })
})

describe('DSK-09 跨窗广播 / 边车桥（纯浏览器环境逃生门）', () => {
  it('广播事件名常量口径哨兵（改动须同步悬浮窗监听端）', () => {
    expect(DB_CLOSE_ALL_EVENT).toBe('desktop-db-close-all')
  })

  it('broadcastCloseAllDb 浏览器环境静默返回空清单（无壳层可握手）', async () => {
    await expect(broadcastCloseAllDb()).resolves.toEqual({ missing: [] })
  })

  it('restoreBackupDb 浏览器环境抛 BridgeUnavailableError', async () => {
    await expect(restoreBackupDb(btoa(SQLITE_DB_TEXT))).rejects.toThrow(BridgeUnavailableError)
  })
})
