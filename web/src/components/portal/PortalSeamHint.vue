<template>
  <!-- 接缝提示「往下看」（Layer 0 绝对锚定：悬停左右时 0px 位移，仅向下滚过 30px 后优雅淡出）。
       纯装饰提示，不可点、不被读屏重复播报。 -->
  <div class="portal-seam-hint" :class="{ 'portal-seam-hint--hidden': scrolled }" aria-hidden="true">
    <span class="portal-seam-hint__text">{{ $t('portal.scrollHint') }}</span>
    <i class="portal-seam-hint__line"></i>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const SCROLL_HIDE_PX = 30
const scrolled = ref(false)

function onScroll(): void {
  scrolled.value = (window.scrollY || window.pageYOffset || 0) > SCROLL_HIDE_PX
}

onMounted(() => {
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
})
</script>

<style scoped>
.portal-seam-hint {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 6;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-radius: var(--r-pill);
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 11px;
  letter-spacing: 0.22em;
  color: #efe9e0;
  background: rgba(18, 20, 28, 0.86);
  box-shadow: 0 6px 20px -10px rgba(0, 0, 0, 0.6);
  pointer-events: none;
  opacity: 1;
  transition: opacity 0.28s ease;
}
.portal-seam-hint--hidden {
  opacity: 0;
}
.portal-seam-hint__line {
  display: block;
  width: 1px;
  height: 14px;
  background: linear-gradient(to bottom, rgba(239, 233, 224, 0.18), rgba(239, 233, 224, 0.9));
}
@media (prefers-reduced-motion: reduce) {
  .portal-seam-hint {
    transition-duration: 0.01ms;
  }
}
/* 竖屏（上下分屏）：没有中缝，提示挪到**左下**横躺。
   ⚠ 不能放右下：全客户端统一浮窗（ClientFloatingActions，fixed right:16 bottom:16）就住那儿，
   照抄会两个东西叠在一起（实测相交）。 */
@media (max-width: 820px) and (orientation: portrait) {
  .portal-seam-hint {
    left: 14px;
    right: auto;
    bottom: 8px;
    transform: none;
    flex-direction: row;
    gap: 8px;
    padding: 8px 12px;
    font-size: 10px;
  }
  .portal-seam-hint__line {
    width: 20px;
    height: 1px;
    background: linear-gradient(to left, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.65));
  }
}
/* 横屏手机 / 矮视口：挤不下，直接不显示 */
@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .portal-seam-hint {
    display: none;
  }
}
/* 极矮的竖屏（<=600px 高，如 320x568）：隐藏提示，不压住主行动按钮 */
@media (max-width: 820px) and (orientation: portrait) and (max-height: 600px) {
  .portal-seam-hint {
    display: none;
  }
}
</style>
