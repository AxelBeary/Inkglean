import { defineStore } from 'pinia'
import { ref, watch, computed, onScopeDispose } from 'vue'
import { safeGetItem, safeSetItem, safeRemoveItem } from '../utils/storage'
import {
  DEFAULT_DARK_PRESET,
  DEFAULT_LIGHT_PRESET,
  getWorkbenchThemeMeta,
  isArtistThemePresetId,
  type ArtistThemePresetId
} from '../constants/workbenchThemes'

const BASE_KEY = 'huiyue-theme-base'
const ACCENT_KEY = 'huiyue-theme-accent'
const OLD_KEY = 'huiyue-theme' // v0.4~v0.7 旧 key，向后兼容
const ACCENTS = ['1', '2', '3', '4', '5']

// v0.38 + REQ-045 §5: 画师后台双层主题（data-artist-theme 负责 paper/ink 明暗极性，data-artist-preset 负责 6 套风格预设）
const ARTIST_THEME_KEY = 'huiyue-artist-theme'
const ARTIST_PRESET_KEY = 'huiyue-artist-preset'
const ARTIST_ATTR = 'data-artist-theme'
const ARTIST_PRESET_ATTR = 'data-artist-preset'

function detectBase(): string {
  // 迁移旧 key（'dark'/'light' → 新 base 格式）
  // P3-10: 安全读取，存储禁用时按默认值走（防 state 工厂抛错白屏）
  const old = safeGetItem(OLD_KEY)
  if (old === 'dark' || old === 'light') {
    safeSetItem(BASE_KEY, old)
    safeRemoveItem(OLD_KEY)
    return old
  }
  const saved = safeGetItem(BASE_KEY)
  if (saved === 'light' || saved === 'dark') return saved
  return 'auto'
}

function detectAccent(): string {
  const saved = safeGetItem(ACCENT_KEY)
  // safeGetItem 可能返回 null；null 与 includes 的运行时语义一致按默认值 '1' 处理
  return saved !== null && ACCENTS.includes(saved) ? saved : '1'
}

function resolveDark(base: string): boolean {
  if (base === 'dark') return true
  if (base === 'light') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function applyTheme(base: string, accent: string): void {
  document.documentElement.classList.toggle('dark', resolveDark(base))
  document.documentElement.setAttribute('data-accent', accent)
}

/** v0.38: 读取后台主题持久化明暗值（默认宣纸） */
function detectArtistTheme(): string {
  return safeGetItem(ARTIST_THEME_KEY) === 'ink' ? 'ink' : 'paper'
}

/** REQ-045 §5: 读取 6 套后台主题预设（未设时按既有明暗值落默认宣纸工坊 / 午夜画室） */
function detectArtistPreset(polarity: string): ArtistThemePresetId {
  const saved = safeGetItem(ARTIST_PRESET_KEY)
  if (isArtistThemePresetId(saved)) return saved
  return polarity === 'ink' ? DEFAULT_DARK_PRESET : DEFAULT_LIGHT_PRESET
}

/** 把后台主题极性与风格预设挂到 html（token 作用域开关；客户端路由下不挂） */
function applyArtistTheme(theme: string, preset: ArtistThemePresetId): void {
  document.documentElement.setAttribute(ARTIST_ATTR, theme)
  document.documentElement.setAttribute(ARTIST_PRESET_ATTR, preset)
}

function removeArtistTheme(): void {
  document.documentElement.removeAttribute(ARTIST_ATTR)
  document.documentElement.removeAttribute(ARTIST_PRESET_ATTR)
}

export const useThemeStore = defineStore('theme', () => {
  const base = ref(detectBase())
  const accent = ref(detectAccent())

  // 初始化立即应用
  applyTheme(base.value, accent.value)

  // 监听系统主题变化（仅 auto 模式生效）
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const onMqChange = (): void => {
    if (base.value === 'auto') applyTheme(base.value, accent.value)
  }
  mq.addEventListener('change', onMqChange)
  // a3: store 销毁（$dispose/HMR/测试重建）时移除监听，避免累积
  onScopeDispose(() => mq.removeEventListener('change', onMqChange))

  // 持久化 + 应用
  watch(base, (b) => {
    safeSetItem(BASE_KEY, b)
    applyTheme(b, accent.value)
  })
  watch(accent, (a) => {
    safeSetItem(ACCENT_KEY, a)
    applyTheme(base.value, a)
  })

  function setBase(b: string): void { base.value = b }
  function setAccent(a: string): void { accent.value = a }

  // ─── v0.38 + REQ-045 §5: 画师后台双层主题（paper/ink 极性 + 6 套预设） ───
  const initialPolarity = detectArtistTheme()
  const artistPreset = ref<ArtistThemePresetId>(detectArtistPreset(initialPolarity))
  const artistTheme = ref<string>(getWorkbenchThemeMeta(artistPreset.value).polarity)
  let lastLightPreset: ArtistThemePresetId = artistTheme.value === 'paper' ? artistPreset.value : DEFAULT_LIGHT_PRESET
  let lastDarkPreset: ArtistThemePresetId = artistTheme.value === 'ink' ? artistPreset.value : DEFAULT_DARK_PRESET

  watch(artistTheme, (t) => {
    safeSetItem(ARTIST_THEME_KEY, t)
    const meta = getWorkbenchThemeMeta(artistPreset.value)
    if (meta.polarity !== t) {
      artistPreset.value = t === 'ink' ? lastDarkPreset : lastLightPreset
    }
    if (document.documentElement.hasAttribute(ARTIST_ATTR)) applyArtistTheme(t, artistPreset.value)
  })

  watch(artistPreset, (preset) => {
    safeSetItem(ARTIST_PRESET_KEY, preset)
    const meta = getWorkbenchThemeMeta(preset)
    if (meta.polarity === 'ink') lastDarkPreset = preset
    else lastLightPreset = preset
    if (artistTheme.value !== meta.polarity) artistTheme.value = meta.polarity
    if (document.documentElement.hasAttribute(ARTIST_ATTR)) applyArtistTheme(artistTheme.value, preset)
  })

  const isArtistInk = computed(() => artistTheme.value === 'ink')

  /** 切换 6 套后台主题预设（同步明暗极性、记忆上一次同极性预设并立即更新 DOM） */
  function setArtistPreset(preset: ArtistThemePresetId): void {
    if (!isArtistThemePresetId(preset)) return
    const meta = getWorkbenchThemeMeta(preset)
    if (meta.polarity === 'ink') lastDarkPreset = preset
    else lastLightPreset = preset
    artistPreset.value = preset
    artistTheme.value = meta.polarity
    safeSetItem(ARTIST_PRESET_KEY, preset)
    safeSetItem(ARTIST_THEME_KEY, meta.polarity)
    if (document.documentElement.hasAttribute(ARTIST_ATTR)) applyArtistTheme(meta.polarity, preset)
  }

  /** 宣纸 ↔ 墨黑 快捷切换（记忆上一次亮/暗预设） */
  function toggleArtistTheme(): void {
    const nextPreset = artistTheme.value === 'ink' ? lastLightPreset : lastDarkPreset
    setArtistPreset(nextPreset)
  }

  /** 进入后台作用域（路由守卫/布局挂载调用）：恢复持久化的主题属性 */
  function enterArtistScope(): void {
    applyArtistTheme(artistTheme.value, artistPreset.value)
  }

  /** 离开后台作用域：摘除双属性，客户端拿不到后台 token */
  function leaveArtistScope(): void {
    removeArtistTheme()
  }

  return {
    base, accent, setBase, setAccent,
    artistTheme, artistPreset, isArtistInk, setArtistPreset, toggleArtistTheme, enterArtistScope, leaveArtistScope
  }
})
