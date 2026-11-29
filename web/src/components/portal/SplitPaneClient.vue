<template>
  <!-- 右面板 · 现代多元画廊（Layer 0 锚定徽章/页脚/按钮；中间展示字轻呼吸微动效；五色风格胶囊纯装饰展示） -->
  <div class="pane-client">
    <div class="brand-row">
      <span class="modern-badge">
        <i aria-hidden="true"></i>
        <span class="eyebrow-latin">{{ $t('portal.clientKicker') }}</span>
      </span>
    </div>

    <div class="copy">
      <p class="eyebrow">{{ $t('portal.clientEyebrow') }}</p>
      <h2 class="modern">{{ $t('portal.clientTitle') }}</h2>
      <p class="lead">{{ $t('portal.clientLead') }}</p>

      <!-- 纯视觉氛围装饰（不可点、aria-hidden）：呼应右侧「现代多元画风」，不构成目录分类筛选入口 -->
      <div class="modern-tags" aria-hidden="true">
        <span v-for="tag in STYLE_TAGS" :key="tag.key" class="m-tag">
          <b :class="'m-dot--' + tag.tone"></b>
          <span>{{ $t(tag.key) }}</span>
        </span>
      </div>

      <div class="cta-row">
        <a class="btn btn-glow" href="/artists" @click.prevent="$emit('enter')">
          {{ $t('portal.clientCtaPrimary') }}<span aria-hidden="true">→</span>
        </a>
        <a class="btn btn-ghost-l" href="#portal-showcase" @click.prevent="$emit('showcase')">
          {{ $t('portal.clientCtaSecondary') }}
        </a>
      </div>
    </div>

    <div class="pane-foot">
      <p v-if="openCount !== null" class="tiny">
        <i class="live-dot" aria-hidden="true"></i>
        <span>
          {{ $t('portal.clientFootPrefix') }}
          <b class="num">{{ openCount }}</b>
          {{ $t('portal.clientFootSuffix') }}
        </span>
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  /** 接稿中的画师数；null = 还没拿到或失败 → 整条隐藏（首屏不因数据阻塞） */
  openCount: number | null
}>()
defineEmits<{ (e: 'enter'): void; (e: 'showcase'): void }>()

const STYLE_TAGS = [
  { key: 'portal.styleTag1', tone: 'coral' },
  { key: 'portal.styleTag2', tone: 'cyan' },
  { key: 'portal.styleTag3', tone: 'violet' },
  { key: 'portal.styleTag4', tone: 'jade' },
  { key: 'portal.styleTag5', tone: 'amber' }
] as const
</script>

<style scoped>
.pane-client {
  display: grid;
  grid-template-rows: auto 1fr auto;
  min-height: 100%;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--pt-on-night);
}

/* Layer 0：右上角现代徽章稳固不位移 */
.brand-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16px;
  width: 100%;
}
.modern-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.modern-badge i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: linear-gradient(135deg, #5fd1c4, #8b7ce8);
  flex: 0 0 auto;
}
.eyebrow-latin {
  font-size: 11px;
  letter-spacing: 0.16em;
  color: rgba(246, 244, 239, 0.8);
}

.copy {
  max-width: 100%;
  align-self: center;
}

.eyebrow {
  margin: 0;
  display: inline-block;
  font-size: 12px;
  letter-spacing: 0.24em;
  text-transform: uppercase;
  font-weight: 600;
  background: linear-gradient(90deg, #64e4d6 0%, #a598f7 55%, #f3a18f 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.modern {
  font-family: var(--font-body);
  font-size: clamp(1.5rem, 2.4vw, 2.35rem);
  line-height: 1.22;
  font-weight: 700;
  letter-spacing: -0.024em;
  margin-top: 12px;
  color: var(--pt-on-night);
}
.lead {
  margin-top: 16px;
  font-size: clamp(13.5px, 1.02vw, 15px);
  line-height: 1.78;
  text-wrap: pretty;
  color: var(--pt-on-night-dim);
}

/* 五色多元画风氛围胶囊（不可点） */
.modern-tags {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.m-tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border-radius: var(--r-pill);
  font-size: 11.5px;
  color: rgba(246, 244, 239, 0.84);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.11);
  transition: border-color 0.28s ease, background-color 0.28s ease;
}
.m-tag b {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  display: inline-block;
  flex: 0 0 auto;
}
.m-dot--coral { background: #ff9f7f; }
.m-dot--cyan { background: #64e4d6; }
.m-dot--violet { background: #b7a8ff; }
.m-dot--jade { background: #5fd1c4; }
.m-dot--amber { background: #f3c46b; }

.cta-row {
  margin-top: clamp(24px, 2.4vw, 28px);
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
  border-radius: var(--r-pill);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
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
.btn-glow {
  background: var(--pt-on-night);
  color: #12141c;
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.16),
    0 12px 32px -12px rgba(125, 110, 224, 0.62),
    0 8px 24px -12px rgba(95, 209, 196, 0.54);
}
.btn-ghost-l {
  background: rgba(255, 255, 255, 0.05);
  color: #e4e7f0;
  backdrop-filter: blur(8px);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.22);
}
.btn:focus-visible {
  outline: 2px solid var(--pt-jade-lite);
  outline-offset: 3px;
}

.pane-foot {
  width: 100%;
  display: flex;
  justify-content: flex-end;
  align-items: flex-end;
  gap: 16px;
  /* 右下角为全客户端统一浮窗（ClientFloatingActions）让位 104px */
  padding-right: 104px;
}
@media (max-width: 900px) {
  .pane-foot {
    padding-right: 96px;
  }
}
.tiny {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  letter-spacing: 0.06em;
  color: var(--pt-on-night-dim);
}
.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #5fd1c4;
  box-shadow: 0 0 10px rgba(95, 209, 196, 0.8);
  flex: 0 0 auto;
}
.num {
  font-weight: 600;
  color: #ffffff;
}

@media (hover: hover) {
  .btn-glow:hover {
    background: #ffffff;
    color: #12141c;
    box-shadow:
      0 0 0 1px rgba(95, 209, 196, 0.64),
      0 14px 38px -10px rgba(125, 110, 224, 0.82),
      0 10px 28px -10px rgba(95, 209, 196, 0.76);
  }
  .btn-ghost-l:hover {
    color: #ffffff;
    background: rgba(255, 255, 255, 0.11);
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.56);
  }
  .btn:hover span {
    transform: translateX(3px);
  }
}

/* 手机一次性入场编排（展示字轻起 + 5 枚彩色画风胶囊快速错峰亮起） */
@keyframes client-modern-rise {
  from {
    opacity: 0;
    transform: translate3d(0, 10px, 0);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}
@keyframes client-tag-pop {
  from {
    opacity: 0;
    transform: translate3d(0, 6px, 0);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}

@media (max-width: 820px) and (orientation: portrait) and (min-height: 501px) {
  .brand-row {
    display: none;
  }
  .modern {
    font-size: clamp(1.38rem, 6.2vw, 1.82rem);
    margin-top: 8px;
    line-height: 1.26;
  }
  .lead {
    margin-top: 8px;
    font-size: 12.5px;
    line-height: 1.62;
  }
  .modern-tags {
    margin-top: 8px;
    gap: 8px;
  }
  .m-tag {
    font-size: 10.5px;
    padding: 4px 8px;
    gap: 4px;
  }
  .cta-row {
    margin-top: 12px;
    gap: 8px;
    /* 右下角浮窗让位 60px */
    padding-right: 60px;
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

/* 英文矮竖屏（如 375×667）：英文两枚按钮会折成两行，收起装饰胶囊确保按钮不与左下「Scroll down」重叠 */
@media (max-width: 820px) and (orientation: portrait) and (max-height: 700px) {
  html[lang='en'] .modern-tags {
    display: none;
  }
}

@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .modern-tags,
  .brand-row {
    display: none;
  }
  .modern {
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
  .pane-foot {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .btn,
  .btn span,
  .copy,
  .eyebrow,
  .modern,
  .lead,
  .modern-tags,
  .m-tag {
    transition-duration: 0.01ms;
    animation: none;
  }
}
</style>
