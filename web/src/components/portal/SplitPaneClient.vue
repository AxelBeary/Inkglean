<template>
  <!-- 右面板 · 现代「我要约稿」（设计稿 home.html:34-52）。
       「此刻 N 位画师接稿中」是首屏唯一的**数据依赖**：加载失败/为空就整条隐藏，绝不阻塞首屏。 -->
  <div class="pane-client">
    <div class="brand-row">
      <span class="tiny eyebrow-latin">{{ $t('portal.clientKicker') }}</span>
    </div>

    <div class="copy">
      <p class="eyebrow">{{ $t('portal.clientEyebrow') }}</p>
      <h2 class="modern">{{ $t('portal.clientTitle') }}</h2>
      <p class="lead">{{ $t('portal.clientLead') }}</p>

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
        {{ $t('portal.clientFootPrefix') }}
        <b class="num">{{ openCount }}</b>
        {{ $t('portal.clientFootSuffix') }}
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
</script>

<style scoped>
.pane-client {
  display: grid;
  grid-template-rows: auto 1fr auto;
  /* 撑满父级网格行（.pane-inner 的 1fr 行）：height:100% 在 grid 行里等于 auto，会被压成内容高，
     桌面首屏于是堆在顶部、页脚也跟着上浮。min-height:100% 才是「至少撑满这一行」 */
  min-height: 100%;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--pt-on-night);
}
.brand-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16px;
  width: 100%;
}
.eyebrow-latin {
  letter-spacing: 0.3em;
}
.copy {
  max-width: 100%;
  align-self: center;
}
.eyebrow {
  margin: 0;
  color: var(--pt-jade-lite);
  opacity: 0.92;
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  font-weight: 500;
}
.modern {
  font-family: var(--font-body);
  font-size: clamp(1.45rem, 2.3vw, 2.2rem);
  line-height: 1.22;
  font-weight: 700;
  letter-spacing: -0.02em;
  margin-top: 14px;
  color: var(--pt-on-night);
}
.lead {
  margin-top: 16px;
  font-size: clamp(13.5px, 1.02vw, 15px);
  line-height: 1.78;
  text-wrap: pretty;
  color: var(--pt-on-night-dim);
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
.btn-glow {
  background: var(--pt-on-night);
  color: #14120f;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.1), 0 8px 30px -12px rgba(84, 179, 168, 0.55);
}
.btn-ghost-l {
  background: transparent;
  color: var(--pt-on-night-dim);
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
  /*
     右下角有全客户端统一浮窗（ClientFloatingActions，fixed right:16 bottom:16，80×50）。
     这行小字正好落在它的水平范围内（实测两者相交 53px），所以给右侧留出让位：
     80 + 16 边距 + 8 呼吸 = 104。数字由实拍实测得出，不是拍的。
  */
  padding-right: 104px;
}
/* 窄屏（≤820px 左右分屏档）浮窗仍在，但内容列本来就窄，改由面板底部让位 */
@media (max-width: 900px) {
  .pane-foot {
    padding-right: 96px;
  }
}
.tiny {
  font-size: 11.5px;
  letter-spacing: 0.06em;
  color: var(--pt-on-night-dim);
  opacity: 0.7;
}
.num {
  font-weight: 600;
  color: #cfc8be;
}

@media (hover: hover) {
  .btn-glow:hover {
    background: var(--pt-jade);
    color: #fff;
    box-shadow: 0 0 0 1px rgba(84, 179, 168, 0.5), 0 10px 36px -10px rgba(84, 179, 168, 0.75);
  }
  .btn-ghost-l:hover {
    color: var(--pt-on-night);
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.6);
  }
  .btn:hover span {
    transform: translateX(3px);
  }
}

@media (max-width: 820px) and (orientation: portrait) and (min-height: 501px) {
  .eyebrow-latin {
    font-size: 11px;
    letter-spacing: 0.26em;
  }
  .modern {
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
  /*
     右下角浮窗（fixed，44×44 + 16 边距）压在客户面板底部这片区域。
     按钮排到这里时必须让开它的列，否则长文案（英文 "See the works first"）会钻到浮窗下面
     ——实测 390×844 / en 时右端到 364px，浮窗左沿 330px，相交 34px。
     让位宽度取 60px：375 宽下两枚按钮合计 268px，可用 275px → 仍并肩（与视觉稿一致）；
     更窄或英文长文案时自然换行，不裁字、不压浮窗。
  */
  .cta-row {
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

@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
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
    margin-top: 10px;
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
  .btn span {
    transition-duration: 0.01ms;
  }
}
</style>