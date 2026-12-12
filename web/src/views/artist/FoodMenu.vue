<template>
  <div class="food-menu-page">
    <h2 class="od-page-title">{{ $t('foodMenu.title') }}</h2>
    <p class="page-sub">{{ $t('foodMenu.subtitle') }}</p>
    <p v-if="locale === 'en'" class="food-original-note">{{ $t('foodMenu.originalNamesNote') }}</p>

    <!-- 818-H：控制区按行结构整理（说明在左、控件在右） -->
    <div class="group food-controls">
      <div class="group-head">{{ $t('foodMenu.groupChoose') }}</div>
      <!-- 四大类模式选择（REQ-035 四A：健康版/糖尿病版/痛风版/外卖版） -->
      <div class="row">
        <div class="field-text">
          <div class="lab">{{ $t('foodMenu.modeLabel') }}</div>
          <div class="desc">{{ $t('foodMenu.modeDesc') }}</div>
        </div>
        <div class="ctrl">
          <div class="food-modes" role="radiogroup" :aria-label="$t('foodMenu.title')" @keydown="onModeKeydown">
            <button
              v-for="mode in MODES"
              :key="mode"
              type="button"
              class="food-mode"
              :class="{ 'food-mode--active': currentMode === mode }"
              role="radio"
              :aria-checked="currentMode === mode"
              :tabindex="currentMode === mode ? 0 : -1"
              :ref="(el) => { if (el) modeEls[mode] = el }"
              @click="selectMode(mode)"
            >
              {{ $t('foodMenu.modes.' + mode) }}
            </button>
          </div>
        </div>
      </div>

      <!-- 抽签按钮：连刷时文案升级（见 drawLabel），滚动期间禁用 -->
      <div class="row">
        <div class="field-text">
          <div class="lab">{{ $t('foodMenu.pickLabel') }}</div>
          <div class="desc">{{ $t('foodMenu.pickDesc') }}</div>
        </div>
        <!-- 墨点飘字的定位基准：飘字绝对定位在按钮周围，pointer-events:none 不挡点击 -->
        <div class="ctrl food-draw-zone">
          <!-- 墨点飘字层：命令式 DOM 托管，不进 Vue vdom（动画中高频增删的兄弟节点若交给 diff，
              生产构建的静态提升会复用已卸载节点，触发 parentNode/textContent null 的全局错误框） -->
          <div ref="moteLayerEl" class="food-mote-layer" aria-hidden="true"></div>
          <el-button type="primary" :disabled="rolling" @click="onDraw">{{ drawLabel }}</el-button>
        </div>
      </div>
    </div>

    <!-- 免责提示：糖尿病/痛风版固定显示 -->
    <p v-if="showDisclaimer" class="food-disclaimer">{{ $t('foodMenu.disclaimer') }}</p>

    <!-- 结果区：aria-live 常驻，只在落定时播报（滚动帧 aria-hidden，避免每 70ms 刷屏） -->
    <div class="food-result" aria-live="polite">
      <!-- 天意彩蛋：连续第 3 次起每换一签出一张，点「就它了」收起 -->
      <div v-if="eggOpen" class="food-fate">
        <span class="food-fate-seal" aria-hidden="true">{{ $t('foodMenu.fateTitle') }}</span>
        <p class="food-fate-text">{{ $t('foodMenu.eggs.' + eggKey) }}</p>
      </div>

      <!-- 抽签滚动：签筒接管结果位，落定前不露最终菜 -->
      <div v-if="rolling" class="food-roller" aria-hidden="true">
        <span class="food-roller-name">{{ preview ? preview.name : '' }}</span>
      </div>

      <!-- 结果卡片：落定时挂载，key 递增让盖章动画每次重放 -->
      <div v-else-if="current" :key="settleToken" class="page-card food-card food-card--settle">
        <div class="food-card-head">
          <div class="food-card-title">
            <span class="food-card-name">{{ current.name }}</span>
            <span class="food-seal" aria-hidden="true">{{ $t('foodMenu.seal') }}</span>
          </div>
          <span class="food-card-mode">{{ $t('foodMenu.modes.' + currentMode) }}</span>
        </div>
        <div class="food-card-tags">
          <span v-for="tag in current.tags" :key="tag" class="food-tag">{{ $t('foodMenu.modes.' + tag) }}</span>
        </div>
        <p class="food-card-note">{{ current.note }}</p>
      </div>

      <!-- 初始空态引导 -->
      <div v-else class="food-empty">{{ $t('foodMenu.emptyHint') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { FOOD_MENU, FOOD_CATEGORIES } from '../../utils/food-menu'
import { isReducedMotion } from '../../utils/animSpeed'

/** 菜谱条目（类型由单一事实源推导） */
type FoodDish = (typeof FOOD_MENU)[number]

const { locale, t } = useI18n()

// REQ-035 四A: 四大类 key（顺序 = 页面展示顺序，与 FOOD_CATEGORIES 对齐）
const MODES = Object.keys(FOOD_CATEGORIES)
const currentMode = ref(MODES[0])
const current = ref<FoodDish | null>(null)
/** b5: radio 组 roving tabindex + 方向键 */
const modeEls: Record<string, unknown> = {}
function onModeKeydown(e: KeyboardEvent) {
  const idx = MODES.indexOf(currentMode.value)
  let next: string | null = null
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = MODES[(idx + 1) % MODES.length]
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = MODES[(idx - 1 + MODES.length) % MODES.length]
  else if (e.key === 'Home') next = MODES[0]
  else if (e.key === 'End') next = MODES[MODES.length - 1]
  if (next == null) return
  e.preventDefault()
  selectMode(next)
  ;(modeEls[next] as HTMLElement | undefined)?.focus()
}

/** 糖尿病/痛风版显示免责提示（一行小字） */
const showDisclaimer = computed(() => currentMode.value === 'diabetes' || currentMode.value === 'gout')

// ─── 抽签节奏与彩蛋参数（可调项集中在此，报告里同步登记） ───
/** 每跳 70ms × 10 跳 ≈ 700ms，落在需求窗口 0.6–0.9s 内 */
const ROLL_TICK_MS = 70
const ROLL_TICKS = 10
/** 两次换签间隔 ≤8s 算「连续快速换签」，超时从头计数 */
const COMBO_GAP_MS = 8000
/** 连续第 3 次起出天意卡（第 3 次 = 第 1 句） */
const EGG_START_COMBO = 3
/** 墨点飘字每次 4–6 个（上限写死，低端机动画总量受控） */
const MOTE_MIN = 4
const MOTE_MAX = 6
/** 飘字兜底清理：animationend 之外保险（reduced-motion 压动画时长时不会卡场） */
const MOTE_LIFETIME_MS = 1400
/** 九句天意文案的 i18n key，数组顺序 = 解锁顺序（改序必须同步改测试） */
const EGG_KEYS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] as const

const rolling = ref(false)
/** 滚动中露出的中间菜名（始终不同于最终菜，避免「先看见答案再落定」） */
const preview = ref<FoodDish | null>(null)
/** 上一道落定菜：换签避免连续重复的既有口径，判定基准不能跟着 current 一起清空 */
const lastSettled = ref<FoodDish | null>(null)
const settleToken = ref(0)
const moteLayerEl = ref<HTMLElement | null>(null)
const combo = ref(0)
const lastDrawAt = ref(0)
const eggOpen = ref(false)
const eggIndex = ref(-1)

let rollTimer: number | undefined
let moteTimer: number | undefined
let rollPool: FoodDish[] = []
let rollFinal: FoodDish | null = null
let rollTicks = 0
/** 按钮 DOM（焦点恢复用；不引组件模板 ref，避开实例类型） */
let drawBtnEl: HTMLElement | null = null
let hadButtonFocus = false

const eggKey = computed(() => EGG_KEYS[Math.max(eggIndex.value, 0)])

/** 按钮四档文案：开始抽签 → 再抽一签 → 还想换？→ 天意难违；滚动/彩蛋各有覆盖态 */
const drawLabel = computed(() => {
  if (rolling.value) return t('foodMenu.rolling')
  if (eggOpen.value) return t('foodMenu.settling')
  if (combo.value >= EGG_START_COMBO) return t('foodMenu.drawFate')
  if (combo.value === 2) return t('foodMenu.drawMore')
  if (combo.value === 1) return t('foodMenu.drawAgain')
  return t('foodMenu.drawStart')
})

/** 天意卡序号：连续第 3 次 → 0（第 1 句），之后顺延；9 句取模循环，9>1 天然不会与上一条重复 */
function eggIndexFor(count: number): number {
  const step = count - EGG_START_COMBO
  if (step < 0) return -1
  return step % EGG_KEYS.length
}

/** 从池子里挑一条，池子>1 时避开 avoid（既有「随机不重复」口径） */
function pickDish(pool: FoodDish[], avoid: FoodDish | null): FoodDish | null {
  if (!pool.length) return null
  const candidates = pool.length > 1 && avoid ? pool.filter(d => d.name !== avoid.name) : pool
  const bag = candidates.length ? candidates : pool
  return bag[Math.floor(Math.random() * bag.length)] ?? null
}

/** 滚动残影：同时避开最终菜与上一跳，保证中间态看起来在跳、也不会提前泄露答案 */
function pickPreview(pool: FoodDish[], avoid: FoodDish[]): FoodDish | null {
  const blocked = new Set(avoid.map(d => d.name))
  const candidates = pool.filter(d => !blocked.has(d.name))
  const bag = candidates.length ? candidates : pool
  return bag[Math.floor(Math.random() * bag.length)] ?? null
}

/** 墨点飘字：4–6 个随机残影从按钮附近浮起（命令式创建/移除，见模板注释的根因） */
function spawnMotes(pool: FoodDish[]) {
  const layer = moteLayerEl.value
  if (!layer) return
  layer.replaceChildren()
  const count = MOTE_MIN + Math.floor(Math.random() * (MOTE_MAX - MOTE_MIN + 1))
  for (let i = 0; i < count; i++) {
    const dish = pool[Math.floor(Math.random() * pool.length)]
    const el = document.createElement('span')
    el.className = 'food-mote'
    el.setAttribute('aria-hidden', 'true')
    el.textContent = dish?.name ?? ''
    el.style.setProperty('--mote-x', Math.round((Math.random() - 0.5) * 150) + 'px')
    el.style.setProperty('--mote-y', -Math.round(24 + Math.random() * 56) + 'px')
    el.style.setProperty('--mote-scale', (0.85 + Math.random() * 0.4).toFixed(2))
    el.style.setProperty('--mote-opacity', (0.18 + Math.random() * 0.24).toFixed(2))
    el.style.setProperty('--mote-rotate', Math.round((Math.random() - 0.5) * 24) + 'deg')
    el.addEventListener('animationend', () => el.remove(), { once: true })
    layer.appendChild(el)
  }
  if (moteTimer !== undefined) window.clearTimeout(moteTimer)
  moteTimer = window.setTimeout(() => {
    layer.replaceChildren()
    moteTimer = undefined
  }, MOTE_LIFETIME_MS)
}

function stopRoll() {
  if (rollTimer !== undefined) {
    window.clearInterval(rollTimer)
    rollTimer = undefined
  }
  rolling.value = false
}

function restoreButtonFocus() {
  const active = document.activeElement
  const focusLost = !active || active === document.body || active === document.documentElement
  if (!hadButtonFocus || !focusLost) {
    hadButtonFocus = false
    return
  }
  hadButtonFocus = false
  const el = drawBtnEl
  void nextTick(() => {
    // 原生 disabled 会把焦点丢给 body；落定后还回去，键盘连抽不用重新 Tab
    if (el?.isConnected) el.focus({ preventScroll: true })
  })
}

/** 落定：出结果卡 + 盖章动画 + 按连刷次数出/收天意卡 */
function settle(dish: FoodDish) {
  rolling.value = false
  preview.value = null
  current.value = dish
  lastSettled.value = dish
  settleToken.value += 1
  const idx = eggIndexFor(combo.value)
  eggIndex.value = idx
  eggOpen.value = idx >= 0
  restoreButtonFocus()
}

function tickRoll() {
  rollTicks += 1
  const final = rollFinal
  if (!final) {
    stopRoll()
    return
  }
  if (rollTicks >= ROLL_TICKS) {
    stopRoll()
    settle(final)
    return
  }
  preview.value = pickPreview(rollPool, preview.value ? [final, preview.value] : [final])
}

function beginDraw() {
  const pool = FOOD_MENU.filter(d => d.tags.includes(currentMode.value))
  if (!pool.length) return

  // 连刷计数：间隔 ≤8s 累加，否则回到 1
  const now = Date.now()
  const chained = lastDrawAt.value > 0 && now - lastDrawAt.value <= COMBO_GAP_MS
  combo.value = chained ? combo.value + 1 : 1
  lastDrawAt.value = now

  // 换签即收起上一张天意卡，新卡随本次落定一起出
  eggOpen.value = false
  eggIndex.value = -1

  const final = pickDish(pool, lastSettled.value)
  if (!final) return

  // 减少动效：跳过滚动与飘字直接出结果（彩蛋仍按次数出）
  if (isReducedMotion()) {
    settle(final)
    return
  }

  rollPool = pool
  rollFinal = final
  rollTicks = 0
  rolling.value = true
  current.value = null
  preview.value = pickPreview(pool, [final])
  spawnMotes(pool)
  rollTimer = window.setInterval(tickRoll, ROLL_TICK_MS)
}

/** 「就它了」：确认当前菜并收起彩蛋，不重新抽 */
function acceptCurrent() {
  eggOpen.value = false
  eggIndex.value = -1
  settleToken.value += 1
}

function onDraw(ev?: Event) {
  if (ev?.currentTarget instanceof HTMLElement) drawBtnEl = ev.currentTarget
  // 滚动门闩：禁用态之外再兜一层（同一 tick 内的连点/回车连发只认第一下）
  if (rolling.value) return
  hadButtonFocus = !!drawBtnEl && document.activeElement === drawBtnEl
  if (eggOpen.value) {
    acceptCurrent()
    return
  }
  beginDraw()
}

function selectMode(mode: string) {
  currentMode.value = mode
  current.value = null
  lastSettled.value = null
  combo.value = 0
  lastDrawAt.value = 0
  eggOpen.value = false
  eggIndex.value = -1
  moteLayerEl.value?.replaceChildren()
  if (moteTimer !== undefined) { window.clearTimeout(moteTimer); moteTimer = undefined }
  stopRoll()
}

onBeforeUnmount(() => {
  if (rollTimer !== undefined) window.clearInterval(rollTimer)
  if (moteTimer !== undefined) window.clearTimeout(moteTimer)
  moteLayerEl.value?.replaceChildren()
})
</script>

<style scoped>
/* 纸墨 token 体系（--ink/--paper/--hq/--card/--line），亮暗双主题自动适配 */
/* 页宽归一批：移除页级限宽 760px，交给 ArtistLayout 内容容器统一管（--page-max-w） */
.food-menu-page { padding: 24px; }
.od-page-title { font-size: calc(var(--font-scale, 1) * 28px); font-weight: 700; color: var(--ink); letter-spacing: .02em; }
.page-sub { margin-top: 6px; }
.food-original-note { margin-top: 8px; font-size: 12px; color: var(--ink3); }

/* 818-H 三原则：分组卡片收纳，组头带朱砂小印点 */
.group {
  margin-top: 20px;
  padding: 4px 24px 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  box-shadow: var(--sh-1);
}
.group-head {
  display: flex; align-items: center; gap: 8px;
  padding: 16px 0 8px;
  font-size: 16px; font-weight: 700; color: var(--ink);
}
.group-head::before {
  content: ""; width: 8px; height: 8px; flex: none;
  background: var(--zs); border-radius: var(--r-paper);
}

/* 818-H 三原则：一行一事，说明在左控件在右，栅格对齐 */
.row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: center;
  padding: 12px 0; border-top: 1px solid var(--line);
}
.field-text { min-width: 0; }
.lab { font-size: 15px; color: var(--ink); }
.desc { font-size: 13px; color: var(--ink3); margin-top: 4px; max-width: 520px; line-height: 1.5; }
.ctrl { min-width: 0; }

.food-modes { display: flex; flex-wrap: wrap; gap: 12px; }
.food-mode {
  padding: 12px 20px;
  border: 1px solid var(--line2);
  border-radius: var(--r-m, 8px);
  background: var(--card);
  color: var(--ink2);
  font-size: 14px;
  cursor: pointer;
  transition: color var(--dur-fast), border-color var(--dur-fast), background-color var(--dur-slow);
}
.food-mode:hover { border-color: var(--hq, var(--el-color-primary)); color: var(--ink); }
.food-mode--active {
  background: color-mix(in srgb, var(--hq, var(--el-color-primary)) 12%, var(--card));
  border-color: var(--hq, var(--el-color-primary));
  color: var(--hq, var(--el-color-primary));
  font-weight: 600;
}

.food-disclaimer { margin-top: 12px; font-size: 12px; color: var(--ink3); }

/* ===== 抽签区：飘字层与残影样式在文件末尾的非 scoped 块（见那里的根因注释） ===== */
.food-draw-zone { position: relative; }

/* 签筒滚动：虚线纸筒 + 菜名快速跳字 */
.food-roller {
  margin-top: 20px;
  min-height: 104px;
  display: flex; align-items: center; justify-content: center;
  background: var(--card);
  border: 1px dashed var(--line2);
  border-radius: var(--r-m, 8px);
  overflow: hidden;
}
.food-roller-name {
  font-size: calc(var(--font-scale, 1) * 22px);
  font-weight: 700;
  letter-spacing: .04em;
  color: var(--ink);
  animation: food-roll-tick 140ms ease-in-out infinite alternate;
}
@keyframes food-roll-tick {
  from { opacity: .72; transform: translateY(-1.5px); }
  to { opacity: 1; transform: translateY(1.5px); }
}

/* ===== 天意彩蛋卡：朱砂印章 + 一句文案 ===== */
.food-fate {
  position: relative;
  margin-top: 20px;
  padding: 16px 20px;
  display: flex; align-items: center; gap: 16px;
  background: var(--zs-t);
  border: 1px solid color-mix(in srgb, var(--zs) 42%, var(--line));
  border-radius: var(--r-m, 8px);
  animation: food-fate-in 260ms cubic-bezier(.2, 1.4, .4, 1) both;
}
.food-fate-seal {
  flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 46px; height: 46px; padding: 0 10px;
  background: var(--zs);
  color: #fff;
  font-family: var(--f-d, serif);
  font-size: calc(var(--font-scale, 1) * 15px);
  font-weight: 700; letter-spacing: .08em;
  border-radius: 6px;
  transform: rotate(-6deg);
  box-shadow: 2px 2px 0 rgba(0, 0, 0, .18);
}
.food-fate-text {
  margin: 0;
  color: var(--ink);
  font-size: calc(var(--font-scale, 1) * 17px);
  font-weight: 700;
  line-height: 1.5;
}
@keyframes food-fate-in {
  from { opacity: 0; transform: translateY(-6px); }
  to { opacity: 1; transform: none; }
}

/* ===== 结果卡：盖章式落定（卡片轻抬 + 朱砂「签」印 scale-in） ===== */
.food-card {
  margin-top: 20px;
  padding: 22px 24px;
}
.food-card--settle { animation: food-card-in 240ms ease-out both; }
@keyframes food-card-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
.food-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.food-card-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
.food-card-name { font-size: calc(var(--font-scale, 1) * 22px); font-weight: 700; color: var(--ink); }
.food-seal {
  flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 36px; height: 36px; padding: 0 8px;
  background: var(--zs);
  color: #fff;
  font-family: var(--f-d, serif);
  font-size: calc(var(--font-scale, 1) * 13px);
  font-weight: 700; letter-spacing: .08em;
  border-radius: 6px;
  transform: rotate(-8deg);
  box-shadow: 2px 2px 0 rgba(0, 0, 0, .22);
  pointer-events: none;
  animation: food-seal-stamp 420ms cubic-bezier(.2, 1.6, .4, 1) 90ms both;
}
@keyframes food-seal-stamp {
  0% { opacity: 0; transform: rotate(-8deg) scale(1.7); }
  55% { opacity: 1; transform: rotate(-8deg) scale(.92); }
  100% { opacity: 1; transform: rotate(-8deg) scale(1); }
}
.food-card-mode {
  font-size: 12px; color: var(--hq, var(--el-color-primary));
  border: 1px solid currentColor; border-radius: 999px;
  padding: 2px 10px; flex: none;
}
.food-card-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.food-tag {
  font-size: 12px; color: var(--hq, var(--el-color-primary));
  background: color-mix(in srgb, var(--hq, var(--el-color-primary)) 10%, transparent);
  border-radius: 999px; padding: 2px 10px;
}
.food-card-note { margin-top: 12px; color: var(--ink2); font-size: 14px; line-height: 1.7; }

.food-empty {
  margin-top: 20px; padding: 24px; text-align: center;
  color: var(--ink3);
  border: 1px dashed var(--line2); border-radius: var(--r-m, 8px);
}

/* 减少动效：CSS 侧兜底（JS 侧 isReducedMotion 已跳过滚动与飘字；.food-mote 在非 scoped 块） */
@media (prefers-reduced-motion: reduce) {
  .food-roller-name, .food-fate, .food-card--settle, .food-seal { animation: none; }
  .food-seal { opacity: 1; }
}
html[data-reduce-motion] .food-roller-name,
html[data-reduce-motion] .food-fate,
html[data-reduce-motion] .food-card--settle,
html[data-reduce-motion] .food-seal { animation: none; opacity: 1; }

/* 页宽容器查询收尾批：@media 改 @container 认容器宽（.row 为页内双列字段行，非视口语义） */
@container (max-width: 720px) {
  .row { grid-template-columns: 1fr; }
}
</style>

<!--
  墨点飘字必须走非 scoped 块：
    spawnMotes() 用 document.createElement 造残影，元素拿不到 SFC 作用域属性（data-v-******），
    而 scoped 样式会被编译成 .food-mote[data-v-******]——一条都命中不了，残影就退化成
    「按钮旁边一坨不会动的菜名」（2026-12-12 线上反馈：飘字特效没了）。
  收口手段：选择器一律带 .food-mote-layer 前缀，只作用于本页这一个动画层，不扩散到全站。
-->
<style>
.food-mote-layer { position: absolute; inset: 0; pointer-events: none; }
.food-mote {
  position: absolute; left: 50%; top: 0;
  z-index: 2;
  font-size: calc(13px * var(--mote-scale, 1));
  color: var(--ink3);
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
  will-change: transform, opacity;
  animation: food-mote-drift 1.1s ease-out forwards;
}
@keyframes food-mote-drift {
  0% { opacity: 0; transform: translate(-50%, 0) rotate(var(--mote-rotate, 0deg)) scale(.9); }
  20% { opacity: var(--mote-opacity, .3); }
  100% {
    opacity: 0;
    transform: translate(calc(-50% + var(--mote-x, 0px)), var(--mote-y, -60px)) rotate(var(--mote-rotate, 0deg)) scale(var(--mote-scale, 1));
  }
}
/* 减少动效时残影不该留在原地堆成一坨：直接隐形（JS 侧也不生成，这里是兜底） */
@media (prefers-reduced-motion: reduce) {
  .food-mote-layer .food-mote { animation: none; opacity: 0; }
}
html[data-reduce-motion] .food-mote-layer .food-mote { animation: none; opacity: 0; }
</style>
