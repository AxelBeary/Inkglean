<template>
  <!-- ═══ 右栏：价格信息（v0.42 拆分：自 ManualOrder.vue 拆分搬移，零行为变化；v127⑥ 改名） ═══ -->
  <section class="mo-col">
    <h3 class="mo-section">{{ $t('manualOrder.rightTitle') }}</h3>

    <!-- R6 (REQ-029): 图片显示开关——右栏所有卡片图片一起藏，localStorage 记忆 -->
    <div class="mo-show-images">
      <span>{{ $t('manualOrder.showImages') }}</span>
      <el-switch v-model="showImages" size="small" :aria-label="$t('manualOrder.showImages')" />
    </div>

    <!-- ─── SPEC-PRICE-2：画风模式唯一（画风→尺寸→增项三区选择，交互对齐 OrderForm） ─── -->
    <!-- 选画风（仅多画风；单画风自动选中，跳过此步） -->
    <div v-if="isStyleMode && isMultiStyle" class="mo-field">
      <div class="mo-field-label">{{ $t('manualOrder.styleTitle') }}</div>
      <div class="tier-cards">
        <button
          v-for="s in styles" :key="s.id"
          class="tier-card" :class="{ 'tier-card--active': selectedStyleId === s.id }"
          type="button"
          role="radio"
          :aria-checked="selectedStyleId === s.id"
          :aria-label="s.name"
          @click="selectStyle(s.id)"
        >
          <span v-if="selectedStyleId === s.id" class="tier-card-check">✓</span>
          <img v-if="showImages && s.cover_image" :src="`/uploads/${s.cover_image}`" class="tier-card-img" alt="" />
          <div v-if="showImages && !s.cover_image" class="tier-card-img tier-card-img--empty">{{ s.name?.charAt(0) }}</div>
          <div class="tier-card-body">
            <div class="tier-card-name">{{ s.name }}</div>
            <div v-if="s.description" class="tier-card-desc">{{ s.description }}</div>
          </div>
        </button>
      </div>
    </div>

    <!-- R2 (REQ-029): 自定义单提示——不选也能手输价录自定义单（画风模式通用，多/单画风都显示） -->
    <p v-if="isStyleMode" class="style-skip-hint">{{ $t('manualOrder.customHint') }}</p>

    <!-- 选尺寸（画风模式步骤 2；单画风即步骤 1） -->
    <div v-if="isStyleMode && selectedStyle" class="mo-field">
      <div class="mo-field-label">{{ $t('manualOrder.sizeTitle') }}</div>
      <div v-if="selectedStyle.sizes.length === 0" class="mo-empty-tiers">{{ $t('manualOrder.noSizes') }}</div>
      <div v-else class="tier-cards">
        <button
          v-for="sz in selectedStyle.sizes" :key="sz.id"
          class="tier-card" :class="{ 'tier-card--active': selectedSizeId === sz.id }"
          type="button"
          role="radio"
          :aria-checked="selectedSizeId === sz.id"
          :aria-label="sz.name"
          @click="selectSize(sz.id)"
        >
          <span v-if="selectedSizeId === sz.id" class="tier-card-check">✓</span>
          <img
            v-if="showImages && sizeImage(sz)"
            :src="`/uploads/${sizeImage(sz)}`"
            class="tier-card-img" alt=""
          />
          <div class="tier-card-body">
            <div class="tier-card-name">{{ sz.name }}</div>
            <div class="tier-card-price">{{ formatYuanValue(sz.base_price) }}</div>
            <div v-if="sz.work_days" class="tier-card-days">{{ $t('manualOrder.sizeDays', { n: sz.work_days }) }}</div>
          </div>
        </button>
      </div>
    </div>

    <!-- 普通增项（多选共存；开关类/个数类） -->
    <div v-if="selectedSizeId && regularAddons.length > 0" class="mo-field">
      <div class="mo-field-label">{{ $t('manualOrder.addons') }}</div>
      <div class="style-addon-list">
        <div v-for="a in regularAddons" :key="a.id" class="style-addon-item">
          <div class="addon-item-info">
            <span class="addon-item-name">{{ a.name }}</span>
            <span class="addon-item-price">{{ formatStyleAddonPrice(a) }}</span>
            <span v-if="a.price_mode === 'percent'" class="addon-item-note">{{ $t('orderForm.pctOfBase') }}</span>
          </div>
          <el-switch
            v-if="a.control_type === 'switch'"
            :model-value="styleAddonSelections[a.id]?.toggled || false"
            size="small"
            @change="(val: boolean | string | number) => setStyleAddon(a.id, { toggled: !!val })"
          />
          <el-input-number
            v-else
            :model-value="styleAddonSelections[a.id]?.quantity || 0"
            :min="0" :max="a.max_quantity || 99" :step="1" size="small" style="width: 110px"
            @change="(val: number | undefined) => setStyleAddon(a.id, { quantity: val ?? 0 })"
          />
        </div>
      </div>
    </div>

    <!-- 用途（最多选一项，可不选） -->
    <div v-if="selectedSizeId && usageAddons.length > 0" class="mo-field">
      <div class="mo-field-label">{{ $t('manualOrder.usage') }}<span class="mo-field-label-hint">{{ $t('orderForm.multOptionalHintInParens') }}</span></div>
      <div class="mult-chips">
        <button
          v-for="a in usageAddons" :key="a.id"
          type="button"
          class="mult-chip mult-chip--usage"
          :class="{ 'mult-chip--on': selectedUsageId === a.id }"
          :aria-pressed="selectedUsageId === a.id"
          @click="toggleUsage(a.id)"
        >
          <span>{{ a.name }}</span>
          <span class="mult-chip-pct">+{{ a.price }}%</span>
        </button>
      </div>
    </div>

    <!-- 加急（最多选一项，可不选） -->
    <div v-if="selectedSizeId && rushAddons.length > 0" class="mo-field">
      <div class="mo-field-label">{{ $t('manualOrder.rush') }}<span class="mo-field-label-hint">{{ $t('orderForm.multOptionalHintInParens') }}</span></div>
      <div class="mult-chips">
        <button
          v-for="a in rushAddons" :key="a.id"
          type="button"
          class="mult-chip mult-chip--rush"
          :class="{ 'mult-chip--on': selectedRushId === a.id }"
          :aria-pressed="selectedRushId === a.id"
          @click="toggleRush(a.id)"
        >
          <span>{{ a.name }}</span>
          <span class="mult-chip-pct">+{{ a.price }}%</span>
        </button>
      </div>
    </div>

    <!-- F4: 初始节点状态（线下已谈好的单子可直接跳过确认） -->
    <div class="mo-field">
      <div class="mo-field-label">{{ $t('manualOrder.initialStatus') }}</div>
      <el-radio-group v-model="initialStatus" size="small">
        <el-radio-button
          v-for="opt in initialStatusOptions" :key="opt.value"
          :value="opt.value" :disabled="opt.disabled"
        >
          {{ $t(`common.orderStatus.${opt.value}`) }}
        </el-radio-button>
      </el-radio-group>
      <p class="initial-status-hint">{{ $t('manualOrder.initialStatusHint') }}</p>
    </div>

    <!-- 价格面板 sticky（≥600px 可见，<600px 由底部价格条替代） -->
    <div class="mo-price-sticky">
      <!-- SPEC-PRICE-2 实时价格明细（小计×用途×加急 + R5 自定义增项并列）
           （卡体已拆至 detail/MoPricePreview.vue：桌面与移动端共用同一块，逻辑仍在宿主 useManualOrderPricing） -->
      <MoPricePreview
        :style-price-preview="stylePricePreview"
        :custom-addons="customAddons"
        :custom-addons-total="customAddonsTotal"
        :format-custom-addon-price="formatCustomAddonPrice"
      />

      <!-- R5 (REQ-029): 自定义增项录入（两条路径通用：选了画风可录，自定义单也可录） -->
      <div class="mo-field">
        <div class="mo-field-label custom-addon-label">
          <span>{{ $t('manualOrder.customAddons') }}</span>
          <el-button size="small" text type="primary" @click="customAddonOpen = !customAddonOpen">
            ＋ {{ $t('manualOrder.addCustomAddon') }}
          </el-button>
        </div>
        <!-- 录入区与已录列表（卡体已拆至 detail/MoCustomAddonFields.vue；增项状态机与校验仍在宿主） -->
        <MoCustomAddonFields
          v-model:name="customAddonName"
          v-model:price="customAddonPrice"
          :open="customAddonOpen"
          :custom-addons="customAddons"
          :format-custom-addon-price="formatCustomAddonPrice"
          @add="addCustomAddon"
          @remove="removeCustomAddon"
          @close="customAddonOpen = false"
        />
      </div>

      <!-- 最终价格（可手动覆盖）；#188-9: 无价单必须显式勾「本单无偿」 -->
      <div class="mo-field">
        <div class="mo-field-label">{{ $t('manualOrder.finalPrice') }}</div>
        <div class="mo-final-row">
          <el-input-number
            v-model="priceInputDisplay"
            :min="0" :max="999999.99" :precision="2" :step="10"
            :disabled="isFreeOrder"
            style="width: 200px"
          />
          <span class="final-price-hint">{{ $t('manualOrder.finalPriceHint') }}</span>
        </div>
        <!-- #188-9: 「本单无偿」显式开关——勾上即不收款（价格输入禁用并清空）；
             不再用“曾经手输过”的脏标记充当放行依据（清空后仍放行 = 误建无价单的根因） -->
        <div class="mo-free-row">
          <el-switch v-model="isFreeOrder" size="small" :aria-label="$t('manualOrder.freeOrder')" />
          <span class="mo-free-label">{{ $t('manualOrder.freeOrder') }}</span>
          <span class="mo-free-hint">{{ $t('manualOrder.freeOrderHint') }}</span>
        </div>
      </div>

      <!-- 提交按钮（桌面/平板） -->
      <el-button type="primary" @click="submit" :loading="submitting" class="mo-submit-btn">
        {{ $t('manualOrder.submit') }}
        <template v-if="displayPrice"> — {{ formatYuanValue(displayPrice) }}</template>
      </el-button>
    </div>
  </section>

  <!-- ═══ 移动端底部钉住价格条（<600px，淘宝结算页模式）（卡体已拆至 detail/MoMobileBar.vue；
       展开态/录入草稿/提交动作仍归本组件，经 v-model 与 emit 透传，DOM 与行为零变化） ═══ -->
  <MoMobileBar
    v-model:mobile-detail-open="mobileDetailOpen"
    v-model:custom-addon-open="customAddonOpen"
    v-model:custom-addon-name="customAddonName"
    v-model:custom-addon-price="customAddonPrice"
    v-model:price-input="priceInput"
    :display-price="displayPrice"
    :submitting="submitting"
    :free-order="isFreeOrder"
    :format-yuan-value="formatYuanValue"
    :style-price-preview="stylePricePreview"
    :custom-addons="customAddons"
    :custom-addons-total="customAddonsTotal"
    :format-custom-addon-price="formatCustomAddonPrice"
    @submit="submit"
    @add-addon="addCustomAddon"
    @remove-addon="removeCustomAddon"
  />
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import type { PropType } from 'vue'
import { artistApi } from '../../../api/index'
import type { ApiError } from '../../../api/index'
import type { PublicArtStyle, OrderPriority, OrderDetail } from '../../../api/types'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { useStageStatus, type StageLike } from '../../../composables/useStageStatus'
// 2026-08-10 拆分批：价格状态机抽 composable（纯搬移零行为变化）
import { useManualOrderPricing } from '../../../composables/useManualOrderPricing'
import { formatCents, formatYuanValue, yuanToCents } from '../../../utils/money'
import { safeGetItem, safeSetItem } from '../../../utils/storage'
import { generateId } from '../../../utils/id'
import { deriveIdempotencyKey } from '../../../utils/hash'
import { shouldRotateIdempotencyKey } from '../../../utils/idempotency'
// F-09 巨型文件拆分批·丁：价格明细 / 自定义增项 / 移动端价格条三块哑子组件（纯搬移零行为变化）
import MoPricePreview from './detail/MoPricePreview.vue'
import MoCustomAddonFields from './detail/MoCustomAddonFields.vue'
import MoMobileBar from './detail/MoMobileBar.vue'

/** 草稿快照（F6 草稿回填消费的右栏状态） */
interface DraftAddonSelLite { toggled?: boolean | null; quantity?: number | null }
interface DraftStateLite {
  styleId?: number | null
  sizeId?: number | null
  addonSelections?: Record<string, DraftAddonSelLite | null> | null
  usageId?: number | null
  rushId?: number | null
  customAddons?: Array<{ name?: string | null; priceYuan?: number | string | null }> | null
  finalPriceYuan?: number | null
  priceTouched?: boolean | null
  /** #188-9: 本单无偿（无价单必须显式标记） */
  freeOrder?: boolean | null
}

const props = defineProps({
  styles: { type: Array as PropType<PublicArtStyle[]>, default: () => [] },
  // 价格元数据（分期比例等，父组件初始化加载）
  pricingData: { type: Object, default: null },
  subdomain: { type: String, default: '' },
  workflowStages: { type: Array as PropType<StageLike[]>, default: () => [] },
  // 参考图路径数组（左栏上传后经父组件同步回传，提交时使用）
  uploadedRefs: { type: Array as PropType<string[]>, default: () => [] },
  refUploadToken: { type: String as PropType<string | null>, default: null },
  // 父 el-form 校验函数（() => Promise<boolean>；函数 prop 取最新引用，避免 ref 对象被模板解包成 null 快照）
  validateForm: { type: Function as unknown as PropType<(() => Promise<boolean>) | null>, default: null }
})
const emit = defineEmits(['submit-success', 'submit-partial', 'dirty'])

// 表单字段（字段级 v-model 双向绑定——vue/no-mutating-props 规范：不直接改 props）
const clientQq = defineModel('clientQq', { type: String, default: '' })
const clientName = defineModel('clientName', { type: String, default: '' })
const description = defineModel('description', { type: String, default: '' })
const note = defineModel('note', { type: String, default: '' })
const priority = defineModel('priority', { type: String, default: 'medium' })
const deadline = defineModel('deadline', { type: String, default: null })
const startDate = defineModel('startDate', { type: String, default: null })
const clientNotify = defineModel('clientNotify', { type: Boolean, default: false })

const { t } = useI18n()

const submitting = ref(false)
/** G-4: 提交意图幂等键（同一次意图失败重试复用；提交成功后置空 = 新意图换新 key） */
let submitIdemKey: string | null = null

// ─── 价格状态机装配（2026-08-10 拆分：useManualOrderPricing，纯搬移零行为变化） ───
const {
  finalPriceYuan, priceTouched, priceInput, stylePricePreview,
  isStyleMode, isMultiStyle,
  selectedStyleId, selectedStyle, selectedSizeId,
  selectStyle, selectSize, sizeImage,
  regularAddons, usageAddons, rushAddons,
  selectedUsageId, selectedRushId, toggleUsage, toggleRush,
  styleAddonSelections, setStyleAddon, initStyleAddonDefaults,
  buildStyleAddons, formatStyleAddonPrice,
  customAddons, customAddonOpen, customAddonName, customAddonPrice,
  customAddonsTotal, formatCustomAddonPrice, addCustomAddon, removeCustomAddon,
  scheduleStyleCalc, stopStyleCalc
} = useManualOrderPricing({
  styles: computed(() => props.styles),
  getSubdomain: () => props.subdomain
})

// ─── REQ-015 新增状态 ───
const mobileDetailOpen = ref(false)

// ─── v0.38 补漏 R6: 图片显示开关（localStorage 记忆，默认开） ───
const SHOW_IMAGES_KEY = 'manualOrder_showImages'
/** 右栏卡片图片显示开关（画风 + 档位一起藏） */
// G-5: 裸读写换 safe 封装（存储禁用时按默认开降级）
const showImages = ref(safeGetItem(SHOW_IMAGES_KEY) !== '0')
watch(showImages, (v) => {
  safeSetItem(SHOW_IMAGES_KEY, v ? '1' : '0')
})

// ─── F4: 初始节点状态 ───
const workflowStagesRef = computed(() => props.workflowStages)
const { initialStatus, options: initialStatusOptions, findTarget: findTargetStage } = useStageStatus(workflowStagesRef)

// ─── #188-9: 「本单无偿」显式开关（null 价 = 无偿；不把 0 元塞进 final_price_cents） ───
/** 本单无偿：勾上即不收款（价格输入禁用并清空，提交走无价自定义单路径） */
const isFreeOrder = ref(false)
/** 「有效手输价」：脏标记 + 当前确有正数价格。清空输入后 finalPriceYuan 为 null → 不再放行（旧守卫只看脏标记的根因） */
const hasValidManualPrice = computed(() => priceTouched.value && (finalPriceYuan.value ?? 0) > 0)
/** 价格输入展示值：无偿单恒显示空（后台算价回写也不外露），普通单直通手输价 */
const priceInputDisplay = computed<number | null>({
  get: () => (isFreeOrder.value ? null : priceInput.value),
  set: (v: number | null) => { priceInput.value = v }
})
watch(isFreeOrder, (free) => {
  if (!free) return
  // 勾选无偿 = 不收款：清空手输价与脏标记（防残留价在提交时被当作改价写回）
  finalPriceYuan.value = null
  priceTouched.value = false
})

/** 提交按钮上显示的价格（P0-2/WEB-01 修复）：
 *  手输价仅在 priceTouched 时覆盖按钮显示；未手输时显示「计算价 + 自定义增项」合计，
 *  使按钮显示与落库口径一致（落库序列：addExtraItem 先写 → updatePrice 最后绝对覆盖）。 */
const displayPrice = computed(() => {
  if (isFreeOrder.value) return ''
  if (priceTouched.value && finalPriceYuan.value != null && finalPriceYuan.value > 0) return formatCents(yuanToCents(finalPriceYuan.value))
  if (stylePricePreview.value) return formatCents((stylePricePreview.value.totalCents ?? 0) + yuanToCents(customAddonsTotal.value))
  if (customAddonsTotal.value !== 0) return formatCents(yuanToCents(customAddonsTotal.value))
  return ''
})

// ─── 单画风自动选中（跳过选画风步骤；多画风变化时不清已选项，草稿恢复优先） ───
watch(() => props.styles, (list) => {
  if (list.length === 1 && selectedStyleId.value == null) {
    selectedStyleId.value = list[0].id
  }
}, { immediate: true })
// ─── 提交：create 阶段（带幂等键）+ 后置写阶段（失败即部分完成，父页经 submit-partial 处理） ───
/** 后置写步骤（create 之后：增项/改价/日期/节点/备注）；部分失败时按步骤重试 */
type PostCreateStep = 'extraItem' | 'price' | 'deadline' | 'startDate' | 'initialStatus' | 'note'
/** 部分完成态：订单已建、后置写失败时保留——重试只补失败步骤，绝不再建单（防重复下单） */
let partialOrder: { order: OrderDetail; failed: PostCreateStep[] } | null = null

/**
 * 后置写：逐项容错执行，返回失败步骤与其可读消息（父页提示用）。
 * only 指定时只重放这些步骤——备注是追加型，已成功的步骤重放会写重复。
 */
async function runPostCreate(order: OrderDetail, idemKey: string, only?: PostCreateStep[]) {
  const failed: PostCreateStep[] = []
  const messages: string[] = []
  const mark = (step: PostCreateStep, msg: string) => { failed.push(step); messages.push(msg) }
  const shouldRun = (step: PostCreateStep) => !only || only.includes(step)

  // P0-2 修复（审计波1）：序列「createManualOrder → 先写完全部自定义增项 addExtraItem → 最后 updatePrice(手输价)」，
  // 让手输价成为最终绝对覆盖值（原序列增项叠加在手输价之上，落库偏高）。
  // R5 (REQ-029): 自定义增项补写——createOrder 无自定义条目字段，创建后逐条调 extra-items 接口。
  // 带派生幂等键（该端点已消费同一 header）：请求成功但响应丢失时重试不会重复加项。
  // 键取增项自身的 uid（不用下标：删掉前面一项会让下标复用，旧键回放导致新项没写入却判成功）。
  // B-1：派生键必须走 deriveIdempotencyKey（sha256 hex 截断），**不能**直接拼 `${idemKey}:extra:${uid}`——
  // 那样拼出的是 82 字符且含冒号，撞服务端 readIdempotencyKey 的 ≤64 + [A-Za-z0-9-] → 端点恒 400。
  if (shouldRun('extraItem') && customAddons.value.length > 0) {
    for (const item of customAddons.value) {
      try {
        await artistApi.addExtraItem(
          order.id,
          { name: item.name, priceCents: Math.round((Number(item.priceYuan) || 0) * 100) },
          { headers: { 'idempotency-key': deriveIdempotencyKey(idemKey, 'extra', item.uid) } }
        )
      } catch (e) {
        mark('extraItem', t('manualOrder.postCreateFailed.extraItem', { name: item.name, message: (e as Error).message }))
      }
    }
  }

  // G2: 仅当画师手动改过价格才调 R2 接口写入（后端录单已按计算价自动入账）。
  // 无脏标记时绝不 updatePrice——修复 005 事故：字段停在旧计算价被误判为画师改价，updatePrice 连带抹掉增项。
  // 绝对赋值，天然可重放。
  // #188-9: 无偿单绝不写价（无价 = 无偿，不能落成 0 元或残留手输价）
  if (!isFreeOrder.value && shouldRun('price') && priceTouched.value && finalPriceYuan.value != null) {
    const manualCents = yuanToCents(finalPriceYuan.value)
    if (manualCents > 0) {
      try {
        // issue #188-10：改价不再回传 quoteSnapshot。建单响应里的快照由服务端按增项拼串生成
        // （order-create.ts buildStyleQuoteSnapshot 无长度上限，20 条长名增项即可 >500 字符），
        // 而 PUT /price 的 body schema 对该字段 maxLength: 500 → 超长在 handler 之前先 400，
        // 手输价永远落不了库。改价只改价：服务端 UPDATE 是 COALESCE(?, quote_snapshot)，
        // 不传即保留原快照（既不截断也不清空）。
        await artistApi.updatePrice(order.id, { finalPriceCents: manualCents })
      } catch (e) { mark('price', t('manualOrder.postCreateFailed.price', { message: (e as Error).message })) }
    }
  }

  // R51: 截稿日（手动录单接口不支持 deadline 字段，创建后单独写入）
  if (shouldRun('deadline') && deadline.value) {
    try {
      await artistApi.updateDeadline(order.id, deadline.value)
    } catch (e) { mark('deadline', t('manualOrder.postCreateFailed.deadline', { message: (e as Error).message })) }
  }

  // F3: 开稿日（同截稿日，创建后单独写入）
  if (shouldRun('startDate') && startDate.value) {
    try {
      await artistApi.updateStartDate(order.id, startDate.value)
    } catch (e) { mark('startDate', t('manualOrder.postCreateFailed.startDate', { message: (e as Error).message })) }
  }

  // F4: 初始节点状态（非默认时推进到目标节点；R30d 有工作流的订单不能直接改 status）
  if (shouldRun('initialStatus') && initialStatus.value !== 'pending') {
    try {
      if (workflowStagesRef.value.length > 0) {
        const target = findTargetStage()
        if (target) await artistApi.advanceStage(order.id, target.id as number)
      } else {
        await artistApi.updateStatus(order.id, initialStatus.value)
      }
    } catch (e) { mark('initialStatus', t('manualOrder.postCreateFailed.initialStatus', { message: (e as Error).message })) }
  }

  // 818-D: 备注（再来一单回填源单备注；创建后经既有 addNote 接口写入新单，单条上限 1000 字）
  if (shouldRun('note') && note.value.trim()) {
    try {
      await artistApi.addNote(order.id, { content: note.value.trim() })
    } catch (e) { mark('note', t('manualOrder.postCreateFailed.note', { message: (e as Error).message })) }
  }

  return { failed, messages }
}

async function submit() {
  // 上锁先于任何 await：校验等待窗口内不再进第二次提交
  if (submitting.value) return
  submitting.value = true
  try {
    // G-4（R-17）: 幂等键契约核对——手动录单端点（POST /api/artist/orders/manual，I6-d）已消费
    // idempotency-key header：scope = manual-order:{artistId}，同 key 重放原样返回首单结果、不重复建单。
    // 同一提交意图跨失败/部分完成重试复用；仅全链成功后置空 = 新意图换新 key。
    if (!submitIdemKey) submitIdemKey = generateId()
    const idemKey = submitIdemKey

    // 部分完成重试：订单已建，只补失败的后置写——绝不重复 create（避免建出第二张订单）
    if (partialOrder) {
      const { order, failed } = partialOrder
      const res = await runPostCreate(order, idemKey, failed)
      if (res.failed.length > 0) {
        partialOrder = { order, failed: res.failed }
        emit('submit-partial', { order, failedSteps: res.messages })
        return
      }
      partialOrder = null
      submitIdemKey = null
      emit('submit-success', { order, postCreateFailed: null })
      return
    }

    const valid = await props.validateForm?.().catch(() => false)
    if (!valid) return

    // B2: 日期冲突前端兜底——开稿日晚于截稿日直接拦截不发请求（后端 INVALID_START_DATE 规则的前端子集）。
    // YYYY-MM-DD 定长字符串字典序 == 时间序，直接比较即可。
    if (startDate.value && deadline.value && startDate.value > deadline.value) {
      ElMessage.error(t('manualOrder.dateConflict'))
      return
    }

    // #188-9: 无价单必须显式勾「本单无偿」。旧守卫只看 priceTouched（“曾经手输过”），
    // 输入过再清空仍判 true → 放行无价单；且无画风时整段不生效。现在口径：
    // 勾无偿即放行；未勾则要求「选了尺寸（服务端自动算价）或有有效手输价」，二者皆无就拦下。
    if (!isFreeOrder.value && selectedSizeId.value == null && !hasValidManualPrice.value) {
      ElMessage.warning(t('manualOrder.selectSizeOrPriceOrFree'))
      return
    }

    // SPEC-PRICE-2：传 styleSizeId + styleAddons（含用途/加急单选），后端唯一引擎自动算价；
    // 未选尺寸 = 自定义单（手输价路径）。
    // #188-9: 无偿单不传档位——服务端有 styleSizeId 就会自动算价写回非空总价，无偿单必须走无价路径。
    const isStyleSubmit = !isFreeOrder.value && selectedSizeId.value != null

    const anonToken = props.uploadedRefs.length ? props.refUploadToken : null
    const order = await artistApi.createManualOrder(
      {
        clientQq: clientQq.value.trim(),
        clientName: clientName.value.trim() || null,
        description: description.value.trim() || null,
        priority: priority.value as OrderPriority,
        clientNotify: clientNotify.value,
        references: props.uploadedRefs,
        // 画风结构化字段（后端验证+算价+创建）
        ...(isStyleSubmit ? {
          styleSizeId: selectedSizeId.value,
          styleAddons: buildStyleAddons()
        } : {})
      },
      { headers: { 'idempotency-key': idemKey, ...(anonToken ? { 'x-anon-token': anonToken } : {}) } }
    )

    // 后置写阶段：任一失败即「部分完成」——保留 key、不报成功，交父页提示并支持重试
    const res = await runPostCreate(order, idemKey)
    if (res.failed.length > 0) {
      partialOrder = { order, failed: res.failed }
      emit('submit-partial', { order, failedSteps: res.messages })
      return
    }

    submitIdemKey = null
    emit('submit-success', { order, postCreateFailed: null })
  } catch (err) {
    // 审计 #21 条目 3（PR #27 补口）: 同 key 换载荷 → 后端 409（口径对齐 useOrderForm/useOrderPayments）。
    // 不换 key 的话用户改完文案再点会一直撞同一个 409，直到刷新页面。
    // TASK2-01: 信封解密失败保留原 key——清 key 会以新 key 再落一单，重复扣款。
    if (shouldRotateIdempotencyKey((err as ApiError).code)) submitIdemKey = null
    ElMessage.error((err as Error).message)
  } finally {
    submitting.value = false
  }
}

// ─── 右栏状态变化 → 通知父组件调度草稿保存（F6） ───
watch([selectedStyleId, selectedSizeId, customAddons, finalPriceYuan], () => emit('dirty'), { deep: true })
watch(styleAddonSelections, () => emit('dirty'), { deep: true })

/**
 * 清空右栏价格选择状态（#188-11）。
 * reset 与草稿回填（setDraftState）共用同一口径：来稿里没有的键必须真的消失，
 * 否则“只写不删”会把上一份草稿的尺寸/增项/用途/手输价残留进下一轮保存与提交载荷。
 * 先 stopStyleCalc：作废在途算价，防旧响应在清空之后把价格写回来。
 */
function clearSelectionState() {
  stopStyleCalc()
  selectedStyleId.value = null
  selectedSizeId.value = null
  for (const key of Object.keys(styleAddonSelections)) delete styleAddonSelections[key]
  selectedUsageId.value = null
  selectedRushId.value = null
  stylePricePreview.value = null
  // v0.38 补漏 R5: 自定义增项重置
  customAddons.value = []
  customAddonOpen.value = false
  customAddonName.value = ''
  customAddonPrice.value = null
  finalPriceYuan.value = null
  priceTouched.value = false // G2: 重置清脏标记，恢复"价格跟随计算"模式
  isFreeOrder.value = false // #188-9: 无偿标记一并清掉
}

// ─── 重置（父组件 resetForm 调用） ───
function reset() {
  // F0213: 重置表单必须清掉幂等键，否则重置后首次提交复用旧 key 撞 409
  submitIdemKey = null
  // 重置即放弃「部分完成」的重试上下文（新表单 = 新意图）
  partialOrder = null
  initialStatus.value = 'pending'
  // 画风/尺寸/增项/自定义增项/手输价重置（与草稿回填共用清空口径）
  clearSelectionState()
  mobileDetailOpen.value = false
  // 单画风没有画风卡可点（卡片只在多画风时渲染）：上面的 watch 只在 props.styles 引用变化时触发，
  // reset 把 selectedStyleId 清空后不会重跑 → 尺寸/增项区整段消失且无处找回。
  // 2026-12-08 深调 M-1：reset（「继续录入」/他标签页清草稿）后重新选中唯一画风。
  if (props.styles.length === 1) selectedStyleId.value = props.styles[0].id
}

// ─── 草稿状态快照 / 回填（F6 草稿暂存由父组件统一管理，本组件暴露右栏状态） ───
function getDraftState() {
  return {
    styleId: selectedStyleId.value,
    sizeId: selectedSizeId.value,
    addonSelections: { ...styleAddonSelections },
    usageId: selectedUsageId.value,
    rushId: selectedRushId.value,
    customAddons: customAddons.value.map(a => ({ name: a.name, priceYuan: a.priceYuan })),
    finalPriceYuan: finalPriceYuan.value,
    priceTouched: priceTouched.value,
    freeOrder: isFreeOrder.value
  }
}

/** 草稿回填（父组件 applyDraft 调用；画风/尺寸/增项若已被画师删除则逐项丢弃） */
function setDraftState(state: DraftStateLite | null | undefined) {
  const ss = state || {}
  // #188-11：回填前先按 reset 口径整体清空——来稿没有的键（尺寸/增项/用途/加急/手输价/自定义增项）
  // 必须真的消失。旧实现是“在现有状态上只写不删”，他标签页清掉选择后本页会留着上一份草稿的
  // 尺寸与增项，并被下一轮草稿保存写回本地存储、随提交载荷落库。
  clearSelectionState()
  // #188-9: 无偿标记随草稿恢复（clearSelectionState 已置 false）
  isFreeOrder.value = !!ss.freeOrder
  // 恢复三步走状态
  if (ss.styleId != null) {
    const style = props.styles.find(s => s.id === ss.styleId)
    if (style) selectedStyleId.value = ss.styleId
  }
  // 单画风没有画风卡可点：草稿不带 styleId 时补自动选中唯一画风（与 reset 同口径），
  // 否则下面解析不到 currentStyle，草稿里的有效 sizeId 会被白白丢掉。
  if (selectedStyleId.value == null && props.styles.length === 1) {
    selectedStyleId.value = props.styles[0].id
  }
  const currentStyle = props.styles.find(s => s.id === selectedStyleId.value)
  if (currentStyle && ss.sizeId != null) {
    const size = (currentStyle.sizes || []).find(sz => sz.id === ss.sizeId)
    if (size) {
      selectedSizeId.value = ss.sizeId
      // 普通增项勾选只恢复当前尺寸可用普通增项中存在的键（其余可能已删/已隐藏）
      const validRegularIds = new Set(regularAddons.value.map(a => a.id))
      const saved = ss.addonSelections || {}
      for (const key of Object.keys(saved)) {
        const id = Number(key)
        if (validRegularIds.has(id)) {
          // 只取 toggled/quantity（旧草稿的 optionLabel 等过时字段丢弃）
          const savedSel = saved[key] || {}
          styleAddonSelections[id] = {
            toggled: !!savedSel.toggled,
            quantity: (savedSel.quantity ?? 0) > 0 ? (savedSel.quantity as number) : 0
          }
        }
      }
      // 补齐其余可用增项默认值（模板 v-model 不接受 undefined）
      initStyleAddonDefaults()
      // 用途/加急单选只恢复仍在可选项中的 ID
      const usageIds = new Set(usageAddons.value.map(a => a.id))
      const rushIds = new Set(rushAddons.value.map(a => a.id))
      selectedUsageId.value = usageIds.has(ss.usageId as number) ? (ss.usageId as number) : null
      selectedRushId.value = rushIds.has(ss.rushId as number) ? (ss.rushId as number) : null
      // 尺寸有效 → 重算价格预览（防抖，与手动选择同路径）
      scheduleStyleCalc()
    }
  }

  // 自定义增项（uid 重发，避免草稿残留 uid 冲突）
  customAddons.value = Array.isArray(ss.customAddons)
    ? ss.customAddons.map(a => ({
        uid: `ca-${generateId()}`,
        name: String(a.name || ''),
        priceYuan: Number(a.priceYuan) || 0
      }))
    : []

  // G2: 手输价格恢复——只有草稿明确“脏且有价”才恢复；草稿说没价就保持清空
  // （clearSelectionState 已置 null/false，不继承上一份草稿的旧价与旧脏标记）
  if (!isFreeOrder.value && ss.priceTouched && ss.finalPriceYuan != null) {
    priceTouched.value = true
    finalPriceYuan.value = ss.finalPriceYuan
  }
}

defineExpose({ reset, getDraftState, setDraftState, submit })

onUnmounted(() => {
  stopStyleCalc() // 计价防抖计时器清理（随 useManualOrderPricing 拆出）
})
</script>

<style scoped>
/* ─── 右栏样式（自 ManualOrder.vue 原样搬入） ─── */
/* 分节标题：H2 思源 15/600，朱砂小方块 mark 呼应卡片头部（REQ §二） */
.mo-section {
  display: flex; align-items: center; gap: 9px;
  font-size: calc(var(--font-scale, 1) * 15px); font-weight: 600;
  color: var(--ink);
  margin: 0 0 16px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}
.mo-section::before {
  content: '';
  width: 4px; height: 13px;
  background: var(--zs);
  border-radius: 2px 1px 2px 1px;
  flex: none;
}

/* ─── R6 (REQ-029): 图片显示开关 ─── */
.mo-show-images {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 12px; margin-bottom: 16px;
  background: var(--paper2);
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  font-size: calc(var(--font-scale, 1) * 13px); font-weight: 600; color: var(--ink);
}

/* ─── R2 (REQ-029): 自定义单提示 ─── */
.style-skip-hint {
  font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3);
  margin: 8px 0 0;
}

/* ─── R5 (REQ-029): 自定义增项 ─── */
/* 录入区与已录列表样式已随 detail/MoCustomAddonFields.vue 拆出，此处仅留标签行 */
.custom-addon-label {
  display: flex; align-items: center; justify-content: space-between;
}

/* ─── 档位卡片 ─── */
.mo-field { margin-bottom: 20px; }
.mo-field-label {
  font-size: calc(var(--font-scale, 1) * 14px); font-weight: 600;
  color: var(--ink);
  margin-bottom: 8px;
}
.tier-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 12px;
}
.tier-card {
  position: relative;
  border: 2px solid var(--line);
  border-radius: var(--r-l);
  overflow: hidden;
  cursor: pointer;
  background: var(--card);
  font: inherit;
  color: inherit;
  text-align: inherit;
  transition: border-color var(--dur-fast), box-shadow var(--dur-fast);
}
.tier-card:hover { border-color: color-mix(in srgb, var(--hq) 50%, transparent); box-shadow: var(--sh-1); }
.tier-card--active {
  border-color: var(--hq);
  box-shadow: 0 0 0 1px var(--hq);
}
.tier-card-check {
  position: absolute; top: 6px; right: 6px; z-index: 1;
  width: 22px; height: 22px;
  display: flex; align-items: center; justify-content: center;
  background: var(--hq); color: #fff;
  border-radius: 50%; font-size: calc(var(--font-scale, 1) * 12px); font-weight: 700;
}
.tier-card-img {
  width: 100%; aspect-ratio: 4 / 3;
  object-fit: cover; display: block;
  background: var(--paper2);
}
/* v0.38 D路: 画风无封面时显示首字占位（与 OrderForm style-pick-img-empty 一致） */
.tier-card-img--empty {
  display: flex; align-items: center; justify-content: center;
  font-size: calc(var(--font-scale, 1) * 32px); font-weight: 700; color: var(--ink4);
  aspect-ratio: 4 / 3;
  font-family: var(--f-d);
}
.tier-card-desc {
  font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); margin-top: 2px;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden;
}
.tier-card-body { padding: 10px 12px; }
.tier-card-name { font-size: calc(var(--font-scale, 1) * 14px); font-weight: 600; color: var(--ink); }
/* 价格文楷落款感（REQ §1.3 数字用文楷），墨色不上色——统计数字铁律 */
.tier-card-price { font-size: calc(var(--font-scale, 1) * 15px); font-weight: 700; color: var(--ink); font-family: var(--f-d); margin-top: 2px; font-variant-numeric: tabular-nums; }
.tier-card-days { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); margin-top: 2px; }
.mo-empty-tiers {
  padding: 24px; text-align: center;
  color: var(--ink3); font-size: calc(var(--font-scale, 1) * 13px);
  border: 1px dashed var(--line2); border-radius: var(--r-m);
}

/* v0.38 D路: 画风增项列表（平铺式，对齐 OrderForm 交互；radio 选项可换行） */
.style-addon-list { width: 100%; }
.style-addon-item {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 0; border-bottom: 1px solid var(--line);
}
.style-addon-item:last-child { border-bottom: none; }
.style-addon-item :deep(.el-radio-group) { flex-wrap: wrap; justify-content: flex-end; }

/* ─── 倍率 ─── */
.multiplier-section { width: 100%; }
.multiplier-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
.multiplier-label { font-size: calc(var(--font-scale, 1) * 13px); color: var(--ink2); flex-shrink: 0; }

/* ─── F4: 初始节点状态 ─── */
.initial-status-hint { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); margin: 6px 0 0; }

/* ─── SPEC-PRICE-2: 用途/加急单选 chip + 增项注释 ─── */
.mo-field-label-hint { font-size: calc(var(--font-scale, 1) * 11px); font-weight: 400; color: var(--ink3); }
.addon-item-note { font-size: calc(var(--font-scale, 1) * 11px); color: var(--ink4); margin-left: 6px; }
.mult-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.mult-chip {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 5px 12px; border-radius: var(--r-pill);
  border: 1px solid var(--line2); background: var(--card); color: var(--ink2);
  font-size: calc(var(--font-scale, 1) * 12.5px); font-family: var(--f-b);
  cursor: pointer; user-select: none; transition: border-color var(--dur-fast), background var(--dur-fast), color var(--dur-fast);
}
.mult-chip:hover { border-color: var(--hq); }
.mult-chip-pct { font-weight: 700; font-variant-numeric: tabular-nums; }
.mult-chip--usage.mult-chip--on { border-color: var(--zhe); color: var(--zhe); background: var(--zhe-t); }
.mult-chip--rush.mult-chip--on { border-color: var(--zs); color: var(--zs); background: var(--zs-t); }

/* ─── 价格面板 sticky ─── */
/* 价格明细样式已随 detail/MoPricePreview.vue 拆出 */
.mo-price-sticky {
  position: sticky; top: 24px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  padding: 20px;
  box-shadow: var(--sh-1);
  z-index: 10;
}
.mo-final-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.final-price-hint { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); }
/* #188-9: 「本单无偿」开关行 */
.mo-free-row { display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.mo-free-label { font-size: calc(var(--font-scale, 1) * 13px); font-weight: 600; color: var(--ink2); }
.mo-free-hint { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); }
.mo-submit-btn { width: 100%; margin-top: 4px; }

/* ─── 响应式：手机（<600px）底部钉住价格条（价格条本体与样式已随 detail/MoMobileBar.vue 拆出） ─── */
@media (max-width: 599px) {
  .mo-price-sticky { display: none; }
}
</style>
