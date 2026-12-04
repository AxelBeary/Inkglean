<template>
  <!-- 双栏能力（为什么是拾绘）：编辑式 Bento 交互展台（左「对画师」4 条 / 右「对客户」4 条）。
       ⚠ REQ-044 拍板：只写已上线能力，未发布功能不得写成现在时。 -->
  <section id="why" class="why" aria-labelledby="why-title">
    <div class="why-head portal-reveal">
      <div>
        <p class="kicker">{{ $t('portal.why.kicker') }}</p>
        <h2 id="why-title" class="sec-title">{{ $t('portal.why.title') }}</h2>
      </div>
      <p class="why-note">{{ $t('portal.why.stageIntro') }}</p>
    </div>

    <div class="two-col">
      <!-- 对画师 Bento -->
      <div class="col col--artist portal-reveal" style="--reveal-delay: 60ms">
        <div class="col-head">
          <p class="col-h col-h--artist">{{ $t('portal.why.artistHead') }}</p>
          <span class="col-meta">{{ $t('portal.why.artistMeta') }}</span>
        </div>

        <div class="mini-stage">
          <div class="mini-stage__head">
            <span>{{ $t('portal.why.artistStageLabel') }}</span>
            <span class="mini-stage__num">{{ artistStage + 1 }} / {{ ARTIST_STAGES.length }}</span>
          </div>
          <div class="stage-pills" role="group" :aria-label="$t('portal.why.artistStageLabel')">
            <button
              v-for="(s, idx) in ARTIST_STAGES"
              :key="s.key"
              type="button"
              class="stage-pill"
              :class="{ 'is-active': artistStage === idx }"
              :aria-pressed="artistStage === idx ? 'true' : 'false'"
              @click="artistStage = idx"
            >
              {{ $t(s.key) }}
            </button>
          </div>
          <div class="mini-bar" aria-hidden="true">
            <div class="mini-bar__fill mini-bar__fill--artist" :style="{ width: `${ARTIST_STAGES[artistStage].pct}%` }"></div>
          </div>
          <p class="mini-stage__hint">{{ $t(ARTIST_STAGES[artistStage].hintKey) }}</p>
        </div>

        <ul class="list">
          <li v-for="item in COLUMNS[0].items" :key="item.titleKey">
            <div>
              <b>{{ $t(item.titleKey) }}</b>
              <p>{{ $t(item.descKey) }}</p>
            </div>
          </li>
        </ul>
      </div>

      <!-- 对客户 Bento -->
      <div class="col col--client portal-reveal" style="--reveal-delay: 140ms">
        <div class="col-head">
          <p class="col-h col-h--client">{{ $t('portal.why.clientHead') }}</p>
          <span class="col-meta">{{ $t('portal.why.clientMeta') }}</span>
        </div>

        <div class="mini-stage">
          <div class="mini-stage__head">
            <span>{{ $t('portal.why.clientStageLabel') }}</span>
            <span class="mini-stage__badge">{{ $t(CLIENT_STAGES[clientStage].badgeKey) }}</span>
          </div>
          <div class="stage-pills" role="group" :aria-label="$t('portal.why.clientStageLabel')">
            <button
              v-for="(s, idx) in CLIENT_STAGES"
              :key="s.key"
              type="button"
              class="stage-pill stage-pill--client"
              :class="{ 'is-active': clientStage === idx }"
              :aria-pressed="clientStage === idx ? 'true' : 'false'"
              @click="clientStage = idx"
            >
              {{ $t(s.key) }}
            </button>
          </div>
          <div class="mini-bar" aria-hidden="true">
            <div class="mini-bar__fill mini-bar__fill--client" :style="{ width: `${CLIENT_STAGES[clientStage].pct}%` }"></div>
          </div>
          <p class="mini-stage__hint">{{ $t(CLIENT_STAGES[clientStage].hintKey) }}</p>
        </div>

        <ul class="list">
          <li v-for="item in COLUMNS[1].items" :key="item.titleKey">
            <div>
              <b>{{ $t(item.titleKey) }}</b>
              <p>{{ $t(item.descKey) }}</p>
            </div>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'

const artistStage = ref(2)
const clientStage = ref(1)

const ARTIST_STAGES = [
  { key: 'common.orderStatus.pending', pct: 16, hintKey: 'portal.why.artistHint1' },
  { key: 'common.orderStatus.confirmed', pct: 33, hintKey: 'portal.why.artistHint2' },
  { key: 'common.orderStatus.wip', pct: 55, hintKey: 'portal.why.artistHint3' },
  { key: 'common.orderStatus.revision', pct: 72, hintKey: 'portal.why.artistHint4' },
  { key: 'common.orderStatus.done', pct: 88, hintKey: 'portal.why.artistHint5' },
  { key: 'common.orderStatus.delivered', pct: 100, hintKey: 'portal.why.artistHint6' }
] as const

const CLIENT_STAGES = [
  { key: 'portal.why.clientStep1', pct: 25, badgeKey: 'portal.why.clientBadge1', hintKey: 'portal.why.clientHint1' },
  { key: 'portal.why.clientStep2', pct: 60, badgeKey: 'portal.why.clientBadge2', hintKey: 'portal.why.clientHint2' },
  { key: 'portal.why.clientStep3', pct: 100, badgeKey: 'portal.why.clientBadge3', hintKey: 'portal.why.clientHint3' }
] as const

const COLUMNS = [
  {
    key: 'artist',
    headKey: 'portal.why.artistHead',
    items: [
      { titleKey: 'portal.why.artistScheduleTitle', descKey: 'portal.why.artistScheduleDesc' },
      { titleKey: 'portal.why.artistFlowTitle', descKey: 'portal.why.artistFlowDesc' },
      { titleKey: 'portal.why.artistMoneyTitle', descKey: 'portal.why.artistMoneyDesc' },
      { titleKey: 'portal.why.artistShowcaseTitle', descKey: 'portal.why.artistShowcaseDesc' }
    ]
  },
  {
    key: 'client',
    headKey: 'portal.why.clientHead',
    items: [
      { titleKey: 'portal.why.clientOrderTitle', descKey: 'portal.why.clientOrderDesc' },
      { titleKey: 'portal.why.clientTrackTitle', descKey: 'portal.why.clientTrackDesc' },
      { titleKey: 'portal.why.clientDownloadTitle', descKey: 'portal.why.clientDownloadDesc' },
      { titleKey: 'portal.why.clientGuestbookTitle', descKey: 'portal.why.clientGuestbookDesc' }
    ]
  }
] as const
</script>

<style scoped>
.why {
  padding: clamp(56px, 6vw, 88px) 0;
  border-top: 1px solid var(--border-color);
  scroll-margin-top: 80px;
}
.why-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}
.kicker {
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--color-danger);
  font-weight: 600;
}
.sec-title {
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 2.5vw, 2.1rem);
  line-height: 1.32;
  font-weight: 600;
  margin-top: 12px;
  max-width: 26ch;
  color: var(--text-primary);
}
.why-note {
  font-size: 13px;
  color: var(--text-secondary);
  max-width: 34ch;
  line-height: 1.75;
}
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
  gap: 20px;
  margin-top: 32px;
}
.col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: clamp(20px, 2.6vw, 28px);
  border-radius: var(--r-card);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  box-shadow: var(--shadow-card);
  transition: border-color var(--dur-mid) var(--ease-out), box-shadow var(--dur-mid) var(--ease-out);
}
.col:hover {
  border-color: var(--border-color-strong);
  box-shadow: var(--shadow-pop);
}
.col--artist {
  background:
    radial-gradient(80% 50% at 100% 0%, color-mix(in srgb, var(--color-danger) 7%, transparent), transparent 65%),
    var(--bg-card);
}
.col--client {
  background:
    radial-gradient(80% 50% at 100% 0%, color-mix(in srgb, var(--color-primary) 8%, transparent), transparent 65%),
    var(--bg-card);
}
.col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.col-h {
  font-size: 11px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  font-weight: 700;
}
.col-h--artist { color: var(--color-danger); }
.col-h--client { color: var(--color-primary); }
.col-meta {
  font-size: 12px;
  color: var(--text-secondary);
}

.mini-stage {
  padding: 16px;
  border-radius: var(--r-card);
  border: 1px solid var(--border-color);
  background: var(--paper, var(--bg-page));
}
.mini-stage__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 12px;
}
.mini-stage__num {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
}
.mini-stage__badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--color-primary);
  font-weight: 600;
}
.stage-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.stage-pill {
  padding: 4px 12px;
  min-height: 32px;
  border-radius: var(--r-pill);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--dur-fast), color var(--dur-fast), border-color var(--dur-fast);
}
.stage-pill:hover {
  border-color: var(--border-color-strong);
  color: var(--text-primary);
}
.stage-pill.is-active {
  background: var(--text-primary);
  border-color: var(--text-primary);
  color: var(--bg-card);
}
.stage-pill--client.is-active {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--bg-card);
}
.mini-bar {
  margin-top: 12px;
  height: 6px;
  border-radius: var(--r-pill);
  background: var(--border-color);
  overflow: hidden;
}
.mini-bar__fill {
  height: 100%;
  border-radius: var(--r-pill);
  transition: width 0.42s var(--ease-out);
}
.mini-bar__fill--artist { background: var(--color-danger); }
.mini-bar__fill--client { background: var(--color-primary); }
.mini-stage__hint {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  min-height: 20px;
}

.list {
  list-style: none;
  display: grid;
  gap: 8px;
}
.list li {
  display: flex;
  gap: 12px;
  padding: 12px 16px;
  border-radius: var(--r-card);
  border: 1px solid transparent;
  background: color-mix(in srgb, var(--paper2, var(--bg-inset)) 55%, transparent);
  transition: background-color var(--dur-fast), border-color var(--dur-fast), transform var(--dur-fast) var(--ease-out);
}
.list li:hover {
  background: var(--paper, var(--bg-page));
  border-color: var(--border-color);
  transform: translate3d(3px, 0, 0);
}
.list li::before {
  content: '';
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--pal-text) 34%, transparent);
  margin-top: 8px;
}
.list li b {
  font-size: 14.5px;
  font-weight: 600;
  display: block;
  color: var(--text-primary);
}
.list li p {
  margin-top: 4px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}

@media (max-width: 820px) {
  .why { padding: 44px 0; }
  .sec-title { font-size: 1.3rem; }
  .stage-pill { min-height: 36px; }
}
@media (prefers-reduced-motion: reduce) {
  .col,
  .mini-bar__fill,
  .list li,
  .stage-pill {
    transition-duration: 0.01ms;
  }
  .list li:hover { transform: none; }
}
</style>
