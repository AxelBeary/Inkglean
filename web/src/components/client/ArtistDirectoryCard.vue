<template>
  <!-- 画师卡：头像 / 名字 / 状态点 + 标签 / bio 摘要 / 两个动作。
       整卡不是链接——卡里有两颗按钮（预览、前往主页），嵌套可点目标会让键盘与读屏都混乱。 -->
  <article class="card">
    <div class="card-avatar">
      <img v-if="artist.avatar && !avatarBroken" :src="imgUrl(artist.avatar)" alt="" loading="lazy" @error="avatarBroken = true" />
      <span v-else class="card-initial" aria-hidden="true">{{ initial }}</span>
    </div>

    <h2 class="card-name">
      <span class="card-dot" :class="`card-dot--${artist.status}`" aria-hidden="true"></span>
      <span class="card-name-text">{{ artist.name }}</span>
    </h2>
    <p class="card-status">{{ $t(`common.status.${artist.status}`) }}</p>

    <p class="card-bio">{{ artist.bio || $t('landing.noBio') }}</p>

    <div class="card-actions">
      <button type="button" class="card-btn" @click="$emit('peek', artist)">{{ $t('artists.peek') }}</button>
      <button type="button" class="card-btn card-btn--primary" @click="$emit('go', artist.subdomain)">
        {{ $t('artists.goHome') }}
      </button>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ArtistListItem } from '../../api/types'

const props = defineProps<{ artist: ArtistListItem }>()
defineEmits<{ (e: 'peek', a: ArtistListItem): void; (e: 'go', subdomain: string): void }>()

const avatarBroken = ref(false)
watch(() => props.artist.avatar, () => { avatarBroken.value = false })

// 名字首字兜底（无头像时）：与画师主页头像占位同口径
const initial = computed(() => props.artist.name?.charAt(0) ?? '')
const imgUrl = (path: string | null | undefined) => (path ? `/uploads/${path}` : '')
</script>

<style scoped>
.card {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: var(--sp-4);
  border: 1px solid var(--portal-line);
  border-radius: var(--portal-r-card);
  background: var(--portal-surface);
  box-shadow: var(--portal-shadow-card);
  transition: transform 0.28s var(--ease-out), box-shadow var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
}
.card:hover {
  transform: translate3d(0, -3px, 0);
  border-color: var(--portal-line-strong);
  box-shadow: var(--portal-shadow-pop);
}
@media (prefers-reduced-motion: reduce) {
  .card { transition-duration: 0.01ms; }
  .card:hover { transform: none; }
}
.card-avatar { margin-bottom: var(--sp-3); }
.card-avatar img,
.card-initial {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  object-fit: cover;
  background: var(--bg-inset);
  color: var(--portal-text-dim);
  font-family: var(--font-display);
  font-size: 24px;
}
.card-name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 17px;
  font-weight: 600;
  color: var(--portal-text);
  min-width: 0;
}
.card-name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card-status { margin-top: 4px; font-size: var(--fs-aux); color: var(--portal-text-dim); }
.card-bio {
  margin-top: var(--sp-2);
  flex: 1;
  font-size: var(--fs-aux);
  line-height: 1.65;
  color: var(--portal-text-dim);
  /* 简介最多 3 行：不截断会把整行卡片拉高（主页卡片的既有教训） */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
}
.card-actions { display: flex; gap: var(--sp-2); margin-top: var(--sp-4); }
.card-btn {
  flex: 1;
  min-height: 44px;
  padding: 0 var(--sp-3);
  border: 1px solid var(--portal-line-strong);
  border-radius: var(--portal-r-pill);
  background: transparent;
  color: var(--portal-text);
  font-family: inherit;
  font-size: var(--fs-body);
  font-weight: 600;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
}
.card-btn:hover { background: var(--bg-hover); }
.card-btn--primary {
  border-color: var(--portal-text);
  background: var(--portal-text);
  color: var(--portal-surface);
}
.card-btn--primary:hover { background: var(--portal-seal); border-color: var(--portal-seal); color: var(--portal-bg); }
.card-dot { width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto; }
.card-dot--open {
  background: var(--portal-st-open);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--portal-st-open) 18%, transparent);
}
.card-dot--full { background: var(--portal-st-full); }
.card-dot--break { background: var(--portal-st-break); }
</style>
