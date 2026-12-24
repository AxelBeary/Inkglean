<template>
  <!-- REQ-045 W6-Tools：画师自助演练单页（薄壳：返回 + 页面头 + 已验证演练组件）。
       演练逻辑全部在 SelfDemoOrderWalkthrough 内（纯内存、零真实订单写入），本页只做入口包装。 -->
  <section class="dop" aria-labelledby="dop-title">
    <header class="dop-head">
      <router-link to="/dashboard" class="dop-back">{{ t('showcaseLab.backToWorkbench') }}</router-link>
      <h1 id="dop-title" class="dop-title">{{ t('menu.demoOrder') }}</h1>
    </header>
    <p v-if="loading" role="status">{{ t('common.loading') }}</p>
    <SelfDemoOrderWalkthrough v-else :custom-sizes="customSizes" :custom-stages="customStages" />
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { artistApi } from '../../api/index'
import SelfDemoOrderWalkthrough from '../../components/artist/demo-order/SelfDemoOrderWalkthrough.vue'
import type { DemoSizeOption, DemoStageOption } from '../../components/artist/demo-order/demoOrderModel'

const { t } = useI18n()
const loading = ref(true)
const customSizes = ref<DemoSizeOption[]>([])
const customStages = ref<DemoStageOption[]>([])

let disposed = false

onMounted(async () => {
  // 只读预取画师自己的真实档位与流程节点，供纯内存演练单贴近真实配置；失败或为空时自动回退内置示例
  const [stylesRes, workflowRes] = await Promise.allSettled([
    artistApi.getArtStyles(),
    artistApi.getWorkflow()
  ])
  if (disposed) return

  if (stylesRes.status === 'fulfilled' && Array.isArray(stylesRes.value)) {
    const activeStyles = stylesRes.value.filter(s => s.is_active !== 0)
    const multiStyle = activeStyles.length > 1
    const collected: DemoSizeOption[] = []
    for (const style of activeStyles) {
      const sizes = [...(style.sizes ?? [])]
        .filter(sz => sz.display_status === 'available')
        .sort((a, b) => a.sort_order - b.sort_order)
      for (const sz of sizes) {
        collected.push({
          id: `size-${sz.id}`,
          label: multiStyle ? `${style.name} · ${sz.name}` : sz.name,
          price: sz.base_price
        })
        if (collected.length >= 6) break
      }
      if (collected.length >= 6) break
    }
    customSizes.value = collected
  }

  if (workflowRes.status === 'fulfilled' && Array.isArray(workflowRes.value?.stages)) {
    customStages.value = [...workflowRes.value.stages]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(st => ({ id: `stage-${st.id}`, label: st.name }))
  }
  loading.value = false
})

onUnmounted(() => {
  disposed = true
})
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
