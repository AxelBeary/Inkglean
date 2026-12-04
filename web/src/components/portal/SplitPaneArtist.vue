<template>
  <!-- 左面板 · 沉静纸墨工坊（Layer 0 锚定 Logo/朱砂印/页脚/按钮；中间展示字轻呼吸微动效） -->
  <div class="pane-artist">
    <span class="paper-colophon" aria-hidden="true">{{ $t('portal.artistColophon') }}</span>

    <div class="brand-row">
      <span class="brand">{{ $t('portal.brand') }}<em>{{ $t('portal.brandLatin') }}</em></span>
      <span class="seal" aria-hidden="true">{{ $t('portal.brandSeal') }}</span>
    </div>

    <div class="copy">
      <p class="eyebrow">{{ $t('portal.artistEyebrow') }}</p>
      <h1 class="display">
        <span v-for="(line, i) in titleLines" :key="i" class="title-line">{{ line }}</span>
      </h1>
      <p class="lead">{{ $t('portal.artistLead') }}</p>

      <!-- 纸墨方印小签（纯氛围装饰，aria-hidden，与右侧圆润五色胶囊形成方圆对仗） -->
      <div class="paper-tags" aria-hidden="true">
        <span v-for="tagKey in PAPER_TAGS" :key="tagKey" class="p-tag">
          <i></i>
          <span>{{ $t(tagKey) }}</span>
        </span>
      </div>

      <div class="cta-row">
        <a class="btn btn-ink" href="/for-artists" @click.prevent="$emit('enter')">
          {{ $t('portal.artistCtaPrimary') }}<span aria-hidden="true">→</span>
        </a>
        <!-- 卡面已拍板：「它是什么？」也进 /for-artists（先介绍再登录），非同页锚点 -->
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
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

defineEmits<{ (e: 'enter'): void }>()

const { t } = useI18n()

const PAPER_TAGS = [
  'portal.paperTag1',
  'portal.paperTag2',
  'portal.paperTag3',
  'portal.paperTag4'
] as const

/**
 * 中文在「排期，」后显式成块断行，避免「排/期」拆字；
 * 英文无全角逗号时保持一整行自然 balance，且 h1.text() 与词条原串逐字一致。
 */
const titleLines = computed(() => {
  const text = t('portal.artistTitle')
  const idx = text.indexOf('，')
  if (idx > 0 && idx < text.length - 1) {
    return [text.slice(0, idx + 1), text.slice(idx + 1)]
  }
  return [text]
})
</script>

<style scoped>
.pane-artist {
  position: relative;
  display: grid;
  grid-template-rows: auto 1fr auto;
  min-height: 100%;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--pt-ink);
}

/* 左侧线装竖排落款（Layer 0 锚定） */
.paper-colophon {
  position: absolute;
  left: -36px;
  top: 50%;
  transform: translateY(-50%);
  writing-mode: vertical-rl;
  font-family: var(--font-display);
  font-size: 11px;
  letter-spacing: 0.42em;
  color: color-mix(in srgb, var(--pt-ink) 38%, transparent);
  display: flex;
  align-items: center;
  gap: 12px;
  pointer-events: none;
  user-select: none;
}
.paper-colophon::before,
.paper-colophon::after {
  content: '';
  display: block;
  width: 1px;
  height: 36px;
  background: var(--pt-line);
  animation: colophon-breathe 7.5s ease-in-out infinite alternate;
}
.paper-colophon::after {
  animation-delay: 2.2s;
}
@keyframes colophon-breathe {
  0% { opacity: 0.45; transform: scaleY(0.88); }
  100% { opacity: 1; transform: scaleY(1); }
}

/* Layer 0：品牌行与双线朱砂印稳固不位移 */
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
  color: var(--pt-ink);
}
.brand em {
  font-style: normal;
  font-size: 10.5px;
  letter-spacing: 0.24em;
  color: var(--pt-ink-soft);
  margin-left: 8px;
}
.seal {
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--pt-seal);
  border-radius: var(--r-line);
  color: var(--pt-seal);
  font-family: var(--font-display);
  font-size: 19px;
  font-weight: 600;
  transform: rotate(-3.5deg);
  background: color-mix(in srgb, var(--pt-seal) 5%, transparent);
  box-shadow:
    inset 0 0 0 2px var(--pt-paper),
    inset 0 0 0 3px color-mix(in srgb, var(--pt-seal) 40%, transparent);
  transition: background-color 0.28s ease;
  animation: seal-breathe 6.5s ease-in-out 0.8s infinite alternate;
}
@keyframes seal-breathe {
  0% { background: color-mix(in srgb, var(--pt-seal) 4%, transparent); }
  100% { background: color-mix(in srgb, var(--pt-seal) 10%, transparent); }
}

.copy {
  max-width: 100%;
  align-self: center;
}

.eyebrow {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--pt-seal);
  font-family: var(--font-display);
  font-size: 13.5px;
  letter-spacing: 0.3em;
  font-weight: 500;
}
.eyebrow::before {
  content: '';
  width: 20px;
  height: 1px;
  background: var(--pt-seal);
  opacity: 0.72;
  transition: width 0.36s cubic-bezier(0.22, 1, 0.36, 1);
}

.display {
  text-wrap: balance;
  font-family: var(--font-display);
  font-size: clamp(1.6rem, 2.35vw, 2.5rem);
  line-height: 1.28;
  font-weight: 600;
  letter-spacing: 0.01em;
  margin-top: 16px;
  color: var(--pt-ink);
}
.title-line {
  display: block;
}
.lead {
  margin-top: 16px;
  font-size: clamp(13.5px, 1.02vw, 15px);
  line-height: 1.8;
  text-wrap: pretty;
  color: var(--pt-ink-soft);
}
.paper-tags {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.p-tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: var(--r-line);
  font-family: var(--font-display);
  font-size: 11.5px;
  letter-spacing: 0.08em;
  color: var(--pt-ink-soft);
  background: color-mix(in srgb, var(--hub-card, #ffffff) 62%, transparent);
  border: 1px solid color-mix(in srgb, var(--pt-ink) 14%, transparent);
}
.p-tag i {
  width: 4px;
  height: 4px;
  background: var(--pt-seal);
  opacity: 0.78;
  transform: rotate(45deg);
  flex: 0 0 auto;
}
.cta-row {
  margin-top: clamp(24px, 2.4vw, 32px);
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 0 24px;
  /* 纸墨微方角（呼应双线朱砂印 --r-line，与右侧全胶囊亮白按钮拉开风格反差） */
  border-radius: var(--r-line);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-decoration: none;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    color 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.12s ease;
}
.btn:active {
  transform: scale(0.97);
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
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--pt-ink) 26%, transparent);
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
  opacity: 0.72;
  color: var(--pt-ink-soft);
}

@media (hover: hover) {
  .btn-ink:hover {
    background: var(--pt-seal);
  }
  .btn-ghost:hover {
    box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--pt-ink) 64%, transparent);
  }
  .btn:hover span {
    transform: translateX(3px);
  }
}

/* 手机一次性入场编排（Logo 不动；纸墨展示字沉稳落位 + 朱砂印轻落） */
@keyframes artist-paper-settle {
  from {
    opacity: 0;
    transform: translate3d(0, 7px, 0);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}
@keyframes artist-seal-stamp {
  from {
    opacity: 0;
    transform: rotate(-3.5deg) scale(1.08);
  }
  to {
    opacity: 1;
    transform: rotate(-3.5deg) scale(1);
  }
}

@media (max-width: 1180px) {
  .paper-colophon {
    display: none;
  }
}

@media (max-width: 820px) and (orientation: portrait) and (min-height: 501px) {
  .paper-colophon {
    display: none;
  }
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
    margin-top: 8px;
    line-height: 1.28;
  }
  .lead {
    margin-top: 8px;
    font-size: 13px;
    line-height: 1.65;
  }
  .paper-tags {
    margin-top: 8px;
    gap: 8px;
  }
  .p-tag {
    font-size: 10.5px;
    padding: 4px 8px;
    gap: 4px;
  }
  .cta-row {
    margin-top: 12px;
    gap: 8px;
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

@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .paper-colophon,
  .paper-tags,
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
    margin-top: 8px;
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
  .btn span,
  .copy,
  .eyebrow,
  .display,
  .lead {
    transition-duration: 0.01ms;
    animation: none;
  }
  .seal,
  .paper-colophon::before,
  .paper-colophon::after {
    animation: none;
  }
}
</style>
