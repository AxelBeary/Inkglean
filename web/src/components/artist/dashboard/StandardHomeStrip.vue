<template>
  <!-- REQ-045 I04：标准模式首屏条——薄纸条卡，只做「我在哪 + 下一步 / 三入口」。
       有单：当前目的地 + 下一步优先动作 + 查看全部订单；
       无单：记一单 / 查看我的橱窗 / 分享 三直达入口。
       仅标准模式由 Dashboard 控制挂载；不与 OnboardingCard 冲突（并列渲染，教程不前置）。 -->
  <section class="wb-strip" :aria-label="t('workbenchMode.stripTitle')">
    <div class="wb-strip-loc">
      <el-icon aria-hidden="true"><Location /></el-icon>
      <span>{{ t('workbenchMode.stripHere') }}</span>
    </div>
    <!-- 有活跃订单/待办：下一步优先动作 -->
    <template v-if="hasOrders">
      <p class="wb-strip-next">
        {{ pendingCount > 0
          ? t('workbenchMode.stripPending', { n: pendingCount })
          : t('workbenchMode.stripActive', { n: activeCount }) }}
      </p>
      <div class="wb-strip-actions">
        <router-link to="/orders" class="wb-btn wb-btn--primary">{{ t('workbenchMode.viewOrders') }}</router-link>
        <router-link to="/queue" class="wb-btn">{{ t('workbenchMode.goQueue') }}</router-link>
      </div>
    </template>
    <!-- 无单空态：三直达入口 -->
    <template v-else>
      <p class="wb-strip-empty">{{ t('workbenchMode.emptyHint') }}</p>
      <div class="wb-strip-actions">
        <router-link to="/orders/new" class="wb-btn wb-btn--primary">{{ t('workbenchMode.manualOrder') }}</router-link>
        <router-link v-if="showcasePath" :to="showcasePath" class="wb-btn">{{ t('workbenchMode.viewShowcase') }}</router-link>
        <button
          v-if="showcasePath"
          type="button"
          class="wb-btn"
          :aria-label="t('workbenchMode.shareAria')"
          @click="shareShowcase"
        >
          {{ copied ? t('workbenchMode.copied') : t('workbenchMode.share') }}
        </button>
        <!-- REQ-045 W6-Tools: 空态轻量次级直达入口「演练一单」（不依赖橱窗，无 subdomain 也保留） -->
        <router-link to="/tools/demo-order" class="wb-btn wb-btn--demo">{{ t('workbenchMode.tryDemo') }}</router-link>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { Location } from '@element-plus/icons-vue'
import { copyText } from '../../../utils/clipboard'

const props = defineProps<{
  /** 进行中订单数（artistApi.getStats().activeCount） */
  activeCount: number
  /** 待确认订单数（同源 pendingCount） */
  pendingCount: number
  /** 我的橱窗路径（无 subdomain 时传空串 → 橱窗/分享入口隐藏） */
  showcasePath: string
}>()

const { t } = useI18n()
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

const hasOrders = computed(() => props.activeCount > 0 || props.pendingCount > 0)

async function shareShowcase(): Promise<void> {
  if (!props.showcasePath) return
  const url = window.location.origin + props.showcasePath
  if (await copyText(url)) {
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    // 2s 后还原按钮文案（薄纸条自含成功反馈）
    copiedTimer = setTimeout(() => { copied.value = false }, 2000)
  } else {
    ElMessage.error(t('common.copyFailed'))
  }
}

onUnmounted(() => clearTimeout(copiedTimer))
</script>

<style scoped>
/* 薄纸条卡：对齐首页手剪角纸卡口径（--card 纸底 + --sh-2 + 淡墨分隔） */
.wb-strip {
  background: var(--card);
  border-radius: 6px 14px 7px 15px / 13px 7px 15px 6px;
  box-shadow: var(--sh-2);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.wb-strip-loc {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-secondary);
}
.wb-strip-next {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}
.wb-strip-empty {
  margin: 0;
  font-size: 14px;
  color: var(--text-secondary);
}
.wb-strip-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
/* 触控目标 ≥44px；纸墨按钮（主 = 花青实心 + 纸色反色前景，次 = 淡墨描边） */
.wb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 8px 16px;
  border-radius: var(--r-m);
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--ink);
  font-size: 14px;
  font-family: inherit;
  text-decoration: none;
  cursor: pointer;
}
.wb-btn:hover { border-color: var(--hq); }
.wb-btn--primary {
  background: var(--hq);
  border-color: var(--hq);
  color: var(--paper);
  font-weight: 600;
}
.wb-btn--primary:hover { background: var(--hq-d); border-color: var(--hq-d); }
/* 次级直达入口：淡墨软底，视觉权重低于三主入口 */
.wb-btn--demo {
  background: var(--paper2, var(--card));
  color: var(--ink2);
  font-weight: 500;
}
/* 窄屏：三入口不换行溢出（360px/390px 零横向溢出） */
@media (max-width: 600px) {
  .wb-strip { padding: 12px 16px; }
  .wb-strip-actions { gap: 8px; }
  .wb-btn { padding: 8px 12px; }
}
/* 减少动效偏好：无动画可关（本条无入场动画，仅保留按钮 hover 过渡短路） */
@media (prefers-reduced-motion: reduce) {
  .wb-btn, .wb-btn:hover { transition: none; }
}
html[data-reduce-motion] .wb-btn,
html[data-reduce-motion] .wb-btn:hover { transition: none; }
</style>
