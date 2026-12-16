// B5 navMemory：「返回」契约的存储层（v3 nav-memory.ts 四函数 + 本批追加的滚动位置记忆）
// 锁四条：
//  ① rememberList/lastList 存取一致，且 lastList **拒绝**开放重定向形态（//host、非 '/' 开头）；
//  ② rememberLeave/consumeLeave 一次性：问一次即清，第二次必 false；
//  ③ 滚动位置带 URL 记：只有回到同一条列表才恢复，换了筛选不跳；
//  ④ 存储被禁用（隐私模式抛错）时不炸，按「没记住」降级。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ARTIST_DIRECTORY_PATH,
  consumeLeave,
  consumeListScroll,
  lastList,
  rememberLeave,
  rememberList,
  rememberListScroll
} from '../../utils/navMemory'

beforeEach(() => {
  window.sessionStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  window.sessionStorage.clear()
})

describe('rememberList / lastList', () => {
  it('存进去什么，取出来就是什么（含 q/status）', () => {
    rememberList('/artists?q=墨&status=open')
    expect(lastList()).toBe('/artists?q=墨&status=open')
  })

  it('没记过 → null（调用方据此回默认目录页）', () => {
    expect(lastList()).toBeNull()
  })

  it('只认站内绝对路径：开放重定向形态一律丢弃', () => {
    for (const bad of ['//evil.com/artists', 'https://evil.com', 'javascript:alert(1)', 'artists']) {
      rememberList(bad)
      expect(lastList(), `应丢弃 ${bad}`).toBeNull()
    }
  })

  it('空串不覆盖已有记录（防止一次误调用把兜底地址清掉）', () => {
    rememberList('/artists?status=full')
    rememberList('')
    expect(lastList()).toBe('/artists?status=full')
  })
})

describe('rememberLeave / consumeLeave', () => {
  it('slug 命中返回 true，且一取即清（第二次 false）', () => {
    rememberLeave('ajiu')
    expect(consumeLeave('ajiu')).toBe(true)
    expect(consumeLeave('ajiu')).toBe(false)
  })

  it('换了画师再问 → false（同时清掉别人的标记）', () => {
    rememberLeave('ajiu')
    expect(consumeLeave('mori')).toBe(false)
    expect(consumeLeave('ajiu')).toBe(false)
  })

  it('没记过 → false，不抛', () => {
    expect(consumeLeave('nobody')).toBe(false)
  })
})

describe('滚动位置记忆（返回列表还原用）', () => {
  it('同一条列表 URL 才恢复', () => {
    rememberListScroll('/artists?status=open', 1234)
    expect(consumeListScroll('/artists?status=open')).toBe(1234)
  })

  it('换了筛选条件 → 不恢复（否则用户以为页面出错了）', () => {
    rememberListScroll('/artists?status=open', 900)
    expect(consumeListScroll('/artists?status=full')).toBeNull()
  })

  it('一次性消费：第二次取不到', () => {
    rememberListScroll('/artists', 420)
    expect(consumeListScroll('/artists')).toBe(420)
    expect(consumeListScroll('/artists')).toBeNull()
  })

  it('负数/NaN 不写（避免记录一个非法滚动位置）', () => {
    rememberListScroll('/artists', Number.NaN)
    expect(consumeListScroll('/artists')).toBeNull()
  })

  it('存的是坏 JSON → null，不抛', () => {
    window.sessionStorage.setItem('ig:list-scroll', '{not json')
    expect(consumeListScroll('/artists')).toBeNull()
  })
})

describe('存储不可用时静默降级（隐私模式）', () => {
  it('sessionStorage 抛错 → 读写都不炸，按「没记住」处理', () => {
    // happy-dom 的 Storage 实现在实例自身上，只 spy 原型拦不到——直接换成会抛的实现
    const thrower = () => { throw new Error('SecurityError') }
    const stub = {
      getItem: thrower,
      setItem: thrower,
      removeItem: thrower,
      clear: thrower,
      key: thrower,
      length: 0
    } as unknown as Storage
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(stub)

    expect(() => rememberList('/artists')).not.toThrow()
    expect(() => rememberLeave('ajiu')).not.toThrow()
    expect(() => rememberListScroll('/artists', 10)).not.toThrow()
    expect(lastList()).toBeNull()
    expect(consumeLeave('ajiu')).toBe(false)
    expect(consumeListScroll('/artists')).toBeNull()
  })
})

describe('常量', () => {
  it('目录路径是 /artists（路由与兜底同源，避免两处各写一个字面量）', () => {
    expect(ARTIST_DIRECTORY_PATH).toBe('/artists')
  })
})

it('只接收目录、单个白名单筛选和合法预览，读写两端拒绝私密路由与额外字段', () => {
  for (const path of ['/track', '/delivery', '/artists?track=x', '/artists?delivery=x', '/artists?q=a&q=b',
    '/artists?status=hidden', '/artists#peek=bad/path', '/artists?x=1#peek=abc']) {
    rememberList(path)
    expect(lastList()).toBeNull()
    window.sessionStorage.setItem('ig:list', path)
    expect(lastList()).toBeNull()
    rememberListScroll(path, 100)
    expect(consumeListScroll(path)).toBeNull()
  }
})
