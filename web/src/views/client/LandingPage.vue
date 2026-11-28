<template>
  <div class="landing">
    <!-- Q3 兜底 (b)：主题/语言控件收敛到全客户端统一浮窗（此前是唯一内联在页头的客户端页） -->
    <ClientFloatingActions />

    <main class="landing-main">
      <!-- 主行动「看看有哪些画师」：滚动落点改为下滑区的作品墙（#showcase），
           与冻结视觉稿一致（design/preview/home.html:60 就是 id="showcase"）。
           原先落点是已撤除的 #artist-directory。 -->
      <LandingHero @browse="scrollToShowcase" />

      <!-- ══ 下滑区（B4）：作品墙 → 双栏能力 → 开源条 ══
           已拍板「展示位往主页下滑放」，分流区一个画师都不放。
           这一段承担 3~4 屏的滚动纵深（制作人：现有原型页面有点短）。

           ⚠️ 2026-11-29 一号裁决（A 方案）：原「画师目录」区 #artist-directory **已撤除**。
             依据：冻结视觉稿 design/preview/home.html 实测页序为
               :11 hero → :60 #showcase → :106 双栏能力 → :135 开源条 → :152 footer
             且 grep -E "artist-directory|artist-grid|LandingArtistCard" = **0 命中**。
             即定稿版面本来就没有目录区 —— 撤除是「向设计稿收敛」，不是砍已拍板内容。
             它原先承担的职能移交：作品墙（列可约画师）+ 底部「查看全部画师 →」。
             原目录区专属的 14 例断言已迁移到作品墙（见 __tests__ 与交付报告的去向表）。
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
import { onMounted } from 'vue'
import { usePortalShowcase, useGithubVersion } from '../../composables/usePortalShowcase'
import ClientFloatingActions from '../../components/client/ClientFloatingActions.vue'
import LandingHero from '../../components/client/LandingHero.vue'
import LandingArtistBanner from '../../components/client/LandingArtistBanner.vue'
import PortalShowcaseWall from '../../components/portal/PortalShowcaseWall.vue'
import PortalCapabilityColumns from '../../components/portal/PortalCapabilityColumns.vue'
import PortalOpenSourceStrip from '../../components/portal/PortalOpenSourceStrip.vue'
import Disclaimer from '../../components/Disclaimer.vue'
import ComplianceFooterLinks from '../../components/client/ComplianceFooterLinks.vue'

/**
 * 主页只负责把三块下滑区数据拉起来，自身不持有画师列表。
 *
 * 2026-11-29 一号裁决 A：原「画师目录」区撤除后，本页不再调 /api/artists ——
 * 那一份数据由作品墙（/api/public/showcase）与本页底部「全部画师」入口各自负责。
 * 旧实现里目录区的 loading / loadError / errorDetail / countText / enterArtist 全部随之退场。
 * i18n 键（landing.directoryTitle / noArtists / emptyDesc / errorDesc / loadingArtists…）
 * **一律保留不删**：B5（全部画师页）正在复用同一组键，删了会打断它。
 */
/** 下滑区两路数据：各自独立结算（版本号挂了不影响展示位，反之亦然） */
const showcase = usePortalShowcase()
const githubVersion = useGithubVersion()

/**
 * 主行动滚动落点 = 下滑区的作品墙（#showcase，与冻结视觉稿同 id）。
 * 旧落点 #artist-directory 已随目录区撤除；找不到元素时静默返回（不抛错、不白屏）。
 */
function scrollToShowcase() {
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
  /* K1（波2，灰沼教训）：换肤即时切换，页面根不挂主题变量过渡 */

  /* 圆角阶梯：--r-* 此前只在 html[data-artist-theme]（画师后台作用域）定义，
     客户端路由取不到。本批不往全站 :root 加变量（那是全站 token 改动，风险面大），
     改在门面页作用域内声明，子组件经继承取值，且 measure.mjs 认 var(--r-*) 为受管角。
     三个档均与客户端既有视觉一致：容器 12px（同 NotFound 卡片）、细条 4px、胶囊 999px */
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
</style>
