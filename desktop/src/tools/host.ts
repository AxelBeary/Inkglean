// 工具箱宿主公共件（波2）：shared 哑组件的桌面宿主能力收口——
// 剪贴板 / 导出落盘（系统保存对话框）/ 草稿读写 / 内联轻提示。
// 纪律：哑组件不碰这些能力，全部经本层；纯浏览器环境一律留降级出口不留死按钮。
import { ref } from 'vue'
import { computed } from 'vue'
import { downloadBlob } from '@inkglean/shared'
import { exportSaveB64 } from '../bridge/files'
import { isDesktop } from '../bridge'
import { makeT } from './i18n-zh'
import type { TFn } from './i18n-zh'
import { useLocalProfileStore } from '../stores/localProfile'

// ─── 工具 t（F6 复用）：本地档案有昵称时覆盖价目卡/小票署名与印章 ───
export function useToolT() {
  const profileStore = useLocalProfileStore()
  if (!profileStore.loaded && isDesktop()) {
    void profileStore.load()
  }
  return computed<TFn>(() => {
    const nick = profileStore.profile.nickname.trim()
    if (!nick) return makeT()
    // 印章为圆形小印，限两字防溢出；署名不限
    return makeT({
      'priceCard.signText': nick,
      'priceCard.sealText': nick.slice(0, 2),
      'receipt.sealText': nick.slice(0, 2)
    })
  })
}

// ─── 剪贴板 ───
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

// ─── 导出 PNG：桌面＝壳侧原生「另存为」（S5B：落点不经渲染层）；纯浏览器＝anchor 下载（逃生门降级） ───
/** 返回 'saved' | 'cancelled' | 'failed' */
export async function savePng(blob: Blob, filename: string): Promise<'saved' | 'cancelled' | 'failed'> {
  if (isDesktop()) {
    try {
      const { savedPath } = await exportSaveB64(filename, new Uint8Array(await blob.arrayBuffer()))
      return savedPath ? 'saved' : 'cancelled'
    } catch {
      return 'failed'
    }
  }
  try {
    // F0038 原修复语义（延迟 revoke 防非 Chromium 内核取不到 blob）由 downloadBlob 承接；
    // SHR-02：downloadBlob 返回回执，失败（链路异常被降级路径拦截）不得再无条件报 'saved'
    const res = await downloadBlob(blob, filename)
    return res.ok ? 'saved' : 'failed'
  } catch {
    return 'failed'
  }
}

// ─── 草稿持久化：与 web 宿主同键口径（同机同浏览器内核各自存储，互不串） ───
export function readDraft<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const d = JSON.parse(raw)
    return d && typeof d === 'object' ? (d as T) : null
  } catch {
    return null // 损坏 JSON 丢弃，按组件默认草稿继续
  }
}

export function writeDraft(key: string, draft: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(draft))
  } catch {
    /* 草稿非关键路径 */
  }
}

// ─── 内联轻提示（桌面端无 ElMessage，宿主自持一枚纸签 toast） ───
export interface ToolToast {
  visible: ReturnType<typeof ref<boolean>>
  text: ReturnType<typeof ref<string>>
  kind: ReturnType<typeof ref<'ok' | 'err'>>
  show: (text: string, kind?: 'ok' | 'err') => void
}

export function useToolToast(): ToolToast {
  const visible = ref(false)
  const text = ref('')
  const kind = ref<'ok' | 'err'>('ok')
  let timer: ReturnType<typeof setTimeout> | null = null
  function show(msg: string, k: 'ok' | 'err' = 'ok') {
    text.value = msg
    kind.value = k
    visible.value = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { visible.value = false }, 2400)
  }
  return { visible, text, kind, show }
}
