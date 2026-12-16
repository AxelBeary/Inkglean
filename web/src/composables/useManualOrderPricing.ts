/** 手动录单在画风报价之外管理手输价、自定义增项与画风卡取消选择。 */
import { ref, computed } from 'vue'
import type { Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { useStylePricing } from './useStylePricing'
import type { AddonSelRecord } from './orderFormHelpers'
import { formatYuan, yuanToCents } from '../utils/money'
import { generateId } from '../utils/id'
import type { PublicArtStyle, PublicStyleSize } from '../api/types'

/** 已录自定义增项（R5） */
interface CustomAddon {
  uid: string
  name: string
  priceYuan: number
}

export function useManualOrderPricing({ styles, getSubdomain }: {
  styles: Ref<PublicArtStyle[]>
  getSubdomain: () => string
}) {
  const { t } = useI18n()

  // ─── 价格计算器状态 ───
  const finalPriceYuan = ref<number | null>(null)
  // G2: 价格脏标记——画师是否手动改过价格（005 订单事故根因修复：
  // 无脏标记时加增项后字段停在旧计算价，提交时被误判为画师有意改价而抹掉增项）
  // 实现：el-input-number 绑定 priceInput（computed setter），用户输入/步进经 setter 置脏；
  // 收到报价时直接写 finalPriceYuan，只有手动输入会置脏。
  const priceTouched = ref(false)
  const priceInput = computed({
    get: () => finalPriceYuan.value,
    set: (v: number | null) => {
      priceTouched.value = true
      finalPriceYuan.value = v
    }
  })

  const {
    isStyleMode, isMultiStyle, selectedStyleId, selectedStyle, selectedSizeId, selectedSize, changeSize,
    regularAddons, usageAddons, rushAddons, selectedUsageId, selectedRushId, toggleUsage, toggleRush,
    styleAddonSelections, initStyleAddonDefaults, buildStyleAddons, formatStyleAddonPrice,
    stylePricePreview, quotePending, scheduleStyleCalc, stopStyleCalc
  } = useStylePricing(styles, {
    getSubdomain,
    onQuote(quote) {
      if (!priceTouched.value) finalPriceYuan.value = quote ? (quote.totalCents ?? 0) / 100 : null
    }
  })

  // ─── v0.38 补漏 R5: 自定义增项（两条路径通用，允许负数/0，上限 20） ───
  /** 已录自定义增项 [{ uid, name, priceYuan }] */
  const customAddons = ref<CustomAddon[]>([])
  /** 录入区展开状态 */
  const customAddonOpen = ref(false)
  const customAddonName = ref('')
  const customAddonPrice = ref<number | null | undefined>(null)
  /** 自定义增项合计（元）；A05-02：按整数分求和再除 100，消除 0.1+0.2-0.3 浮点尾差 */
  const customAddonsTotal = computed(() => {
    const totalCents = customAddons.value.reduce((sum, a) => sum + yuanToCents(a.priceYuan), 0)
    return totalCents === 0 ? 0 : totalCents / 100
  })

  /** 自定义增项金额文案（负数显示 -¥xx.xx） */
  function formatCustomAddonPrice(item: CustomAddon) {
    const v = Number(item.priceYuan) || 0
    return `${v < 0 ? '-' : ''}${formatYuan(Math.round(Math.abs(v) * 100))}`
  }

  /** 添加自定义增项（名称必填 ≤50 字；金额必填；上限 20 条） */
  function addCustomAddon() {
    const name = customAddonName.value.trim()
    if (!name) {
      ElMessage.warning(t('manualOrder.customAddonNameRequired'))
      return
    }
    if (customAddons.value.length >= 20) {
      ElMessage.warning(t('manualOrder.customAddonMax'))
      return
    }
    const price = Number(customAddonPrice.value)
    if (customAddonPrice.value === null || customAddonPrice.value === undefined || Number.isNaN(price)) {
      ElMessage.warning(t('manualOrder.customAddonPriceRequired'))
      return
    }
    customAddons.value.push({ uid: `ca-${generateId()}`, name, priceYuan: price })
    customAddonName.value = ''
    customAddonPrice.value = null
    customAddonOpen.value = false
  }

  /** 删除已录自定义增项 */
  function removeCustomAddon(idx: number) {
    customAddons.value.splice(idx, 1)
  }

  /** 画风卡片封面：F1/F3 约定 image_artwork_id 有值 → 用 artwork_image_path（实时引用），否则用 image */
  function sizeImage(sz: PublicStyleSize) {
    return sz.artwork_image_path || sz.image || null
  }

  /** 选择画风（多画风步骤 1）：切换时重置尺寸/增项/价格，脏标记恢复跟随计算 */
  function selectStyle(id: number) {
    // B2 (REQ-029 §三 B2): 点已选中的画风卡 = 取消选中（对齐档位卡 toggle 交互），清空尺寸/增项/算价
    selectedStyleId.value = selectedStyleId.value === id ? null : id
    resetSelections()
  }

  function resetSelections() {
    changeSize(null)
    priceTouched.value = false
    finalPriceYuan.value = null
  }

  function selectSize(id: number) {
    if (selectedSizeId.value === id) return
    changeSize(id)
    priceTouched.value = false
    finalPriceYuan.value = null
  }

  /** 增项选择统一写入（初始化缺失的 { toggled, quantity } 结构） */
  function setStyleAddon(id: number, patch: Partial<AddonSelRecord>) {
    if (!styleAddonSelections[id]) {
      styleAddonSelections[id] = { toggled: false, quantity: 0 }
    }
    Object.assign(styleAddonSelections[id], patch)
  }

  return {
    // 价格状态
    finalPriceYuan, priceTouched, priceInput, stylePricePreview, quotePending,
    // 画风/尺寸选择
    isStyleMode, isMultiStyle,
    selectedStyleId, selectedStyle, selectedSizeId, selectedSize,
    selectStyle, selectSize, resetSelections, sizeImage,
    // 增项
    regularAddons, usageAddons, rushAddons,
    selectedUsageId, selectedRushId, toggleUsage, toggleRush,
    styleAddonSelections, setStyleAddon, initStyleAddonDefaults,
    buildStyleAddons, formatStyleAddonPrice,
    // 自定义增项（R5）
    customAddons, customAddonOpen, customAddonName, customAddonPrice,
    customAddonsTotal, formatCustomAddonPrice, addCustomAddon, removeCustomAddon,
    // 计价调度
    scheduleStyleCalc, stopStyleCalc
  }
}
