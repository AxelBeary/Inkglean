<script setup lang="ts">
// 数据导出·桌面宿主壳（本地核心环波9 + 波10 + 波16）：REQ-014「数据迁移与备份」——
// 导出纯手动一键（数据包＝库+设置+文件清单）；导入＝替换策略（不合并），
// 有本地数据时先自动备份再替换（冲突强提醒口径），工程文件关联复用 F1 重新指路；
// 波16 补工时明细 CSV（F8 输出件「导出含工时列」）。
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { notifyLocalLedgerUpdated, useLocalLedgerStore } from '../../stores/localLedger'
import { useLocalFilesStore } from '../../stores/localFiles'
import { useLocalProfileStore } from '../../stores/localProfile'
import { useLocalTemplatesStore } from '../../stores/localTemplates'
import { useAutoTimeStore } from '../../stores/autoTime'
import { useImageCacheStore } from '../../stores/imageCache'
import { useAuthStore } from '../../stores/auth'
import { runExport } from '../../tools/exportData'
import { hasLocalData, parseBackup, pickAndReadBackup, preferenceConflicts, runImport } from '../../tools/importData'
import { buildWorklogCsv } from '../../tools/worklogCsv'
import type { WorklogDayRow, WorklogOrderRow } from '../../tools/worklogCsv'
import { useToolToast } from '../../tools/host'
import { confirmDialog } from '../../tools/confirm'
import { exportSaveB64, isDesktop } from '../../bridge'
import { openLocalDb } from '../../bridge/db'

const router = useRouter()
const toast = useToolToast()
const auth = useAuthStore()
const ledger = useLocalLedgerStore()
const filesStore = useLocalFilesStore()
const profile = useLocalProfileStore()
const templates = useLocalTemplatesStore()
const autoTime = useAutoTimeStore()
const imageCache = useImageCacheStore()

const busy = ref(false)
const isCloudMode = computed(() => auth.mode === 'cloud')
const allFiles = computed(() => Object.values(filesStore.files).flat())
const unconfirmedCount = computed(() =>
  !filesStore.loaded || filesStore.unavailable
    ? 0
    : allFiles.value.filter(f => filesStore.availability[f.id] == null).length
)
const missingCount = computed(() =>
  !filesStore.loaded || filesStore.unavailable
    ? 0
    : allFiles.value.filter(f => filesStore.availability[f.id] === false).length
)

onMounted(async () => {
  if (!ledger.loaded) await ledger.loadAll()
  if (!filesStore.loaded) await filesStore.loadAll()
  else if (!filesStore.unavailable && allFiles.value.length > 0) await filesStore.checkAvailability(allFiles.value)
  if (!profile.loaded) await profile.load()
  if (!templates.loaded) await templates.loadAll()
})

function goHome() { void router.push({ name: 'home' }) }

async function doExport() {
  if (busy.value || !isDesktop()) return
  busy.value = true
  try {
    const r = await runExport(allFiles.value, ledger.orders)
    if (r.ok) {
      const zeroHint = r.zeroSizeFiles > 0
        ? `，${r.zeroSizeFiles} 个文件大小记为 0`
        : ''
      toast.show(`已导出（${r.counts.orders} 笔账 · ${r.counts.files} 个文件关联${zeroHint}）`)
    }
    else if (r.path === 'cancelled') { /* 用户收手，不提示 */ }
    else toast.show('导出失败，请重试', 'err')
  } catch {
    toast.show('导出失败，请重试', 'err')
  } finally {
    busy.value = false
  }
}

// ─── 工时明细 CSV（波16 · F8「导出含工时列」）：按日+按单两段，UTF-8 BOM 供 Excel 直开 ───
async function doExportCsv() {
  if (busy.value || !isDesktop()) return
  busy.value = true
  try {
    const db = await openLocalDb()
    const days = await db.select<WorklogDayRow[]>(
      'SELECT date, paint_secs, idle_secs, other_secs FROM local_time_log ORDER BY date ASC'
    )
    const rows = await db.select<{ client: string | null; title: string | null; total_secs: number }[]>(
      `SELECT o.client_name AS client, o.title AS title, ot.total_secs AS total_secs
       FROM local_order_time ot JOIN local_orders o ON o.id = ot.order_id
       ORDER BY ot.total_secs DESC`
    )
    if (days.length === 0 && rows.length === 0) {
      toast.show('还没有工时数据，画画后再来', 'err')
      return
    }
    const orders: WorklogOrderRow[] = rows.map(o => ({
      client: o.client ?? '',
      title: o.title ?? '',
      total_secs: typeof o.total_secs === 'number' ? o.total_secs : 0
    }))
    const csv = buildWorklogCsv(days, orders)
    const now = new Date()
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    // S5B：另存为对话框跑壳侧，渲染层不再持有/传入落点路径
    const { savedPath } = await exportSaveB64(`拾绘工时-${stamp}.csv`, new TextEncoder().encode(csv))
    if (!savedPath) return // 用户取消，不提示
    toast.show('工时明细已导出')
  } catch {
    toast.show('导出失败，请重试', 'err')
  } finally {
    busy.value = false
  }
}

/** 工时累计天数（波2 DSK-08：本地数据判定纳入 time_log）；库不可用/无表静默返 0 */
async function countTimeLogDays(): Promise<number> {
  try {
    const db = await openLocalDb()
    const rows = await db.select<{ n: number }[]>('SELECT COUNT(*) AS n FROM local_time_log')
    const n = rows[0]?.n
    return typeof n === 'number' ? n : 0
  } catch {
    return 0
  }
}

// ─── 导入（波10）：替换策略 + 冲突强提醒 + 替换前自动备份 ───
async function doImport() {
  if (busy.value || !isDesktop()) return
  busy.value = true
  try {
    const picked = await pickAndReadBackup()
    if (!picked) return // 用户取消，不提示
    const preview = await parseBackup(picked.dataB64)
    if (!preview.ok) {
      toast.show(preview.reason, 'err')
      return
    }
    // 冲突强提醒（REQ 口径 + 波2 DSK-08）：有本地数据时先说清替换后果，取消即罢手。
    // 判定不再只看 orders——档案/模板/工时/文件关联任一有数据都算「有」，
    // 防「无账目但有档案/模板/工时」的用户被无备份、无二次确认地整库覆写清空。
    const allFiles = Object.values(filesStore.files).flat()
    const prof = profile.profile
    const parts = {
      orders: ledger.orders.length,
      files: allFiles.length,
      hasProfile: !!(prof.nickname || prof.avatar_b64 || prof.intro || prof.tags),
      templates: Object.keys(templates.bindings).length,
      timeLogDays: await countTimeLogDays()
    }
    const conflicts = preferenceConflicts(preview.prefs, localStorage)
    const hasLocal = hasLocalData(parts) || conflicts.length > 0
    if (hasLocal) {
      const bits = [
        `记账 ${parts.orders} 笔`,
        `文件关联 ${parts.files} 个`,
        `模板 ${parts.templates} 条`,
        `工时 ${parts.timeLogDays} 天`
      ]
      if (parts.hasProfile) bits.push('档案已建')
      bits.push(...conflicts)
      const msg = `⚠️ 你本地已有数据（${bits.join(' · ')}）。导入将替换它们。\n替换前会把当前数据自动备份为备份包，万一后悔可恢复。\n\n确定替换？`
      if (!(await confirmDialog({ message: msg, danger: true }))) return
    }
    const r = await runImport(allFiles, ledger.orders, preview, hasLocal)
    if (!r.ok) {
      // 单行提示容不下完整备份路径，留在消息框中方便核对。
      if (r.backupPath) {
        try {
          const { message } = await import('@tauri-apps/plugin-dialog')
          await message(r.reason, { title: '数据导入', kind: 'error' })
          return
        } catch { /* 原生对话框不可用时仍展示失败原因 */ }
      }
      toast.show(r.reason, 'err')
      return
    }
    if (preview.prefs) {
      if (r.reason) toast.show(r.reason) // 重载通知不可用，提示手动重启
      return
    }
    // 只有数据库的旧备份保留当前设置，原地更新数据
    imageCache.reset()
    await ledger.loadAll()
    await filesStore.loadAll()
    await profile.load()
    await templates.loadAll()
    await autoTime.loadToday()
    await autoTime.loadOrderTimes()
    await autoTime.loadWeek()
    await autoTime.loadMonths()
    await notifyLocalLedgerUpdated()
    toast.show(r.backupPath ? '导入成功（替换前数据已自动备份）' : '导入成功')
  } catch {
    toast.show('导入失败，请重试', 'err')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="tool-page">
    <header class="tool-bar">
      <button type="button" class="back" @click="goHome">← 回首页</button>
      <span class="badge">工具箱</span>
    </header>

    <div class="exp-card">
      <h2 class="exp-title">数据导出</h2>
      <p class="exp-sub">把本地数据打包成一个备份文件（zip），数据仅存本机——导一份，安心一份</p>

      <p v-if="!isDesktop()" class="exp-empty">导出仅在桌面壳内可用</p>

      <template v-else>
        <!-- 包里有什么 -->
        <div class="exp-list">
          <div class="exp-row">
            <span class="k">本地数据库</span>
            <span class="v">
              记账 {{ ledger.orders.length }} 笔 · 档案 {{ profile.profile.nickname ? '已建' : '未建' }} · 模板绑定 {{ Object.keys(templates.bindings).length }} 条
            </span>
          </div>
          <div class="exp-row">
            <span class="k">文件清单</span>
            <span class="v">{{ allFiles.length }} 个工程文件的路径与所属委托（本体不打包）</span>
          </div>
          <div class="exp-row">
            <span class="k">本地设置</span>
            <span class="v">布局偏好 / 关闭行为 / 工具草稿</span>
          </div>
          <div class="exp-row">
            <span class="k">不包含</span>
            <span class="v dim">平台缓存图片（登录重新拉）· 工程文件本体（自行搬运最快）</span>
          </div>
        </div>

        <div v-if="unconfirmedCount > 0 || missingCount > 0" class="exp-warn" role="note" data-testid="exp-file-warn">
          <p class="exp-warn-text">
            <template v-if="unconfirmedCount > 0">
              <template v-if="isCloudMode">
                有 {{ unconfirmedCount }} 个工程文件在重启后尚未重新确认路径，位于拾绘目录外的文件导出清单大小可能记为 0；当前为云端模式，如需记录准确大小，请先切回本地模式并在首页「本地记账」里重新确认路径后再导出。
              </template>
              <template v-else>
                有 {{ unconfirmedCount }} 个工程文件在重启后尚未重新确认路径，位于拾绘目录外的文件导出清单大小可能记为 0；如需记录准确大小，请先回首页在「本地记账」里重新确认路径后再导出。
              </template>
            </template>
            <template v-if="missingCount > 0">
              {{ unconfirmedCount > 0 ? '另有 ' : '有 ' }}{{ missingCount }} 个关联文件已找不到，导出清单中大小也将记为 0。
            </template>
          </p>
          <button v-if="!isCloudMode" type="button" class="exp-warn-link" data-testid="exp-go-home-btn" @click="goHome">
            回首页确认路径
          </button>
        </div>

        <button type="button" class="ok" :disabled="busy" @click="doExport">
          {{ busy ? '打包中…' : '选择位置并导出' }}
        </button>
        <button type="button" class="ok ok--ghost" :disabled="busy" title="按日/按单两段，Excel 可直接打开" @click="doExportCsv">
          导出工时明细（CSV）
        </button>
        <p class="exp-hint">💡 将导出位置选到坚果云 / OneDrive 同步文件夹，可实现自动云备份</p>

        <!-- 导入（波10）：替换口径，与导出成对成环 -->
        <div class="exp-div"></div>
        <h3 class="exp-title2">数据导入</h3>
        <p class="exp-sub">
          从备份包恢复将 <b>替换</b> 当前本地数据（不合并）；已有数据会先自动备份，工程文件找不到的可在记账文件区重新指路。
        </p>
        <button type="button" class="ok ok--ghost" :disabled="busy" @click="doImport">
          {{ busy ? '处理中…' : '选择备份包并导入' }}
        </button>
      </template>
    </div>

    <transition name="toast">
      <div v-if="toast.visible.value" class="toast" :class="`toast--${toast.kind.value}`" role="status">
        {{ toast.text.value }}
      </div>
    </transition>
  </div>
</template>

<style scoped>
.tool-page { min-height: var(--app-h); background: var(--paper); padding: 18px clamp(16px, 6vw, 72px) 48px; } /* 827：--app-h 不写 100vh（字号 zoom 超窗） */
.tool-bar { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
.back {
  font-size: 12.5px; color: var(--ink3); padding: 5px 12px;
  background: var(--paper2); border: 1px solid var(--line); border-radius: var(--r-s-hand);
  transition: color var(--dur-fast), border-color var(--dur-fast);
}
.back:hover { color: var(--ink); border-color: var(--ink4); }
.badge {
  font-size: 11px; color: var(--hq-d); padding: 3px 9px;
  background: var(--hq-t); border: 1px solid var(--hq-t2); border-radius: var(--r-s-hand);
}

.exp-card {
  max-width: 560px; background: var(--card); border: 1px solid rgba(var(--ink-rgb), .06);
  border-radius: var(--r-paper); padding: 20px 24px 22px;
}
.exp-title { font-family: var(--f-d); font-size: 19px; font-weight: 700; letter-spacing: .06em; color: var(--ink); }
.exp-sub { font-size: 12px; color: var(--ink4); margin: 4px 0 14px; }
.exp-empty { font-size: 12.5px; color: var(--ink4); font-family: var(--f-d); }

.exp-list { display: flex; flex-direction: column; gap: 0; margin-bottom: 16px; }
.exp-row {
  display: flex; align-items: baseline; gap: 12px; padding: 8px 0;
}
.exp-row + .exp-row { border-top: 1px solid rgba(var(--ink-rgb), .06); }
.exp-row .k { flex: none; width: 84px; font-size: 12.5px; color: var(--ink3); }
.exp-row .v { font-size: 12.5px; color: var(--ink2); }
.exp-row .v.dim { color: var(--ink4); }

.exp-warn {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  margin: 0 0 16px; padding: 8px 12px;
  background: var(--th-t); border: 1px solid var(--th); border-radius: var(--r-s-hand);
}
.exp-warn-text { margin: 0; flex: 1; min-width: 0; font-size: calc(var(--font-scale, 1) * 12px); line-height: 1.5; color: var(--th); }
.exp-warn-link {
  flex: none; font-size: calc(var(--font-scale, 1) * 12px); font-weight: 500; color: var(--th); padding: 4px 8px;
  background: transparent; border: 1px solid var(--th); border-radius: var(--r-s-hand);
  transition: background var(--dur-fast), color var(--dur-fast);
}
.exp-warn-link:hover { background: var(--th); color: var(--card); }

.ok {
  font-size: 13px; color: var(--hq-d); font-weight: 500; padding: 8px 22px;
  background: var(--hq-t); border: 1px solid var(--hq-t2); border-radius: var(--r-s-hand);
  transition: background var(--dur-fast), border-color var(--dur-fast), color var(--dur-fast);
}
.ok:hover:not(:disabled) { color: var(--hq); background: var(--hq-t2); border-color: var(--hq); }
.ok:disabled { opacity: .55; cursor: wait; }
.ok--ghost { background: var(--paper2); color: var(--ink2); border-color: var(--line2); }
.ok--ghost:hover:not(:disabled) { color: var(--ink); background: rgba(var(--ink-rgb), .05); border-color: var(--ink4); }
.exp-hint { margin-top: 10px; font-size: 11.5px; color: var(--ink4); }
.exp-div { height: 1px; background: rgba(var(--ink-rgb), .08); margin: 18px 0 14px; }
.exp-title2 { font-family: var(--f-d); font-size: 15px; font-weight: 700; letter-spacing: .06em; color: var(--ink); }
.exp-sub b { color: var(--zs-d); }

/* 纸签 toast（与其余工具页同款） */
.toast {
  position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); z-index: 60;
  font-size: 12.5px; color: var(--ink2); padding: 8px 18px; white-space: nowrap;
  background: var(--card); border: 1px solid var(--line2); border-radius: var(--r-s-hand);
  box-shadow: 0 2px 4px rgba(var(--ink-rgb), .08), 0 14px 28px -18px rgba(var(--ink-rgb), .5);
}
.toast--err { color: var(--zs-d); border-color: var(--zs-t); }
.toast-enter-active, .toast-leave-active { transition: opacity var(--dur-mid) var(--ease-out), transform var(--dur-mid) var(--ease-out); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(-50%) translateY(6px); }
</style>
