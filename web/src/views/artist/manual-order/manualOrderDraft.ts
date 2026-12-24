// ═══ v0.45: 自 ManualOrder.vue 原样拆出的草稿纯数据辅助（零行为变化；无 Vue 生命周期副作用） ═══
// 形状接口 + 内容判定 + 快照序列化，全部为纯函数/纯类型，调用点见 ManualOrder.vue。

/** 表单字段形状（草稿内容判定/序列化使用；与 ManualOrder.vue 的 reactive form 字段一致） */
export interface ManualOrderFormFields {
  clientQq: string
  clientName: string
  description: string
  note: string
  priority: string
  deadline: string | null
  startDate: string | null
  buyerExpectedDate?: string | null
  orderTimezone?: string | null
  clientNotify: boolean
}

/** 右栏草稿状态形状（ManualOrderRight 为 JS 组件，getDraftState 返回未声明，局部补齐消费字段） */
export interface RightDraftState {
  styleId?: number | null
  sizeId?: number | null
  addonSelections?: Record<string, { toggled?: boolean; quantity: number } | null>
  usageId?: number | null
  rushId?: number | null
  customAddons?: unknown[]
  finalPriceYuan?: number | null
  priceTouched?: boolean
  /** #188-9: 本单无偿标记（无价单必须显式标记，需随草稿保留） */
  freeOrder?: boolean
}

/** 草稿落盘形状（localStorage 序列化；旧草稿多余字段静默忽略） */
export interface ManualDraftShape {
  form?: {
    clientQq?: string
    clientName?: string
    description?: string
    note?: string
    priority?: string
    deadline?: string | null
    startDate?: string | null
    buyerExpectedDate?: string | null
    orderTimezone?: string | null
    clientNotify?: boolean
  }
  styleState?: {
    styleId?: number | null
    sizeId?: number | null
    addonSelections?: Record<string, { toggled?: boolean; quantity?: number }> | null
    usageId?: number | null
    rushId?: number | null
  }
  customAddons?: Array<Record<string, unknown>>
  finalPriceYuan?: number | null
  priceTouched?: boolean
  freeOrder?: boolean
}

/** 表单是否有内容（任一字段非空）——有内容才落盘，避免空表单刷新生造草稿键 */
export function hasDraftContent(form: ManualOrderFormFields, r: RightDraftState, isMultiStyle: boolean): boolean {
  return (isMultiStyle && r.styleId != null)
    || r.sizeId != null
    || !!form.description.trim()
    || !!form.note.trim()
    || !!form.clientQq.trim()
    || !!form.clientName.trim()
    || !!form.deadline
    || !!form.startDate
    || !!form.buyerExpectedDate
    || !!form.orderTimezone
    || form.priority !== 'medium'
    || form.clientNotify
    || Object.values(r.addonSelections || {}).some(s => s && (s.toggled || s.quantity > 0))
    || r.usageId != null
    || r.rushId != null
    || (r.customAddons || []).length > 0
    || r.finalPriceYuan != null
    || !!r.freeOrder
}

/** 草稿快照序列化（纯数据；只存可序列化字段，不暂存图片文件对象） */
export function buildDraftSnapshot(form: ManualOrderFormFields, r: RightDraftState): string {
  return JSON.stringify({
    form: {
      clientQq: form.clientQq,
      clientName: form.clientName,
      description: form.description,
      note: form.note,
      priority: form.priority,
      deadline: form.deadline,
      startDate: form.startDate,
      ...(form.buyerExpectedDate ? { buyerExpectedDate: form.buyerExpectedDate } : {}),
      ...(form.orderTimezone ? { orderTimezone: form.orderTimezone } : {}),
      clientNotify: form.clientNotify
    },
    // SPEC-PRICE-2: 三步走状态（styleId/sizeId/普通增项勾选/用途/加急）
    styleState: { styleId: r.styleId, sizeId: r.sizeId, addonSelections: r.addonSelections, usageId: r.usageId, rushId: r.rushId },
    // 自定义增项（只存可序列化字段，uid 恢复时重发）
    customAddons: r.customAddons || [],
    // G2: 手输价格恢复（恢复时保留脏标记，避免被重算价格覆盖）
    finalPriceYuan: r.finalPriceYuan,
    priceTouched: r.priceTouched,
    // #188-9: 无偿标记随草稿保存（否则刷新后无价单失去显式标记、提交会被拦）
    freeOrder: r.freeOrder
  })
}
