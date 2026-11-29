<template>
  <!-- 画师介绍页 /for-artists（B6）
       ⚠ 文案硬约束：首屏 .fa-lead 那段是 REQ-044:27 A 项第一层定稿话术，
         来源见组件内引用处注释；REQ-044:37 已拍板「不得自行改动此句」，改字/改标点都要重新拍板。
       本页是「产品介绍」不是注册漏斗：CTA 只在首屏与结尾各一次，中间不插（制作人 2026-11-28 拍板）。 -->
  <div class="fa-page">
    <ClientFloatingActions />

    <!-- ① 页头：sticky 且始终带登录按钮（制作人拍板「用户不用滚到底」） -->
    <header class="fa-head">
      <div class="fa-head-in">
        <RouterLink class="fa-brand" to="/">
          {{ $t('forArtists.brandName') }}<em>{{ $t('forArtists.brandSub') }}</em>
        </RouterLink>
        <nav class="fa-nav" :aria-label="$t('forArtists.navLabel')">
          <RouterLink class="fa-nav-link" to="/">{{ $t('forArtists.navHome') }}</RouterLink>
          <RouterLink class="fa-nav-link" to="/artists">{{ $t('forArtists.navArtists') }}</RouterLink>
          <!-- 登录按钮：始终可见，不随滚动消失。目标即既有 /login（逻辑零改动） -->
          <RouterLink class="fa-nav-link fa-login" to="/login">{{ $t('forArtists.navLogin') }}</RouterLink>
        </nav>
      </div>
    </header>

    <main class="fa-main">
      <!-- ② 首屏 -->
      <section class="fa-hero">
        <div class="fa-narrow">
          <RouterLink class="fa-back" to="/">{{ $t('forArtists.backHome') }}</RouterLink>
          <p class="fa-eyebrow">{{ $t('forArtists.heroEyebrow') }}</p>
          <!-- 标题断行：两条词条各占一个块级 span（等价手写 <br>，但断点进 i18n 随语言变），
               再加 text-wrap: balance 兜自动折行。
               ⚠ 视觉稿第一版把「我们」两字拆到两行；断言见 ForArtists.layout.test.ts -->
          <h1 class="fa-h1">
            <span class="fa-h1-line">{{ $t('forArtists.heroTitleLine1') }}</span>
            <span class="fa-h1-line">{{ $t('forArtists.heroTitleLine2') }}</span>
          </h1>
          <!-- ⚠ 定稿话术（REQ-044:27 A 项第一层），逐字引用 landing.artistBannerText，
               与 LandingArtistBanner.vue:7 同一条词条 —— 两处共用一词，杜绝「两处各写一遍后漂移」。
               出处：docs/requirements/REQ-044-产品表达与安利能力.md:29；拍板记录同文件 :35-41。 -->
          <p class="fa-lead" data-copy-source="REQ-044:27">{{ $t('landing.artistBannerText') }}</p>
          <!-- 冻结视觉稿 for-artists.html:93 那段解释性正文（「它是什么」）。定稿话术只有一句，
               光有一句读者不知道平台到底替他们做了什么，故两段并置：定稿在上、解释在下。 -->
          <p class="fa-lead-detail">{{ $t('forArtists.heroLeadDetail') }}</p>
          <div class="fa-cta-row">
            <!-- CTA 1/2：登录/注册 → 既有 /login -->
            <RouterLink class="fa-btn fa-btn-ink" to="/login">
              {{ $t('forArtists.ctaLogin') }} <span aria-hidden="true">→</span>
            </RouterLink>
            <a class="fa-btn fa-btn-ghost" href="#steps">{{ $t('forArtists.ctaHow') }}</a>
          </div>
        </div>
      </section>

      <!-- ③ 三步走 -->
      <section id="steps" class="fa-sec">
        <div class="fa-narrow">
          <p class="fa-eyebrow">{{ $t('forArtists.stepsEyebrow') }}</p>
          <h2 class="fa-h2">{{ $t('forArtists.stepsTitle') }}</h2>
          <ol class="fa-steps">
            <li v-for="(step, i) in STEPS" :key="step.title" class="fa-step">
              <p class="fa-step-n" aria-hidden="true">{{ String(i + 1).padStart(2, '0') }}</p>
              <h3 class="fa-step-title">{{ $t(step.title) }}</h3>
              <p class="fa-step-desc">{{ $t(step.desc) }}</p>
            </li>
          </ol>
        </div>
      </section>

      <!-- ④ 换掉什么（两栏对比） -->
      <section class="fa-sec">
        <div class="fa-narrow">
          <p class="fa-eyebrow">{{ $t('forArtists.whyEyebrow') }}</p>
          <h2 class="fa-h2">{{ $t('forArtists.whyTitle') }}</h2>
          <div class="fa-compare">
            <div class="fa-cmp fa-cmp--old">
              <h3 class="fa-cmp-title">{{ $t('forArtists.whyOldTitle') }}</h3>
              <ul class="fa-list">
                <li v-for="key in WHY_OLD" :key="key">{{ $t(key) }}</li>
              </ul>
            </div>
            <div class="fa-cmp fa-cmp--new">
              <h3 class="fa-cmp-title">{{ $t('forArtists.whyNewTitle') }}</h3>
              <ul class="fa-list">
                <li v-for="key in WHY_NEW" :key="key">{{ $t(key) }}</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <!-- ⑤ 界面（截图位：占位组件，真图后续补；不截会过期的后台图） -->
      <section class="fa-sec">
        <div class="fa-narrow">
          <p class="fa-eyebrow">{{ $t('forArtists.lookEyebrow') }}</p>
          <h2 class="fa-h2">{{ $t('forArtists.lookTitle') }}</h2>
          <div class="fa-shots">
            <ArtistShotPlaceholder
              v-for="shot in SHOTS"
              :key="shot.title"
              :title="$t(shot.title)"
              :desc="$t(shot.desc)"
              :hint="$t('forArtists.shotHint')"
            />
          </div>
        </div>
      </section>

      <!-- ⑥ 结尾 CTA（CTA 2/2） -->
      <section class="fa-sec">
        <div class="fa-narrow">
          <div class="fa-endcta">
            <h2 class="fa-endcta-title">{{ $t('forArtists.endTitle') }}</h2>
            <p class="fa-endcta-text">{{ $t('forArtists.endText') }}</p>
            <div class="fa-cta-row fa-cta-row--center">
              <RouterLink class="fa-btn fa-btn-ink" to="/login">
                {{ $t('forArtists.ctaLogin') }} <span aria-hidden="true">→</span>
              </RouterLink>
              <RouterLink class="fa-btn fa-btn-ghost" to="/artists">{{ $t('forArtists.ctaSeeArtists') }}</RouterLink>
            </div>
            <p class="fa-endnote">{{ $t('forArtists.endNote') }}</p>
          </div>
        </div>
      </section>

      <!-- 平台职责说明：与主页同一份（landing/disclaimer 词条零改动），
           本页讲的是「自己部署/收款」，读者更需要知道平台不管钱 -->
      <section class="fa-sec fa-sec--tail">
        <div class="fa-narrow">
          <Disclaimer />
        </div>
      </section>
    </main>

    <footer class="fa-foot">
      <div class="fa-narrow">
        <ComplianceFooterLinks />
        <p class="fa-foot-text">{{ $t('common.footer') }}</p>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import ClientFloatingActions from '../../components/client/ClientFloatingActions.vue'
import ArtistShotPlaceholder from '../../components/client/ArtistShotPlaceholder.vue'
import ComplianceFooterLinks from '../../components/client/ComplianceFooterLinks.vue'
import Disclaimer from '../../components/Disclaimer.vue'

/**
 * 三步走 / 对比 / 截图位的词条清单。
 * 全部是**新增** key（forArtists.*），与 REQ-044 定稿话术（landing.artistBannerText）分开：
 * 定稿那条只引用、不复制，新增段落用新 key 才能自由改写而不碰拍板文案。
 */
const STEPS = [
  { title: 'forArtists.step1Title', desc: 'forArtists.step1Desc' },
  { title: 'forArtists.step2Title', desc: 'forArtists.step2Desc' },
  { title: 'forArtists.step3Title', desc: 'forArtists.step3Desc' }
] as const

const WHY_OLD = [
  'forArtists.whyOld1',
  'forArtists.whyOld2',
  'forArtists.whyOld3',
  'forArtists.whyOld4',
  'forArtists.whyOld5'
] as const

const WHY_NEW = [
  'forArtists.whyNew1',
  'forArtists.whyNew2',
  'forArtists.whyNew3',
  'forArtists.whyNew4',
  'forArtists.whyNew5'
] as const

const SHOTS = [
  { title: 'forArtists.shot1Title', desc: 'forArtists.shot1Desc' },
  { title: 'forArtists.shot2Title', desc: 'forArtists.shot2Desc' },
  { title: 'forArtists.shot3Title', desc: 'forArtists.shot3Desc' }
] as const
</script>

<style scoped>
.fa-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--portal-paper);
  color: var(--portal-ink);
}

/* ─── 页头（sticky；z-index 低于客户端浮窗 95，浮窗不被盖住） ─── */
.fa-head {
  position: sticky;
  top: 0;
  z-index: 20;
  background: color-mix(in srgb, var(--portal-paper) 94%, transparent);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--portal-line);
}
.fa-head-in {
  max-width: var(--portal-narrow);
  margin: 0 auto;
  padding: 0 24px;
  height: var(--portal-head-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  box-sizing: border-box;
}
.fa-brand {
  font-family: var(--font-display);
  font-size: 15px;
  letter-spacing: 0.2em;
  color: var(--portal-ink);
  text-decoration: none;
  white-space: nowrap;
}
/* 副标降一档靠 --portal-ink-soft（实测亮 5.64:1 / 暗 5.6:1），
   不再叠 opacity：0.6 叠在主色上亮色只有 4.02:1，10px 小字达不到 AA。 */
.fa-brand em {
  font-style: normal;
  font-size: 10px;
  letter-spacing: 0.18em;
  color: var(--portal-ink-soft);
  margin-left: 8px;
}
.fa-nav {
  display: flex;
  align-items: center;
  gap: 24px;
  font-size: 13px;
}
.fa-nav-link {
  display: inline-flex;
  align-items: center;
  color: var(--portal-ink-soft);
  text-decoration: none;
  transition: color var(--dur-fast) var(--ease-out);
  white-space: nowrap;
}
.fa-nav-link:hover { color: var(--portal-ink); }
/* 登录按钮：实心墨底，与两个 CTA 同族（圆角走 --r-pill，页内只有 token 角一族） */
.fa-login {
  padding: 8px 20px;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  border-radius: var(--r-pill);
  background: var(--portal-ink);
  color: var(--portal-paper);
  font-weight: 600;
}
.fa-login:hover {
  background: var(--portal-seal);
  color: var(--portal-paper);
}

/* ─── 主体：统一收窄到 --portal-narrow（1000px 居中），与主页 / 目录页一致 ─── */
.fa-main {
  flex: 1;
  max-width: var(--portal-narrow);
  width: 100%;
  margin: 0 auto;
  box-sizing: border-box;
}
.fa-narrow {
  max-width: var(--portal-narrow);
  margin: 0 auto;
  padding: 0 clamp(20px, 4vw, 40px);
  width: 100%;
  box-sizing: border-box;
}

/* ─── 首屏 ─── */
.fa-hero {
  padding: clamp(40px, 6vw, 76px) 0 clamp(32px, 4vw, 52px);
  border-bottom: 1px solid var(--portal-line);
  background:
    radial-gradient(80% 60% at 50% 0%, color-mix(in srgb, var(--portal-seal) 6%, transparent), transparent 62%),
    var(--portal-paper);
}
.fa-back {
  display: inline-flex;
  align-items: center;
  font-size: 12.5px;
  color: var(--portal-ink-soft);
  text-decoration: none;
  margin-bottom: 24px;
}
.fa-back:hover { color: var(--portal-ink); }
.fa-eyebrow {
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--portal-seal);
  font-weight: 500;
}
.fa-h1 {
  margin-top: 16px;
  font-family: var(--font-display);
  font-size: clamp(1.8rem, 3.6vw, 2.75rem);
  line-height: 1.32;
  font-weight: 600;
  color: var(--portal-ink);
  text-wrap: balance;
}
/* 窄屏：把字号降到「第二行 13 个字正好一行」的量级（6.4vw × 13 ≈ 0.83 容器宽）。
   视觉稿 375 截图里第二行折在「收/钱」之间，末行只剩「钱。」两个字——正是卡片点名的
   「标题拆字」。这里换掉「自动折行」：字号随宽度缩，整行不折。
   521px 以上不触发：基础字号 1.8rem 下 13 字 ≈ 374px，任何 ≥521 的容器都放得下。 */
@media (max-width: 520px) {
  .fa-h1 { font-size: clamp(1.25rem, 6.4vw, 1.75rem); }
}
/* 两行标题各自成块：clamp 字号下中文仍整词断行，不会被算法拆字 */
.fa-h1-line { display: block; }
.fa-lead {
  margin-top: 20px;
  font-size: clamp(14px, 1.5vw, 17px);
  line-height: 1.85;
  color: var(--portal-ink-soft);
  max-width: 42ch;
}
/* 第二段（解释性正文）刻意比定稿段落一档：定稿那句是定位句，字数少、要压得住；
   两段同号会读成一段大砖头（实测初版 17px/15px 视觉上几乎等高）。 */
.fa-lead-detail {
  margin-top: 12px;
  font-size: 13.5px;
  line-height: 1.85;
  color: var(--portal-ink-soft);
  max-width: 46ch;
}
.fa-cta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 32px;
}
.fa-cta-row--center { justify-content: center; }

/* 按钮：min-height 48px 保证触控目标（移动端 44px 下限之上） */
.fa-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 0 24px;
  border-radius: var(--r-pill);
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  transition: background-color var(--dur-mid) var(--ease-out),
              color var(--dur-mid) var(--ease-out),
              box-shadow var(--dur-mid) var(--ease-out);
}
.fa-btn-ink {
  background: var(--portal-ink);
  color: var(--portal-paper);
}
.fa-btn-ink:hover { background: var(--portal-seal); }
.fa-btn-ghost {
  background: transparent;
  color: var(--portal-ink);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--portal-ink) 24%, transparent);
}
.fa-btn-ghost:hover {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--portal-ink) 62%, transparent);
}

/* ─── 通用区段 ─── */
.fa-sec {
  padding: clamp(48px, 6vw, 88px) 0;
  border-bottom: 1px solid var(--portal-line);
}
/* 锚点落点让开吸顶页头（含 16px 呼吸位），否则「看看怎么用」会把标题顶到页头下面 */
#steps { scroll-margin-top: calc(var(--portal-head-h) + 16px); }
.fa-sec--tail {
  padding: clamp(32px, 4vw, 48px) 0;
  border-bottom: 0;
}
.fa-h2 {
  margin-top: 12px;
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 2.5vw, 2rem);
  line-height: 1.34;
  font-weight: 600;
  color: var(--portal-ink);
  text-wrap: balance;
}

/* ─── 三步（细线分隔的横排，不是三张等高卡片堆叠） ─── */
.fa-steps {
  list-style: none;
  margin: 32px 0 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 232px), 1fr));
  border-top: 1px solid var(--portal-line);
}
.fa-step {
  padding: 24px 24px 28px 0;
  border-bottom: 1px solid var(--portal-line);
}
.fa-step + .fa-step {
  padding-left: 24px;
  border-left: 1px solid var(--portal-line);
}
.fa-step-n {
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.2em;
  color: var(--portal-seal);
}
.fa-step-title {
  margin-top: 12px;
  font-size: 15.5px;
  font-weight: 600;
  color: var(--portal-ink);
}
.fa-step-desc {
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--portal-ink-soft);
}

/* ─── 对比 ─── */
.fa-compare {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 20px;
  margin-top: 32px;
}
.fa-cmp {
  border: 1px solid var(--portal-line);
  border-radius: var(--r-card);
  padding: 24px;
  background: var(--portal-surface);
}
/* 「现在的做法」：虚线边 + 退后一档，读起来是「即将被换掉的旧态」 */
.fa-cmp--old {
  background: var(--portal-paper2);
  border-style: dashed;
}
.fa-cmp--old .fa-cmp-title { color: var(--portal-ink-soft); }
/* 「用拾绘之后」：玉青实线加一层浅投影，把结论落在这一侧 */
.fa-cmp--new {
  border-color: color-mix(in srgb, var(--portal-jade) 35%, transparent);
  box-shadow: 0 16px 40px -32px color-mix(in srgb, var(--portal-jade) 60%, transparent);
}
.fa-cmp--new .fa-cmp-title { color: var(--portal-jade); }
.fa-cmp-title {
  font-family: var(--font-display);
  font-size: 16px;
  font-weight: 600;
}
.fa-list {
  list-style: none;
  margin: 16px 0 0;
  padding: 0;
}
.fa-list li {
  position: relative;
  padding-left: 16px;
  font-size: 13px;
  line-height: 1.9;
  color: var(--portal-ink-soft);
}
.fa-list li::before {
  content: '';
  position: absolute;
  left: 0;
  top: 10px;
  width: 6px;
  height: 6px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--portal-ink) 28%, transparent);
}

/* ─── 截图位 ─── */
.fa-shots {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 268px), 1fr));
  gap: 16px;
  margin-top: 32px;
}

/* ─── 结尾 CTA ─── */
.fa-endcta {
  border: 1px solid var(--portal-line);
  border-radius: var(--r-card);
  background: var(--portal-paper2);
  padding: clamp(28px, 4vw, 48px);
  text-align: center;
}
.fa-endcta-title {
  font-family: var(--font-display);
  font-size: clamp(1.3rem, 2.4vw, 1.9rem);
  line-height: 1.36;
  font-weight: 600;
  color: var(--portal-ink);
  text-wrap: balance;
}
.fa-endcta-text {
  margin-top: 12px;
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--portal-ink-soft);
}
/* 视觉稿这里用了 opacity:.8，实测压到亮 3.48:1 / 暗 3.87:1，12px 正文不达 AA。
   语气上的「次要」已经由 --portal-ink-soft 表达，不再叠透明度。 */
.fa-endnote {
  margin-top: 20px;
  font-size: 12px;
  color: var(--portal-ink-soft);
}

/* ─── 页脚 ─── */
.fa-foot {
  border-top: 1px solid var(--portal-line);
  padding: 24px 0;
  text-align: center;
}
.fa-foot-text {
  margin-top: 8px;
  font-size: 13px;
  color: var(--portal-ink-soft);
}

/* ─── 移动端：单列；标题与按钮不挤压 ───
   三档容器都是 minmax(min(100%, …))，768 以下自然落单列；此处只补间距与步进线。 */
@media (max-width: 768px) {
  .fa-head-in { padding: 0 16px; gap: 12px; }
  .fa-nav { gap: 16px; }
  /* 触控目标：桌面按视觉稿保持文字高度，触屏档一律撑到 44px（实测导航项原本只有 19px 高）。
     页头 56px 装得下 44px 的项，不会顶破。 */
  .fa-nav-link { min-height: 44px; }
  .fa-login { min-height: 44px; }
  .fa-back { min-height: 44px; }
  .fa-brand { display: inline-flex; align-items: center; min-height: 44px; }
  .fa-hero { padding-top: 32px; }
  .fa-step { padding: 20px 0 24px; }
  /* 单列时左侧竖线没有意义（每条独占一行），去掉避免出现「半截竖线」 */
  .fa-step + .fa-step {
    padding-left: 0;
    border-left: 0;
  }
  /* 按钮保持自然宽度（视觉稿 375 截图里就是两个并排、不铺满）——
     铺满会与冻结视觉稿不一致；触控高度由 min-height:48px 兜住，不靠拉宽。 */
}
/* 品牌副标在极窄屏收起：375 下「拾绘 INKGLEAN + 主页/全部画师/登录」挤成两行会顶破 56px 页头 */
@media (max-width: 400px) {
  .fa-brand em { display: none; }
  .fa-brand { letter-spacing: 0.12em; }
}
</style>
