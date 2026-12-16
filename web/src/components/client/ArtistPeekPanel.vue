<template>
  <!-- 画师预览：桌面右侧抽屉 / 手机整页（同一组件，靠 CSS 断点切换形态）。
       交互口径照 AGENTS/homepage-20261128/ref2/v3/src/components/peek-drawer.tsx：
       Esc / 点遮罩 / 关闭键 / 浏览器后退 四条都能关；关闭后焦点归还触发元素。 -->
  <div class="peek-root" role="dialog" aria-modal="true" :aria-labelledby="titleId">
    <!-- 遮罩：手机整页形态下不显示（整页没有「外面」可点），故只在桌面渲染 -->
    <button
      type="button"
      class="peek-scrim"
      tabindex="-1"
      :aria-label="$t('artists.peekCloseMask')"
      @click="$emit('close')"
    ></button>

    <div ref="panelRef" class="peek-panel">
      <div class="peek-head">
        <p class="peek-eyebrow">{{ $t('artists.peekEyebrow', { status: statusLabel }) }}</p>
        <button
          ref="closeRef"
          type="button"
          class="peek-close"
          :aria-label="$t('artists.peekClose')"
          @click="$emit('close')"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>

      <div class="peek-body">
        <div class="peek-ident">
          <img
            v-if="artist.avatar && !avatarBroken"
            class="peek-avatar-img"
            :src="imgUrl(artist.avatar)"
            alt=""
            @error="avatarBroken = true"
          />
          <span v-else class="peek-avatar" aria-hidden="true">{{ initial }}</span>
          <div class="peek-ident-text">
            <h2 :id="titleId" class="peek-name">{{ artist.name }}</h2>
            <p class="peek-slug">@{{ artist.subdomain }}</p>
          </div>
        </div>

        <p class="peek-status">
          <span class="peek-dot" :class="`peek-dot--${artist.status}`" aria-hidden="true"></span>
          {{ statusLabel }}
        </p>

        <p v-if="artist.bio" class="peek-bio">{{ artist.bio }}</p>
        <p v-else class="peek-bio peek-bio--empty">{{ $t('landing.noBio') }}</p>

        <!-- 作品：预览只放三张（v3 口径：先看个大概，更多去主页） -->
        <h3 class="peek-h3">{{ $t('artists.peekWorks') }}</h3>
        <ul v-if="artworks.length" class="peek-works">
          <li v-for="(w, index) in artworks" :key="w.id" class="peek-work">
            <button
              type="button" class="peek-open-work"
              :aria-label="$t('showcaseNav.openWork', { n: index + 1 })"
              @click="$emit('go', artist.subdomain, w.id)"
            >
              <img
                v-if="w.image_path && !brokenWorks.has(w.id)"
                :src="imgUrl(w.image_path)"
                alt=""
                loading="lazy"
                @error="markWorkBroken(w.id)"
              />
              <span v-else class="peek-work-blank" aria-hidden="true"></span>
            </button>
          </li>
        </ul>
        <p v-else class="peek-hint">{{ $t('artists.peekNoWorks') }}</p>

        <p class="peek-hint peek-hint--foot">{{ $t('artists.peekMoreOnPage') }}</p>

        <!-- TODO(B1 展示位 / B2 主题 token 落地后)：预览补「档位价格」与「约稿须知」两节。
             现在不写，是因为 /api/artists 列表项不含价格与须知；现取要靠 getPublicPricing +
             getProfile 两个额外请求（预览里点多一次请求，且价格口径可能与展示位接口不同），
             届时随展示位一次拿全。在此之前不臆造价格——写死一个「¥… 起」比不写更糟。 -->
      </div>

      <div class="peek-foot">
        <button type="button" class="peek-go" @click="$emit('go', artist.subdomain)">
          {{ $t('artists.goHome') }}
        </button>
        <button type="button" class="peek-continue" @click="$emit('close')">
          {{ $t('artists.peekContinue') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ArtistListItem } from '../../api/types'

const props = defineProps<{
  artist: ArtistListItem
  /** 预览里展示的作品图（最多 3 张；接口取不到时给空数组，不臆造） */
  artworks: Array<{ id: number; image_path: string }>
}>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'go', subdomain: string, workId?: number): void }>()

const { t } = useI18n()
const panelRef = ref<HTMLElement | null>(null)
const closeRef = ref<HTMLButtonElement | null>(null)
const titleId = 'artist-peek-title'

const statusLabel = computed(() => t(`common.status.${props.artist.status}`))
const initial = computed(() => props.artist.name?.charAt(0) ?? '')
const imgUrl = (path: string | null | undefined) => (path ? `/uploads/${path}` : '')
const avatarBroken = ref(false)
const brokenWorks = reactive(new Set<number>())

watch([() => props.artist.id, () => props.artist.avatar], () => {
  avatarBroken.value = false
})

watch(
  [() => props.artist.id, () => props.artworks.map((w) => `${w.id}:${w.image_path}`).join('|')],
  () => {
    brokenWorks.clear()
  }
)

function markWorkBroken(id: number): void {
  brokenWorks.add(id)
}

// 打开前的焦点持有者：关闭时归还，键盘用户不会掉到页面顶部
let opener: HTMLElement | null = null
let prevOverflow = ''

/** Tab 循环不逃逸出面板（v3 同口径：首尾互换） */
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
    return
  }
  if (e.key !== 'Tab' || !panelRef.value) return
  const focusables = panelRef.value.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])'
  )
  if (focusables.length === 0) return
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = document.activeElement
  if (e.shiftKey && active === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

onMounted(async () => {
  opener = document.activeElement as HTMLElement | null
  prevOverflow = document.documentElement.style.overflow
  document.documentElement.style.overflow = 'hidden'
  document.addEventListener('keydown', onKey)
  await nextTick()
  closeRef.value?.focus({ preventScroll: true })
})

onUnmounted(() => {
  document.removeEventListener('keydown', onKey)
  document.documentElement.style.overflow = prevOverflow
  // 触发元素可能已因列表重渲染而移除，focus 前判 isConnected
  if (opener?.isConnected) opener.focus({ preventScroll: true })
})
</script>

<style scoped>
/* 桌面：右侧抽屉；手机（≤820）：整页。
   已拍板：手机不做 v3 的底部面板——667 高的机器上底部面板只剩不到 300px 可视。 */
.peek-root {
  position: fixed;
  inset: 0;
  z-index: 120;
}
.peek-scrim {
  position: absolute;
  inset: 0;
  width: 100%;
  background: rgba(11, 13, 31, 0.42);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  border: 0;
  padding: 0;
  cursor: default;
}
.peek-panel {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  width: min(460px, 100%);
  background: var(--portal-surface);
  border-left: 1px solid var(--portal-line);
  box-shadow: var(--portal-shadow-pop);
  will-change: transform;
}
.peek-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--portal-line);
}
.peek-eyebrow {
  font-size: var(--fs-eyebrow);
  letter-spacing: 0.2em;
  color: var(--portal-text-dim);
}
.peek-close {
  display: grid;
  place-items: center;
  /* 触控目标 ≥ 44×44（护栏要求） */
  width: 44px;
  height: 44px;
  border: 1px solid var(--portal-line-strong);
  border-radius: var(--portal-r-ctl);
  background: transparent;
  color: var(--portal-text);
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out);
}
.peek-close:hover { background: var(--bg-hover); }
.peek-body {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--sp-5) var(--sp-4);
}
.peek-ident { display: flex; align-items: center; gap: var(--sp-3); }
.peek-avatar,
.peek-avatar-img {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex: 0 0 auto;
  border-radius: 50%;
  object-fit: cover;
  background: var(--bg-inset);
  color: var(--portal-text-dim);
  font-family: var(--font-display);
  font-size: 20px;
}
.peek-ident-text { min-width: 0; }
.peek-name {
  font-family: var(--font-display);
  font-size: 21px;
  line-height: 1.35;
  color: var(--portal-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.peek-slug {
  margin-top: 2px;
  font-size: var(--fs-aux);
  color: var(--portal-text-dim);
}
.peek-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: var(--sp-4);
  padding: 4px 12px;
  border-radius: var(--portal-r-pill);
  background: var(--bg-inset);
  font-size: var(--fs-aux);
  color: var(--portal-text);
}
.peek-dot { width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto; background: var(--portal-st-break); }
.peek-dot--open { background: var(--portal-st-open); }
.peek-dot--full { background: var(--portal-st-full); }
.peek-dot--break { background: var(--portal-st-break); }
.peek-hint {
  font-size: var(--fs-aux);
  line-height: 1.7;
  color: var(--portal-text-dim);
}
.peek-hint--foot {
  margin-top: var(--sp-6);
  padding-top: var(--sp-4);
  border-top: 1px solid var(--portal-line);
}
.peek-bio {
  margin-top: var(--sp-4);
  font-size: var(--fs-body);
  line-height: 1.75;
  color: var(--portal-text-dim);
  white-space: pre-wrap;
}
.peek-bio--empty { font-style: italic; }
.peek-h3 {
  margin-top: var(--sp-6);
  margin-bottom: var(--sp-3);
  font-size: var(--fs-eyebrow);
  letter-spacing: 0.2em;
  color: var(--portal-text-dim);
}
.peek-works {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--sp-2);
  list-style: none;
}
.peek-open-work {
  display: block; width: 100%; min-height: 44px; padding: 0; border: 0;
  cursor: pointer; background: transparent;
}
.peek-work img,
.peek-work-blank {
  display: block;
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: cover;
  border-radius: var(--portal-r-ctl);
  background: var(--bg-inset);
}
.peek-foot {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border-top: 1px solid var(--portal-line);
  background: var(--portal-surface);
}
.peek-go,
.peek-continue {
  min-height: 44px;
  padding: 0 var(--sp-5);
  border-radius: var(--portal-r-pill);
  font-family: inherit;
  font-size: var(--fs-body);
  font-weight: 600;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
}
.peek-go {
  flex: 1;
  border: 1px solid var(--portal-text);
  background: var(--portal-text);
  color: var(--portal-surface);
}
.peek-go:hover { background: var(--portal-seal); border-color: var(--portal-seal); color: var(--portal-bg); }
.peek-continue {
  border: 1px solid var(--portal-line-strong);
  background: transparent;
  color: var(--portal-text);
}
.peek-continue:hover { background: var(--bg-hover); }

/* 手机：整页（不显示遮罩，面板铺满） */
@media (max-width: 820px) {
  .peek-scrim { display: none; }
  .peek-panel {
    width: 100%;
    border-left: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .peek-panel { animation: none; }
}
</style>
