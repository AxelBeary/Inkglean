// API 边界 DTO · 订单核心实体 + 客户端订单 + 订单写请求体（F-09 自 web/src/api/types.ts 按域纯搬移拆分，原段落文字一字未改）
// 形状以后端 routes/service 代码为唯一事实源；本文件经 api/types.ts（barrel）再导出，下游 import 路径不变

import type { PagedResult } from './common'
import type { ConsentLocale } from './legal'
import type { StyleAddonSelection } from './pricing'
import type { WorkflowStageDTO } from './workflow'

// ─── 订单核心实体（types/entities.ts + order.service.ts） ───

export type OrderStatus = 'pending' | 'confirmed' | 'wip' | 'revision' | 'done' | 'delivered' | 'cancelled'
export type OrderPriority = 'high' | 'medium' | 'low'

/** 订单基础行（orders 表全列） */
export interface Order {
  id: number
  order_no: string
  artist_id: number
  style_size_id: number | null
  client_qq: string
  client_name: string | null
  description: string | null
  priority: OrderPriority
  status: OrderStatus
  source: 'self' | 'manual'
  client_notify: number
  queue_position: number | null
  completed_at: string | null
  price_snapshot: number | null
  total_price_cents: number | null
  queue_zone: 'formal' | 'buffer'
  current_stage_id: number | null
  deadline: string | null
  order_timezone?: string | null
  buyer_expected_date?: string | null
  confirmed_delivery_date?: string | null
  paid_total_cents: number
  version: number
  created_at: string
  updated_at: string
}

/** REQ-045 v90：订单日期变更历史行（order_date_events 事实流水） */
export interface OrderDateEventDTO {
  id: number
  orderId: number
  field: 'deadline' | 'start_date' | 'buyer_expected_date' | 'confirmed_delivery_date' | 'order_timezone'
  actorRole: 'artist' | 'client' | 'system'
  oldValue: string | null
  newValue: string | null
  note: string | null
  orderTimezone: string | null
  createdAt: string
}

/** REQ-045 I23/I24：脱敏订单摘要白名单结构（inkglean-order-summary-v1） */
export interface DesensitizedOrderSummaryV1 {
  format: string
  siteName: string
  recordSource: string
  generatedAt: string
  disclaimer: string
  order: {
    orderNo: string
    status: string
    tierName: string | null
    artistName: string
    createdAt: string
    updatedAt: string
    currentStageName: string | null
    pricing: {
      isFreeOrder: boolean
      finalPriceCents: number | null
      paidTotalCents: number | null
      extraItems: Array<{ name: string; priceCents: number | null }>
    }
    dateFact: {
      rawDeadline: string | null
      rawStartDate: string | null
      orderTimezone: string | null
      timezoneConfirmed: boolean
      calendarDayNote: string
    }
    statements: Array<{ actor: string; content: string; recordedAt: string }>
  }
}

/** 订单详情（Order + 关联数组 + 画师字段；SPEC-PRICE-2 过渡字段名 tier_*） */
export interface OrderDetail extends Order {
  final_price_cents?: number | null
  start_date?: string | null
  quote_snapshot?: string | null
  focus_image_path?: string | null
  artist_name?: string
  artist_subdomain?: string
  tier_name?: string | null
  tier_price?: number | null
  tier_work_days?: number | null
  references?: Array<{ file_path: string; original_name?: string | null; source?: string }>
  deliverables?: Array<{ id: number; file_path: string; original_name?: string | null; file_size?: number | null }>
  notes?: Array<{ id?: number; image_path: string | null }>
  extraItems?: Array<{ name: string; price_cents: number }>
}

/** 流程进度信息（getStageInfo，仅订单有 current_stage_id 时附带） */
export interface StageInfo {
  currentStageId: number
  currentStageName: string
  stageProgress: { current: number; total: number }
}

/** 话术 + 客户沟通数据（getSpeechInfo） */
export interface SpeechInfo {
  clientQq: string | null
  totalPriceCents: number | null
  paidCents: number
  unpaidCents: number | null
  speechText: string | null
}

/** 付款节点三态（getOrderInstallments） */
export interface OrderInstallment {
  id: number
  name: string
  amountCents: number
  paidCents: number
  remainingCents: number
  status: string
  locked: boolean
  lockedReason: string | null
}

/** 收款流水行（画师端 getPayments / addPayment） */
export interface PaymentRow {
  id: number
  order_id: number
  installment_id: number | null
  amount_cents: number
  note: string | null
  created_at: string
  created_by: string
  /** 审计 #21 条目 4: 负数撤销行指向被撤的正数收款 id */
  revoke_of_payment_id?: number | null
  /** 审计 #21 条目 4: 已挂在本行上的撤销合计（正数行才有意义） */
  revoked_cents?: number
}

/** 客户可见收款明细（track 页用） */
export interface ClientPayment {
  id: number
  amountCents: number
  note: string | null
  createdAt: string
}

/**
 * 画师端增强订单（enrichOrderForArtist）：
 * OrderDetail + 签名 URL + stageInfo（可选）+ speechInfo + 额度池字段
 */
export type EnrichedOrderDetail = OrderDetail &
  Partial<StageInfo> &
  SpeechInfo & {
    paidTotalCents: number
    remainingCents: number | null
    installments: OrderInstallment[]
    startDate: string | null
    orderTimezone?: string | null
    buyerExpectedDate?: string | null
    confirmedDeliveryDate?: string | null
    dateHistory?: OrderDateEventDTO[]
  }

/** 交付端点响应（deliver / deliver-no-file） */
export type DeliverResult = EnrichedOrderDetail & { statusChanged: boolean }

/** 订单列表/队列行（o.* + 画风尺寸关联；focusImageUrl 仅有焦点图时附带） */
export type ArtistOrderItem = Order & {
  tier_name: string | null
  tier_price: number | null
  /** 817-D 7-7：焦点参考图路径（orders 表列，nullable；前端 OrderList/QueueBoard 直接读该字段） */
  focus_image_path?: string | null
  focusImageUrl?: string
}

/** 队列行（额外 camelCase 映射 currentStageId/startDate） */
export type QueueOrderItem = ArtistOrderItem & {
  currentStageId: number | null
  startDate: string | null
}

/** GET /artist/orders 分页响应 */
export type ArtistOrdersResult = PagedResult<ArtistOrderItem>

/** 管理员端订单行（B7: 补充 camelCase 付款字段 + 分期） */
export type AdminOrderItem = ArtistOrderItem & {
  paidTotalCents: number
  finalPriceCents: number
  installments: OrderInstallment[]
}

export type AdminOrdersResult = PagedResult<AdminOrderItem>

/** GET /artist/orders/:id/logs 响应（detail_json 已解析为 detail） */
export interface ActivityLogItem {
  id: number
  order_id: number
  action_type: string
  actor: string
  detail_json: string | null
  created_at: string
  detail: Record<string, unknown> | null
}

export interface OrderLogsResult {
  logs: ActivityLogItem[]
  total: number
  page: number
  pageSize: number
}

/** GET /artist/orders/:id/payments 响应 */
export interface PaymentsResult {
  payments: PaymentRow[]
}

/** POST /artist/orders/:id/payments 响应 */
export interface AddPaymentResult {
  payment: PaymentRow
  paidTotalCents: number
  finalPriceCents: number | null
  installments: OrderInstallment[]
}

/** POST /artist/refresh-signatures 响应（R33）；客户侧 POST /orders/track/:orderNo/refresh-signatures 同形 */
export interface RefreshSignaturesResult {
  urls: Record<string, string>
  /** 客户侧续签专有：本次未获授权的路径（画师刚关开关/删图/单图转为不可见）。
   *  后端不再为此整批 400——失效路径静默略过，避免一条死路径把同页其它图一起拖死。 */
  skipped?: string[]
}

/** GET /artist/stats 响应（order-stats.service.ts） */
export interface ArtistStats {
  pendingCount: number
  activeCount: number
  monthRevenue: number
  monthRevenueCents: number
  totalCompleted: number
  todayNewOrderCents: number
  todayNewOrderCount: number
  todayRevenueCents: number
  todayRevenueCount: number
  todayTodoCount: number
}

/** GET /artist/orders/upcoming-deadlines 行（R51） */
export interface DeadlineRow {
  id: number
  order_no: string
  client_name: string | null
  deadline: string
  order_timezone: string
  status: string
}

// ─── 客户端订单（orderApi） ───

/** POST /orders 响应 */
export interface OrderCreateResult {
  orderNo: string
  totalPriceCents: number | null
  message: string
  // F1 围剿：客户访问令牌明文（仅下单成功响应下发一次）+ 完整追踪 URL 片段
  customerToken: string
  trackUrl: string
}

/** 画师重新生成客户令牌响应（POST /artist/orders/:id/regenerate-token） */
export interface CustomerTokenResult {
  customerToken: string
  trackUrl: string
}

// ─── 过程稿 + 免费修改次数（迁移 v81，契约 _CONTRACT.md §一~三） ───
// 语义铁律：free_revision_limit = 0 → **不限**（迁移安全选择，存量订单全 0、行为零变化）；
// 已用次数一律由后端从修改记录派生，前端不得自数（另立计数器必然与唯一真相漂）。

/** 客户侧过程稿行（仅 preview_visible_to_client=1 且该图 visible=1 时下发） */
export interface ClientOrderPreview {
  id: number
  url: string
  caption: string | null
  createdAt: string
}

/** 免费修改配额（GET /orders/track/:orderNo → revisionQuota） */
export interface OrderRevisionQuota {
  /** 0 = 不限（此时客户侧不显示配额徽标） */
  limit: number
  used: number
  /** limit=0 → null（不限）；否则 max(0, limit - used) */
  remaining: number | null
}

/** 画师侧过程稿行（多一个单图可见性开关） */
export interface ArtistOrderPreview extends ClientOrderPreview {
  /** 单图级：true=客户可见 false=仅画师可见（DB 列为 INTEGER，后端映射为 boolean） */
  visible: boolean
}

/** 过程稿 + 免费修改额度设置（画师侧订单级开关） */
export interface OrderPreviewSettings {
  previewVisibleToClient: boolean
  freeRevisionLimit: number
}

/** GET /artist/orders/:id/previews 响应 */
export interface OrderPreviewsResult extends OrderPreviewSettings {
  revisionUsed: number
  previews: ArtistOrderPreview[]
}

/** POST /artist/orders/:id/previews 请求体 */
export interface CreateOrderPreviewRequest {
  filePath: string
  caption?: string | null
}

/** PATCH /artist/orders/:id/previews/:pid 请求体 */
export interface UpdateOrderPreviewRequest {
  visible?: boolean
  caption?: string | null
}

/** GET /orders/track/:orderNo 响应 */
export interface OrderTrackResult {
  orderNo: string
  status: OrderStatus
  tierName: string | null
  artistName: string | undefined
  description: string | null
  references: Array<{ url: string; originalName: string | null | undefined }>
  position: number | null
  total: number | null
  workflowStages: WorkflowStageDTO[]
  currentStageId: number | null
  currentStageName: string | null
  deliverables: Array<{ id: number; fileName: string | null | undefined; url: string; downloadLocked?: boolean }>
  extraItems: Array<{ name: string; priceCents: number }>
  finalPriceCents: number | null
  paidTotalCents: number
  installments: OrderInstallment[]
  /** F0314：下期应付（分）——服务端 deriveInstallmentProgress 权威口径（首个 remainingCents>0 节点，
   *  partial 时为其剩余；全付清为 0）。M-3：无节点（buffer 订单正常长期态）下发 null，
   *  前端回退订单级待收；字段缺失（旧后端）亦回退 legacy 自算。 */
  nextDueCents?: number | null
  payments: ClientPayment[]
  deadline: string | null
  orderTimezone?: string | null
  buyerExpectedDate?: string | null
  confirmedDeliveryDate?: string | null
  dateHistory?: OrderDateEventDTO[]
  queueZone: string
  /** 缓冲队列状态键（buffer 订单为 'queued'，否则 null） */
  queueStatus: string | null
  /** 排队位次（画师隐藏位次时为 null） */
  queuePosition: number | null
  /** 过程稿（订单未开放过程稿或该图仅画师可见时为空数组） */
  previews: ClientOrderPreview[]
  revisionQuota: OrderRevisionQuota
  createdAt: string
  updatedAt: string
}

/** 主页不可见时，只允许从有效查单链接进入取件。 */
export type OrderTrackResponse = OrderTrackResult | { orderNo: string; deliveryOnly: true }

/** GET /orders/delivery/:orderNo 响应 */
export interface OrderDeliveryResult {
  orderNo: string
  deliveryOnly?: true
  status: OrderStatus
  artistName: string | undefined
  deliverables: Array<{
    id: number
    fileName: string | null | undefined
    fileSize: number | null | undefined
    url: string
    /** 815 拍板 #4：一次性下载锁定状态（已下载过，需画师再许可） */
    downloadLocked?: boolean
    /** 管理员已签发的一次性取件链接仍在等待领取。 */
    downloadPending: boolean
  }>
}

export interface OrderDeliveryDownloadStartResult {
  url: string
  confirmationToken: string
}

// ─── 请求体类型（对照后端 JSON Schema） ───

/** 订单写路径乐观锁附加字段（D-1/R-5） */
export interface VersionedOptions {
  version?: number
}

/** REQ-045 W7A：修改预计交付日/开工日附带时区、双方确认交付日与买家可见说明 */
export interface UpdateDateOptions extends VersionedOptions {
  orderTimezone?: string | null
  confirmedDeliveryDate?: string | null
  dateNote?: string | null
}

/** PUT /artist/orders/:id/status 附加字段（R-2 确认带款取消 + 乐观锁） */
export interface UpdateStatusOptions extends VersionedOptions {
  confirmPaidCancel?: boolean
}

/** POST /artist/orders/manual 请求体 */
export interface CreateManualOrderRequest {
  clientQq: string
  clientName?: string | null
  description?: string | null
  priority?: OrderPriority
  clientNotify?: boolean
  references?: string[]
  discountCode?: string | null
  styleSizeId?: number | null
  styleAddons?: StyleAddonSelection[]
  /**
   * #188-9 收尾：本单无偿（默认 false）。true 时后端保留 styleSizeId，
   * 但总价/最终价/报价快照全为 NULL 且不生成明细、分期、收款条目；
   * 同时夹带价格字段会被后端 400 拒绝。
   */
  freeOrder?: boolean
  /** REQ-045 三轨日期：显式订单时区（IANA）与买家期望日期（YYYY-MM-DD） */
  orderTimezone?: string | null
  buyerExpectedDate?: string | null
}

/**
 * POST /orders 请求体（客户自助下单）
 *
 * 2026-11-29 合规整改（v85）四个同意字段：服务端**要求全传**（additionalProperties: false，少传即 400/409）。
 * - agreementVersionDisplayed：只做条款漂移检测，不落库；≠ 服务端常量 → 409 LEGAL_UPDATED
 * - termsAgreed：服务条款 + 已满 18 周岁，必须是字面 true；false/缺失 → 400 TERMS_NOT_AGREED
 *   （缺它服务端仍会写 agreement_version/agreed_at，等于伪造同意记录）
 * - crossBorderAgreed：必须是字面 true（服务端故意不吃 coerceTypes）；false/缺失 → 400 CROSS_BORDER_NOT_AGREED
 * - consentLocale：'zh-CN' | 'en'（白名单），落库 consent_locale
 */
export interface CreateOrderRequest {
  subdomain: string
  clientQq: string
  agreeRules: boolean
  agreementVersionDisplayed: string
  termsAgreed: boolean
  crossBorderAgreed: boolean
  consentLocale: ConsentLocale
  clientName?: string | null
  description?: string | null
  priority?: OrderPriority
  clientNotify?: boolean
  references?: string[]
  discountCode?: string | null
  styleSizeId?: number | null
  styleAddons?: StyleAddonSelection[]
  /** REQ-045 三轨日期：显式订单时区（IANA）与买家期望日期（YYYY-MM-DD） */
  orderTimezone?: string | null
  buyerExpectedDate?: string | null
}

/** POST /artist/orders/:id/notes 请求体 */
export interface AddNoteRequest {
  content: string
  imagePath?: string | null
}

/** POST /artist/orders/:id/extra-items 请求体（SPEC-003） */
export interface ExtraItemRequest {
  name: string
  description?: string | null
  priceCents?: number
}

/** POST /artist/orders/:id/references 请求体 */
export interface AddReferenceRequest {
  filePath: string
  fileName?: string | null
  fileSize?: number | null
}

/** PUT /artist/orders/:id/focus-image 请求体（R4） */
export interface SetFocusImageRequest {
  imagePath?: string | null
  mode: 'off' | 'small' | 'large'
}

/** PUT /artist/orders/:id/price 请求体 */
export interface UpdatePriceRequest extends VersionedOptions {
  finalPriceCents: number
  quoteSnapshot?: string | null
}

/** POST /artist/orders/:id/payments 请求体 */
export interface AddPaymentRequest {
  amountCents: number
  note?: string | null
  // 0dd34d96 / SRV-02：installmentId「指定节点收款」误导入口已移除——
  // v52 后节点已收从 paid_total 顺序推导，传它不影响节点状态；后端 schema 亦已拒绝该字段。
  /** 审计 #21 条目 4: 负数撤销时指向被撤的那笔收款 id（服务端按单笔上限校验） */
  revokeOfPaymentId?: number | null
}

/** POST /artist/orders/:id/deliver 请求体（version 可选） */
export interface DeliverRequest extends VersionedOptions {
  filePath: string
  fileName?: string | null
  fileSize?: number | null
}
