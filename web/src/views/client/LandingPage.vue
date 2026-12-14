<template>
  <!-- 根域名 Landing（B3/B4 合批后的薄壳）。
       首屏 = PortalSplit（左右折痕分屏，零数据依赖）；下滑区 = 作品墙 → 双栏能力 → 开源条。
       ⚠ 本文件必须保持「薄壳」：只做拼装与路由，业务逻辑下沉到 components/portal/。
       路由 / import 路径不变：router/index.ts 直接 import 本文件。 -->
  <div ref="landingRef" class="landing portal-scope">
    <ClientFloatingActions />
    <PortalFloatingNav />

    <!-- 首屏（B3）：左右折痕分屏。零数据依赖——标题/副句/按钮全是静态文案，
         JS 一到就画出来；右面板那句「此刻 N 位画师接稿中」是唯一的数据依赖，失败即隐藏。 -->
    <PortalSplit :cards="heroCards" @enter="onEnter" @open="openArtist">
      <template #artist>
        <SplitPaneArtist @enter="onEnter('artist')" @login="go('/login')" />
      </template>
      <template #client>
        <SplitPaneClient
          :open-count="paneOpenCount"
          @enter="onEnter('client')"
          @showcase="scrollToShowcase"
        />
      </template>
    </PortalSplit>

    <main class="landing-main">
      <!-- ══ 下滑区（B4）：作品墙 → 双栏能力 → 开源条 ══
           已拍板「展示位往主页下滑放」，分流区一个画师都不放。
           这一段承担 3~4 屏的滚动纵深（制作人：现有原型页面有点短）。

           ⚠️ 2026-11-29 一号裁决（A 方案）：原「画师目录」区 #artist-directory **已撤除**。
             依据：冻结视觉稿 design/preview/home.html 实测页序为
               :11 hero → :60 #showcase → :106 双栏能力 → :135 开源条 → :152 footer
             且 grep -E "artist-directory|artist-grid|LandingArtistCard" = **0 命中**。
             即定稿版面本来就没有目录区 —— 撤除是「向设计稿收敛」，不是砍已拍板内容。
             它原先承担的职能移交：作品墙（列可约画师）+ 底部「查看全部画师 →」。
             组件 LandingArtistCard.vue / LandingArtistSkeleton.vue 文件保留不删
             （B3 卡「旧组件先并存」口径），仅本页不再引用。 -->
      <PortalShowcaseWall
        :items="showcase.items.value"
        :loading="showcase.loading.value"
        :error="showcase.error.value"
        @retry="showcase.load"
      />

      <PortalCapabilityColumns />

      <PortalOpenSourceStrip :version="githubVersion.result.value" :loading="githubVersion.loading.value" />

      <!-- ⚠ LandingArtistBanner 的正文是 REQ-044:27 A 项第一层定稿话术，逐字照抄，
           改一个标点都要重新拍板。本卡只**换位置**（原紧贴目录之后，现压到开源条下方），
           组件与文案一字未动。 -->
      <LandingArtistBanner />

      <Disclaimer />
    </main>

    <footer class="landing-footer">
      <!-- REQ-042: 隐私/条款 + 举报入口（页脚底部） -->
      <ComplianceFooterLinks />
      <p>{{ $t('common.footer') }}</p>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { usePortalShowcase, useGithubVersion } from '../../composables/usePortalShowcase'
import { usePortalReveal } from '../../composables/usePortalReveal'
import ClientFloatingActions from '../../components/client/ClientFloatingActions.vue'
import LandingArtistBanner from '../../components/client/LandingArtistBanner.vue'
import PortalFloatingNav from '../../components/portal/PortalFloatingNav.vue'
import PortalShowcaseWall from '../../components/portal/PortalShowcaseWall.vue'
import PortalCapabilityColumns from '../../components/portal/PortalCapabilityColumns.vue'
import PortalOpenSourceStrip from '../../components/portal/PortalOpenSourceStrip.vue'
import Disclaimer from '../../components/Disclaimer.vue'
import ComplianceFooterLinks from '../../components/client/ComplianceFooterLinks.vue'

import PortalSplit from '../../components/portal/PortalSplit.vue'
import SplitPaneArtist from '../../components/portal/SplitPaneArtist.vue'
import SplitPaneClient from '../../components/portal/SplitPaneClient.vue'
import { PORTAL_MEMORY_KEY, type PortalSide } from '../../components/portal/types'
import { safeSetItem } from '../../utils/storage'

const landingRef = ref<HTMLElement | null>(null)
usePortalReveal(landingRef)

/**
 * 主页只负责把三块下滑区数据拉起来，自身不持有画师列表。
 *
 * 2026-11-29 一号裁决 A：原「画师目录」区撤除后，本页不再调 /api/artists ——
 * 那一份数据由作品墙（/api/public/showcase）与本页底部「全部画师」入口各自负责。
 * i18n 键（landing.directoryTitle / noArtists / emptyDesc / errorDesc / loadingArtists…）
 * **一律保留不删**：B5（全部画师页）正在复用同一组键，删了会打断它。
 */
/** 下滑区两路数据：各自独立结算（版本号挂了不影响展示位，反之亦然） */
const showcase = usePortalShowcase()
const githubVersion = useGithubVersion()

const router = useRouter()

/** 喂给右面板小字的数字：没拿到数据（加载中/失败/空）→ null，整条隐藏，不写 0 骗人。
 *  数据源改用作品墙的 showcase 列表（原 /api/artists 目录区已撤）。 */
const paneOpenCount = computed(() => {
  if (showcase.loading.value || showcase.error.value) return null
  const items = showcase.items.value
  if (!items || items.length === 0) return null
  const open = items.filter((a) => a.status === 'open').length
  return open
})

/** 右栏画师卡 = 展示位里有代表作的画师（顺序即后台编排的次序；没图的画师不占卡位） */
const heroCards = computed(() => showcase.items.value.filter((it) => it.cover !== null))

function openArtist(subdomain: string): void {
  go(`/artist/${encodeURIComponent(subdomain)}`)
}

function go(path: string): void {
  // 记忆已由 PortalSplit 在 emit 之前写好（safe 封装），这里只管导航
  router.push(path)
}

/** PortalSplit 的「进某侧」统一出口：面板空白处点击与整块键盘 Enter 都走这里 */
function onEnter(side: PortalSide): void {
  // #145-21: SplitPane 内部主 CTA 走自己的 emit('enter')，不经过 PortalSplit 的 enter 分支；
  // 记忆统一在这一层补写，否则从 CTA 进入后「上次选择」仍是旧值 / 从未写入。
  // 复用 PortalSplit 同一个 safeSetItem 封装（存储禁用时静默降级）。
  safeSetItem(PORTAL_MEMORY_KEY, side)
  go(side === 'artist' ? '/for-artists' : '/artists')
}

// ─── B7 曝光埋点：本页已无卡片宿主 ───
// 裁决 A 撤除了旧「画师目录」区后，本页不再渲染 LandingArtistCard，因此
// impression / trackExposureOnce 的挂载点随之消失。B7 的 useExposure 模块与其
// 18 例单测保留不动——挂载点将在 B4 作品墙（PortalShowcaseWall 的 tile）上重接，
// 那是下一批的事（B7 报告第 11 节已登记）。此处刻意不写死，避免留半截死钩子。

/** 主行动滚动落点 = 下滑区的作品墙（#showcase，与冻结视觉稿同 id）。
 *  旧落点 #artist-directory 已随目录区撤除；找不到元素时静默返回（不抛错、不白屏）。 */
function scrollToShowcase() {
  // 元素 id 必须与 PortalShowcaseWall 的 section id 一致（PORTAL_SHOWCASE_ID = 'showcase'）；
  // 这里用字面量而非常量插值，是因为 hero.test 用源码字面量锁「落点元素真的存在」这条契约。
  const el = document.getElementById('showcase')
  if (!el) return
  // 尊重系统「减少动态效果」偏好（滚动动画同属动效）
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}

onMounted(() => {
  // 两路并发、各自结算：任一失败都只影响自己那一块
  void showcase.load()
  void githubVersion.load()
})
</script>

<style scoped>
.landing {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-page);

  /* 圆角阶梯：--r-* 此前只在 html[data-artist-theme]（画师后台作用域）定义，
     客户端路由取不到。本批不往全站 :root 加变量（那是全站 token 改动，风险面大），
     改在门面页作用域内声明，子组件经继承取值。
     ⚠️ B2 的 portal-tokens.css 已提供 --portal-r-* 权威实现；这里的 --r-* 是给
     LandingStatePanel 这类读旧名的公共件留的别名（B5 报告第 6 节明确要求保留）。 */
  --r-card: 12px;
  --r-line: 4px;
  --r-pill: 999px;

  /* P1-1：次级文字 #909399 在 #f5f5f5 上仅 2.82:1、在卡片 #fff 上 3.08:1，均不达 AA。
     --text-secondary 是 EP --el-text-color-regular 的同一枚 token（全站共用），
     不能在本批全局调暗——只在门面页作用域内换成实测达标的取值：
     亮色 #5f6369（page 5.54:1 / card 6.04:1）；暗色沿用 #a3a6ad（page 7.56:1 / card 6.85:1）。 */
  --text-secondary: #5f6369;
}
html.dark .landing {
  --text-secondary: #a3a6ad;
}
.landing-main {
  flex: 1;
  max-width: 1000px;
  margin: 0 auto;
  padding: 0 16px 48px;
  width: 100%;
}
/* 2026-11-29 裁决 A：目录区撤除后，.directory / .directory-head / .directory-title /
   .directory-count / .artist-grid / .sr-only 六条样式已无宿主元素，一并删除（死样式不留在本页）。
   ⚠️ 与 B5 的边界：B5 的 /artists 目录页有它自己的样式，不依赖本页这几条。 */

.landing-footer {
  text-align: center;
  padding: 24px;
  color: var(--text-footer);
  font-size: 13px;
  border-top: 1px solid var(--border-color);
}
/* 门户滚屏渐入（仅挂 .portal-reveal-ready 后生效，无 JS/reduced-motion 绝不隐身） */
.landing.portal-reveal-ready :deep(.portal-reveal) {
  opacity: 0;
  transform: translate3d(0, 20px, 0);
  transition: opacity 0.6s var(--ease-out), transform 0.66s var(--ease-out);
  transition-delay: var(--reveal-delay, 0ms);
  will-change: opacity, transform;
}
.landing.portal-reveal-ready :deep(.portal-reveal.is-revealed) {
  opacity: 1;
  transform: translate3d(0, 0, 0);
}
@media (prefers-reduced-motion: reduce), print {
  .landing.portal-reveal-ready :deep(.portal-reveal) {
    opacity: 1;
    transform: none;
    transition: none;
  }
}
</style>
