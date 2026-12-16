import { computed, hasInjectionContext, inject, reactive, ref, watch, type InjectionKey, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { artistPublicApi } from '../api/index'
import type { PublicArtStyle, PublicStyleAddon, StyleAddonSelection, StylePriceResult } from '../api/types'
import { formatAddonPrice } from '../utils/money'
import type { AddonSelRecord } from './orderFormHelpers'

// 录单页提供本人试算接口，客户下单页继续使用公开接口与折扣码。
export const manualQuoteKey: InjectionKey<(selection: {
  styleSizeId: number
  addons: StyleAddonSelection[]
}) => Promise<StylePriceResult>> = Symbol('manualQuote')

interface PricingOptions {
  getSubdomain: () => string
  getDiscountCode?: () => string | null
  onQuote?: (quote: StylePriceResult | null) => void
}

/** 客户下单和画师录单共用同一组选择、请求载荷与报价有效期。 */
export function useStylePricing(styles: Ref<PublicArtStyle[]>, options: PricingOptions) {
  const { t } = useI18n()
  const manualQuote = hasInjectionContext() ? inject(manualQuoteKey, null) : null
  const isStyleMode = computed(() => styles.value.length > 0)
  const isMultiStyle = computed(() => styles.value.length > 1)
  const selectedStyleId = ref<number | null>(null)
  const selectedSizeId = ref<number | null>(null)
  const selectedStyle = computed(() => styles.value.find(s => s.id === selectedStyleId.value) ?? null)
  const selectedSize = computed(() => selectedStyle.value?.sizes?.find(s => s.id === selectedSizeId.value) ?? null)
  const availableStyleAddons = computed(() => selectedSize.value?.addons ?? [])
  const regularAddons = computed(() => availableStyleAddons.value.filter(a => a.category === 'add'))
  const usageAddons = computed(() => availableStyleAddons.value.filter(a => a.category === 'usage'))
  const rushAddons = computed(() => availableStyleAddons.value.filter(a => a.category === 'rush'))
  const selectedUsageId = ref<number | null>(null)
  const selectedRushId = ref<number | null>(null)
  const styleAddonSelections = reactive<Record<string, AddonSelRecord>>({})
  const stylePricePreview = ref<StylePriceResult | null>(null)
  const styleCalcError = ref('')
  const quotePending = ref(false)
  let timer: number | undefined
  let revision = 0

  function toggleUsage(id: number) {
    selectedUsageId.value = selectedUsageId.value === id ? null : id
  }
  function toggleRush(id: number) {
    selectedRushId.value = selectedRushId.value === id ? null : id
  }
  function initStyleAddonDefaults() {
    for (const addon of regularAddons.value) {
      styleAddonSelections[addon.id] ??= { toggled: false, quantity: 0 }
    }
  }
  function buildStyleAddons(): StyleAddonSelection[] {
    const addons: StyleAddonSelection[] = []
    for (const a of regularAddons.value) {
      const sel = styleAddonSelections[a.id]
      if (!sel) continue
      if (a.control_type === 'switch' && sel.toggled) addons.push({ styleAddonId: a.id })
      else if (a.control_type === 'quantity' && sel.quantity > 0) addons.push({ styleAddonId: a.id, quantity: sel.quantity })
    }
    if (selectedUsageId.value != null) addons.push({ styleAddonId: selectedUsageId.value })
    if (selectedRushId.value != null) addons.push({ styleAddonId: selectedRushId.value })
    return addons
  }
  function formatStyleAddonPrice(a: PublicStyleAddon) {
    return formatAddonPrice(a.price, a.price_mode, { controlType: a.control_type, unitLabel: a.unit_label || t('styleManage.unitFallback') })
  }

  function stopStyleCalc() {
    ++revision
    window.clearTimeout(timer)
    timer = undefined
    quotePending.value = false
  }

  function scheduleStyleCalc() {
    // 调度时即作废在途请求，覆盖 300ms 等待窗口内返回的旧报价。
    stopStyleCalc()
    const sizeId = selectedSizeId.value
    if (!sizeId) {
      stylePricePreview.value = null
      styleCalcError.value = ''
      options.onQuote?.(null)
      return
    }
    quotePending.value = true
    const current = revision
    timer = window.setTimeout(async () => {
      timer = undefined
      styleCalcError.value = ''
      try {
        const selection = { styleSizeId: sizeId, addons: buildStyleAddons() }
        const quote = manualQuote
          ? await manualQuote(selection)
          : await artistPublicApi.calculateStylePrice({
              subdomain: options.getSubdomain(),
              ...selection,
              ...(options.getDiscountCode && { discountCode: options.getDiscountCode() })
            })
        if (current !== revision) return
        stylePricePreview.value = quote
        options.onQuote?.(quote)
      } catch (err) {
        if (current !== revision) return
        stylePricePreview.value = null
        styleCalcError.value = (err as Error)?.message || t('orderForm.priceCalcFailed')
        options.onQuote?.(null)
      } finally {
        if (current === revision) quotePending.value = false
      }
    }, 300)
  }

  function changeSize(id: number | null) {
    selectedSizeId.value = id
    for (const key of Object.keys(styleAddonSelections)) delete styleAddonSelections[key]
    selectedUsageId.value = null
    selectedRushId.value = null
    stylePricePreview.value = null
    styleCalcError.value = ''
    if (id == null) {
      stopStyleCalc()
      return
    }
    initStyleAddonDefaults()
    scheduleStyleCalc()
  }

  watch(styleAddonSelections, scheduleStyleCalc, { deep: true })
  watch([selectedUsageId, selectedRushId], scheduleStyleCalc)

  return {
    isStyleMode, isMultiStyle, selectedStyleId, selectedStyle, selectedSizeId, selectedSize, changeSize,
    availableStyleAddons, regularAddons, usageAddons, rushAddons, selectedUsageId, selectedRushId,
    toggleUsage, toggleRush, styleAddonSelections, initStyleAddonDefaults, buildStyleAddons, formatStyleAddonPrice,
    stylePricePreview, styleCalcError, quotePending, scheduleStyleCalc, stopStyleCalc
  }
}
