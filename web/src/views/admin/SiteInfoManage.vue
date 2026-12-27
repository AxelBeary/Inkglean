<template>
  <!-- 2026-11-29 合规整改：站方信息（运营者/邮箱/地区/云商）——条款出境章、追踪页告知、下单页 B 夹注都读它。
       风格跟随既有 admin 页（admin-page-head + 分组卡 + 一行一事：说明在左、控件在右）。 -->
  <div class="admin-page site-info-manage">
    <div class="admin-page-head">
      <h1 class="admin-page-title font-display">{{ $t('admin.siteInfo.title') }}</h1>
      <p class="admin-page-sub">{{ $t('admin.siteInfo.subtitle') }}</p>
    </div>

    <!-- 回显失败：明示错误 + 重试，未加载成功禁止保存（防四个空值覆盖已填内容） -->
    <div v-if="loadFailed" class="load-error-banner">
      <span>{{ $t('admin.siteInfo.loadFailed') }}</span>
      <el-button size="small" @click="load">{{ $t('common.loadRetry') }}</el-button>
    </div>

    <!-- 未填全提示（与后端 isSiteInfoComplete 同口径：四字段任一为空即未填全） -->
    <p v-if="loaded && !complete" class="incomplete-hint">{{ $t('admin.siteInfo.incomplete') }}</p>

    <div class="group">
      <div class="group-head">{{ $t('admin.siteInfo.title') }}</div>

      <div class="row">
        <div class="field-text">
          <div class="lab">{{ $t('admin.siteInfo.operatorName') }}</div>
          <div class="desc">{{ $t('admin.siteInfo.operatorNameHint') }}</div>
        </div>
        <el-input v-model="form.operatorName" :maxlength="MAX_LEN" show-word-limit class="field-input" />
      </div>

      <div class="row">
        <div class="field-text">
          <div class="lab">{{ $t('admin.siteInfo.contactEmail') }}</div>
          <div class="desc">{{ $t('admin.siteInfo.contactEmailHint') }}</div>
        </div>
        <el-input v-model="form.contactEmail" :maxlength="MAX_LEN" show-word-limit class="field-input" />
      </div>

      <div class="row">
        <div class="field-text">
          <div class="lab">{{ $t('admin.siteInfo.serverRegion') }}</div>
          <div class="desc">{{ $t('admin.siteInfo.serverRegionHint') }}</div>
        </div>
        <el-input v-model="form.serverRegion" :maxlength="MAX_LEN" show-word-limit class="field-input" />
      </div>

      <div class="row">
        <div class="field-text">
          <div class="lab">{{ $t('admin.siteInfo.cloudProvider') }}</div>
          <div class="desc">{{ $t('admin.siteInfo.cloudProviderHint') }}</div>
        </div>
        <el-input v-model="form.cloudProvider" :maxlength="MAX_LEN" show-word-limit class="field-input" />
      </div>

      <div class="form-actions">
        <el-button type="primary" :loading="saving" :disabled="!loaded" @click="save">
          {{ $t('admin.siteInfo.save') }}
        </el-button>
      </div>
    </div>
    <div class="group directory-settings">
      <div class="row">
        <div class="field-text">
          <div class="lab">{{ $t('showcaseNav.setting') }}</div>
          <div class="desc">{{ $t('showcaseNav.impact') }}</div>
        </div>
        <el-button v-if="directoryFailed" @click="loadDirectory">{{ $t('common.loadRetry') }}</el-button>
        <el-switch
          v-else
          :aria-label="$t('showcaseNav.setting')" :model-value="directory === true"
          :disabled="directory === null || updatingDirectory || !canEditPresets" :loading="directory === null || updatingDirectory"
          @change="changeDirectory"
        />
      </div>
    </div>

    <SitePresetConfigCard ref="siteConfigCard" @updated="onSiteConfigUpdated" />
  </div>
</template>

<script setup lang="ts">
import { reactive, ref, computed, onMounted } from 'vue'
import { getActivePinia } from 'pinia'
import { siteCapabilitiesApi, type SiteConfigSnapshot } from '../../api/modules/site-capabilities'
import { clearDirectoryCache } from '../../composables/useDirectoryCapability'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { adminSiteInfoApi } from '../../api/index'
import { useArtistStore } from '../../stores/artist'
import type { SiteInfo } from '../../api/types'
import SitePresetConfigCard from '../../components/admin/SitePresetConfigCard.vue'

const { t } = useI18n()
const artistStore = getActivePinia() ? useArtistStore() : null
const canEditPresets = computed(() => (
  artistStore && typeof artistStore.hasAdminPermission === 'function'
    ? artistStore.hasAdminPermission('system:presets')
    : true
))

/** 四个字段长度上限与服务端一致（SITE_INFO_MAX_LENGTH = 120；超长由服务端 VALIDATION 兜底） */
const MAX_LEN = 120

const form = reactive({
  operatorName: '',
  contactEmail: '',
  serverRegion: '',
  cloudProvider: ''
})

const loaded = ref(false)
const loadFailed = ref(false)
const saving = ref(false)

/** 四个字段都填了才算「合规信息已填全」（与后端 isSiteInfoComplete 同口径） */
const complete = computed(() =>
  !!(form.operatorName.trim() && form.contactEmail.trim() && form.serverRegion.trim() && form.cloudProvider.trim())
)

function apply(info: SiteInfo) {
  form.operatorName = info.operatorName || ''
  form.contactEmail = info.contactEmail || ''
  form.serverRegion = info.serverRegion || ''
  form.cloudProvider = info.cloudProvider || ''
}

async function load() {
  loadFailed.value = false
  try {
    apply(await adminSiteInfoApi.get())
    loaded.value = true
  } catch {
    loaded.value = false
    loadFailed.value = true
  }
}

/** 邮箱格式（与服务端同一口径的宽松校验：local@domain.tld；空串表示清空，放行） */
function emailValid(value: string): boolean {
  const v = value.trim()
  if (!v) return true
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)
}

async function save() {
  if (!emailValid(form.contactEmail)) {
    ElMessage.error(t('admin.siteInfo.emailInvalid'))
    return
  }
  saving.value = true
  try {
    // 四格全量提交：空串 = 清空（服务端显式 null/'' 语义）
    apply(await adminSiteInfoApi.update({
      operatorName: form.operatorName.trim() || null,
      contactEmail: form.contactEmail.trim() || null,
      serverRegion: form.serverRegion.trim() || null,
      cloudProvider: form.cloudProvider.trim() || null
    }))
    ElMessage.success(t('admin.siteInfo.saved'))
  } catch (err) {
    // 服务端 VALIDATION 的 detail 带 field/message：优先展示可定位的中文原因
    const detail = (err as { detail?: { message?: string } }).detail
    ElMessage.error(detail?.message || (err as Error).message)
  } finally {
    saving.value = false
  }
}

const siteConfigCard = ref<InstanceType<typeof SitePresetConfigCard> | null>(null)
const directory = ref<boolean | null>(null)
const directoryFailed = ref(false)
const updatingDirectory = ref(false)

function onSiteConfigUpdated(snapshot: SiteConfigSnapshot) {
  directory.value = snapshot.values.directoryEnabled
  if (!snapshot.values.directoryEnabled) clearDirectoryCache()
}

async function loadDirectory() {
  directoryFailed.value = false
  directory.value = null
  try {
    const { directoryEnabled } = await siteCapabilitiesApi.get()
    if (typeof directoryEnabled !== 'boolean') throw new Error()
    directory.value = directoryEnabled
    if (!directoryEnabled) clearDirectoryCache()
  } catch {
    directoryFailed.value = true
  }
}

async function changeDirectory(next: unknown) {
  if (updatingDirectory.value || directory.value === null || typeof next !== 'boolean' || next === directory.value) return
  updatingDirectory.value = true
  try {
    try {
      await ElMessageBox.confirm(t('showcaseNav.impact'), t(next ? 'showcaseNav.enable' : 'showcaseNav.disable'))
    } catch { return }
    const result = await siteCapabilitiesApi.update(next)
    if (result.directoryEnabled !== next) throw new Error()
    directory.value = next
    if (!next) clearDirectoryCache()
    void siteConfigCard.value?.reload()
    ElMessage.success(t('admin.siteInfo.saved'))
  } catch {
    ElMessage.error(t('showcaseNav.saveFailed'))
    await loadDirectory()
  } finally {
    updatingDirectory.value = false
  }
}

onMounted(loadDirectory)
onMounted(load)
</script>

<style scoped>
.directory-settings { margin-top: 16px; }
/* 回显失败横幅：沿用 admin 既有错误态（朱砂浸染，克制不刺眼） */
.load-error-banner {
  max-width: 860px; margin: 0 0 16px; padding: 12px 16px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  background: var(--zs-t); color: var(--zs); border-radius: var(--r-m); font-size: 13px;
}

/* 未填全提示：藤黄=待确认，提示管理员上线前补齐（不是报错，是待办） */
.incomplete-hint {
  max-width: 860px;
  margin: 0 0 16px;
  padding: 10px 14px;
  border: 1px dashed var(--th);
  border-radius: var(--r-paper);
  background: var(--th-t);
  color: var(--ink2);
  font-size: 13px;
}

/* 分组卡 + 一行一事（与 AnnouncementManage 同款） */
.group {
  max-width: 860px;
  padding: 4px 24px 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  box-shadow: var(--sh-1);
}
.group-head {
  display: flex; align-items: center; gap: 8px;
  padding: 16px 0 8px;
  font-size: 16px; font-weight: 700; color: var(--ink);
}
.group-head::before {
  content: ""; width: 8px; height: 8px; flex: none;
  background: var(--zs); border-radius: var(--r-paper);
}
.row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: center;
  padding: 12px 0; border-top: 1px solid var(--line);
}
.lab { font-size: 15px; color: var(--ink); }
.desc { font-size: 13px; color: var(--ink3); margin-top: 4px; max-width: 520px; }
.field-text { min-width: 0; }
.field-input { width: 340px; flex: none; }
.form-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding-top: 12px;
}

@media (max-width: 720px) {
  .row { grid-template-columns: 1fr; }
  .field-input { width: 100%; }
}
</style>
