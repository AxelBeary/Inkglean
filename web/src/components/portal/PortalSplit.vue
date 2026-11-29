<template>
  <!-- ═══════════════════════════════════════════════════════════════
       门户首屏 · 左右折痕分屏（B3）
       左 = 纸墨「我是画师」，右 = 现代「我要约稿」；接缝靠 clip-path 裁，位移只改 --seam，
       不动 width / flex-grow（改宽度会整页重排，60fps 必掉——设计稿实测过）。

       键盘：容器可聚焦，← → 移动接缝，Enter 进入聚焦侧（focus-visible 环）。
       悬停：CSS 驱动且只在 hover:hover 设备（见 style 末尾），触屏不会粘住。
       记忆：只改接缝默认偏移，**绝不跳过选择页**——回头客照样看见完整两侧。
       ═══════════════════════════════════════════════════════════════ -->
  <section
    ref="rootEl"
    class="portal-split"
    :data-mem="memorized ?? undefined"
    :data-active="activeSide ?? undefined"
    :data-hover="hovered ?? undefined"
    role="group"
    :aria-label="$t('portal.splitLabel')"
    tabindex="0"
    @keydown="onKeydown"
  >
    <div
      class="pane pane-left"
      @click="onPaneClick('artist', $event)"
      @mouseenter="onPaneEnter('artist')"
      @mouseleave="onPaneLeave"
    >
      <div class="pane-inner"><slot name="artist" /></div>
    </div>

    <div
      class="pane pane-right"
      @click="onPaneClick('client', $event)"
      @mouseenter="onPaneEnter('client')"
      @mouseleave="onPaneLeave"
    >
      <div class="pane-inner"><slot name="client" /></div>
    </div>

    <PortalSeamHint />
    <PortalProgress />
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { safeGetItem, safeSetItem } from '../../utils/storage'
import PortalSeamHint from './PortalSeamHint.vue'
import PortalProgress from './PortalProgress.vue'
import { PORTAL_MEMORY_KEY, type PortalSide } from './types'

/* 记忆只改接缝默认偏移：回头客照样看见完整的两个面板、两套文案、两个按钮
   （制作人：「这可是我们的掩护」）。读写一律走 safe 封装——隐私模式/存储禁用时
   safeGetItem 返回 null → 降级 50/50，不抛错。KEY 定义在 ./types。 */

const emit = defineEmits<{ (e: 'enter', side: PortalSide): void }>()

const rootEl = ref<HTMLElement | null>(null)
const memorized = ref<PortalSide | null>(null)
const activeSide = ref<PortalSide | null>(null)
/**
 * 悬停聚焦侧。**只在鼠标设备生效**：媒体查询 (hover: hover) 为假时（触屏）整条路径关掉，
 * 手指点过去不会留下一个粘住的接缝位置。JS 判定而非纯 CSS，是因为纯 CSS 要动父元素
 * 的 --seam 只能靠 :has()，而那会给我们平白加一条运行时依赖。
 */
const hovered = ref<PortalSide | null>(null)
let canHover = false

function readMemory(): PortalSide | null {
  const saved = safeGetItem(PORTAL_MEMORY_KEY)
  return saved === 'artist' || saved === 'client' ? saved : null
}

onMounted(() => {
  memorized.value = readMemory()
  canHover = window.matchMedia?.('(hover: hover)').matches ?? false
})

function onPaneEnter(side: PortalSide): void {
  if (!canHover) return
  hovered.value = side
}

function onPaneLeave(): void {
  hovered.value = null
}

function remember(side: PortalSide): void {
  memorized.value = side
  safeSetItem(PORTAL_MEMORY_KEY, side)
}

function enter(side: PortalSide): void {
  // 先写记忆再跳转：目标是整页路由，跳走就没有「之后」了
  remember(side)
  emit('enter', side)
}

/**
 * 面板空白处点击 = 进入该侧。
 * 面板里的按钮/链接是真交互元素，点它们时交还浏览器默认行为（否则双触发）。
 */
function onPaneClick(side: PortalSide, event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('a, button, input, select, textarea')) return
  enter(side)
}

function onKeydown(event: KeyboardEvent): void {
  // 焦点在内部按钮/链接上时交还浏览器：Enter 必须激活那个按钮，不是替用户选边
  if (event.target !== rootEl.value) return
  if (event.key === 'ArrowLeft') {
    activeSide.value = 'artist'
    event.preventDefault()
  } else if (event.key === 'ArrowRight') {
    activeSide.value = 'client'
    event.preventDefault()
  } else if (event.key === 'Enter' || event.key === ' ') {
    if (!activeSide.value) return
    event.preventDefault()
    enter(activeSide.value)
  }
}

defineExpose({ enter, memorized, activeSide, hovered })
</script>

<!-- 非 scoped：@property 必须全局注册，否则 transition 拿不到 percentage 语法，接缝退化成跳变。
     ⚠ 与 B2 的关系：B2 的 portal-tokens.css 同样注册 --seam（同名同语法，幂等）；
     合流时留任一处即可，组件侧零改动。B3 不自建 portal-tokens.css，避免与 B2 抢同一个新文件。 -->
<style>
@property --seam {
  syntax: '<percentage>';
  inherits: true;
  initial-value: 50%;
}
</style>

<style scoped>
/* ─────────────────────────────────────────────────────────────
   B2 接缝（本批临时落地）：设计稿 styles.css:23-72 的 token，逐个走
   var(外部名, 本地兜底)。
   变量名与 B2 的 portal-tokens.css 一致（--paper/--ink/--night/--on-night/--seal/…，
   作用域 html[data-portal]）。B2 一落地，外部值自动胜出、这段兜底自然失效，
   **组件侧不需要回来改任何一行**。核实过 B2 的实际命名（hp-b2 worktree 的
   portal-tokens.css 用的就是 --paper / --ink / --night / --night2 / --on-night …）。
   ───────────────────────────────────────────────────────────── */
.portal-split {
  /* 纸侧（亮） */
  --pt-paper: var(--paper, #faf8f5);
  --pt-paper2: var(--paper2, #f3efe9);
  --pt-ink: var(--ink, #2b2622);
  --pt-ink-soft: var(--ink-soft, #6b6258);
  --pt-line: var(--line, #e7ded2);
  --pt-seal: var(--seal, #bc3a2b);
  --pt-seal-soft: var(--seal-soft, rgba(188, 58, 43, 0.06));
  /* 墨侧：恒暗，不随主题反转（这是设计主张，不是疏漏） */
  --pt-night: var(--night, #1b1915);
  --pt-night2: var(--night2, #100f0d);
  --pt-jade: var(--jade, #356b69);
  --pt-jade-lite: var(--jade-lite, #54b3a8);
  --pt-on-night: var(--on-night, #f5f2ec);
  --pt-on-night-dim: var(--on-night-dim, #a9a29a);
  --pt-ease: cubic-bezier(0.22, 1, 0.36, 1);
  /* 接缝斜切量：设计稿 --skew:3.2% */
  --pt-skew: 3.2%;

  /* 接缝四个目标位（默认宽度档）。中宽档与悬停/键盘共用这四个变量，
     所以「哪一档生效」只在一处定义，不会出现悬停压过记忆又压过中宽断点的打架 */
  --pt-seam-mem-artist: 56%;
  --pt-seam-mem-client: 44%;
  --pt-seam-focus-artist: 62%;
  --pt-seam-focus-client: 38%;

  position: relative;
  min-height: 100svh;
  overflow: hidden;
  background: var(--pt-night);
  /* 位移的唯一入口：只改 --seam，不碰布局尺寸 */
  --seam: 50%;
  transition: --seam 0.62s var(--pt-ease);
}
/* 记忆：只把默认位置偏一点 */
.portal-split[data-mem='artist'] {
  --seam: var(--pt-seam-mem-artist);
}
.portal-split[data-mem='client'] {
  --seam: var(--pt-seam-mem-client);
}
/* 键盘聚焦侧 */
.portal-split[data-active='artist'] {
  --seam: var(--pt-seam-focus-artist);
}
.portal-split[data-active='client'] {
  --seam: var(--pt-seam-focus-client);
}
/* 悬停聚焦侧。排在记忆与键盘之后 → 谁最近被交互谁赢。
   双保险：JS 侧 canHover 为假时根本不写这个属性；CSS 侧再包一层 (hover: hover)，
   于是「悬停仅鼠标设备生效」在脚本禁用/异常时同样成立。 */
@media (hover: hover) {
  .portal-split[data-hover='artist'] {
    --seam: var(--pt-seam-focus-artist);
  }
  .portal-split[data-hover='client'] {
    --seam: var(--pt-seam-focus-client);
  }
}
/* 键盘聚焦环：容器本身可聚焦，必须看得见（WCAG 2.4.7）。
   用朱砂而不是玉青：玉青 #54b3a8 在浅纸面 #faf8f5 上只有 2.1:1，低于非文本 3:1 的建议值；
   朱砂实测 亮 5.24:1 / 暗 5.97:1（B6 无障碍批给的可复用结论）。 */
.portal-split:focus-visible {
  outline: 3px solid var(--pt-seal);
  outline-offset: -3px;
}

/* ─── 两侧面板：铺满视口，靠 clip-path 裁 ─── */
.pane {
  position: absolute;
  inset: 0;
  display: flex;
  overflow: hidden;
  cursor: pointer;
}
.pane-left {
  z-index: 2;
  clip-path: polygon(0 0, var(--seam) 0, calc(var(--seam) - var(--pt-skew)) 100%, 0 100%);
  background: var(--pt-paper);
}
.pane-right {
  z-index: 1;
  justify-content: flex-end;
  background:
    radial-gradient(130% 95% at 78% 6%, rgba(84, 179, 168, 0.17), transparent 62%),
    radial-gradient(90% 70% at 96% 92%, rgba(84, 179, 168, 0.1), transparent 70%),
    linear-gradient(168deg, var(--pt-night) 0%, var(--pt-night2) 100%);
}
/* 纸：静态 SVG 噪点（⛔ 不做粒子动画）。混色与强度随主题换，见 html.dark */
.pane-left::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.3;
  mix-blend-mode: multiply;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)' opacity='0.30'/%3E%3C/svg%3E");
}
.pane-left::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(70% 50% at 8% 100%, var(--pt-seal-soft), transparent 70%);
}
/* 墨：细网格 + 顶部光晕 */
.pane-right::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.55;
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.055) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.055) 1px, transparent 1px);
  background-size: 68px 68px;
  mask-image: radial-gradient(120% 90% at 78% 18%, #000 28%, transparent 76%);
  -webkit-mask-image: radial-gradient(120% 90% at 78% 18%, #000 28%, transparent 76%);
}
/* 暗色：纸侧换暖褐、墨侧换冷青——靠色温区分两栏，不靠明度；
   再加一道 1px 发丝光把接缝重新切出来（暗色里两栏明度天然接近，靠明度会糊成一片） */
html.dark .portal-split {
  --pt-paper: var(--paper, #221d16);
  --pt-paper2: var(--paper2, #2b241b);
  --pt-ink: var(--ink, #ece4d6);
  --pt-ink-soft: var(--ink-soft, #a89c88);
  --pt-line: var(--line, #423829);
  --pt-seal: var(--seal, #e07b6b);
  --pt-seal-soft: var(--seal-soft, rgba(224, 123, 107, 0.12));
  --pt-night: var(--night, #232a38);
  --pt-night2: var(--night2, #141822);
  --pt-on-night: var(--on-night, #f2efe9);
  --pt-on-night-dim: var(--on-night-dim, #b0aca3);
}
html.dark .pane-left::before {
  mix-blend-mode: soft-light;
  opacity: 0.55;
}
html.dark .pane-left {
  box-shadow: 1px 0 0 rgba(255, 255, 255, 0.1);
}
html.dark .pane-right::before {
  opacity: 0.8;
}
html.dark .pane-right {
  background:
    radial-gradient(130% 95% at 78% 6%, rgba(84, 179, 168, 0.2), transparent 62%),
    radial-gradient(90% 70% at 96% 92%, rgba(84, 179, 168, 0.13), transparent 70%),
    linear-gradient(168deg, var(--pt-night) 0%, var(--pt-night2) 100%);
}

/* 三行结构：品牌 / 正文（垂直居中）/ 页脚。
   ⚠ 关键（设计稿踩过 4 次的坑）：.pane 铺满视口靠 clip-path 裁，内容若按 100% 宽排版，
   右端会被接缝切掉。所以内容列宽锁定为「本侧最窄可见宽度」（接缝最大行程 62% → 对侧 38%）。
   接缝移动时文字零重排，宽度变化只发生在被裁掉、看不见的那一侧。 */
.pane-inner {
  position: relative;
  z-index: 3;
  width: 38vw;
  min-width: 300px;
  /*
     一行 1fr：里面放的是**整块面板组件**（SplitPane*），三行结构（品牌 / 正文 / 页脚）
     由面板自己排。这里若写 auto 1fr auto，单子元素会掉进第一行 auto 上，
     整块被压成内容高 → 桌面首屏堆在顶部、页脚跟着上浮（实测踩过）。
  */
  display: grid;
  grid-template-rows: 1fr;
  padding: clamp(24px, 3vw, 48px);
}
.pane-right .pane-inner {
  margin-left: auto;
}

/* 中等宽度（平板竖屏～小笔记本）：接缝行程收窄、内容列放宽，否则 38vw 太窄读不成句 */
@media (min-width: 821px) and (max-width: 1180px) {
  .portal-split {
    --pt-seam-mem-artist: 54%;
    --pt-seam-mem-client: 46%;
    --pt-seam-focus-artist: 58%;
    --pt-seam-focus-client: 42%;
  }
  .pane-inner {
    width: 42vw;
    min-width: 0;
  }
}

/* ─────────── 手机竖屏：上下 52/48（不是 50/50：纸墨是品牌第一印象，略占优） ───────────
   min-height:501px 把「矮视口」排除在外，矮视口自然落回上面的左右分屏
   （= 卡面「max-height:500px 切回左右」），避免两套规则打架。
   这里是**精确** 52/48：height 定死 + minmax(0,fr)，不让内容把比例顶歪。
   比例是否真站得住由实拍实测兜底（375×667 两个按钮都要在屏内）。 */
@media (max-width: 820px) and (orientation: portrait) and (min-height: 501px) {
  .portal-split {
    display: grid;
    grid-template-rows: minmax(0, 52fr) minmax(0, 48fr);
    grid-template-columns: 1fr;
    height: 100svh;
    min-height: 0;
    transition: none; /* 上下分屏没有可移动的接缝 */
  }
  .pane {
    position: relative;
    inset: auto;
    /* 竖屏没有接缝裁剪，内容恢复满宽——38vw 的锁宽只适用于左右分屏，
       否则手机上文字只占 38% 宽 */
    clip-path: none;
  }
  .pane-left {
    grid-row: 1;
    z-index: 2;
    box-shadow: none;
  }
  .pane-right {
    grid-row: 2;
    z-index: 1;
    justify-content: flex-start;
  }
  .pane-inner {
    width: 100%;
    min-width: 0;
    margin-left: 0;
    /*
       底部留 48px：竖屏的「往下看」提示压在 .portal-split 底边（bottom:8px，高约 27px），
       不留位就会盖住客户面板最下面那枚按钮（实测 375x667 / en 相交 8px、320x568 相交 15px）。
       内容在 1fr 行里垂直居中，加底边距等于把整块往上挪半个留白，按钮只会离提示更远。
    */
    padding: 16px 20px 48px;
  }
}

/* ─────────── 横屏 与 矮视口（max-height:500px）显式回到左右分屏 ───────────
   左右分屏本来就是默认布局；这两条写在这里是**把契约写明并锁住**：
   ① 矮视口即使 orientation:portrait 也不进上下分屏（上面那条已经用 min-height:501px 排除，
      这里再显式声明一次，任何人调 501 这个阈值都不会把矮视口拖回上下分屏）；
   ② 横屏同理，且顺手收掉接缝缓动之外的一切多余纵向留白。 */
@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .portal-split {
    display: block;
    height: auto;
    min-height: 100svh;
  }
  .pane {
    position: absolute;
    inset: 0;
  }
  .pane-left {
    clip-path: polygon(0 0, var(--seam) 0, calc(var(--seam) - var(--pt-skew)) 100%, 0 100%);
  }
  .pane-inner {
    width: auto;
    min-width: 0;
    padding: 12px 16px;
  }
}

/* 动效偏好降级：接缝位移归零（用户要求减少动效时不做 0.62s 缓动） */
@media (prefers-reduced-motion: reduce) {
  .portal-split {
    transition-duration: 0.01ms;
  }
}
</style>