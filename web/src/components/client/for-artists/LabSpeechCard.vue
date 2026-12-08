<template>
  <!-- 订单推进面板附属：节点话术一键复制（对齐真实后台 StageListView 话术 + CommPanel 复制；介绍页不唤起 QQ 外部协议） -->
  <div class="speech-card">
    <div class="speech-head">
      <span class="speech-title">{{ $t('forArtists.lab.speechTitle') }}</span>
      <label class="speech-raw-toggle">
        <input v-model="showRaw" type="checkbox" />
        <span>{{ $t('forArtists.lab.speechShowRaw') }}</span>
      </label>
    </div>
    <Transition name="speech-swap" mode="out-in">
      <p :key="`${stageIdx}-${showRaw}`" class="speech-text" :class="{ 'is-raw': showRaw }">
        <template v-for="(part, i) in parts" :key="i">
          <mark v-if="part.isVar" class="speech-var">{{ showRaw ? part.raw : part.value }}</mark>
          <template v-else>{{ part.raw }}</template>
        </template>
      </p>
    </Transition>
    <div class="speech-foot">
      <span class="speech-note">{{ $t('forArtists.lab.speechQqNote') }}</span>
      <button type="button" class="speech-copy" :class="{ 'is-done': copyState === 'ok' }" @click="copy">
        {{ copyState === 'ok' ? $t('forArtists.lab.speechCopied') : $t('forArtists.lab.speechCopy') }}
      </button>
    </div>
    <p v-if="copyState === 'fail'" class="speech-fail" role="status">{{ $t('forArtists.lab.speechCopyFailed') }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { copyText } from '../../../utils/clipboard'

const props = defineProps<{ stageIdx: number; stageName: string; paid: number; unpaid: number; total: number }>()
const { t } = useI18n()

const showRaw = ref(false)
const copyState = ref<'idle' | 'ok' | 'fail'>('idle')
let copyTimer: number | undefined

/** 变量名 → 演示值。中文界面的变量名即真实后台话术 token（中文契约）；英文界面为展示译名 */
const values = computed<Record<string, string>>(() => ({
  [t('forArtists.lab.speechTok.client')]: t('forArtists.lab.speechClient'),
  [t('forArtists.lab.speechTok.stage')]: props.stageName,
  [t('forArtists.lab.speechTok.due')]: t('forArtists.lab.speechDue'),
  [t('forArtists.lab.speechTok.total')]: `¥${props.total}`,
  [t('forArtists.lab.speechTok.paid')]: `¥${props.paid}`,
  [t('forArtists.lab.speechTok.unpaid')]: `¥${props.unpaid}`
}))

/** 同后台替换口径：模板里 {变量名} 换成值，未知变量原样保留 */
const parts = computed(() => {
  const raw = t(`forArtists.lab.speechRaw${props.stageIdx}`)
  const out: Array<{ raw: string; value: string; isVar: boolean }> = []
  const re = /\{([^{}]+)\}/g
  let last = 0
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    if (m.index > last) out.push({ raw: raw.slice(last, m.index), value: '', isVar: false })
    const v = values.value[m[1]]
    out.push(v == null ? { raw: m[0], value: '', isVar: false } : { raw: m[0], value: v, isVar: true })
    last = m.index + m[0].length
  }
  if (last < raw.length) out.push({ raw: raw.slice(last), value: '', isVar: false })
  return out
})

/** 复制的永远是填好变量的成品文本（不管当前是否在看模板原文） */
const rendered = computed(() => parts.value.map((p) => (p.isVar ? p.value : p.raw)).join(''))

async function copy(): Promise<void> {
  const ok = await copyText(rendered.value)
  copyState.value = ok ? 'ok' : 'fail'
  if (copyTimer !== undefined) window.clearTimeout(copyTimer)
  copyTimer = ok ? window.setTimeout(() => { copyState.value = 'idle'; copyTimer = undefined }, 1500) : undefined
}

watch(() => props.stageIdx, () => { copyState.value = 'idle' })
onUnmounted(() => { if (copyTimer !== undefined) window.clearTimeout(copyTimer) })
</script>

<style scoped>
.speech-card { margin-top: 16px; padding: 12px; border-radius: var(--r-ctl); border: 1px solid var(--portal-line); background: var(--portal-surface); }
.speech-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.speech-title { font-size: 13px; font-weight: 700; color: var(--portal-ink); }
.speech-raw-toggle { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; font-size: 12px; color: var(--portal-ink-soft); cursor: pointer; }
.speech-raw-toggle input { accent-color: var(--portal-jade); }
.speech-text { margin-top: 8px; font-size: 13px; line-height: 1.9; color: var(--portal-ink); }
.speech-var { padding: 0 4px; border-radius: var(--r-line); background: color-mix(in srgb, var(--portal-jade) 14%, transparent); color: var(--portal-jade); font-weight: 700; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.speech-text.is-raw .speech-var { background: color-mix(in srgb, var(--color-warning) 16%, transparent); color: var(--color-warning); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; }
.speech-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; }
.speech-note { font-size: 11.5px; line-height: 1.6; color: var(--portal-ink-soft); }
.speech-copy { flex: 0 0 auto; min-height: 32px; padding: 0 16px; border-radius: var(--r-line); border: 1px solid var(--portal-jade); background: transparent; color: var(--portal-jade); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: background-color var(--dur-fast), color var(--dur-fast); }
.speech-copy.is-done { background: var(--portal-jade); color: var(--portal-paper); }
.speech-fail { margin-top: 4px; font-size: 12px; color: var(--portal-seal); }
.speech-swap-leave-active { transition: opacity 0.12s var(--ease-out); }
.speech-swap-enter-active { transition: opacity 0.24s var(--ease-out), transform 0.24s var(--ease-out); }
.speech-swap-leave-to { opacity: 0; }
.speech-swap-enter-from { opacity: 0; transform: translate3d(0, 4px, 0); }
@media (max-width: 768px) {
  .speech-copy, .speech-raw-toggle { min-height: 44px; }
  .speech-foot { flex-wrap: wrap; }
}
@media (prefers-reduced-motion: reduce) {
  .speech-swap-leave-active, .speech-swap-enter-active, .speech-copy { transition-duration: 0.01ms; }
}
</style>
