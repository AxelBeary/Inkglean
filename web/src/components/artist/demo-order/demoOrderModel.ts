/**
 * REQ-045 I13 · 画师工作台自助演练单状态机（2026-12-17）
 *
 * 隔离红线（对应验收条款）：纯内存状态机——
 *   - 零网络请求：不 import 任何 api 模块，不触 fetch/XHR
 *   - 零真实存储写入：不碰 localStorage/sessionStorage/全局 store
 *   - 演示单号带 DEMO- 前缀，一眼可辨；不占名额、不发通知、不计入真实订单/收入/统计
 *
 * 走通 5 阶段：select（选款填需求）→ submitted（买家提交，出隔离回执）
 *   → accepted（画师接单）→ progress（推进制作节点）→ track（买家视角查单）。
 * exitAndReset() 清空全部内存演示状态回到初始态。
 */
import { computed, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'

/** 演示单号前缀：回执、查单视图任何位置一眼可辨 */
export const DEMO_ORDER_NO_PREFIX = 'DEMO-'

/**
 * 隔离边界硬标记：测试与上层据此判定「这单是演练」。
 * notCountedInto 是机器可读口径，用户可见文案走 i18n selfDemoOrder.boundary。
 */
export const DEMO_ORDER_ISOLATION = {
  isDemo: true,
  orderNoPrefix: DEMO_ORDER_NO_PREFIX,
  /** 不占排队名额 */
  noQueueQuota: true,
  /** 不发任何通知 */
  noNotification: true,
  /** 不计入真实订单 / 收入 / 统计 */
  notCountedInto: ['realOrders', 'income', 'stats'] as const
} as const

export type DemoOrderPhase = 'select' | 'submitted' | 'accepted' | 'progress' | 'track'

export type DemoSizeId = 'avatar' | 'half' | 'full'
export type DemoStageId = 'draft' | 'line' | 'color' | 'final'

/** 演示档位：内置项走 i18n 键（labelKey），画师真实档位直接提供展示名（label） */
export interface DemoSizeOption {
  id: string
  labelKey?: string
  label?: string
  price: number
}

/** 演示制作节点：内置项走 i18n 键（labelKey），画师真实流程节点直接提供展示名（label） */
export interface DemoStageOption {
  id: string
  labelKey?: string
  label?: string
}

export const DEMO_SIZE_OPTIONS: readonly (DemoSizeOption & { id: DemoSizeId; labelKey: string })[] = [
  { id: 'avatar', labelKey: 'selfDemoOrder.sizeAvatar', price: 50 },
  { id: 'half', labelKey: 'selfDemoOrder.sizeHalf', price: 128 },
  { id: 'full', labelKey: 'selfDemoOrder.sizeFull', price: 228 }
]

/** 演示制作节点（草稿 → 线稿 → 上色 → 完稿） */
export const DEMO_STAGE_IDS: readonly DemoStageId[] = ['draft', 'line', 'color', 'final']

/** 节点展示名的 i18n 键（模板零硬编码中文，节点名也走词条） */
export function demoStageLabelKey(id: DemoStageId): string {
  return `selfDemoOrder.stage.${id}`
}

export const DEMO_STAGE_OPTIONS: readonly (DemoStageOption & { id: DemoStageId; labelKey: string })[] =
  DEMO_STAGE_IDS.map(id => ({ id, labelKey: demoStageLabelKey(id) }))

/** 隔离回执：提交后生成，字段对齐真实下单回执的信息形态（但只存在内存） */
export interface DemoOrderReceipt {
  orderNo: string
  sizeId: string
  brief: string
  submittedAt: Date
  acceptedAt: Date | null
}

export interface DemoOrderModelOptions {
  sizes?: () => readonly DemoSizeOption[]
  stages?: () => readonly DemoStageOption[]
}

export interface DemoOrderModel {
  phase: Ref<DemoOrderPhase>
  selectedSizeId: Ref<string | null>
  brief: Ref<string>
  receipt: Ref<DemoOrderReceipt | null>
  /** 当前推进到的节点下标；-1 = 尚未开始制作 */
  currentStageIndex: Ref<number>
  selectedSize: ComputedRef<DemoSizeOption | null>
  canSubmit: ComputedRef<boolean>
  isProgressComplete: ComputedRef<boolean>
  selectSize(id: string): void
  /** 无档位/不在选款阶段时拒绝提交并返回 false */
  submit(): boolean
  accept(): void
  startProgress(): void
  /** 已到最终节点时拒绝推进并返回 false */
  advance(): boolean
  goTrack(): void
  /** 退出演练：彻底清空所有内存演示状态，回到初始态 */
  exitAndReset(): void
}

/** 演示单号 = DEMO- + 年月日 + 4 位随机大写；同会话重复演练每次都是新号 */
function generateDemoOrderNo(): string {
  const now = new Date()
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0')
  return `${DEMO_ORDER_NO_PREFIX}${ymd}-${rand}`
}

/** 工厂函数：每次调用得到一份全新隔离的内存状态（组件挂载即建、卸载即弃，无跨实例泄漏） */
export function createDemoOrderModel(options: DemoOrderModelOptions = {}): DemoOrderModel {
  const getSizes = () => {
    const custom = options.sizes?.()
    return custom && custom.length > 0 ? custom : DEMO_SIZE_OPTIONS
  }
  const getStages = () => {
    const custom = options.stages?.()
    return custom && custom.length > 0 ? custom : DEMO_STAGE_OPTIONS
  }

  const phase = ref<DemoOrderPhase>('select')
  const selectedSizeId = ref<string | null>(null)
  const brief = ref('')
  const receipt = ref<DemoOrderReceipt | null>(null)
  const currentStageIndex = ref(-1)

  const selectedSize = computed(() => getSizes().find(s => s.id === selectedSizeId.value) ?? null)
  const canSubmit = computed(() => phase.value === 'select' && selectedSizeId.value != null)
  const isProgressComplete = computed(
    () => phase.value === 'progress' && currentStageIndex.value >= getStages().length - 1
  )

  function selectSize(id: string): void {
    if (phase.value !== 'select') return
    selectedSizeId.value = id
  }

  function submit(): boolean {
    const sizeId = selectedSizeId.value
    if (phase.value !== 'select' || sizeId == null) return false
    receipt.value = {
      orderNo: generateDemoOrderNo(),
      sizeId,
      brief: brief.value.trim(),
      submittedAt: new Date(),
      acceptedAt: null
    }
    phase.value = 'submitted'
    return true
  }

  function accept(): void {
    if (phase.value !== 'submitted' || receipt.value == null) return
    receipt.value = { ...receipt.value, acceptedAt: new Date() }
    phase.value = 'accepted'
  }

  function startProgress(): void {
    if (phase.value !== 'accepted') return
    phase.value = 'progress'
  }

  function advance(): boolean {
    if (phase.value !== 'progress' || currentStageIndex.value >= getStages().length - 1) return false
    currentStageIndex.value += 1
    return true
  }

  function goTrack(): void {
    if (phase.value !== 'progress') return
    phase.value = 'track'
  }

  function exitAndReset(): void {
    phase.value = 'select'
    selectedSizeId.value = null
    brief.value = ''
    receipt.value = null
    currentStageIndex.value = -1
  }

  return {
    phase,
    selectedSizeId,
    brief,
    receipt,
    currentStageIndex,
    selectedSize,
    canSubmit,
    isProgressComplete,
    selectSize,
    submit,
    accept,
    startProgress,
    advance,
    goTrack,
    exitAndReset
  }
}
