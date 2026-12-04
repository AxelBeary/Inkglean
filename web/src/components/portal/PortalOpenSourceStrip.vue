<template>
  <!-- 开源条（压缩版）：一句标题 + 一句说明 + 版本号/协议/技术栈 + **一个** GitHub 按钮。
       ⚠ 制作人 2026-11-28 拍板：部署内容压缩，直接引导到 GitHub
         「防止未来部署方式改变还得过来维护」→ **代码块整块删掉**，只留一句 + 一个按钮。
       ⚠ 不要 star 数（已明确否掉）——本组件不取、不显示。
       ⚠ 版本号**必须**来自 useGithubVersion（GET /api/public/github-version）；
         接口 live:false 或失败 → 显示「—」，**绝不硬编码**。 -->
  <section id="oss" class="oss-sec" aria-labelledby="oss-title">
    <div class="oss portal-reveal">
      <div class="oss-main">
        <!-- h2 而非视觉稿的 h3：本块与展示位/双栏能力同为页面一级区段，
             各段顶标题统一 h2，避免出现「h2 之后直接 h3」的跳级
             （LandingPage.hero.test.ts 的层级用例正是拦这个） -->
        <h2 id="oss-title" class="oss-title">{{ $t('portal.oss.title') }}</h2>
        <p class="oss-desc">{{ $t('portal.oss.desc') }}</p>
        <div class="oss-meta">
          <span class="oss-ver" :title="versionTitle">{{ versionText }}</span>
          <span>{{ $t('portal.oss.license') }}</span>
          <span>{{ $t('portal.oss.stack') }}</span>
        </div>
      </div>
      <div class="oss-cta">
        <a class="btn-dark" :href="repoUrl" target="_blank" rel="noopener noreferrer">
          {{ $t('portal.oss.cta') }}
        </a>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { GithubVersionResult } from '../../api/types'

const props = withDefaults(
  defineProps<{
    /** `tag` 为 null = 接口失败或服务端 live:false，均显示「—」 */
    version?: GithubVersionResult | null
    loading?: boolean
  }>(),
  { version: null, loading: false }
)

const { t } = useI18n()

/**
 * 仓库地址：单一事实源在本组件。
 * 与 docs/OPS.md:285（`gh api repos/AxelBeary/Inkglean/...`）和
 * docs/comms/archive-20260821/STATUS（仓库更名记录：Brushline-HuiYue → AxelBeary/Inkglean）一致。
 * 不用接口下发：这是固定项目主页，不是会变的部署说明。
 */
const repoUrl = 'https://github.com/AxelBeary/Inkglean'

/**
 * 版本号展示：
 *   · 已加载且 live 且有 tag → 原样显示（如 v1.2.0）
 *   · 加载中 → 也显示「—」（不显示假版本，也不留空让布局抖）
 *   · 失败 / live:false → 「—」
 * ⚠ 任何分支都**不回落**到写死的版本号——那正是制作人要避免的维护负担。
 */
const versionText = computed(() => {
  const v = props.version
  if (!v || !v.live || !v.tag) return '—'
  return v.tag
})

const versionTitle = computed(() =>
  props.loading ? t('portal.oss.versionLoading') : t('portal.oss.versionHint')
)
</script>

<style scoped>
.oss-sec {
  padding: clamp(56px, 7vw, 96px) 0;
  border-top: 1px solid var(--border-color);
  scroll-margin-top: 80px;
}
.oss {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: clamp(24px, 3vw, 32px);
  border: 1px solid var(--border-color);
  border-radius: var(--r-card);
  background: var(--pal-bg-alt);
}
.oss-main { min-width: 0; }
.oss-title {
  font-family: var(--font-display);
  font-size: clamp(1.1rem, 1.8vw, 1.4rem);
  font-weight: 600;
  line-height: 1.4;
  color: var(--text-primary);
}
.oss-desc {
  margin-top: 8px;
  font-size: 13.5px;
  line-height: 1.78;
  color: var(--text-secondary);
  max-width: 48ch;
}
.oss-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-top: 14px;
  font-size: 11.5px;
  color: var(--text-secondary);
  letter-spacing: 0.04em;
}
/* 版本号等宽，避免「—」与 v1.2.0 切换时横向跳动 */
.oss-ver {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
}
.oss-cta { flex: 0 0 auto; }
.btn-dark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 46px;
  padding: 0 24px;
  border-radius: var(--r-line);
  background: var(--text-primary);
  color: var(--pal-bg);
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  transition: background var(--dur-mid) var(--ease-out);
  white-space: nowrap;
}
.btn-dark:hover { background: var(--color-danger); }
.btn-dark:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
@media (max-width: 820px) {
  .oss-sec { padding: 44px 0; }
  .oss { flex-direction: column; align-items: flex-start; }
  .oss-cta { width: 100%; }
  .btn-dark { width: 100%; }
}
</style>
