<template>
  <!-- ⛔ 仅供门户设计走查（dev-only 路由 /portal-preview，见 router/index.ts）。
       作用：把 portal-tokens.css 的两栏、噪点、接缝、作品占位三档、状态点一次铺开，
       用于「亮暗 × 中英」四组合截图取证。生产构建里这条路由会被 DEV 常量消除。
       门户正式首屏见 t-mwzxgz1a-j1ksl1；本组件不参与线上渲染。 -->
  <!-- portal-scope 是 B5 的门户根类：这里刻意同时挂两种作用域，
       让走查页就是「.portal-scope 与 [data-portal] 并存」的真实样本。 -->
  <div class="pp portal-scope">
    <section class="pp-hero">
      <div class="pp-night" />
      <div class="pp-seam-hair" />
      <div class="pp-paper">
        <p class="pp-eyebrow">{{ $t('portalPreview.paperEyebrow') }}</p>
        <h1 class="pp-display">{{ $t('portalPreview.paperTitle') }}</h1>
        <p class="pp-lead">{{ $t('portalPreview.paperLead') }}</p>
        <p class="pp-tiny">{{ $t('portalPreview.paperFoot') }}</p>
      </div>
      <div class="pp-night-copy">
        <p class="pp-eyebrow-night">{{ $t('portalPreview.nightEyebrow') }}</p>
        <h2 class="pp-modern">{{ $t('portalPreview.nightTitle') }}</h2>
        <p class="pp-lead-night">{{ $t('portalPreview.nightLead') }}</p>
      </div>
    </section>

    <section class="pp-hub">
      <h2 class="pp-hub-title">{{ $t('portalPreview.hubTitle') }}</h2>
      <div class="pp-wall">
        <article v-for="n in 3" :key="n" class="pp-tile">
          <!-- 占位字是装饰（真实作品图尚未接入，见 t-mwzxh6rj）：标记 aria-hidden，
               免得读屏念出一个「作」字，也免得它被当成正文去卡 4.5:1 对比度
               —— 它是 rgba(…, .34) 的暗纹，设计稿定位就是「隐约可见」（实测 2.2~2.6:1）。 -->
          <div class="pp-tile-art" :class="`g${n}`">
            <span aria-hidden="true">{{ $t('portalPreview.tileMark') }}</span>
          </div>
          <div class="pp-tile-meta"><PortalStatusDot :status="SAMPLES[n - 1]" short /></div>
        </article>
      </div>
      <ul class="pp-status-list">
        <li v-for="s in SAMPLES" :key="s"><PortalStatusDot :status="s" /></li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import PortalStatusDot from '../../components/portal/PortalStatusDot.vue'
import { usePortalScope } from '../../composables/usePortalScope'
import { ARTIST_STATUSES, type ArtistStatus } from '../../constants/artistStatus'

/** 季节皮肤走接口不填内容：截图脚本可用 ?season=demo 验证接线，仓库里不登记任何节日 */
const season = new URLSearchParams(window.location.search).get('season') ?? undefined
usePortalScope({ season })

/** 四个状态各来一条，覆盖 --st-open / --st-full / --st-break / --st-hidden 四色 */
const SAMPLES: ArtistStatus[] = [...ARTIST_STATUSES]
</script>

<style scoped>
.pp {
  min-height: 100vh;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--font-body);
}

/* ── 首屏：左纸右墨，接缝吃 @property --seam 的位移 transition ── */
.pp-hero {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  min-height: 78vh;
  overflow: hidden;
  --seam: 56%;
  transition: --seam var(--seam-dur) var(--seam-ease);
}
.pp-hero:hover { --seam: 62%; }

.pp-night {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(130% 95% at 78% 6%, rgba(84, 179, 168, .17), transparent 62%),
    linear-gradient(168deg, var(--night) 0%, var(--night2) 100%);
}
.pp-paper {
  position: absolute;
  inset: 0;
  padding: clamp(28px, 4vw, 56px);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 14px;
  background: var(--paper);
  clip-path: polygon(0 0, var(--seam) 0, calc(var(--seam) - var(--seam-skew)) 100%, 0 100%);
}

/* 发丝光：与 .pp-paper 同形裁剪、整体右移 1px，露出的 1px 斜边即线。
   为什么不用 box-shadow —— 见 portal-tokens.css 同处注释（clip-path 会连阴影一起裁掉）。 */
.pp-seam-hair {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: var(--seam-hair);
  /* 沿接缝 1px 宽的斜带（不是整块形状位移 —— 那是蒙一层白，见 portal-tokens.css 同处注释） */
  clip-path: polygon(
    var(--seam) 0,
    calc(var(--seam) + 1px) 0,
    calc(var(--seam) + 1px - var(--seam-skew)) 100%,
    calc(var(--seam) - var(--seam-skew)) 100%
  );
}
/* 噪点：颜色/强度/混合模式全走 token —— 暗色换 soft-light 只换值、不换结构 */
.pp-paper::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: var(--grain-opacity);
  mix-blend-mode: var(--grain-blend);
  background-color: var(--grain-color);
  -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)' opacity='0.30'/%3E%3C/svg%3E");
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)' opacity='0.30'/%3E%3C/svg%3E");
  -webkit-mask-repeat: repeat;
  mask-repeat: repeat;
  -webkit-mask-size: var(--grain-tile) var(--grain-tile);
  mask-size: var(--grain-tile) var(--grain-tile);
}
.pp-paper > * { position: relative; z-index: 1; }

.pp-night-copy {
  position: relative;
  z-index: 1;
  grid-column: 2;
  padding: clamp(28px, 4vw, 56px);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 14px;
  margin-left: auto;
  max-width: 38vw;
}
.pp-eyebrow {
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: .30em;
  color: var(--seal);
}
.pp-eyebrow-night {
  font-size: 11px;
  letter-spacing: .34em;
  text-transform: uppercase;
  font-weight: 500;
  color: var(--jade-lite);
}
.pp-display {
  font-family: var(--font-display);
  font-size: clamp(1.6rem, 2.35vw, 2.5rem);
  line-height: 1.26;
  font-weight: 600;
  color: var(--ink);
}
.pp-modern {
  font-family: var(--font-body);
  font-size: clamp(1.45rem, 2.3vw, 2.2rem);
  line-height: 1.22;
  font-weight: 700;
  letter-spacing: -.020em;
  color: var(--on-night);
}
/* ⛔ 内容列必须锁在「本侧最窄可见宽度」内：接缝最大行程 62% → 对侧最窄 38vw。
   不锁就会出现英文长标题被 clip-path 切断（2026-11-29 亮色英文截图实测：
   「in one cons…」直接断在接缝上）。宽度锁死后 --seam 移动只改裁剪、不触发重排。
   38vw - 左右 padding 两倍（clamp 上限 56px×2）= 安全区，再留 1ch 余量。 */
.pp-paper > * { max-width: min(100%, calc(38vw - 120px)); }
.pp-night-copy > * { max-width: min(100%, calc(38vw - 120px)); }
.pp-lead { font-size: 15px; line-height: 1.78; color: var(--ink-soft); }
.pp-lead-night { font-size: 15px; line-height: 1.78; color: var(--on-night-dim); }
.pp-tiny { font-size: 11.5px; letter-spacing: .06em; color: var(--ink-soft); opacity: .62; }

/* ── 下滑区：作品占位三档 ── */
.pp-hub {
  padding: clamp(40px, 6vw, 88px) clamp(20px, 4vw, 40px);
  background: var(--hub-bg);
  border-top: 1px solid var(--hub-line);
}
.pp-hub-title {
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 2.5vw, 2.1rem);
  font-weight: 600;
  margin-bottom: 24px;
}
.pp-wall {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: 16px;
}
.pp-tile {
  border: 1px solid var(--hub-line);
  border-radius: 10px;
  overflow: hidden;
  background: var(--hub-card);
}
.pp-tile-art { display: grid; place-items: center; aspect-ratio: 4 / 3; }
.pp-tile-art > span {
  font-family: var(--font-display);
  font-size: 44px;
  letter-spacing: .2em;
  color: var(--hub-art-ink);
}
/* 三档占位：亮色米黄 / 暗色暖灰，都由 --hub-art1..3 提供 */
.pp-tile-art.g1 { background: linear-gradient(150deg, var(--hub-art1) 0%, var(--hub-art2) 55%, var(--hub-art3) 100%); }
.pp-tile-art.g2 { background: linear-gradient(160deg, var(--hub-art2) 0%, var(--hub-art3) 60%, var(--hub-art1) 100%); }
.pp-tile-art.g3 { background: linear-gradient(140deg, var(--hub-art3) 0%, var(--hub-art1) 50%, var(--hub-art2) 100%); }
.pp-tile-meta { padding: 11px 14px 13px; }
.pp-status-list {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
  margin-top: 28px;
  padding-top: 20px;
  border-top: 1px solid var(--hub-line);
}

/* 手机竖屏：52/48 上下分屏（已拍板口径） */
@media (max-width: 820px) and (orientation: portrait) {
  .pp-hero {
    grid-template-columns: 1fr;
    grid-template-rows: 52fr 48fr;
    min-height: 100svh;
  }
  .pp-paper {
    position: relative;
    clip-path: none;
    box-shadow: none;
    justify-content: flex-end;
    border-bottom: 1px solid var(--seam-hair);
  }
  /* ⚠ 竖屏下墨色底必须铺在**下半屏**（grid row 2），不是上半屏：
     上面 52% 是纸、下面 48% 是墨。写成 top:0;bottom:48% 会让下半屏漏出
     .pp 的 --paper 底色，暗色下两栏都是暖褐 → 正好变成设计稿警告的「靠明度糊成一片」
     （2026-11-29 截图实测抓出，改前 shot 见 AGENTS/b2-20261129/shots-bugged/）。 */
  .pp-night { top: 52%; bottom: 0; }
  .pp-night-copy {
    grid-column: 1;
    grid-row: 2;
    max-width: none;
    margin-left: 0;
    justify-content: flex-start;
  }
}
/* 横屏 / 高度 < 500：切回左右分屏 */
@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .pp-hero { min-height: 100svh; }
  .pp-display, .pp-modern { font-size: clamp(1.15rem, 3.2vh, 1.8rem); }
  .pp-lead, .pp-lead-night { font-size: 12.5px; line-height: 1.55; }
  .pp-tiny { display: none; }
}
</style>
