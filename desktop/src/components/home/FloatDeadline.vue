<script setup lang="ts">
// 悬浮截稿倒计时卡（撕悬浮三件之一）：云端模式重新 fetch；本地模式走本地记账截稿（巡检收尾波）。
// 三色分级照原型口径（剩 3 天/明天截稿/逾期）；本地口径同首页倒计时条。
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { fetchDeadlineSoon } from '../../api/artist'
import type { DeadlineSoonItem } from '../../api/types'
import { deadlineLevel } from './deadline'
import { LOCAL_LEDGER_UPDATED_EVENT, useLocalLedgerStore } from '../../stores/localLedger'
import { listenDesktopEvent } from '../../bridge'
import { buildLocalDeadlineRows } from './localGlance'

const props = defineProps<{ mode: 'cloud' | 'local' }>()

const ledger = useLocalLedgerStore()
const items = ref<DeadlineSoonItem[]>([])
const failed = ref(false)

const rows = computed(() => items.value.map(it => ({ it, lv: deadlineLevel(it.daysLeft) })))

let loadSeq = 0

async function load(forceReload = false): Promise<void> {
  const seq = ++loadSeq
  failed.value = false
  items.value = []
  if (props.mode === 'cloud') {
    try {
      const result = await fetchDeadlineSoon(14, 6)
      if (unmounted || seq !== loadSeq) return
      items.value = result.items
    } catch {
      if (unmounted || seq !== loadSeq) return
      failed.value = true // 静默降级：轻量提示一行，不弹错误框
    }
    return
  }
  // 本地模式：读本地记账的未完成单截稿（双模式纪律：不调云端接口）
  try {
    // 截稿投影走固定原生命令，不打开 SQL 插件连接
    if (forceReload || !ledger.loaded) await ledger.loadAll(true)
    if (unmounted || seq !== loadSeq) return
    // store 的 catch 吞异常只置 unavailable（不外抛），组件须自己说真话——含同窗重挂载的已加载态
    if (ledger.unavailable) {
      failed.value = true
      return
    }
    items.value = buildLocalDeadlineRows(ledger.orders, 14, 6).map(r => ({
      id: r.id,
      clientName: r.clientName,
      orderNo: r.orderNo,
      deadline: '',
      daysLeft: r.daysLeft
    }))
  } catch {
    if (unmounted || seq !== loadSeq) return
    failed.value = true
  }
}

// A09-05：桌面壳下监听跨窗账本变更，仅本地模式防抖强制只读重刷（不走 !ledger.loaded 短路）
const SYNC_DEBOUNCE_MS = 120
let syncTimer: ReturnType<typeof setTimeout> | null = null
let unlistenLedger: (() => void) | null = null
let unmounted = false

function scheduleLocalReload(): void {
  if (unmounted || props.mode !== 'local') return
  if (syncTimer !== null) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    if (unmounted || props.mode !== 'local') return
    void load(true)
  }, SYNC_DEBOUNCE_MS)
}

async function armLedgerSync(): Promise<void> {
  try {
    const unlisten = await listenDesktopEvent(LOCAL_LEDGER_UPDATED_EVENT, () => {
      scheduleLocalReload()
    })
    if (unmounted) {
      unlisten()
      return
    }
    unlistenLedger = unlisten
  } catch {
    // 非桌面或事件通道不可用时静默降级
  }
}

function onOnline(): void {
  // 断网恢复后在云端模式自动重拉，不再永久卡在「暂时取不到截稿」；本地模式严守不联网纪律
  if (unmounted || props.mode !== 'cloud') return
  void load(true)
}

onMounted(() => {
  window.addEventListener('online', onOnline)
  void load()
  void armLedgerSync()
})

onUnmounted(() => {
  unmounted = true
  window.removeEventListener('online', onOnline)
  if (syncTimer !== null) {
    clearTimeout(syncTimer)
    syncTimer = null
  }
  if (unlistenLedger) {
    unlistenLedger()
    unlistenLedger = null
  }
})

// F0008: mode prop 变化（同实例从本地切云端或反之）必须重新取数，否则展示上一模式的旧数据
watch(() => props.mode, () => {
  if (props.mode !== 'local' && syncTimer !== null) {
    clearTimeout(syncTimer)
    syncTimer = null
  }
  void load(true)
})
</script>

<template>
  <div class="fdl-body">
    <p v-if="failed" class="fdl-empty">暂时取不到截稿</p>
    <p v-else-if="items.length === 0" class="fdl-empty">近期无截稿，从容落笔</p>
    <ul v-else class="fdl-list">
      <li v-for="r in rows" :key="r.it.id" class="fdl-row">
        <span class="fdl-what">{{ r.it.clientName ?? r.it.orderNo }}</span>
        <span class="fdl-due" :class="r.lv.cls">{{ r.lv.text }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.fdl-body { padding: 6px 2px 2px; min-width: 0; }
.fdl-empty { margin: 6px 0; font-size: 12.5px; color: var(--ink4); font-family: var(--f-d); }
.fdl-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.fdl-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  height: 34px; padding: 0 4px;
  border-bottom: 1px solid rgba(var(--ink-rgb), .08);
  min-width: 0;
}
.fdl-row:last-child { border-bottom: none; }
.fdl-what { font-size: 12.5px; color: var(--ink2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fdl-due { flex: none; font-size: 12px; font-weight: 600; }
.fdl-due.zs-d { color: var(--zs-d); }
.fdl-due.zs { color: var(--zs); }
.fdl-due.hq { color: var(--hq-d); }
.fdl-due.buf { color: var(--ink4); font-weight: 500; }
</style>
