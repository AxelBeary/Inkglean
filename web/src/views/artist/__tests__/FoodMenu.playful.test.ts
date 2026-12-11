// 「今天吃什么」抽签玩法（2026-12-10 更好玩版本）：滚动中间态、彩蛋顺序、连刷计数、
// 「就它了」确认、减少动效降级、随机不重复回归。
// 用例纪律：断言走 DOM 可见状态（滚动面板/结果卡/天意卡/按钮文案），不对内部计时器
// 直接取值——这样「删掉滚动门闩」或「彩蛋序号错一位」这类缺陷会真的变红。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ locale: 'zh-CN', t: (key: string) => key })
}))

import FoodMenu from '../FoodMenu.vue'
import { FOOD_MENU } from '../../../utils/food-menu'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

/** 与组件常量同口径（组件未导出，只能就地复写；数字变了本文件应当变红） */
const ROLL_TICK_MS = 70
const ROLL_TICKS = 10
/** 滚动总时长 = 10 × 70ms = 700ms；用例统一前进 800ms 留出余量 */
const ROLL_TOTAL_MS = ROLL_TICK_MS * ROLL_TICKS
const COMBO_GAP_MS = 8000
const MOTE_MAX = 6
const EGG_START_COMBO = 3

/** el-button 桩：原生 button 才能断言 disabled / 派发 click（真按钮同形） */
const STUBS = {
  'el-button': {
    props: ['disabled'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>'
  }
}

const DISH_NAMES = new Set(FOOD_MENU.map(d => d.name))

let wrapper: VueWrapper | null = null
let systemReduce = false

function mountFood() {
  // 模板里用 $t（全局注入），用例把 t 换成「返回 key」以便断言用哪个词条
  wrapper = mount(FoodMenu, { global: { stubs: STUBS, mocks: { $t: (key: string) => key } } })
  return wrapper
}

function drawButton(w: VueWrapper) {
  return w.get('.food-draw-zone button')
}

/** 点一次抽签并把滚动走完（fake timers 前进 800ms > 10×70ms 的滚动总时长） */
async function drawOnce(w: VueWrapper) {
  await drawButton(w).trigger('click')
  await vi.advanceTimersByTimeAsync(ROLL_TOTAL_MS + 100)
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  systemReduce = false
  // 组件走 isReducedMotion()：只 stub window.matchMedia，dataset 开关在用例里按需清
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: systemReduce && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  }))
  delete document.documentElement.dataset.reduceMotion
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('固定随机序列下的菜名去重', () => {
  beforeEach(() => { vi.spyOn(Math, 'random').mockReturnValue(0) })
  afterEach(() => vi.restoreAllMocks())

  it('连续取候选池第一项时，第二道落定菜仍会换名', async () => {
    systemReduce = true
    const w = mountFood()
    await drawButton(w).trigger('click')
    const first = w.get('.food-card-name').text()
    await drawButton(w).trigger('click')
    expect(w.get('.food-card-name').text()).not.toBe(first)
  })

  it('连续取候选池第一项时，相邻两帧预览仍会换名', async () => {
    const w = mountFood()
    await drawButton(w).trigger('click')
    const first = w.get('.food-roller-name').text()
    await vi.advanceTimersByTimeAsync(ROLL_TICK_MS)
    expect(w.get('.food-roller-name').text()).not.toBe(first)
  })
})

describe('FoodMenu 抽签玩法', () => {
  it('① 点击先进入滚动中间态，落定后才显示最终菜', async () => {
    const w = mountFood()
    expect(w.find('.food-roller').exists()).toBe(false)
    expect(w.find('.food-card').exists()).toBe(false)

    await drawButton(w).trigger('click')
    await nextTick()

    // 滚动中：签筒接管结果位，结果卡不在、按钮禁用并换成「签筒摇动中…」
    expect(w.find('.food-roller').exists()).toBe(true)
    expect(w.find('.food-card').exists()).toBe(false)
    expect(drawButton(w).attributes('disabled')).toBeDefined()
    expect(drawButton(w).text()).toBe('foodMenu.rolling')

    const first = w.get('.food-roller-name').text()
    expect(DISH_NAMES.has(first)).toBe(true)

    // 70ms/跳：相邻两跳必须换字，否则「滚动」只是静态占位
    await vi.advanceTimersByTimeAsync(ROLL_TICK_MS)
    await nextTick()
    const second = w.get('.food-roller-name').text()
    expect(second).not.toBe(first)

    await vi.advanceTimersByTimeAsync(ROLL_TICK_MS)
    await nextTick()
    expect(w.get('.food-roller-name').text()).not.toBe(second)

    // 走完 10 跳（700ms）才落定
    await vi.advanceTimersByTimeAsync(800)
    await nextTick()

    expect(w.find('.food-roller').exists()).toBe(false)
    expect(w.find('.food-card').exists()).toBe(true)
    expect(w.find('.food-seal').exists()).toBe(true)
    expect(drawButton(w).attributes('disabled')).toBeUndefined()
    expect(drawButton(w).text()).toBe('foodMenu.drawAgain')
    expect(DISH_NAMES.has(w.get('.food-card-name').text())).toBe(true)
    // 结果区 aria-live 播报
    expect(w.get('.food-result').attributes('aria-live')).toBe('polite')
  })

  it('② 连续第 3 次出第 1 句天意，第 4 次出第 2 句（顺序不跳）', async () => {
    const w = mountFood()

    await drawOnce(w)
    expect(w.find('.food-fate').exists()).toBe(false)
    await drawOnce(w)
    expect(w.find('.food-fate').exists()).toBe(false)

    // 第 3 次 = 第 1 句
    await drawOnce(w)
    expect(w.get('.food-fate-text').text()).toBe('foodMenu.eggs.one')
    expect(drawButton(w).text()).toBe('foodMenu.settling')

    // 先「就它了」收起彩蛋，再换下一签（第 4 次 = 第 2 句）
    await drawButton(w).trigger('click')
    await nextTick()
    expect(w.find('.food-fate').exists()).toBe(false)
    await drawOnce(w)
    expect(w.get('.food-fate-text').text()).toBe('foodMenu.eggs.two')

    // 滚动期间彩蛋不提前出现，落定后才挂上
    await drawButton(w).trigger('click')
    await nextTick()
    await drawButton(w).trigger('click')
    await nextTick()
    expect(w.find('.food-fate').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(ROLL_TOTAL_MS + 100)
    await nextTick()
    expect(w.get('.food-fate-text').text()).toBe('foodMenu.eggs.three')
  })

  it('③「就它了」确认当前菜并收起彩蛋，不重新抽签', async () => {
    const w = mountFood()
    for (let i = 0; i < EGG_START_COMBO; i++) await drawOnce(w)
    expect(w.get('.food-fate-text').text()).toBe('foodMenu.eggs.one')

    const settled = w.get('.food-card-name').text()
    await drawButton(w).trigger('click')
    await nextTick()

    expect(w.find('.food-fate').exists()).toBe(false)
    expect(w.get('.food-card-name').text()).toBe(settled)
    // 不重新抽：没有进入滚动中间态
    expect(w.find('.food-roller').exists()).toBe(false)
    // 彩蛋收起后回到「天意难违」档
    expect(drawButton(w).text()).toBe('foodMenu.drawFate')
  })

  it('④ reduced-motion：无滚动中间态、无飘字，结果与彩蛋照常', async () => {
    systemReduce = true
    const w = mountFood()

    await drawButton(w).trigger('click')
    await nextTick()

    expect(w.find('.food-roller').exists()).toBe(false)
    expect(w.find('.food-mote').exists()).toBe(false)
    expect(w.find('.food-card').exists()).toBe(true)
    expect(DISH_NAMES.has(w.get('.food-card-name').text())).toBe(true)

    // 彩蛋仍按次数出：第 3 次 = 第 1 句
    await drawButton(w).trigger('click')
    await nextTick()
    await drawButton(w).trigger('click')
    await nextTick()
    expect(w.get('.food-fate-text').text()).toBe('foodMenu.eggs.one')
  })

  it('⑤ 池子 >1 时连续换签不重复（既有口径回归）', async () => {
    const w = mountFood()
    const seen: string[] = []
    for (let i = 0; i < 12; i++) {
      // 彩蛋卡打开时按钮是「就它了」，先确认再抽
      if (drawButton(w).text() === 'foodMenu.settling') {
        await drawButton(w).trigger('click')
        await nextTick()
      }
      await drawOnce(w)
      seen.push(w.get('.food-card-name').text())
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i], '相邻两次不得重样').not.toBe(seen[i - 1])
  })

  it('⑥ 间隔 >8s 重新计数：第 4 签不再出彩蛋，按钮回到「再抽一签」', async () => {
    const w = mountFood()
    for (let i = 0; i < EGG_START_COMBO; i++) await drawOnce(w)
    expect(w.find('.food-fate').exists()).toBe(true)

    // 收起彩蛋并空等 >8s
    await drawButton(w).trigger('click')
    await nextTick()
    await vi.advanceTimersByTimeAsync(COMBO_GAP_MS + 1000)

    await drawOnce(w)
    expect(w.find('.food-fate').exists()).toBe(false)
    expect(drawButton(w).text()).toBe('foodMenu.drawAgain')
  })

  it('⑦ 滚动门闩：同一帧内连点两次只算一签（禁用态 DOM 还没刷新的真实竞态）', async () => {
    const w = mountFood()
    const el = drawButton(w).element as HTMLElement
    // 原生 click 派发两下：第一下滚动开始，Vue 把 disabled 刷到 DOM 是下一个 tick 的事，
    // 第二下在真实浏览器里照样能落进 handler——只有门闩挡得住
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()

    expect(w.find('.food-roller').exists()).toBe(true)
    expect(w.findAll('.food-mote').length).toBeLessThanOrEqual(MOTE_MAX)

    await vi.advanceTimersByTimeAsync(ROLL_TOTAL_MS + 100)
    await nextTick()

    expect(w.find('.food-card').exists()).toBe(true)
    // 连刷计数只 +1：若第二次点击被当成新一签，这里会是「还想换？」档
    expect(drawButton(w).text()).toBe('foodMenu.drawAgain')
  })

  it('⑧ 九句天意 + 按钮四档 + 抽签提示：中英双套且中文文案锁定', async () => {
    const zhEggs = zhCN.foodMenu.eggs as Record<string, string>
    const enEggs = en.foodMenu.eggs as Record<string, string>
    const KEYS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
    const ZH = [
      '还皮，不许吃了。',
      '就你事情多？不许吃我吃！',
      '玛雅大姐，别点了要坏掉了惹。',
      '亲，建议您直接吃空气呢。',
      '吃吃吃就知道吃，不许吃了！',
      '就你作！服务器都要被你玩炸了！',
      '吃不了一点，不吃了。',
      '我穿越成了系统，每天给人报菜。',
      '莫不是消遣我小老弟，怎么什么都不吃。'
    ]
    expect(KEYS).toHaveLength(9)
    KEYS.forEach((k, i) => {
      expect(zhEggs[k]).toBe(ZH[i])
      expect(enEggs[k]?.trim().length ?? 0).toBeGreaterThan(0)
      expect(enEggs[k]).not.toBe(zhEggs[k])
    })

    const zhMenu = zhCN.foodMenu as unknown as Record<string, unknown>
    const enMenu = en.foodMenu as unknown as Record<string, unknown>
    for (const k of ['drawStart', 'drawAgain', 'drawMore', 'drawFate', 'settling', 'rolling', 'fateTitle', 'seal']) {
      expect(zhMenu[k], 'zh 缺 ' + k).toBeTruthy()
      expect(enMenu[k], 'en 缺 ' + k).toBeTruthy()
    }
    expect(zhMenu.rolling).toBe('签筒摇动中…')
    expect(zhMenu.settling).toBe('就它了')
  })
})
