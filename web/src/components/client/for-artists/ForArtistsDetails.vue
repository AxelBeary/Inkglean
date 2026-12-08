<template>
  <!-- 「这些小事，也替你想到了」（2026-12-08 P4）：只陈列 v1.2.0 已发布的后台细节，不做交互；
       每条出处见 DETAIL_GROUPS 注释，改文案前先回代码核实仍成立 -->
  <section id="details" class="fa-sec fa-details-sec" aria-labelledby="details-title">
    <div class="fa-narrow">
      <div class="portal-reveal">
        <p class="fa-eyebrow">{{ $t('forArtists.details.eyebrow') }}</p>
        <h2 id="details-title" class="fa-h2">{{ $t('forArtists.details.title') }}</h2>
        <p class="fa-sub">{{ $t('forArtists.details.sub') }}</p>
      </div>
      <div class="dt-grid">
        <article
          v-for="(g, gi) in DETAIL_GROUPS"
          :key="g.label"
          class="dt-group portal-reveal"
          :style="{ '--reveal-delay': `${gi * 70}ms` }"
        >
          <h3 class="dt-label"><b aria-hidden="true">{{ String(gi + 1).padStart(2, '0') }}</b>{{ $t(g.label) }}</h3>
          <ul class="dt-list">
            <li v-for="n in g.items" :key="n" class="dt-item">
              <strong>{{ $t(`forArtists.details.i${n}t`) }}</strong>
              <span>{{ $t(`forArtists.details.i${n}d`) }}</span>
            </li>
          </ul>
        </article>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 出处（2026-12-08 核对，均在 v1.2.0 标签内）：
 *  1 settings.slotHint  2 settings.quotaHint  3 settings.autoPromote / hideQueuePosition
 *  4 CancelUndoToast + errors.CANCEL_UNDO_EXPIRED(5 秒) + orderDetail.cancelPaidConfirm
 *  5 orderDetail.paymentRevoke + track.overpaid  6 discount.maxUsesLabel / colExpiry
 *  7 preview.visibleToClient  8 revision.* + orderForm.freeRevisionsIncluded  9 orderDetail.regenerateToken*
 *  10 orderDetail.reorder*  11 queue.tlDrag*（拖拽撤销 toast）  12 settings.announcementExpires* / codeHint
 * 未收录：过程稿「双版对比/卷帘」（2026-12-05 D2，未进发布标签，按 REQ-044 拍板 2 不写现在时）
 */
const DETAIL_GROUPS = [
  { label: 'forArtists.details.g1', items: [1, 2, 3] },
  { label: 'forArtists.details.g2', items: [4, 5, 6] },
  { label: 'forArtists.details.g3', items: [7, 8, 9] },
  { label: 'forArtists.details.g4', items: [10, 11, 12] }
] as const
</script>

<style scoped>
.fa-details-sec {
  padding: clamp(48px, 6vw, 84px) 0;
  border-bottom: 1px solid var(--portal-line);
}
.fa-narrow {
  max-width: var(--portal-narrow);
  margin: 0 auto;
  padding: 0 clamp(16px, 4vw, 40px);
  width: 100%;
  box-sizing: border-box;
}
.fa-eyebrow { font-size: 11px; letter-spacing: 0.34em; text-transform: uppercase; color: var(--portal-seal); font-weight: 600; }
.fa-h2 { margin-top: 12px; font-family: var(--font-display); font-size: clamp(1.4rem, 2.5vw, 2rem); line-height: 1.34; font-weight: 600; color: var(--portal-ink); text-wrap: balance; }
.fa-sub { margin-top: 8px; font-size: 13.5px; line-height: 1.75; color: var(--portal-ink-soft); max-width: 52ch; }
.dt-grid { margin-top: 28px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.dt-group { padding: 20px; border-radius: var(--r-card); border: 1px solid var(--portal-line); background: var(--portal-surface); }
.dt-label { display: flex; align-items: baseline; gap: 8px; font-family: var(--font-display); font-size: 15px; font-weight: 600; color: var(--portal-ink); }
.dt-label b { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--portal-seal); }
.dt-list { list-style: none; margin-top: 12px; display: grid; gap: 12px; }
.dt-item { display: grid; gap: 4px; padding-left: 12px; border-left: 2px solid color-mix(in srgb, var(--portal-jade) 40%, var(--portal-line)); }
.dt-item strong { font-size: 13px; color: var(--portal-ink); }
.dt-item span { font-size: 12.5px; line-height: 1.7; color: var(--portal-ink-soft); }
@media (max-width: 760px) { .dt-grid { grid-template-columns: 1fr; } }
</style>
