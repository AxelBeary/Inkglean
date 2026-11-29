<template>
  <!-- 接缝提示「往下看」（卡面 ① PortalSeamHint）。压在中缝底部，纯装饰，
       不可点、不被读屏重复播报（文案已由两侧面板承载）。 -->
  <div class="portal-seam-hint" aria-hidden="true">
    <span class="portal-seam-hint__text">{{ $t('portal.scrollHint') }}</span>
    <i class="portal-seam-hint__line"></i>
  </div>
</template>

<script setup lang="ts">
// 无逻辑：形态由 PortalSplit 的布局变量控制（横屏隐藏、竖屏挪到右下）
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
  gap: 9px;
  padding: 9px 16px;
  border-radius: 999px;
  font-size: 11px;
  letter-spacing: 0.22em;
  color: #efe9e0;
  background: rgba(26, 23, 20, 0.86);
  box-shadow: 0 6px 20px -10px rgba(0, 0, 0, 0.6);
  pointer-events: none;
}
.portal-seam-hint__line {
  display: block;
  width: 1px;
  height: 14px;
  background: linear-gradient(to bottom, rgba(239, 233, 224, 0.15), rgba(239, 233, 224, 0.85));
  animation: seam-dropline 2.6s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}
@keyframes seam-dropline {
  0%,
  100% {
    opacity: 0.25;
    transform: scaleY(0.55);
  }
  45% {
    opacity: 1;
    transform: scaleY(1);
  }
}
/* 动效偏好降级：整段归零（不只是时长，连无限循环也停） */
@media (prefers-reduced-motion: reduce) {
  .portal-seam-hint__line {
    animation: none;
    opacity: 0.85;
  }
}
/* 竖屏（上下分屏）：没有中缝，提示挪到**左下**横躺。
   ⚠ 不能放右下：全客户端统一浮窗（ClientFloatingActions，fixed right:16 bottom:16）就住那儿，
   设计稿没有这个浮窗、我们有，照抄会两个东西叠在一起（实测相交）。 */
@media (max-width: 820px) and (orientation: portrait) {
  .portal-seam-hint {
    left: 14px;
    right: auto;
    bottom: 8px;
    transform: none;
    flex-direction: row;
    gap: 6px;
    padding: 6px 12px;
    font-size: 10px;
  }
  .portal-seam-hint__line {
    width: 22px;
    height: 1px;
    background: linear-gradient(to left, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.6));
  }
}
/* 横屏手机 / 矮视口：挤不下，直接不显示 */
@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .portal-seam-hint {
    display: none;
  }
}
/*
   极矮的竖屏（<=600px 高，如 320x568）：48% 那一格只剩约 270px，
   客户面板的两枚按钮排完就到底了，提示没地方站。设计稿也把它当可选装饰
   ——删掉它比压住主行动按钮强（实测 320x568 相交 14px）。
*/
@media (max-width: 820px) and (orientation: portrait) and (max-height: 600px) {
  .portal-seam-hint {
    display: none;
  }
}
</style>