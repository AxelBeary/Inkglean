<script setup lang="ts">
// orders 板块「订单速览」（方向 A 长卷·卷尾 tail 区）：订单状态 chips + 截稿倒计时。
// 数据由 Home 统一取（fetchOrders / fetchDeadlineSoon）、失败静默降级为一行提示。
// 等高纪律（fixed-rows）：chips 定行截断，不撑高卷尾；截稿倒计时可撕悬浮（deadline）。
// 本地模式（波6）：读本地记账——状态分布 chips + 最急截稿倒计时，不调云端（双模式纪律 §4.3）。
// 焦点图缩略（波7 · F5）：云端 chips 带缓存缩略图，首拉存本地，之后免流量。
import { computed } from 'vue'
import type { ArtistOrderItem, DeadlineSoonItem, OrderStatus } from '../api/types'
import type { LocalOrder } from '../stores/localLedger'
import { deadlineLevel } from '../components/home/deadline'
import { cloudCalendarDay } from '../schedule/band'
import { localDaysLeft } from '../components/home/localGlance'
import TornPlaceholder from '../components/home/TornPlaceholder.vue'
import CachedImg from '../components/home/CachedImg.vue'
import { API_BASE } from '../config'

const props = defineProps<{
  mode: 'cloud' | 'local'
  /** null=未取到；[]=取到但为空（服务端分页对象 {items}，Home 已取 items 下发） */
  orders: ArtistOrderItem[] | null
  deadlines: DeadlineSoonItem[] | null
  failed: boolean
  /** 截稿倒计时已撕成悬浮小窗 */
  tornDeadline: boolean
  /** 本地模式：本地记账全量（波6，云端模式不传） */
  localOrders?: LocalOrder[] | null
}>()

/** 速览行：状态→点色/措辞映射（与网页端订单状态口径同源） */
const STATUS_TEXT: Record<OrderStatus, string> = {
  pending: '待确认',
  confirmed: '已确认',
  wip: '进行中',
  revision: '修改中',
  delivered: '已交付',
  done: '已完稿',
  cancelled: '已取消'
}
const STATUS_DOT: Record<OrderStatus, 'hq' | 'th' | 'sl' | 'buf'> = {
  pending: 'th',
  confirmed: 'th',
  wip: 'hq',
  revision: 'th',
  delivered: 'sl',
  done: 'sl',
  cancelled: 'buf'
}

/** 等高纪律：卷尾一行，最多展示 5 枚订单签，多出收进「+N」 */
const MAX_CHIPS = 5
const chips = computed(() => (props.orders ?? []).slice(0, MAX_CHIPS))
const moreCount = computed(() => Math.max(0, (props.orders?.length ?? 0) - MAX_CHIPS))

function ordTitle(o: ArtistOrderItem): string {
  const name = o.client_name ?? o.order_no
  const style = o.tier_name ? ` · ${o.tier_name}` : ''
  return `${name}${style} · ${STATUS_TEXT[o.status] ?? o.status}`
}

/** 服务端返回的签名路径携带查询参数，原始文件路径不能直接访问。 */
function focusUrl(o: ArtistOrderItem): string {
  if (!API_BASE || !o.focusImageUrl) return ''
  return `${API_BASE.replace(/\/+$/, '')}${o.focusImageUrl}`
}

/** 截稿倒计时最多 3 枚（按截稿日升序由数据源保证） */
const deadlineChips = computed(() => (props.deadlines ?? []).slice(0, 3))

// ─── 本地模式（波6）：本地记账状态分布 + 最急截稿 ───
const LOCAL_STATUS: { key: LocalOrder['status']; label: string; dot: 'hq' | 'th' | 'sl' }[] = [
  { key: 'in_progress', label: '进行中', dot: 'hq' },
  { key: 'draft', label: '草稿', dot: 'th' },
  { key: 'delivered', label: '已交付', dot: 'th' },
  { key: 'paid', label: '已收款', dot: 'sl' }
]

const localChips = computed(() => {
  const list = props.localOrders ?? []
  return LOCAL_STATUS
    .map(s => ({ ...s, n: list.filter(o => o.status === s.key).length }))
    .filter(s => s.n > 0)
})

const localDeads = computed(() =>
  (props.localOrders ?? [])
    .filter(o => o.status === 'draft' || o.status === 'in_progress')
    .map(o => ({ o, dl: localDaysLeft(o.deadline) }))
    .filter((x): x is { o: LocalOrder; dl: number } => x.dl !== null)
    .sort((a, b) => a.dl - b.dl)
    .slice(0, 3)
)
</script>

<template>
  <span class="lbl">订单速览</span>

  <template v-if="mode === 'local'">
    <!-- 本地记账状态分布（波6） -->
    <div v-if="localChips.length > 0" class="orders">
      <span
        v-for="c in localChips"
        :key="c.key"
        class="ord"
        :class="c.dot"
        :title="`本地记账 · ${c.label} ${c.n} 笔`"
      >
        <i aria-hidden="true"></i>{{ c.label }}<span class="st">{{ c.n }}</span>
      </span>
    </div>
    <span v-else class="tail-empty">本地还没记账——首页卷心记一笔</span>
    <div v-if="localDeads.length > 0" class="deads">
      <span
        v-for="d in localDeads"
        :key="d.o.id"
        class="dead"
        :class="deadlineLevel(d.dl).cls"
        :title="`${d.o.client_name} · 截稿 ${d.o.deadline}`"
      >{{ d.o.client_name }} {{ deadlineLevel(d.dl).text }}</span>
    </div>
  </template>
  <template v-else-if="failed">
    <span class="tail-empty">暂时取不到订单</span>
  </template>
  <template v-else>
    <div v-if="chips.length > 0" class="orders">
      <span
        v-for="o in chips"
        :key="o.id"
        class="ord"
        :class="STATUS_DOT[o.status] ?? 'th'"
        :title="ordTitle(o)"
      >
        <CachedImg v-if="focusUrl(o)" :url="focusUrl(o)" :alt="o.client_name ?? o.order_no" />
        <i v-else aria-hidden="true"></i>{{ o.client_name ?? o.order_no }}
        <span class="st">{{ STATUS_TEXT[o.status] ?? o.status }}</span>
      </span>
      <span v-if="moreCount > 0" class="ord ord--more" title="其余订单">+{{ moreCount }}</span>
    </div>
    <span v-else class="tail-empty">暂无在案订单</span>

    <!-- 截稿倒计时：可撕悬浮件；已撕出留淡墨占位 -->
    <TornPlaceholder v-if="tornDeadline" kind="deadline" label="截稿倒计时" class="torn-tail" />
    <div v-else-if="deadlineChips.length > 0" class="deads">
      <span
        v-for="d in deadlineChips"
        :key="d.id"
        class="dead"
        :class="deadlineLevel(d.daysLeft).cls"
        :title="`${d.clientName ?? d.orderNo} · 截稿 ${cloudCalendarDay(d.deadline, d.orderTimezone) ?? d.deadline}`"
      >{{ d.clientName ?? d.orderNo }} {{ deadlineLevel(d.daysLeft).text }}</span>
    </div>
  </template>
</template>

<style scoped>
.lbl { font-size: 12px; color: var(--ink4); letter-spacing: .1em; flex: none; white-space: nowrap; }
.tail-empty { font-size: 12.5px; color: var(--ink4); font-family: var(--f-d); }

/* 订单签（照原型 .orders/.ord 移植） */
.orders { display: flex; gap: var(--gap); flex-wrap: wrap; min-width: 0; }
.ord {
  display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--ink2);
  padding: 4px 8px; border-radius: var(--r-s-hand); transition: background var(--dur-fast);
  max-width: 200px; height: 32px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.ord:hover { background: rgba(var(--ink-rgb), .05); color: var(--ink); }
.ord i { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.ord .st { font-size: 12px; color: var(--ink4); flex: none; }
.ord.hq i { background: var(--hq); }
.ord.th i { background: var(--th); }
.ord.sl i { background: var(--sl); }
.ord.buf i { background: var(--buf); }
.ord--more { color: var(--ink4); font-size: 12px; }

/* 截稿倒计时签：三色分级（deadline.ts 口径） */
.deads { display: flex; gap: var(--gap); flex-wrap: wrap; min-width: 0; }
.dead {
  font-size: 12px; padding: 4px 8px; border-radius: var(--r-s-hand);
  background: var(--paper2); white-space: nowrap; max-width: 220px; overflow: hidden; text-overflow: ellipsis;
}
.dead.zs-d { color: var(--zs-d); font-weight: 600; }
.dead.zs { color: var(--zs-d); }
.dead.hq { color: var(--hq-d); }
.dead.buf { color: var(--ink4); }
.torn-tail { flex: none; }
</style>
