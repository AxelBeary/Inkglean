<template>
  <!-- 2026-11-29 整改 U6：客户追踪页首次打开的一行告知。
       地区与邮箱来自 /api/legal/info；站方信息未填全时由调用方 v-if 隐藏，不在前端编造。 -->
  <ComplianceNote class="track-legal-notice">
    <p>{{ $t('legal.trackNotice', { region, email }) }}</p>
  </ComplianceNote>
</template>

<script setup lang="ts">
import ComplianceNote from './ComplianceNote.vue'

defineProps<{
  /** 服务器所在地区（站方信息，可能为空时调用方不渲染） */
  region: string
  /** 个人信息权利联系邮箱 */
  email: string
}>()
</script>
