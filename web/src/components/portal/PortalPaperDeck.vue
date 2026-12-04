<template>
  <!-- 左侧「纸墨工坊」案头手账笺（纯视觉氛围装饰，aria-hidden，与右侧 PortalStyleDeck 1:1 对仗）。
       外层随 --pt-shift 平移绝不越过斜缝，内层承载静置纸墨微息动画，与悬停收放完全解耦。 -->
  <div class="paper-deck" aria-hidden="true">
    <div class="paper-note pn-1">
      <div class="paper-note__inner">
        <div class="pn-head">
          <span>{{ $t('portal.paperNoteQueue') }}</span>
          <span class="pn-stamp">{{ $t('portal.paperNoteDrawing') }}</span>
        </div>
        <div class="pn-bars">
          <div class="pn-bar-row">
            <span>{{ $t('portal.paperNoteBar1') }}</span>
            <div class="pn-track"><div class="pn-fill pn-fill--jade"></div></div>
          </div>
          <div class="pn-bar-row">
            <span>{{ $t('portal.paperNoteBar2') }}</span>
            <div class="pn-track"><div class="pn-fill pn-fill--seal"></div></div>
          </div>
          <div class="pn-bar-row">
            <span>{{ $t('portal.paperNoteBar3') }}</span>
            <div class="pn-track"><div class="pn-fill pn-fill--full"></div></div>
          </div>
        </div>
      </div>
    </div>

    <div class="paper-note pn-3">
      <div class="paper-note__inner">
        <div class="pn-head">
          <span>{{ $t('portal.paperNoteFlow') }}</span>
          <span class="pn-stamp pn-stamp--jade">{{ $t('portal.paperNoteSync') }}</span>
        </div>
        <div class="pn-steps">
          <span><i class="pn-dot pn-dot--open"></i>{{ $t('portal.paperNoteStep1') }}</span>
          <span>→</span>
          <span><i class="pn-dot pn-dot--seal"></i>{{ $t('portal.paperNoteStep2') }}</span>
          <span>→</span>
          <span><i class="pn-dot pn-dot--jade"></i>{{ $t('portal.paperNoteStep3') }}</span>
        </div>
      </div>
    </div>

    <div class="paper-note pn-2">
      <div class="paper-note__inner">
        <div class="pn-head">
          <span>{{ $t('portal.paperNoteLedger') }}</span>
          <span class="pn-stamp pn-stamp--jade">{{ $t('portal.paperNoteChecked') }}</span>
        </div>
        <div class="pn-ledger">
          <div class="pn-ledger-row">
            <span>{{ $t('portal.paperNoteDeposit') }}</span>
            <span class="pn-ledger-num">+¥400</span>
          </div>
          <div class="pn-ledger-row">
            <span>{{ $t('portal.paperNoteBalance') }}</span>
            <span class="pn-ledger-num">+¥600</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.paper-deck {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: 50vw;
  z-index: 3;
  pointer-events: none;
  overflow: hidden;
  transform: translate3d(var(--pt-shift, 0vw), 0, 0);
  transition: transform var(--pt-dur, 0.54s) var(--pt-ease, cubic-bezier(0.22, 1, 0.36, 1));
  will-change: transform;
}
.paper-note {
  position: absolute;
  will-change: transform, opacity;
  transition: transform 0.56s var(--pt-ease, cubic-bezier(0.22, 1, 0.36, 1)), opacity 0.44s var(--pt-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.paper-note__inner {
  border-radius: var(--r-line);
  border: 1px solid color-mix(in srgb, var(--pt-ink) 13%, transparent);
  background: color-mix(in srgb, var(--hub-card, var(--bg-card)) 82%, var(--pt-paper));
  box-shadow:
    0 1px 2px rgba(38, 33, 29, 0.05),
    0 14px 32px -18px rgba(38, 33, 29, 0.22);
  padding: 12px 16px;
  color: var(--pt-ink);
  will-change: transform;
  transition: border-color 0.36s ease, box-shadow 0.4s ease;
}
.pn-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px dashed color-mix(in srgb, var(--pt-ink) 14%, transparent);
  font-family: var(--font-display);
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--pt-ink-soft);
}
.pn-stamp {
  font-size: 10px;
  padding: 0 4px;
  border-radius: var(--r-line);
  border: 1px solid color-mix(in srgb, var(--pt-seal) 55%, transparent);
  color: var(--pt-seal);
  letter-spacing: 0.08em;
  white-space: nowrap;
}
.pn-stamp--jade {
  border-color: color-mix(in srgb, var(--pt-jade) 55%, transparent);
  color: var(--pt-jade);
}
.pn-bars {
  display: grid;
  gap: 8px;
  margin-top: 8px;
}
.pn-bar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  color: var(--pt-ink-soft);
}
.pn-track {
  flex: 1;
  height: 4px;
  border-radius: var(--r-line);
  background: color-mix(in srgb, var(--pt-ink) 9%, transparent);
  overflow: hidden;
}
.pn-fill {
  height: 100%;
  border-radius: var(--r-line);
}
.pn-fill--jade { width: 76%; background: var(--pt-jade); }
.pn-fill--seal { width: 45%; background: var(--pt-seal); }
.pn-fill--full { width: 92%; background: var(--st-full, #966c0a); }

.pn-steps {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  margin-top: 8px;
  font-size: 10.5px;
  color: var(--pt-ink-soft);
  white-space: nowrap;
}
.pn-steps span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.pn-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  flex: 0 0 auto;
}
.pn-dot--open { background: var(--st-open, #2f7d54); }
.pn-dot--seal { background: var(--pt-seal); }
.pn-dot--jade { background: var(--pt-jade); }

.pn-ledger {
  display: grid;
  gap: 8px;
  margin-top: 8px;
  font-size: 10.5px;
  color: var(--pt-ink-soft);
}
.pn-ledger-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.pn-ledger-num {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--pt-ink);
  font-weight: 600;
}

.pn-1 {
  top: 76px;
  right: 7.5vw;
  width: 180px;
  opacity: 0.8;
  transform: translate3d(0, 0, 0) rotate(-2.2deg);
  transition-delay: 0ms;
}
.pn-2 {
  bottom: 84px;
  right: 9.2vw;
  width: 172px;
  opacity: 0.76;
  transform: translate3d(0, 0, 0) rotate(2.4deg);
  transition-delay: 45ms;
}
.pn-3 {
  top: 208px;
  right: 5.8vw;
  width: 184px;
  opacity: 0.68;
  transform: translate3d(0, 0, 0) rotate(1.4deg);
  transition-delay: 80ms;
}

@keyframes paper-float-a {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, -4px, 0); }
}
@keyframes paper-float-b {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, 4px, 0); }
}
.pn-1 .paper-note__inner { animation: paper-float-a 7.8s ease-in-out infinite; }
.pn-2 .paper-note__inner { animation: paper-float-b 8.6s ease-in-out 1.1s infinite; }
.pn-3 .paper-note__inner { animation: paper-float-a 8.2s ease-in-out 0.5s infinite; }

@media (max-width: 1260px), (max-height: 500px) {
  .paper-deck { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .paper-deck,
  .paper-note,
  .paper-note__inner {
    transition-duration: 0.01ms;
    animation: none;
  }
}
</style>
