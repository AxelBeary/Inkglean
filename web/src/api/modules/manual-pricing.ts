import type { CalculateStylePriceRequest, PublicArtStyle, PublicPricingResult, StylePriceResult } from '../types'
import { getJson, postJson } from './http'

/** 手动录单只读当前登录画师的配置，主页隐藏时也可访问。 */
export const manualPricingApi = {
  getPricing: (): Promise<PublicPricingResult> => getJson('/artist/manual-pricing'),
  getStyles: (): Promise<PublicArtStyle[]> => getJson('/artist/manual-styles'),
  calculateStylePrice: (selection: Omit<CalculateStylePriceRequest, 'subdomain'>): Promise<StylePriceResult> =>
    postJson('/artist/manual-calculate-style-price', selection)
}
