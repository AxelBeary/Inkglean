<template>
  <RouterLink class="back-fab" :to="target">
    {{ $t(returning ? 'artists.backToList' : 'showcaseNav.browse') }}
  </RouterLink>
</template>

<script setup lang="ts">
import { ARTIST_DIRECTORY_PATH, consumeLeave, lastList } from '../../utils/navMemory'

const props = defineProps<{ subdomain: string }>()
// 标记仅用于第一次进入时的文案。刷新、跨页和直访始终有明确的目录目的地。
const target = lastList() || ARTIST_DIRECTORY_PATH
const returning = consumeLeave(props.subdomain) || target !== ARTIST_DIRECTORY_PATH
</script>
