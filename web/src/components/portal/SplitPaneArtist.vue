<template>
  <!-- 左面板 · 纸墨「我是画师」（设计稿 home.html:12-32）。
       品牌行 / 正文（垂直居中）/ 页脚三行；所有可点目标 ≥44px（卡片硬指标）。 -->
  <div class="pane-artist">
    <div class="brand-row">
      <span class="brand">{{ $t('portal.brand') }}<em>{{ $t('portal.brandLatin') }}</em></span>
      <span class="seal" aria-hidden="true">{{ $t('portal.brandSeal') }}</span>
    </div>

    <div class="copy">
      <p class="eyebrow">{{ $t('portal.artistEyebrow') }}</p>
      <h1 class="display">{{ $t('portal.artistTitle') }}</h1>
      <p class="lead">{{ $t('portal.artistLead') }}</p>

      <div class="cta-row">
        <a class="btn btn-ink" href="/for-artists" @click.prevent="$emit('enter')">
          {{ $t('portal.artistCtaPrimary') }}<span aria-hidden="true">→</span>
        </a>
        <!-- 卡面已拍板：「它是什么？」**也进 /for-artists**（先介绍再登录），不是同页锚点。
             两个按钮目的地相同、措辞不同——这是产品决定，不是重复。 -->
        <a class="btn btn-ghost" href="/for-artists" @click.prevent="$emit('enter')">
          {{ $t('portal.artistCtaSecondary') }}
        </a>
      </div>
    </div>

    <div class="pane-foot">
      <p class="tiny">{{ $t('portal.artistFootLeft') }}</p>
      <p class="tiny">{{ $t('portal.license') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
defineEmits<{ (e: 'enter'): void }>()
</script>

<style scoped>
.pane-artist {
  display: grid;
  grid-template-rows: auto 1fr auto;
  /* 撑满父级网格行（.pane-inner 的 1fr 行）：height:100% 在 grid 行里等于 auto，会被压成内容高，
     桌面首屏于是堆在顶部、页脚也跟着上浮。min-height:100% 才是「至少撑满这一行」 */
  min-height: 100%;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--pt-ink);
}
.brand-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 16px;
  width: 100%;
}
.brand {
  font-family: var(--font-display);
  font-size: 15px;
  letter-spacing: 0.3em;
  color: var(--pt-ink-soft);
}
.brand em {
  font-style: normal;
  font-size: 10.5px;
  letter-spacing: 0.26em;
  opacity: 0.62;
  margin-left: 8px;
}
.seal {
  width: 42px;
  height: 42px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--pt-seal);
  border-radius: 3px;
  color: var(--pt-seal);
  font-family: var(--font-display);
  font-size: 19px;
  opacity: 0.82;
  transform: rotate(-4deg);
}
.copy {
  max-width: 100%;
  align-self: center;
}
.eyebrow {
  margin: 0;
  color: var(--pt-seal);
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.3em;
  font-weight: 500;
}
.display {
  text-wrap: balance;
  font-family: var(--font-display);
  font-size: clamp(1.6rem, 2.35vw, 2.5rem);
  line-height: 1.26;
  font-weight: 600;
  letter-spacing: 0.01em;
  margin-top: 14px;
  color: var(--pt-ink);
}
.lead {
  margin-top: 16px;
  font-size: clamp(13.5px, 1.02vw, 15px);
  line-height: 1.78;
  text-wrap: pretty;
  color: var(--pt-ink-soft);
}
.cta-row {
  margin-top: clamp(22px, 2.4vw, 30px);
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.btn {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  /* 44px 是下限，48px 是设计稿手感：取 48，矮视口再压回 44 */
  min-height: 48px;
  padding: 0 24px;
  border-radius: 999px;
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    color 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
.btn span {
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
.btn-ink {
  background: var(--pt-ink);
  color: var(--pt-paper);
  box-shadow: 0 1px 2px rgba(43, 38, 34, 0.18);
}
.btn-ghost {
  background: transparent;
  color: var(--pt-ink);
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--pt-ink) 24%, transparent);
}
.btn:focus-visible {
  outline: 2px solid var(--pt-seal);
  outline-offset: 3px;
}
.pane-foot {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 16px;
}
.tiny {
  font-size: 11.5px;
  letter-spacing: 0.06em;
  opacity: 0.62;
  color: var(--pt-ink-soft);
}

/* 悬停反馈只在鼠标设备：触屏不该有粘住的 hover 态 */
@media (hover: hover) {
  .btn-ink:hover {
    background: var(--pt-seal);
  }
  .btn-ghost:hover {
    box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--pt-ink) 62%, transparent);
  }
  .btn:hover span {
    transform: translateX(3px);
  }
}

/* 竖屏（上下分屏）：页脚让位给右侧的接稿数，这侧只留品牌与正文 */
@media (max-width: 820px) and (orientation: portrait) and (min-height: 501px) {
  .brand em {
    display: none;
  }
  .brand {
    font-size: 12.5px;
    letter-spacing: 0.22em;
  }
  .seal {
    width: 34px;
    height: 34px;
    font-size: 16px;
  }
  .display {
    font-size: clamp(1.4rem, 6.4vw, 1.85rem);
    margin-top: 10px;
    line-height: 1.28;
  }
  .lead {
    margin-top: 10px;
    font-size: 13px;
    line-height: 1.65;
  }
  .cta-row {
    margin-top: 14px;
    gap: 10px;
  }
  .btn {
    min-height: 44px;
    padding: 0 20px;
    font-size: 14px;
  }
  .pane-foot {
    display: none;
  }
}

/* 横屏手机 / 矮视口：左右分屏，纵向必须挤得下两个按钮 */
@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .pane-foot {
    display: none;
  }
  .display {
    font-size: clamp(1.15rem, 3.2vh, 1.8rem);
    margin-top: 8px;
  }
  .lead {
    margin-top: 8px;
    font-size: 12.5px;
    line-height: 1.55;
  }
  .cta-row {
    margin-top: 10px;
    gap: 8px;
  }
  .btn {
    min-height: 44px;
    padding: 0 16px;
    font-size: 13px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .btn,
  .btn span {
    transition-duration: 0.01ms;
  }
}
</style>