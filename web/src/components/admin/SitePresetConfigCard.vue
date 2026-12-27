<template>
  <!-- REQ-045 §7 / T17：站长站点预设与能力配置中心
       切换前展示变更项与安全边界声明；仅调整站点级开关，绝不改动既有画师账号、成员资格或公开可见性。 -->
  <section class="spc-group" :aria-label="t('admin.siteConfig.title')">
    <header class="spc-head">
      <div class="spc-head-main">
        <div class="spc-title">{{ t('admin.siteConfig.title') }}</div>
        <span v-if="snapshot" class="spc-pill" :data-current-preset="snapshot.preset">
          {{ t('admin.siteConfig.currentPreset', { name: presetTitle(snapshot.preset) }) }}
        </span>
      </div>
      <p class="spc-sub">{{ t('admin.siteConfig.subtitle') }}</p>
    </header>

    <div v-if="loadFailed" class="spc-error" role="alert">
      <span>{{ t('admin.siteConfig.loadFailed') }}</span>
      <el-button size="small" @click="load">{{ t('common.loadRetry') }}</el-button>
    </div>

    <template v-else-if="snapshot">
      <div class="spc-presets" role="radiogroup" :aria-label="t('admin.siteConfig.title')">
        <button
          v-for="item in snapshot.presets"
          :key="item.id"
          type="button"
          role="radio"
          class="spc-preset"
          :class="{
            'is-active': snapshot.preset === item.id,
            'is-pending': pendingPreset === item.id
          }"
          :aria-checked="snapshot.preset === item.id ? 'true' : 'false'"
          :disabled="saving || !canEditPresets"
          :data-site-preset="item.id"
          @click="selectPreset(item.id)"
        >
          <span class="spc-preset-name">{{ t(`admin.siteConfig.presets.${item.id}.name`) }}</span>
          <span class="spc-preset-desc">{{ t(`admin.siteConfig.presets.${item.id}.desc`) }}</span>
        </button>
      </div>

      <!-- 切换影响预览（确认前零写入） -->
      <Transition name="spc-reveal">
        <div v-if="pendingPreset" class="spc-preview" role="region" :aria-label="t('admin.siteConfig.previewTitle')">
          <div class="spc-preview-title">
            {{ t('admin.siteConfig.previewTitle') }} · {{ t(`admin.siteConfig.presets.${pendingPreset}.name`) }}
          </div>
          <ul v-if="pendingDiffs.length" class="spc-diff-list">
            <li v-for="diff in pendingDiffs" :key="diff.key" class="spc-diff-item" :data-diff-key="diff.key">
              <span class="spc-diff-label">{{ t(`admin.siteConfig.fields.${diff.key}`) }}</span>
              <span class="spc-diff-values">{{ diff.from }} → <strong>{{ diff.to }}</strong></span>
            </li>
          </ul>
          <p v-else class="spc-preview-none">{{ t('admin.siteConfig.previewNoChange') }}</p>
          <p class="spc-safe-note">{{ t('admin.siteConfig.previewSafeNote') }}</p>
          <div class="spc-preview-actions">
            <el-button
              type="primary"
              size="small"
              :loading="saving"
              data-spc="confirm-preset"
              @click="confirmApplyPreset"
            >
              {{ t('admin.siteConfig.confirmApply') }}
            </el-button>
            <el-button size="small" :disabled="saving" data-spc="cancel-preset" @click="pendingPreset = null">
              {{ t('admin.siteConfig.cancelPreview') }}
            </el-button>
          </div>
        </div>
      </Transition>

      <!-- 当前值 / 默认值 / 生效时机一览 -->
      <div class="spc-table-wrap">
        <table class="spc-table">
          <thead>
            <tr>
              <th>{{ t('admin.siteConfig.colSetting') }}</th>
              <th>{{ t('admin.siteConfig.colCurrent') }}</th>
              <th>{{ t('admin.siteConfig.colDefault') }}</th>
              <th>{{ t('admin.siteConfig.colTiming') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in snapshot.items" :key="item.key" :data-config-row="item.key">
              <td>{{ t(`admin.siteConfig.fields.${item.key}`) }}</td>
              <td :class="{ 'is-changed': !item.isDefault }">{{ formatValue(item.key, item.current) }}</td>
              <td class="spc-dim">{{ formatValue(item.key, item.defaultValue) }}</td>
              <td class="spc-dim">{{ t('admin.siteConfig.timingImmediate') }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="spc-footer">
        <el-button
          size="small"
          :loading="saving"
          :disabled="allDefault || !canEditPresets"
          data-spc="reset-defaults"
          @click="onResetDefaults"
        >
          {{ t('admin.siteConfig.resetBtn') }}
        </el-button>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getActivePinia } from 'pinia'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { useArtistStore } from '../../stores/artist'
import {
  siteConfigApi,
  type SiteConfigSnapshot,
  type SiteConfigValues,
  type SitePresetId,
  type SitePresetResolution
} from '../../api/modules/site-capabilities'

const emit = defineEmits<{
  updated: [snapshot: SiteConfigSnapshot]
}>()

const { t } = useI18n()
const artistStore = getActivePinia() ? useArtistStore() : null
const canEditPresets = computed(() => (
  artistStore && typeof artistStore.hasAdminPermission === 'function'
    ? artistStore.hasAdminPermission('system:presets')
    : true
))

const snapshot = ref<SiteConfigSnapshot | null>(null)
const loadFailed = ref(false)
const saving = ref(false)
const pendingPreset = ref<SitePresetId | null>(null)

const allDefault = computed(() => snapshot.value ? snapshot.value.items.every(item => item.isDefault) : true)

const pendingDiffs = computed(() => {
  if (!snapshot.value || !pendingPreset.value) return []
  const target = snapshot.value.presets.find(p => p.id === pendingPreset.value)
  if (!target) return []
  const keys: Array<keyof SiteConfigValues> = ['directoryEnabled', 'onboardingMode', 'statsMode', 'statsEnabled']
  return keys
    .filter(key => snapshot.value!.values[key] !== target.values[key])
    .map(key => ({
      key,
      from: formatValue(key, snapshot.value!.values[key]),
      to: formatValue(key, target.values[key])
    }))
})

function presetTitle(preset: SitePresetResolution): string {
  return preset === 'custom'
    ? t('admin.siteConfig.presetCustom')
    : t(`admin.siteConfig.presets.${preset}.name`)
}

function formatValue(key: keyof SiteConfigValues, value: boolean | string): string {
  if (key === 'directoryEnabled' || key === 'statsEnabled') {
    return t(value ? 'admin.siteConfig.values.enabled' : 'admin.siteConfig.values.disabled')
  }
  if (key === 'onboardingMode') {
    return t(value === 'invite' ? 'admin.siteConfig.values.invite' : 'admin.siteConfig.values.manual')
  }
  if (value === 'off') return t('admin.siteConfig.values.statsOff')
  if (value === 'on') return t('admin.siteConfig.values.statsOn')
  return t('admin.siteConfig.values.statsHidden')
}

async function load(): Promise<void> {
  loadFailed.value = false
  try {
    snapshot.value = await siteConfigApi.get()
  } catch {
    loadFailed.value = true
  }
}

function selectPreset(id: SitePresetId): void {
  pendingPreset.value = pendingPreset.value === id ? null : id
}

async function confirmApplyPreset(): Promise<void> {
  if (!pendingPreset.value || saving.value) return
  saving.value = true
  try {
    const next = await siteConfigApi.applyPreset(pendingPreset.value)
    snapshot.value = next
    pendingPreset.value = null
    emit('updated', next)
    ElMessage.success(t('admin.siteConfig.applied'))
  } catch {
    ElMessage.error(t('admin.siteConfig.applyFailed'))
  } finally {
    saving.value = false
  }
}

async function onResetDefaults(): Promise<void> {
  if (saving.value || allDefault.value) return
  try {
    await ElMessageBox.confirm(t('admin.siteConfig.resetConfirm'), t('admin.siteConfig.resetBtn'))
  } catch {
    return
  }
  saving.value = true
  try {
    const next = await siteConfigApi.reset()
    snapshot.value = next
    pendingPreset.value = null
    emit('updated', next)
    ElMessage.success(t('admin.siteConfig.resetDone'))
  } catch {
    ElMessage.error(t('admin.siteConfig.applyFailed'))
  } finally {
    saving.value = false
  }
}

onMounted(load)
defineExpose({ reload: load })
</script>

<style scoped>
.spc-group {
  margin-top: 16px;
  max-width: 860px;
  padding: 16px 24px 20px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  box-shadow: var(--sh-1);
  display: grid;
  gap: 16px;
}
.spc-head { display: grid; gap: 8px; }
.spc-head-main { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.spc-title {
  display: flex; align-items: center; gap: 8px;
  font-size: 16px; font-weight: 700; color: var(--ink);
}
.spc-title::before {
  content: ""; width: 8px; height: 8px; flex: none;
  background: var(--zs); border-radius: var(--r-paper);
}
.spc-pill {
  padding: 4px 12px;
  border-radius: var(--r-pill);
  background: var(--paper2);
  color: var(--ink2);
  font-size: 12px;
  font-weight: 600;
}
.spc-sub { margin: 0; font-size: 13px; color: var(--ink3); line-height: 1.6; }
.spc-error {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 16px; border-radius: var(--r-m);
  background: var(--zs-t); color: var(--zs); font-size: 13px;
}
.spc-presets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}
.spc-preset {
  display: flex; flex-direction: column; gap: 8px;
  min-height: 44px; padding: 12px 16px; text-align: left;
  border: 1px solid var(--line); border-radius: var(--r-m);
  background: var(--paper2); color: var(--ink); font: inherit; cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-out),
    background-color var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease-out),
    box-shadow var(--dur-fast) var(--ease-out);
}
.spc-preset:hover:not(:disabled) {
  border-color: var(--hq);
  transform: translateY(-2px);
}
.spc-preset:active:not(:disabled) { transform: scale(0.985); }
.spc-preset.is-active {
  border-color: var(--hq);
  background: var(--hq-t);
  box-shadow: 0 0 0 1px var(--hq);
}
.spc-preset.is-pending {
  border-color: var(--zs);
  box-shadow: 0 0 0 1px var(--zs);
}
.spc-preset:focus-visible { outline: 2px solid var(--hq); outline-offset: 2px; }
.spc-preset-name { font-size: 14px; font-weight: 700; color: var(--ink); }
.spc-preset-desc { font-size: 12px; color: var(--ink2); line-height: 1.5; }

.spc-preview {
  display: grid; gap: 12px;
  padding: 12px 16px;
  border: 1px dashed var(--hq);
  border-radius: var(--r-m);
  background: var(--hq-t);
}
.spc-preview-title { font-size: 13.5px; font-weight: 700; color: var(--ink); }
.spc-diff-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.spc-diff-item {
  display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px;
  font-size: 13px; color: var(--ink);
}
.spc-diff-label { color: var(--ink2); }
.spc-preview-none { margin: 0; font-size: 13px; color: var(--ink2); }
.spc-safe-note { margin: 0; font-size: 12px; color: var(--ink2); line-height: 1.5; }
.spc-preview-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }

.spc-reveal-enter-active,
.spc-reveal-leave-active {
  transition: opacity var(--dur-mid) var(--ease-out), transform var(--dur-mid) var(--ease-out);
}
.spc-reveal-enter-from,
.spc-reveal-leave-to { opacity: 0; transform: translateY(-6px); }

.spc-table-wrap { overflow-x: auto; }
.spc-table {
  width: 100%; border-collapse: collapse; font-size: 13px; color: var(--ink);
}
.spc-table th, .spc-table td {
  padding: 12px 8px; text-align: left; border-top: 1px solid var(--line);
}
.spc-table th { color: var(--ink3); font-weight: 600; border-top: 0; }
.spc-table td.is-changed { color: var(--hq); font-weight: 600; }
.spc-dim { color: var(--ink3); }
.spc-footer { display: flex; justify-content: flex-end; }

@media (prefers-reduced-motion: reduce) {
  .spc-preset, .spc-reveal-enter-active, .spc-reveal-leave-active { transition: none; }
  .spc-preset:hover:not(:disabled), .spc-preset:active:not(:disabled) { transform: none; }
}
:global(html[data-reduce-motion]) .spc-preset,
:global(html[data-reduce-motion]) .spc-reveal-enter-active,
:global(html[data-reduce-motion]) .spc-reveal-leave-active { transition: none; }
:global(html[data-reduce-motion]) .spc-preset:hover:not(:disabled),
:global(html[data-reduce-motion]) .spc-preset:active:not(:disabled) { transform: none; }
</style>
