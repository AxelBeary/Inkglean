<script setup lang="ts">
// 墨笔菜单（方向 A 落码批）：题签右上唯一系统入口，唤出一册纸签——视觉照原型逐段移植。
// §4.3 脱机审计整包：检查更新/网页版完整设置仅「云端模式且在线」渲染（死按钮红线）；
// 开机自启纯浏览器环境降级为隐藏该条；关闭行为双选项（826 壳层商业化批托盘常驻后「最小化到托盘」激活）。
// F8 承诺：关于区明示「画画时间数据永不上传」。
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../../stores/auth'
import { usePrefsStore } from '../../stores/prefs'
import { PANEL_REGISTRY } from '../../panels/contract'
import type { MountStyle, TearableId } from '../../panels/contract'
import {
  closeFloatingWindow,
  getAutostart,
  openFloatingWindow,
  readCloseBehaviorPref,
  setAutostart,
  setCloseBehavior,
  writeCloseBehaviorPref
} from '../../bridge/window'
import type { CloseBehavior } from '../../bridge/window'
import { checkAndDownloadUpdate, installPendingUpdate, isDesktop } from '../../bridge'
import { confirmDialog } from '../../tools/confirm'
import { WEB_BASE } from '../../config'
import { useTimerStore } from '../../stores/timer'

const emit = defineEmits<{ (_e: 'open-about'): void; (_e: 'open-more'): void }>()

import { version as VERSION } from '../../../package.json'

const router = useRouter()
const auth = useAuthStore()
const prefs = usePrefsStore()
const timer = useTimerStore()

const open = ref(false)
const wrapRef = ref<HTMLElement | null>(null)
const penRef = ref<HTMLButtonElement | null>(null)
const online = ref(navigator.onLine)
const autostart = ref<boolean | null>(null)
const updateHint = ref('已是最新')
const updateBusy = ref(false)
const logoutBusy = ref(false)
const logoutError = ref(false)

const cloud = computed(() => auth.loggedIn)
// 827 用户终验整改：本地/断网下留言整块不渲染（§4.3，口径与首页 panelShown 完全对齐），菜单显隐列表里它的条目也随之不显示（防死开关）
const hideablePanels = computed(() => PANEL_REGISTRY.filter(p => p.hideable && (p.id !== 'msgs' || (cloud.value && online.value))))

const TEARS: Array<{ kind: TearableId; tt: string }> = [
  { kind: 'timer', tt: '计时器' },
  { kind: 'today-todo', tt: '今日待办' },
  { kind: 'deadline', tt: '截稿倒计时' }
]
const MOUNTS: Array<{ v: MountStyle; label: string }> = [
  { v: 'plain', label: '素纸' },
  { v: 'grid', label: '界格' },
  { v: 'indigo', label: '花青笺' }
]

function setOpen(v: boolean) {
  open.value = v
}

function onDocClick(e: MouseEvent) {
  if (open.value && wrapRef.value && !wrapRef.value.contains(e.target as Node)) setOpen(false)
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) {
    setOpen(false)
    penRef.value?.focus()
  }
}
function onOnline() { online.value = true }
function onOffline() { online.value = false }

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  // 开机自启回显：纯浏览器环境抛 BridgeUnavailableError → 保持 null，菜单隐藏该条
  if (isDesktop()) {
    getAutostart().then(v => { autostart.value = v }).catch(() => { autostart.value = null })
  }
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
})

// ─── 账号行 ───
// 827 用户终验整改：切出＝回本地模式首页（不再绕登录页）；在跑计时先落账停掉（防计时态跨模式带过去）
async function logout() {
  logoutBusy.value = true
  logoutError.value = false
  try {
    timer.pause() // 在跑段落账并停（画过的时间不丢，计时态不带过模式）
    await auth.logout()
  } catch {
    logoutError.value = true
    return
  } finally {
    logoutBusy.value = false
  }
  setOpen(false)
  await router.push({ name: 'home' })
}
async function goLogin() {
  setOpen(false)
  await router.push({ name: 'login' })
}

// ─── 撕悬浮三件（框架行为）───
async function toggleTear(kind: TearableId) {
  if (prefs.isTorn(kind)) {
    prefs.setTorn(kind, false)
    try { await closeFloatingWindow(kind) } catch { /* 壳层窗口已不在：静默 */ }
  } else {
    prefs.setTorn(kind, true)
    // 撕出失败回滚状态：防卡在「已撕下」但窗口没出来的死态（826 终验报障同源整改）
    try { await openFloatingWindow(kind) } catch { prefs.setTorn(kind, false) }
  }
}

// ─── 桌面：开机自启 / 关闭行为 ───
async function toggleAutostart() {
  if (autostart.value === null) return
  const target = !autostart.value
  try {
    await setAutostart(target)
    autostart.value = target
  } catch { /* 设置失败：回显不变，不打扰 */ }
}
function readClosePref(): CloseBehavior {
  return readCloseBehaviorPref()
}
const closeBehavior = ref<CloseBehavior>(readClosePref())
function chooseClose(behavior: CloseBehavior) {
  // 落盘 + 同步壳层（Rust 侧拦截全部关窗路径）；同步失败纯浏览器环境静默，落盘已生效不致危险态
  closeBehavior.value = behavior
  writeCloseBehaviorPref(behavior)
  if (isDesktop()) setCloseBehavior(behavior).catch(() => { /* 同步失败静默 */ })
}

// ─── 字号（14~20 步进，同网页端滑块口径；全局经 zoom 施加） ───
function fontDec() { prefs.setFontSize(prefs.prefs.fontSize - 1) }
function fontInc() { prefs.setFontSize(prefs.prefs.fontSize + 1) }

// ─── 外观主题（波13）：跟随系统→亮→暗 三档循环，墨签即时换色 ───
const THEME_LABEL: Record<string, string> = { auto: '跟随系统', light: '亮', dark: '暗' }
function cycleTheme() {
  const next = prefs.prefs.theme === 'auto' ? 'light' : prefs.prefs.theme === 'light' ? 'dark' : 'auto'
  prefs.setTheme(next)
}

// ─── 检查更新（仅云端且在线渲染）───
async function checkUpdate() {
  if (updateBusy.value) return
  updateBusy.value = true
  updateHint.value = '检查中…'
  try {
    const result = await checkAndDownloadUpdate()
    if (result === 'downloaded' && await confirmDialog({ message: '新版本已下载，现在重启完成更新？' })) {
      await installPendingUpdate()
      return
    }
    updateHint.value = '已是最新'
  } catch {
    updateHint.value = '检查失败'
  } finally {
    updateBusy.value = false
  }
}

// ─── 网页版完整设置（仅云端且在线渲染）───
async function openWebSettings() {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(WEB_BASE)
  } catch {
    // 纯浏览器/打开失败：退化为新标签页（不留死按钮）
    window.open(WEB_BASE, '_blank', 'noopener')
  }
}

function openAbout() {
  setOpen(false)
  emit('open-about')
}

// ─── 9/4 波1：排期三视图（独立页）/ 全部板块与插件（更多抽屉，由 Home 接住开） ───
function goSchedule() {
  setOpen(false)
  void router.push({ name: 'schedule' })
}
function openMoreDrawer() {
  setOpen(false) // 先关菜单再开抽屉（施工图 §五-6：点了要先关菜单再开抽屉）
  emit('open-more')
}

// ─── 工具箱（波2）：价目分享卡（F3）/ 小票打印机（F4），纯离线工具双模式均可用 ───
function goTool(name: 'tool-price-card' | 'tool-receipt' | 'tool-profile' | 'tool-templates' | 'tool-export' | 'tool-paint-time' | 'tool-modules') {
  setOpen(false)
  void router.push({ name })
}
</script>

<template>
  <div ref="wrapRef" class="pen-wrap" :class="{ open }">
    <button
      ref="penRef"
      type="button"
      class="pen"
      :aria-expanded="open"
      aria-haspopup="true"
      aria-label="菜单与设置"
      @click="setOpen(!open)"
    >
      <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 3.6 16.4 6.8 7.4 15.8 3.4 16.6 4.2 12.6Z" /><path d="M11.8 5 15 8.2" /></svg>
    </button>
    <div class="paper-menu" role="menu" aria-label="菜单与设置">
      <!-- 账号行：云端＝画师名+切出；本地＝「本地模式」+「登录同步」入口（§4.3 拍板变体） -->
      <div v-if="cloud" class="pm-acct">
        <span class="avatar" aria-hidden="true">{{ (auth.artist?.name ?? '画').charAt(0) }}</span>
        <span class="info">
          <span class="nm">{{ auth.artist?.name ?? '画师' }}</span>
          <span class="st"><i aria-hidden="true"></i>云端模式 · 已同步</span>
        </span>
        <button type="button" class="out" :disabled="logoutBusy" @click="logout">切出</button>
      </div>
      <div v-else class="pm-acct">
        <span class="avatar avatar--local" aria-hidden="true">本</span>
        <span class="info">
          <span class="nm">本地模式</span>
          <span class="st">数据仅存本机 · 不联网</span>
        </span>
        <button type="button" class="out" @click="goLogin">登录同步</button>
      </div>
      <p v-if="logoutError" class="pm-sec" role="alert">切出未完成，请重试。</p>
      <div class="pm-div"></div>

      <!-- 板块显隐（today 不可隐，天然不出现在列表） -->
      <p class="pm-sec">板块显隐</p>
      <button
        v-for="p in hideablePanels"
        :key="p.id"
        type="button"
        class="pm-item"
        :aria-pressed="!prefs.prefs.hidden.includes(p.id)"
        @click="prefs.toggleHidden(p.id)"
      >
        <i class="mini-dot" aria-hidden="true"></i>
        <span class="mid">{{ p.label }}板块</span>
        <span class="hint">{{ prefs.prefs.hidden.includes(p.id) ? '已隐藏' : '显示中' }}</span>
      </button>
      <div class="pm-div"></div>

      <!-- 撕成悬浮小组（首发三件） -->
      <p class="pm-sec">撕成悬浮小组</p>
      <div class="tears">
        <button
          v-for="t in TEARS"
          :key="t.kind"
          type="button"
          class="tear"
          :aria-pressed="prefs.isTorn(t.kind)"
          @click="toggleTear(t.kind)"
        >
          <span class="tt">{{ t.tt }}</span>
          <span class="ts">{{ prefs.isTorn(t.kind) ? '已撕下' : '撕下' }}</span>
        </button>
      </div>
      <div class="pm-div"></div>

      <!-- 桌面 -->
      <p class="pm-sec">桌面</p>
      <button type="button" class="pm-item" :aria-pressed="prefs.prefs.focus" @click="prefs.setFocus(!prefs.prefs.focus)">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 5.5v-3h3M13.5 5.5v-3h-3M2.5 10.5v3h3M13.5 10.5v3h-3" /><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" /></svg>
        <span class="mid">专注画画模式</span>
        <span class="hint">{{ prefs.prefs.focus ? '已进入' : '仅留当前单' }}</span>
      </button>
      <button v-if="autostart !== null" type="button" class="pm-item" :aria-pressed="autostart" @click="toggleAutostart">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M8 2v5" /><path d="M5.3 4.6a4 4 0 1 0 5.4 0" /></svg>
        <span class="mid">开机自动启动</span>
        <span class="inksw" aria-hidden="true"></span>
      </button>
      <button type="button" class="pm-item" :aria-pressed="closeBehavior === 'quit'" @click="chooseClose('quit')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 10v2.5h11V10" /><path d="M2.5 10h3.2l1 1.6h2.6l1-1.6h3.2" /><path d="M8 2.5V7" /><path d="M5.8 5 8 7.2 10.2 5" /></svg>
        <span class="mid">关闭时直接退出</span>
        <span v-if="closeBehavior === 'quit'" class="hint tag">当前</span>
      </button>
      <button type="button" class="pm-item" :aria-pressed="closeBehavior === 'tray'" @click="chooseClose('tray')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 9.5v3h11v-3" /><path d="M2.5 9.5 4 3.5h8l1.5 6" /><path d="M2.5 9.5h3.2l.9 1.4h2.8l.9-1.4h3.2" /></svg>
        <span class="mid">关闭时最小化到托盘</span>
        <span v-if="closeBehavior === 'tray'" class="hint tag">当前</span>
      </button>
      <div class="pm-item pm-item--static">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12.5 8 3.5l4.5 9" /><path d="M5.3 9.5h5.4" /></svg>
        <span class="mid">字号</span>
        <span class="stepper">
          <button type="button" class="step" aria-label="字号调小" :disabled="prefs.prefs.fontSize <= 14" @click="fontDec">−</button>
          <span class="step-val num">{{ prefs.prefs.fontSize }}px</span>
          <button type="button" class="step" aria-label="字号调大" :disabled="prefs.prefs.fontSize >= 20" @click="fontInc">＋</button>
        </span>
      </div>
      <button type="button" class="pm-item" @click="cycleTheme" :title="`当前：${THEME_LABEL[prefs.prefs.theme]}；点按循环切换`">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8A5.5 5.5 0 1 1 8 2.5c-.3 3 1.5 5.5 5.5 5.5Z" /></svg>
        <span class="mid">外观主题</span>
        <span class="hint tag">{{ THEME_LABEL[prefs.prefs.theme] }}</span>
      </button>
      <div class="pm-div"></div>

      <!-- 装裱 · 纸式（全局单选防混搭） -->
      <p class="pm-sec">装裱 · 纸式</p>
      <div class="mounts">
        <button
          v-for="m in MOUNTS"
          :key="m.v"
          type="button"
          class="mount"
          :aria-pressed="prefs.prefs.mount === m.v"
          @click="prefs.setMount(m.v)"
        >
          <svg viewBox="0 0 24 20" width="26" height="22" aria-hidden="true">
            <rect x="1.25" y="1.25" width="21.5" height="17.5" rx="2" :fill="m.v === 'indigo' ? 'color-mix(in srgb, var(--card) 94%, var(--hq))' : 'var(--card)'" stroke="var(--line2)" stroke-width="1.5" />
            <path v-if="m.v === 'grid'" d="M8.7 2.5v15M15.3 2.5v15M2.5 7h19M2.5 13h19" stroke-width="1" style="stroke: rgba(var(--ink-rgb), .28)" />
          </svg>
          <span>{{ m.label }}</span>
        </button>
      </div>
      <div class="pm-div"></div>

      <!-- 工具箱（波2）：shared 哑组件的桌面宿主壳，纯离线双模式均可用 -->
      <p class="pm-sec">工具箱</p>
      <button type="button" class="pm-item" @click="goTool('tool-price-card')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" rx="1" /><path d="M2.5 6.5h11M5 9.5h3" /></svg>
        <span class="mid">价目分享卡</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <button type="button" class="pm-item" @click="goTool('tool-receipt')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 2.5h9v11l-1.5-1-1.5 1-1.5-1-1.5 1-1.5-1-1.5 1Z" /><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3" /></svg>
        <span class="mid">小票打印机</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <button type="button" class="pm-item" @click="goTool('tool-profile')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" /></svg>
        <span class="mid">我的档案</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <button type="button" class="pm-item" @click="goTool('tool-templates')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 2.5h8v8" /><path d="M3 5.5h8v8H3Z" /></svg>
        <span class="mid">工程模板</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <button type="button" class="pm-item" @click="goTool('tool-export')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 10v2.5h11V10" /><path d="M8 2.5V9" /><path d="M5.5 6.5 8 9l2.5-2.5" /></svg>
        <span class="mid">数据导出</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <button type="button" class="pm-item" @click="goTool('tool-paint-time')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="3" height="3" rx=".6" /><rect x="6.75" y="2.5" width="3" height="3" rx=".6" /><rect x="11" y="2.5" width="3" height="3" rx=".6" /><rect x="2.5" y="6.75" width="3" height="3" rx=".6" /><rect x="6.75" y="6.75" width="3" height="3" rx=".6" /><rect x="2.5" y="11" width="3" height="3" rx=".6" /><rect x="6.75" y="11" width="3" height="3" rx=".6" /><rect x="11" y="11" width="3" height="3" rx=".6" /></svg>
        <span class="mid">绘画时间</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <button type="button" class="pm-item" @click="goTool('tool-modules')">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><path d="M11.25 9v4.5M9 11.25h4.5" /></svg>
        <span class="mid">模块管理</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <div class="pm-div"></div>

      <!-- 其他（检查更新/网页设置：仅云端且在线渲染——§4.3 死按钮红线） -->
      <p class="pm-sec">其他</p>
      <!-- 9/4 波1 新增两条：排期三视图（独立页）/ 全部板块与插件（更多抽屉，Home 接住开）；
           本地模式也显（本地有列表+月历；抽屉条目本地差异由 moreDrawer.ts 组装） -->
      <button type="button" class="pm-item" @click="goSchedule">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1" /><path d="M2.5 6.5h11M5.5 2.5v2M10.5 2.5v2" /></svg>
        <span class="mid">排期三视图</span>
        <span class="hint tag">打开 ›</span>
      </button>
      <button type="button" class="pm-item" @click="openMoreDrawer">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><path d="M11.25 9v4.5M9 11.25h4.5" /></svg>
        <span class="mid">全部板块与插件</span>
        <span class="hint tag">更多 ›</span>
      </button>
      <button v-if="cloud && online" type="button" class="pm-item" :disabled="updateBusy" @click="checkUpdate">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.5" /><path d="M13 2.5V5h-2.5" /></svg>
        <span class="mid">检查更新</span>
        <span class="hint tag">{{ updateHint }}</span>
      </button>
      <button v-if="cloud && online && WEB_BASE" type="button" class="pm-item" @click="openWebSettings">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8h11M8 2.5c1.8 1.6 1.8 9.4 0 11-1.8-1.6-1.8-9.4 0-11Z" /></svg>
        <span class="mid">网页版完整设置</span>
        <span class="hint tag">打开 ↗</span>
      </button>
      <button type="button" class="pm-item" @click="openAbout">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 7.5V11" /><circle cx="8" cy="5.2" r="0.6" fill="currentColor" stroke="none" /></svg>
        <span class="mid">关于拾绘</span>
        <span class="hint tag">v{{ VERSION }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
/* 照原型 CSS 逐段移植 */
.pen-wrap { position: relative; display: inline-block; }
.pen {
  display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px;
  border-radius: var(--r-s-hand); color: var(--ink3);
  transition: color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
}
.pen:hover { color: var(--ink); background: rgba(var(--ink-rgb), .05); }
.pen[aria-expanded="true"] { color: var(--ink); background: rgba(var(--ink-rgb), .07); }
.paper-menu {
  position: absolute; top: calc(100% + 8px); right: 0; z-index: 30; width: 256px;
  /* 827 用户终验整改：菜单行多时超出窗高被外层滚动容器裁切——限高+内滚，纸墨滚动条同页内口径；
     窗高吃 --app-h 不写 100vh（字号 zoom 下 100vh 超窗） */
  max-height: calc(var(--app-h) - 120px); overflow-y: auto; overflow-x: hidden;
  background: var(--card); border-radius: var(--r-paper);
  box-shadow: 0 0 0 1px rgba(var(--ink-rgb), .06), 0 2px 4px rgba(var(--ink-rgb), .08), 0 18px 36px -18px rgba(var(--ink-rgb), .5);
  padding: 12px 12px 8px;
  opacity: 0; transform: translateY(-4px); pointer-events: none;
  transition: opacity var(--dur-mid) var(--ease-out), transform var(--dur-mid) var(--ease-out);
}
.paper-menu::-webkit-scrollbar { width: 8px; }
.paper-menu::-webkit-scrollbar-track { background: transparent; }
.paper-menu::-webkit-scrollbar-thumb { background: rgba(var(--ink-rgb), .22); border-radius: var(--r-s); }
.paper-menu::-webkit-scrollbar-thumb:hover { background: rgba(var(--ink-rgb), .4); }
.pen-wrap.open .paper-menu { opacity: 1; transform: none; pointer-events: auto; }
.pm-sec { font-size: 11px; letter-spacing: .12em; color: var(--ink4); margin: 9px 4px 3px; }
.pm-sec:first-child { margin-top: 0; }
.pm-item {
  display: flex; align-items: center; gap: 9px; width: 100%; text-align: left;
  padding: 7px 8px; border-radius: var(--r-s-hand); font-size: 13px; color: var(--ink2);
  transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast);
}
.pm-item:hover { background: rgba(var(--ink-rgb), .05); color: var(--ink); }
.pm-item svg { flex: none; color: var(--ink3); transition: color var(--dur-fast); }
.pm-item:hover svg { color: var(--ink2); }
.pm-item .mid { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pm-item .hint { flex: none; font-size: 11.5px; color: var(--ink4); white-space: nowrap; }
/* 字号步进行：静态行（整行不可点，步进器自带按钮），去 hover 加深 */
.pm-item--static { cursor: default; }
.pm-item--static:hover { background: none; color: var(--ink2); }
.stepper {
  flex: none; display: inline-flex; align-items: center; gap: 2px; padding: 1px 2px;
  background: var(--paper2); border: 1px solid var(--line); border-radius: var(--r-s-hand);
}
.step {
  width: 22px; height: 20px; font-size: 13px; line-height: 1; color: var(--ink3);
  border-radius: var(--r-s-hand);
  transition: color var(--dur-fast), background var(--dur-fast);
}
.step:hover:not(:disabled) { color: var(--ink); background: rgba(var(--ink-rgb), .06); }
.step:disabled { opacity: .35; cursor: not-allowed; }
.step-val { min-width: 38px; text-align: center; font-size: 11.5px; color: var(--ink3); }
/* 纸签态值：把「直接退出/打开↗/已是最新」之类裸文字值收进小纸签，去毛坯感（826 终验整改） */
.pm-item .hint.tag {
  font-size: 11px; color: var(--ink3); padding: 2px 8px;
  background: var(--paper2); border: 1px solid var(--line); border-radius: var(--r-s-hand);
}
.pm-div { height: 1px; background: rgba(var(--ink-rgb), .08); margin: 7px 4px; }
/* 账号行 */
.pm-acct { display: flex; align-items: center; gap: 10px; padding: 4px 8px 6px; }
.pm-acct .avatar {
  flex: none; width: 30px; height: 30px; border-radius: 50%; background: var(--hq-t); color: var(--hq-d);
  font-family: var(--f-d); font-size: 15px; display: flex; align-items: center; justify-content: center;
}
.pm-acct .avatar--local { background: var(--th-t); color: var(--th); }
.pm-acct .info { flex: 1; min-width: 0; }
.pm-acct .nm { font-size: 13.5px; font-weight: 600; color: var(--ink); }
.pm-acct .st { font-size: 11.5px; color: var(--ink4); display: flex; align-items: center; gap: 5px; }
.pm-acct .st i { width: 6px; height: 6px; border-radius: 50%; background: var(--sl); flex: none; }
.pm-acct .out {
  flex: none; font-size: 12px; color: var(--ink2); padding: 4px 12px;
  border: 1px solid var(--line2); border-radius: var(--r-s-hand); background: var(--paper2);
  transition: color var(--dur-fast), background var(--dur-fast), border-color var(--dur-fast);
}
.pm-acct .out:hover { color: var(--zs-d); background: var(--zs-t); border-color: var(--zs); }
/* 墨开关 */
.inksw {
  flex: none; position: relative; width: 32px; height: 18px; border-radius: var(--r-pill);
  background: var(--line2); transition: background var(--dur-mid) var(--ease-out);
}
.inksw::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%;
  background: var(--card); box-shadow: 0 1px 2px rgba(var(--ink-rgb), .35);
  transition: left var(--dur-mid) var(--ease-out);
}
.pm-item[aria-pressed="true"] .inksw { background: var(--hq); }
.pm-item[aria-pressed="true"] .inksw::after { left: 16px; }
/* 撕悬浮三枚纸签 */
.tears { display: flex; gap: 8px; padding: 2px 8px 4px; }
.tear {
  flex: 1; display: flex; flex-direction: column; align-items: center; gap: 1px;
  padding: 7px 4px 6px; border: 1px dashed var(--line2); border-radius: var(--r-s-hand);
  background: var(--card);
  transition: border-color var(--dur-fast), background var(--dur-fast);
}
.tear .tt { font-family: var(--f-d); font-size: 13px; color: var(--ink2); transition: color var(--dur-fast); }
.tear .ts { font-size: 10.5px; color: var(--ink4); transition: color var(--dur-fast); }
.tear:hover { border-color: var(--ink4); }
.tear[aria-pressed="true"] { border-style: solid; border-color: var(--hq); background: var(--hq-t); }
.tear[aria-pressed="true"] .tt { color: var(--hq-d); }
.tear[aria-pressed="true"] .ts { color: var(--hq-d); }
/* 装裱三纸 */
.mounts { display: flex; gap: 8px; padding: 2px 8px 4px; }
.mount {
  flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px;
  padding: 7px 4px 6px; border: 1px solid transparent; border-radius: var(--r-s-hand);
  background: none; font-size: 12px; color: var(--ink3);
  transition: border-color var(--dur-fast), color var(--dur-fast), background var(--dur-fast);
}
.mount span { font-family: var(--f-d); }
.mount:hover { color: var(--ink2); background: rgba(var(--ink-rgb), .04); }
.mount[aria-pressed="true"] { border-color: var(--hq); color: var(--hq-d); background: var(--hq-t); }
/* 板块显隐小圆点 */
.mini-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--hq); }
@media (max-width: 1020px) {
  .paper-menu { position: fixed; left: 12px; right: 12px; top: 64px; width: auto; max-height: calc(var(--app-h) - 76px); }
}
</style>
