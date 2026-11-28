<template>
  <!-- REQ-042: 隐私政策 / 服务条款 静态页（纸墨 token，i18n 中英双语）
       2026-11-29 合规整改：版本/生效日与站方信息一律取自 GET /api/legal/info；
       数据出境章四字段任一为 null 时整章隐藏（施工任务书 v3 §0.1） -->
  <div class="legal-page">
    <header class="legal-header">
      <router-link to="/" class="legal-back">{{ $t('compliance.common.backHome') }}</router-link>
      <h1 class="font-display legal-title">{{ $t(`compliance.${docType}.pageTitle`) }}</h1>
      <p class="legal-updated">{{ $t('compliance.common.updatedOn', { date: effectiveDate }) }}</p>
    </header>

    <main class="legal-body">
      <!-- 站方信息（运营者/邮箱/地区/云商）：接口未填全时缺的行不渲染，全空则整节隐藏 -->
      <section v-if="siteInfoRows.length" class="legal-section legal-site-info">
        <h2 class="font-display">{{ $t('compliance.siteInfo.title') }}</h2>
        <p v-for="(row, index) in siteInfoRows" :key="index" class="legal-paragraph">{{ row }}</p>
        <p class="legal-paragraph">{{ $t('compliance.siteInfo.addressLine') }}</p>
      </section>

      <!-- 数据出境告知：四个站方字段任一为 null 时整章隐藏；内容全部来自 /api/legal/info -->
      <section v-if="crossBorderParagraphs.length" class="legal-section legal-cross-border">
        <h2 class="font-display">{{ $t('compliance.crossBorder.title') }}</h2>
        <p v-for="(paragraph, index) in crossBorderParagraphs" :key="index" class="legal-paragraph">
          {{ paragraph }}
        </p>
      </section>

      <section
        v-for="(section, index) in sections"
        :key="index"
        class="legal-section"
        :class="{ 'legal-section--warning': section.emphasis === 'warning' }"
      >
        <h2 class="font-display">{{ section.title }}</h2>
        <p v-for="(paragraph, pIndex) in section.paragraphs" :key="pIndex" class="legal-paragraph">
          {{ paragraph }}
        </p>
        <ul v-if="section.items && section.items.length" class="legal-list">
          <li v-for="(item, iIndex) in section.items" :key="iIndex">{{ item }}</li>
        </ul>
      </section>

      <p class="legal-note">{{ $t(`compliance.${docType}.note`) }}</p>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { isSiteInfoComplete, useLegalInfo } from '../../composables/useLegalInfo'

/** i18n 段落结构（sections 数组元素） */
interface LegalSection {
  title: string
  paragraphs: string[]
  items?: string[]
  /** 496 条显著性提示：12px --ink3 + 左侧 2px --line 夹注（禁 --zs 朱砂、禁卡片底色） */
  emphasis?: 'warning'
}

const route = useRoute()
// tm() 返回消息结构（数组消息不能用 t()——t() 只处理字符串并回退 key；本页全数组消息故只用 tm）
const { tm, t } = useI18n()

/** 路由 meta 区分隐私/条款（router 中已配置 name） */
const docType = computed(() => (route.name === 'TermsOfService' ? 'terms' : 'privacy'))

/** i18n 数组字段运行时为数组，类型上按 LegalSection[] 断言（vue-i18n 泛型限制） */
const sections = computed(
  () => (tm(`compliance.${docType.value}.sections`) as unknown as LegalSection[]) || []
)

/** 站方信息与版本号：与下单页共用一个 composable 缓存（GET /api/legal/info） */
const { info: siteInfo } = useLegalInfo()

/** 插值参数：全部来自 /api/legal/info，不在 i18n 里写死地区/邮箱 */
const interpolation = computed<Record<string, string>>(() => ({
  operatorName: siteInfo.value?.operatorName || '',
  contactEmail: siteInfo.value?.contactEmail || '',
  serverRegion: siteInfo.value?.serverRegion || '',
  cloudProvider: siteInfo.value?.cloudProvider || '',
  agreementVersion: siteInfo.value?.agreementVersion || '',
  effectiveAt: siteInfo.value?.effectiveAt || ''
}))

/** 把 i18n 模板里的 {placeholder} 换成接口真实值（未取到则保留模板原样，便于发现缺字段） */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] || match)
}

/** 版本号/生效日：优先取接口；接口不可用时回退 i18n 的 updated（保持既有渲染口径） */
const effectiveDate = computed(
  () =>
    siteInfo.value?.effectiveAt ||
    siteInfo.value?.agreementVersion ||
    t(`compliance.${docType.value}.updated`)
)

/** 站方信息行：只渲染接口返回非空的字段 */
const siteInfoRows = computed(() => {
  const rows: string[] = []
  const push = (key: string, value?: string | null): void => {
    if (!value) return
    // 用 tm 取原始模板再自行插值：t() 会编译消息并把缺省的 {value} 渲染成空串
    const template = (tm(key) as unknown as string) || ''
    rows.push(fill(template, { ...interpolation.value, value }))
  }
  push('compliance.siteInfo.operatorLine', siteInfo.value?.operatorName)
  push('compliance.siteInfo.emailLine', siteInfo.value?.contactEmail)
  push('compliance.siteInfo.regionLine', siteInfo.value?.serverRegion)
  push('compliance.siteInfo.cloudLine', siteInfo.value?.cloudProvider)
  return rows
})

/** 出境章：四个字段任一为 null → 整章隐藏；仅在隐私政策页渲染 */
const crossBorderParagraphs = computed(() => {
  if (docType.value !== 'privacy') return []
  if (!isSiteInfoComplete(siteInfo.value)) return []
  const raw = (tm('compliance.crossBorder.paragraphs') as unknown as string[]) || []
  return raw.map(paragraph => fill(paragraph, interpolation.value))
})
</script>

<style scoped>
/* 纸墨：宣纸底 + 墨字 + 花青/朱砂点缀；间距统一 4px 倍数 */
.legal-page {
  min-height: 100vh;
  background: var(--bg-page);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  /* K1（波2，灰沼教训）：换肤即时切换——前景/背景不同步插值会致对比度塌陷（灰沼） */
}
.legal-header {
  padding: 48px 24px 32px;
  text-align: center;
  border-bottom: 1px solid var(--border-color);
  position: relative;
}
.legal-back {
  position: absolute;
  left: 24px;
  top: 32px;
  color: var(--text-footer, #606266);
  text-decoration: none;
  font-size: 13px;
  transition: color var(--dur-mid);
}
.legal-back:hover { color: var(--color-primary); }
.legal-title {
  font-size: clamp(26px, 4vw, 32px);
  letter-spacing: 0.04em;
}
.legal-updated {
  margin-top: 12px;
  color: var(--text-footer, #606266);
  font-size: 13px;
}
.legal-body {
  flex: 1;
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
  padding: 40px 24px 64px;
}
.legal-section {
  padding: 28px 0;
  border-top: 1px solid var(--border-color);
}
.legal-section:first-child { border-top: none; padding-top: 0; }
.legal-section h2 {
  font-size: 20px;
  margin-bottom: 16px;
  color: var(--color-primary);
}
.legal-paragraph {
  line-height: 1.9;
  font-size: 14px;
  margin-bottom: 12px;
  color: var(--text-primary);
}
.legal-list {
  margin: 8px 0 12px 20px;
  line-height: 1.9;
  font-size: 14px;
  color: var(--text-primary);
}
/* 496 条显著性提示（T3）：12px --ink3 + 左侧 2px --line 夹注；禁 --zs 朱砂、禁卡片底色/圆角/阴影 */
.legal-section--warning .legal-paragraph,
.legal-section--warning .legal-list {
  font-size: 12px;
  line-height: 1.9;
  color: var(--ink3);
  border-left: 2px solid var(--line);
  padding-left: 12px;
}
.legal-note {
  margin-top: 32px;
  padding: 16px;
  font-size: 12px;
  line-height: 1.8;
  color: var(--text-footer, #606266);
  background: var(--bg-inset);
  border-left: 3px solid var(--color-primary);
}
@media (max-width: 640px) {
  .legal-back { position: static; display: inline-block; margin-bottom: 16px; }
}
</style>
