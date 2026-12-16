<script setup lang="ts">
import ArtistLayout from './ArtistLayout.vue'
import { useArtistStore } from '../stores/artist'
import { bindWorkbenchSession } from '../utils/workbenchContext'

const cachedPaths = ['/orders', '/queue']
const artist = useArtistStore()
const generation = bindWorkbenchSession(artist)
</script>

<template>
  <ArtistLayout v-slot="layout">
    <router-view v-if="artist.loggedIn && (artist.sessionVerified || layout?.preservePage)" v-slot="{ Component, route }" :key="generation">
      <KeepAlive>
        <component :is="Component" v-if="artist.sessionVerified && cachedPaths.includes(route.path)" :key="route.path" />
      </KeepAlive>
      <!-- 其他页面只保留当前路径核验会话时的输入，切换订单即卸载。 -->
      <KeepAlive v-if="!cachedPaths.includes(route.path)" :key="route.path">
        <component :is="Component" v-if="artist.sessionVerified" />
      </KeepAlive>
    </router-view>
  </ArtistLayout>
</template>
