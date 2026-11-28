<template>
  <!-- 「返回全部画师」：只在「从全部画师页点进来」时出现（navMemory.rememberLeave/consumeLeave 的口径）。
       两条路（与 utils/navMemory.ts 头注释一致）：
        · 标记命中 = 上一条历史条目就是列表页 → back() 直接回去，
          滚动位置与筛选状态由列表自己还原（列表按 URL 命中恢复 scroll，见 ArtistDirectory.restoreScroll）；
        · 标记没命中（刷新/分享链接直接进画师页）→ 不显示，避免给一个假的「返回列表」。
       刻意不用 history.length 判断：新标签页直接打开画师页时 length 也可能 >1，判不准。 -->
  <button v-if="visible" type="button" class="back-fab" @click="goBack">
    <span class="back-arrow" aria-hidden="true">←</span>
    <span>{{ $t('artists.backToList') }}</span>
  </button>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ARTIST_DIRECTORY_PATH, consumeLeave, lastList } from '../../utils/navMemory'

const props = defineProps<{ subdomain: string }>()

const visible = ref(false)

onMounted(() => {
  // consumeLeave 一次性（取即清）：只在本页用过一次，回头再从别处进来不误显示
  visible.value = consumeLeave(props.subdomain)
})

/** 上一条历史条目存在吗（vue-router 把 back/current/forward 都写在 history.state 里） */
function hasPreviousEntry(): boolean {
  const st = window.history.state as { back?: unknown } | null
  return !!st && st.back != null
}

function goBack(): void {
  /*
   * 「能 history.back() 就 back（还原滚动位置），否则回最近一次的列表」——
   * 这正是任务书给 navMemory 定的契约，两条都实现：
   *  · back()：直接调 window.history.back()，语义与 router.back() 等价（vue-router 4.6.5 的
   *    router.go(-1) 最终就是 history.go(-1)；popstate 由 vue-router 自己的监听器接住）。
   *    这样这个纯展示件不必注入 router，画师主页在单测/预览环境里没有 router 也能渲染。
   *  · 没有可退条目（极少见：例如标记命中但历史被浏览器整理过）→ 用 lastList() 回那条列表，
   *    连 lastList 都没有就回 /artists 默认页。这条路是整页跳转，慢一点但一定到得了。
   */
  if (hasPreviousEntry()) {
    window.history.back()
    return
  }
  window.location.assign(lastList() || ARTIST_DIRECTORY_PATH)
}
</script>

<style scoped>
.back-fab {
  position: fixed;
  left: 16px;
  top: calc(16px + env(safe-area-inset-top));
  z-index: 96;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  /* 触控目标 ≥44 */
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--border-color-strong);
  border-radius: 999px;
  background: var(--bg-card);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--shadow-card);
  transition: background var(--dur-fast) var(--ease-out);
}
.back-fab:hover { background: var(--bg-hover); }
.back-arrow { font-size: 15px; line-height: 1; }
</style>