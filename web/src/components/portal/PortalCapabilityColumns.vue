<template>
  <!-- 双栏能力（为什么是拾绘）：左「对画师」4 条 / 右「对客户」4 条。
       ⚠ REQ-044 拍板：**只写已上线能力**，未发布功能不得写成现在时。
       本批每条都在仓库里核过实现（证据见 CAPABILITIES 注释），没有一条是「计划中」。 -->
  <section class="why" aria-labelledby="why-title">
    <p class="kicker">{{ $t('portal.why.kicker') }}</p>
    <h2 id="why-title" class="sec-title">{{ $t('portal.why.title') }}</h2>

    <div class="two-col">
      <div v-for="col in COLUMNS" :key="col.headKey" class="col">
        <p class="col-h" :class="'col-h--' + col.key">{{ $t(col.headKey) }}</p>
        <ul class="list">
          <li v-for="item in col.items" :key="item.titleKey">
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
/**
 * 四条一组的单一事实源。
 *
 * 选材依据（**全部为已上线实现，逐条核实过**，不是「计划中」）：
 *   对画师
 *     · 排期看板   web/src/views/artist/QueueBoard.vue:200（vuedraggable 拖拽即发新序 ID 列表）
 *     · 订单全流程 web/src/constants/order.ts:12-20（pending→confirmed→wip→revision→done→delivered 七态）
 *     · 收款记账   web/src/api/modules/artist.ts:197/200（getPayments / addPayment）、
 *                  components/artist/order/PaymentPanel.vue:37-38（收入与退款正负号都在一页）
 *     · 公开展示位 ⚠ **本条只描述「画师主页 /artist/:subdomain 的公开作品与价目」**
 *                  （api/modules/artist-public.ts:23 getPublicGallery、:14 getPricing），
 *                  **不指**本卡的首页运营展示位——那是管理员精选（B1 卡），不是画师自助功能。
 *                  措辞已按此收窄，不许扩写成「被选中就排到首页最前面」（未上线）。
 *   对客户
 *     · 自助下单   web/src/views/client/OrderForm.vue + api/modules/order.ts:22（POST /orders）
 *     · 凭链接查单 web/src/views/client/TrackOrder.vue:90-101（排队位次）、
 *                  api/modules/order.ts:25（令牌走 x-order-token，无需注册账号）
 *     · 一次性下载 web/src/composables/useOneTimeDownload.ts:19/42（download-start / download-confirm，锁定后需再许可）
 *     · 留言板     web/src/views/client/ArtistHome.vue + artist/GuestbookManage.vue:22-26（pending/approved 审核两态）
 */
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
  padding: clamp(48px, 5vw, 72px) 0;
  border-top: 1px solid var(--border-color);
}
.kicker {
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--color-danger);
  font-weight: 500;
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
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: clamp(24px, 4vw, 48px);
  margin-top: 28px;
}
.col-h {
  font-size: 11px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  font-weight: 600;
}
.col-h--artist { color: var(--color-danger); }
.col-h--client { color: var(--color-primary); }
.list {
  list-style: none;
  margin-top: 16px;
  border-top: 1px solid var(--border-color);
}
.list li {
  display: flex;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--border-color);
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
  line-height: 1.58;
  color: var(--text-secondary);
}
@media (max-width: 820px) {
  .why { padding: 44px 0; }
  .sec-title { font-size: 1.3rem; }
}
</style>
