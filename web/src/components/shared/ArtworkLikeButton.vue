<!--
  ArtworkLikeButton — 作品点赞按钮（F1，共享逻辑组件）

  硬约束：不写布局/装饰样式（无 margin/padding/background/border-radius/font-size）。
  颜色继承 currentColor（模板定 color），大小跟随 1em（模板定 font-size）。
  组件只负责：状态切换、API 调用、localStorage 持久化、心形填充过渡 + 弹跳微动画。

  T5（用户拍板）：0 赞不显示数字，只显示空心 ♥；有赞才显示计数。
  localStorage key：huiyue_liked_${subdomain}（JSON 数组，按画师隔离）。

  WEB-07（波2审计）：toggle 成功后同步 emit `update:liked` + `update:count`，
  父级（TplGallery 等）据此维护响应式的 likedIds/likeCounts 覆盖，
  避免翻页/开关灯箱后按 setup 一次性快照回显（红心变空心、再点多加一次）。
-->
<template>
  <button
    type="button"
    class="like-btn"
    :class="{ 'like-btn--liked': isLiked, 'like-btn--pop': popping }"
    :aria-pressed="isLiked"
    :aria-label="isLiked ? t('common.unlike') : t('common.like')"
    :disabled="busy"
    @click="toggle"
  >
    <svg class="like-heart" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
    </svg>
    <span v-if="count > 0" class="like-count">{{ count }}</span>
  </button>
</template>

<script setup lang="ts">
import { ref, watch, computed, onUnmounted } from 'vue'
import type { PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import { artistPublicApi } from '../../api/index'
import { safeGetItem, safeSetItem } from '../../utils/storage'

const { t } = useI18n()

const props = defineProps({
  artworkId: { type: Number, required: true },
  initialCount: { type: Number, default: 0 },
  liked: { type: Boolean, default: false },
  subdomain: { type: String, default: '' },
  /**
   * 父级记账回调（id, liked, count）。宿主会在请求在途时卸载本按钮（画册 out-in 翻页带 key、
   * 灯箱 destroy-on-close），Vue 对已卸载实例的 emit 直接丢弃（runtime-core emit: isUnmounted → return），
   * 父级点赞表因此漏记 → 翻回显示未赞、再点重复点赞。函数 prop 是普通闭包，卸载后仍可调用。
   * 传了它就只走回调、不再 emit；不传则保持 update:liked / update:count 事件契约。
   */
  likeSync: { type: Function as PropType<(artworkId: number, liked: boolean, count: number) => void>, default: null }
})

// WEB-07：新增 `update:liked` — toggle 成功后广播新状态，父级据此同步 likedIds 集合，
// 避免翻页/关灯箱后重建按钮读到陈旧的父级快照（红心变空心、再点多加一次）
// 第二个参数是本次操作的作品 id（入口快照）：宿主可能在响应回来前已翻到别的作品，
// 只回传布尔值会让父级按「当前作品」记账，把 A 的点赞态记到 B 头上。
const emit = defineEmits<{
  (e: 'update:count', count: number, artworkId: number): void
  (e: 'update:liked', liked: boolean, artworkId: number): void
}>()

const isLiked = ref(props.liked)
const count = ref(props.initialCount)
const busy = ref(false)
const popping = ref(false)
// L-5: 弹跳复位定时器句柄——卸载时清理，防组件销毁后仍回写已卸载组件状态
let popTimer: number | null = null
/** 已卸载：晚到的响应只记账（回调 + 持久化），不再写本地展示态/起弹跳定时器 */
let disposed = false

/** b3 猎杀：props 变化（父级切换作品/数据刷新）时同步本地状态，storage key 随 subdomain 响应式 */
const storageKey = computed(() => `huiyue_liked_${props.subdomain}`)
watch(() => props.liked, (v) => { if (!busy.value) isLiked.value = v })
watch(() => props.initialCount, (v) => { if (!busy.value) count.value = v })
// 翻到另一件作品：展示态立即跟随（即使上一件的请求还在途）。busy 期间上面两个 watcher 被门住，
// 没有这条的话按钮会一直显示上一件作品的红心/计数（深调 M-1）。
watch(() => props.artworkId, () => {
  isLiked.value = props.liked
  count.value = props.initialCount
})

function readIds(): number[] {
  // G-5: 裸读写换 safe 封装（存储禁用/损坏 JSON 均按未点赞降级）
  const raw = safeGetItem(storageKey.value)
  if (!raw) return []
  try {
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids) ? (ids as number[]) : []
  } catch { return [] }
}

function persist(targetId: number, liked: boolean) {
  const ids = new Set(readIds())
  if (liked) ids.add(targetId)
  else ids.delete(targetId)
  safeSetItem(storageKey.value, JSON.stringify([...ids]))
}

async function toggle() {
  if (busy.value) return
  // 入口快照：响应回来时 props 可能已指向另一件作品（灯箱翻页），记账/持久化/广播必须记在发起者头上
  const targetId = props.artworkId
  const wasLiked = isLiked.value
  const prevCount = count.value
  // 回调也在入口快照：响应回来时宿主可能已换了一份 props
  const sync = props.likeSync
  busy.value = true
  try {
    const res = wasLiked
      ? await artistPublicApi.unlikeArtwork(targetId)
      : await artistPublicApi.likeArtwork(targetId)
    const nextLiked = !wasLiked
    // 204 空体时用发起时的旧计数，不能用 count.value（翻页后它已是新作品的计数）
    const nextCount = res?.likeCount ?? prevCount
    // 只有仍停在同一件作品、且按钮还挂着时才回写展示态与弹跳；已翻页则保持新作品自己的状态
    // （由 artworkId watcher 同步），不在新作品上播放弹跳
    const stillShowing = !disposed && targetId === props.artworkId
    if (stillShowing) {
      isLiked.value = nextLiked
      // F0228: 204 空体时 res 为 undefined，res.likeCount 会抛错中断后续 emit/persist（红心翻了但状态没落地）；安全取值
      count.value = res?.likeCount ?? count.value
    }
    // WEB-07：父级两个覆盖表都要更新（带作品 id，防翻页错记）；有回调走回调（卸载后仍有效），否则先 liked 后 count 广播
    if (sync) sync(targetId, nextLiked, nextCount)
    else {
      emit('update:liked', nextLiked, targetId)
      emit('update:count', nextCount, targetId)
    }
    persist(targetId, nextLiked)
    if (stillShowing) {
      // 弹跳微动画：加 class 触发 CSS animation，结束后移除
      popping.value = true
      if (popTimer) clearTimeout(popTimer)
      popTimer = setTimeout(() => { popping.value = false }, 350)
    }
  } catch { /* 网络失败静默，不打断浏览 */ }
  finally { busy.value = false }
}

// L-5: 卸载清理弹跳复位定时器（对齐生命周期钩子收口）
onUnmounted(() => { disposed = true; if (popTimer) clearTimeout(popTimer) })
</script>

<style scoped>
/* 行为基线样式（非装饰）：按钮重置 + 心形状态过渡 + 弹跳动画。
   颜色 = currentColor（模板控制），大小 = 1em（模板 font-size 控制）。 */
.like-btn {
  appearance: none;
  border: 0;
  background: none;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 0.3em;
  color: inherit;
  font: inherit;
  line-height: 1;
}
.like-btn:disabled { cursor: default; }
.like-heart {
  width: 1em;
  height: 1em;
  flex-shrink: 0;
}
.like-heart path {
  fill: transparent;
  stroke: currentColor;
  stroke-width: 2;
  transition: fill var(--dur-mid) var(--ease-out), stroke var(--dur-mid) var(--ease-out);
}
.like-btn--liked .like-heart path {
  fill: currentColor;
}
.like-btn--pop .like-heart {
  /* T 波：like-pop 缓动 token 化（同曲线 --ease-out），弹跳幅度收敛至克制范围 */
  animation: like-pop var(--dur-slow) var(--ease-out);
}
@keyframes like-pop {
  0% { transform: scale(1); }
  40% { transform: scale(1.12); }
  100% { transform: scale(1); }
}
</style>
