<template>
  <!-- 截图位（可替换占位 · B6）
       ⚠ 不要为了「看起来完整」去截现有后台的图——那些图会随界面改动过期，
         一旦过期就是对外承诺与实际不符。
       替换方式：在调用处把内容塞进默认插槽即可，例如
         <ArtistShotPlaceholder title="…" desc="…">
           <img src="/shots/queue.webp" alt="…" />
         </ArtistShotPlaceholder>
       插槽内容替代整个占位框（.shot-frame 里的默认内容），标题与说明照常渲染。
       新增 i18n：本组件的三处文案都由父级以 props 传入，组件内不含任何写死文案。 -->
  <figure class="shot">
    <div class="shot-frame" :class="{ 'shot-frame--filled': $slots.default }">
      <slot>
        <span class="shot-label" aria-hidden="true">{{ title }}</span>
        <span class="shot-hint">{{ hint }}</span>
      </slot>
    </div>
    <figcaption class="shot-cap">
      <span class="shot-cap-title">{{ title }}</span>
      <span class="shot-cap-desc">{{ desc }}</span>
    </figcaption>
  </figure>
</template>

<script setup lang="ts">
defineProps<{
  /** 截图位的名字（同时用作占位框内的标签与下方标题） */
  title: string
  /** 这张图要说明什么（一句话） */
  desc: string
  /** 占位提示：说明这里待补真图，以及替换方式 */
  hint: string
}>()
</script>

<style scoped>
.shot {
  margin: 0;
  border: 1px solid var(--pal-border);
  border-radius: var(--r-card);
  overflow: hidden;
  background: var(--pal-surface);
}
.shot-frame {
  aspect-ratio: 16 / 10;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px;
  text-align: center;
  border-bottom: 1px solid var(--pal-border);
  /* 斜纹底表明「这里还不是成品图」，避免被误当成设计就是一片空白 */
  background:
    repeating-linear-gradient(
      135deg,
      transparent 0,
      transparent 8px,
      color-mix(in srgb, var(--pal-text) 5%, transparent) 8px,
      color-mix(in srgb, var(--pal-text) 5%, transparent) 16px
    ),
    var(--pal-bg-alt);
}
/* 插槽塞进来的真图：铺满整框、保持比例，不裁掉主体以外的东西时由调用方决定 object-fit */
.shot-frame--filled { padding: 0; }
.shot-frame--filled :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.shot-label {
  font-family: var(--font-display);
  font-size: 15px;
  letter-spacing: 0.16em;
  color: var(--pal-text-dim);
}
/* 提示语是「这里还不是成品」的正文，必须达 AA：叠 0.85 透明度时亮色实测 3.84:1，
   去掉透明度回到 --pal-text-dim 本身的 5.22:1。 */
.shot-hint {
  font-size: 12px;
  line-height: 1.6;
  /* 24ch 会把「界面」这类两个字拆到两行（实测截图里末行只剩一个「面」）；
     改成按词平衡折行 + 放宽到 15em，占位块再窄也不会拆字。 */
  max-width: 15em;
  text-wrap: balance;
  color: var(--pal-text-dim);
}
.shot-cap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 16px;
}
.shot-cap-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--pal-text);
}
.shot-cap-desc {
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--pal-text-dim);
}
</style>
