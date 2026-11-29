<template>
  <!-- 门户状态点 + 文字（设计稿 .tile-name 里那个小圆点）。
       色值走 artistStatus.ts 的 dotVar → portal-tokens.css --st-* → theme.css 亮暗变体，
       组件侧不写任何色值、不写 html.dark 分支。 -->
  <span class="portal-status" :class="`is-${resolved}`">
    <span class="portal-status-dot" aria-hidden="true" />
    <span class="portal-status-text">{{ t(labelKey) }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { artistStatusMeta, isArtistStatus } from '../../constants/artistStatus'

const props = withDefaults(
  defineProps<{
    /** 画师状态；脏数据/未知值一律按 hidden 呈现 */
    status?: string | null
    /** 用短文案（common.statusShort.*，密集列表/筛选器里用） */
    short?: boolean
  }>(),
  { status: 'open', short: false }
)

const { t } = useI18n()

const meta = computed(() => artistStatusMeta(props.status))
/** 归一化状态名，只用于挂 is-open / is-break 这类修饰类（筛选样式用） */
const resolved = computed(() => (isArtistStatus(props.status) ? props.status : 'hidden'))
/** 文案 key 只有一个来源：artistStatus.ts（禁止在模板里拼 status 字符串） */
const labelKey = computed(() => (props.short ? meta.value.shortLabelKey : meta.value.labelKey))
</script>

<style scoped>
.portal-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.portal-status-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  flex: 0 0 auto;
}
/* 状态点：唯一的色值出口是 CSS 变量（--st-*，亮暗各一套，见 portal-tokens.css） */
.portal-status.is-open .portal-status-dot { background: var(--st-open); }
.portal-status.is-full .portal-status-dot { background: var(--st-full); }
.portal-status.is-break .portal-status-dot { background: var(--st-break); }
.portal-status.is-hidden .portal-status-dot { background: var(--st-hidden); }
.portal-status-text {
  font-size: 13.5px;
  font-weight: 600;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink, currentColor);
}
</style>
