<template>
  <!-- 作品占位块（真图接口本卡不接）。
       **这是可替换的组件接口**：`PortalShowcaseTile` 暴露 `#art` 具名插槽，
       真图组件落地时只替换插槽内容，不改墙与块的布局代码。
       三档渐变 + 画风字，色值全部走既有 token（palettes.css / theme.css），
       不新增全局变量、不动 theme.css。 -->
  <div class="art" :class="['art--' + tone, 'art--' + ratio]">
    <span v-if="label" class="art-label">{{ label }}</span>
  </div>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    /** 渐变档位 1|2|3（视觉稿 .g1/.g2/.g3 三档，靠色相错开避免整墙同色） */
    tone?: 1 | 2 | 3
    /** 比例档 h1=3/4 竖幅、h2=4/3 横幅、h3=1/1 方幅（视觉稿 .h1/.h2/.h3） */
    ratio?: 'h1' | 'h2' | 'h3'
    /** 画风字（如「厚涂 · 冷色」），由调用方给已 i18n 的文本 */
    label: string
  }>(),
  { tone: 1, ratio: 'h1' }
)
</script>

<style scoped>
.art {
  position: relative;
  display: grid;
  place-items: center;
  isolation: isolate;
  overflow: hidden;
}
/* 渐变底走伪元素，保持 .art 自身可挂载真 <img>（替换实现时不必改这里的层叠序）。
   ⚠️ 三档色**只取纸墨调色板的暖色**（--pal-bg / --pal-bg-alt / --pal-border）。
   初版混用了 Element Plus 的 --bg-inset(#f0f0f0 纯灰)，整墙发灰、与视觉稿的暖米色不是一回事。
   纯暖三档在亮色下梯度够；暗色下 palettes.css 会自动换成暖褐（#1c1a17/#232019/#3b352c）。 */
.art::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: linear-gradient(150deg, var(--pal-bg-alt) 0%, var(--pal-border) 62%, var(--pal-bg) 100%);
}
.art--2::after {
  background: linear-gradient(160deg, var(--pal-border) 0%, var(--pal-bg-alt) 58%, var(--pal-bg) 100%);
}
.art--3::after {
  background: linear-gradient(140deg, var(--pal-bg) 0%, var(--pal-border) 52%, var(--pal-bg-alt) 100%);
}
.art-label {
  font-family: var(--font-display);
  color: color-mix(in srgb, var(--pal-text) 42%, transparent);
  letter-spacing: 0.14em;
  white-space: nowrap;
  max-width: 100%;
  padding: 0 12px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.art--h1 { aspect-ratio: 3 / 4; }
.art--h2 { aspect-ratio: 4 / 3; }
.art--h3 { aspect-ratio: 1 / 1; }
/* 字号跟**格子**走而不是跟视口走：三列瀑布流里第 3 列比前两列窄（.wall 是 columns 布局），
   用 vw 会让同一行三张卡的字号一样大，窄列的「赛璐璐 · 立绘」就被省略号截掉。
   cqw 需要容器查询上下文，故 .art 上加 container-type: inline-size。 */
.art { container-type: inline-size; }
.art--h1 .art-label { font-size: clamp(22px, 12cqw, 44px); }
.art--h2 .art-label { font-size: clamp(20px, 10cqw, 36px); }
.art--h3 .art-label { font-size: clamp(20px, 11cqw, 40px); }
html.dark .art-label { color: color-mix(in srgb, var(--pal-text) 34%, transparent); }

/* 手机：一律方幅 + 小字号（视觉稿实测：两列时 56px 画风字会溢出格子） */
@media (max-width: 520px) {
  .art--h1,
  .art--h2,
  .art--h3 { aspect-ratio: 1 / 1; }
  .art--h1 .art-label,
  .art--h2 .art-label,
  .art--h3 .art-label { font-size: 15px; letter-spacing: 0.06em; }
}
</style>
