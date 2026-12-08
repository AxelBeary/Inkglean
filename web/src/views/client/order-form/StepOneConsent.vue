<template>
  <!-- 2026-11-29 合规整改 A（裁决书 §4.2 U1）：18+ 并入条款同意，第 1 步底部、步骤「下一步」之上。
       18+ 不另设勾、不单存 is_adult；本项是全流程 2 个必勾里的第 1 个。
       形态：12px --ink3 夹注 + 左侧 2px --line，无底色/无圆角/无阴影，禁用 --zs。 -->
  <el-form-item prop="termsAgreed" class="step-one-consent">
    <div class="consent-adult">
      <el-checkbox v-model="termsAgreed" class="consent-adult-check">
        {{ t('legal.termsAdult') }}
      </el-checkbox>
      <ComplianceNote>
        <p class="consent-adult-line">{{ t('legal.adultOnly') }}</p>
        <p class="consent-adult-links">
          <router-link to="/terms" class="terms-link">{{ t('compliance.common.terms') }}</router-link>
          <span class="link-sep" aria-hidden="true">·</span>
          <router-link to="/privacy" class="terms-link">{{ t('compliance.common.privacy') }}</router-link>
        </p>
      </ComplianceNote>
    </div>
  </el-form-item>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import ComplianceNote from '../../../components/client/ComplianceNote.vue'

const { t } = useI18n()

/** A（18+ 与条款同意）：父层 el-form 的 form.termsAgreed */
const termsAgreed = defineModel<boolean>('termsAgreed', { default: false })
</script>

<style scoped>
.consent-adult { display: flex; flex-direction: column; }
/* Element Plus 默认 .el-checkbox 与 __label 均 white-space: nowrap：长同意句在手机上被卡片裁掉
   （2026-12-08 实测 en 单行 520px > 375px 视口卡片 358px），合规文字不可读。只在本勾选框内放开换行。 */
/* height: auto —— .el-checkbox 自带固定 height: 32px，换行后多行文字会溢出盒子压到下方夹注（PR146 审计 M1）。 */
.consent-adult-check { line-height: 1.6; white-space: normal; align-items: flex-start; height: auto; }
.consent-adult-check :deep(.el-checkbox__label) { white-space: normal; line-height: 1.6; }
.consent-adult-check :deep(.el-checkbox__input) { margin-top: 2px; }
.consent-adult-line { margin: 0; }
.consent-adult-links { margin: 2px 0 0; }
.terms-link {
  color: var(--color-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
  margin: 0 4px;
}
.link-sep { margin: 0 2px; }
</style>
