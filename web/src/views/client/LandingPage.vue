<template>
  <div ref="landingRef" class="landing portal-scope">
    <PortalFloatingNav :directory-enabled="enabled" />

    <!-- 首屏先显示静态文案和渐变卡，展示位返回后再补画师数量与封面（探测期间不回退单栏造成首屏跳动）。 -->
    <PortalSplit v-if="showSplitHero" :cards="heroCards" @enter="onEnter" @open="openArtist">
      <template #preferences>
        <ClientFloatingActions docked />
      </template>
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
    <section v-else class="single-hero">
      <ClientFloatingActions docked />
      <SplitPaneArtist @enter="onEnter('artist')" @login="go('/login')" />
      <button v-if="state === 'error'" type="button" @click="refresh">{{ $t('showcaseNav.retry') }}</button>
    </section>

    <main class="landing-main">
      <PortalShowcaseWall
        v-if="enabled"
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
import { useDirectoryCapability } from '../../composables/useDirectoryCapability'
import { computed, onMounted, ref, watch } from 'vue'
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

const { enabled, state, refresh } = useDirectoryCapability()
/** 探测期间保持双栏首屏骨架（静态文案+渐变卡），仅明确关闭目录或出错才切单栏，消除首屏串行闪烁 */
const showSplitHero = computed(() => state.value === 'enabled' || state.value === 'checking')
const landingRef = ref<HTMLElement | null>(null)
usePortalReveal(landingRef)

const showcase = usePortalShowcase()
const githubVersion = useGithubVersion()

const router = useRouter()

/** 只统计精选画师，未取得列表时隐藏计数。 */
const paneOpenCount = computed(() => {
  if (showcase.loading.value || showcase.error.value) return null
  const items = showcase.items.value
  if (!items || items.length === 0) return null
  return items.filter((a) => a.status === 'open').length
})

/** 右栏画师卡 = 展示位里有代表作的画师（顺序即后台编排的次序；没图的画师不占卡位） */
const heroCards = computed(() => showcase.items.value.filter(it => it.cover?.imagePath))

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

function scrollToShowcase() {
  const el = document.getElementById('showcase')
  if (!el) return
  // 尊重系统「减少动态效果」偏好（滚动动画同属动效）
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}

watch(enabled, allowed => {
  if (allowed) void showcase.load()
  else showcase.clear()
})
onMounted(() => {
  void githubVersion.load()
})
</script>

<style scoped>
.single-hero {
  display: grid;
  --pt-ink: var(--portal-text);
  --pt-ink-soft: var(--portal-text-dim);
  --pt-paper: var(--portal-bg);
  --pt-seal: var(--portal-seal);
  --pt-line: var(--portal-line);
  justify-items: center;
  gap: 16px;
  padding: 24px 20px 48px;
  background: var(--portal-bg);
  overflow: clip;
}
.single-hero .pane-artist {
  max-width: 640px;
  min-height: 64svh;
}
.single-hero button {
  min-height: 44px;
  color: var(--portal-text);
  cursor: pointer;
}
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
