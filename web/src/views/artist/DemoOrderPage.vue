<template>
  <!-- REQ-045 W6-Tools：画师自助演练单页（薄壳：返回 + 页面头 + 已验证演练组件）。
       演练逻辑全部在 SelfDemoOrderWalkthrough 内（纯内存、零真实订单写入），本页只做入口包装。 -->
  <section class="dop" aria-labelledby="dop-title">
    <header class="dop-head">
      <router-link to="/dashboard" class="dop-back">{{ t('showcaseLab.backToWorkbench') }}</router-link>
      <h1 id="dop-title" class="dop-title">{{ t('menu.demoOrder') }}</h1>
    </header>
    <SelfDemoOrderWalkthrough />
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import SelfDemoOrderWalkthrough from '../../components/artist/demo-order/SelfDemoOrderWalkthrough.vue'

const { t } = useI18n()
</script>

<style scoped>
.dop {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.dop-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 16px;
}
/* 返回工作台：触屏 ≥44px，键盘 :focus-visible 可见 */
.dop-back {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card);
  color: var(--text-primary);
  font-size: 14px;
  font-family: inherit;
  text-decoration: none;
}
.dop-back:hover { border-color: var(--color-primary); }
.dop-back:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.dop-title {
  margin: 0;
  font-family: var(--f-d, inherit);
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
}
@media (max-width: 600px) {
  .dop-head { flex-direction: column; align-items: stretch; }
  .dop-back { justify-content: center; }
}
</style>
