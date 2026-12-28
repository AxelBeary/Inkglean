<template>
  <el-drawer v-model="visible" :title="`${artist?.name || ''} — ${$t('admin.artistDetail')}`" size="560px" destroy-on-close class="detail-drawer">
    <el-tabs v-model="tab" v-if="artist" class="detail-tabs">
      <!-- 基本资料 -->
      <el-tab-pane :label="$t('settings.tabProfile')" name="profile">
        <!-- P1-B：资料加载失败不再静默——错误横幅 + 重试 + 禁用保存（复用公告页 P0 模式） -->
        <div v-if="profileLoadFailed" class="load-error-banner" role="alert">
          <span>{{ t('common.networkError') }}</span>
          <el-button size="small" @click="loadProfile">{{ t('dashboard.retry') }}</el-button>
        </div>
        <!-- 819-I：一行一事——说明在左、控件在右（结构微调，交互与保存逻辑不动） -->
        <div class="group detail-group" v-loading="profileLoading">
          <!-- 登录留痕批（v72）：上次登录时间+IP（只读；登录成功时记录，仅管理端可见） -->
          <div class="row">
            <div class="field-text">
              <div class="lab">{{ $t('admin.lastLogin.detail') }}</div>
              <div class="desc">{{ lastLoginText }}</div>
            </div>
          </div>
          <div class="row">
            <div class="field-text">
              <div class="lab">{{ $t('settings.nameLabel') }}</div>
              <div class="desc">{{ $t('admin.detailNameHint') }}</div>
            </div>
            <el-input v-model="profile.name" :disabled="!canManageArtist" class="field-input" />
          </div>
          <div class="row">
            <div class="field-text">
              <div class="lab">{{ $t('settings.codeLabel') }}</div>
              <div class="desc">{{ $t('settings.codeHint') }}</div>
            </div>
            <el-input v-model="profile.artist_code" maxlength="20" :disabled="!canManageArtist" class="field-input" />
          </div>
          <div class="row">
            <div class="field-text">
              <div class="lab">{{ $t('settings.bioLabel') }}</div>
              <div class="desc">{{ $t('admin.detailBioHint') }}</div>
            </div>
            <el-input v-model="profile.bio" type="textarea" :rows="3" :disabled="!canManageArtist" class="field-textarea" />
          </div>
          <div class="row">
            <div class="field-text">
              <div class="lab">{{ $t('settings.statusLabel') }}</div>
              <div class="desc">{{ $t('admin.detailStatusHint') }}</div>
            </div>
            <el-radio-group v-model="profile.status" :disabled="!canManageArtist">
              <el-radio-button value="open">{{ $t('settings.statusOpen') }}</el-radio-button>
              <el-radio-button value="full">{{ $t('settings.statusFull') }}</el-radio-button>
              <el-radio-button value="break">{{ $t('settings.statusBreak') }}</el-radio-button>
              <el-radio-button value="hidden">{{ $t('settings.statusHidden') }}</el-radio-button>
            </el-radio-group>
          </div>
          <div class="row">
            <div class="field-text">
              <div class="lab">{{ $t('settings.contactQqLabel') }}</div>
              <div class="desc">{{ $t('settings.contactQqHint') }}</div>
            </div>
            <el-input v-model="profile.contact_qq" maxlength="15" :disabled="!canManageArtist" class="field-input" />
          </div>
          <div v-if="canManageArtist" class="form-actions">
            <el-button type="primary" @click="saveProfile" :loading="saving" :disabled="profileLoadFailed">{{ $t('settings.save') }}</el-button>
          </div>
        </div>
      </el-tab-pane>

      <!-- 价格概览（SPEC-PRICE-2：画风/尺寸只读；价格由画师在「画风与价格」页维护） -->
      <el-tab-pane :label="$t('menu.tiers')" name="pricing" lazy>
        <div v-loading="pricingLoading">
          <div v-for="style in stylesOverview" :key="style.id" class="pricing-style">
            <div class="pricing-style-name">{{ style.name }}<span v-if="!style.is_active" class="pricing-inactive">{{ $t('styleManage.styleInactiveInParens') }}</span></div>
            <div v-for="sz in style.sizes" :key="sz.id" class="tier-row">
              <span class="tier-name">{{ sz.name }}</span>
              <el-tag size="small" effect="plain" :type="sizeStatusType(sz.display_status)">{{ sizeStatusLabel(sz.display_status) }}</el-tag>
              <span class="tier-price text-gold">{{ formatYuanValue(sz.base_price) }}</span>
            </div>
            <div v-if="style.sizes.length === 0" class="pricing-empty">{{ $t('styleManage.sizeEmpty') }}</div>
          </div>
          <el-empty v-if="!pricingLoading && stylesOverview.length === 0" :image-size="40" />
          <p class="hint">{{ $t('admin.pricingHint') }}</p>
        </div>
      </el-tab-pane>

      <!-- 作品管理 -->
      <el-tab-pane :label="$t('menu.artworks')" name="artworks" lazy>
        <div v-loading="artworksLoading" class="artwork-grid">
          <div v-for="a in artworks" :key="a.id" class="artwork-item">
            <el-image
              :src="`/uploads/${a.image_path}`" fit="cover" class="artwork-img"
              :preview-src-list="artworkUrls" :initial-index="artworks.indexOf(a)"
              preview-teleported
            />
            <!-- v76：已下架作品显徽标（悬浮看原因），给恢复键（下架不物理删，可一键恢复） -->
            <span v-if="a.takedown_at" class="artwork-takedown-badge" :title="a.takedown_reason || ''">{{ $t('artworks.takenDown') }}</span>
            <el-button
              v-if="a.takedown_at && canModerateContent"
              text size="small" type="success"
              :aria-label="$t('compliance.admin.restoreArtwork')"
              :loading="removingArtworkId === a.id"
              :disabled="removingArtworkId !== null"
              @click="restoreArtwork(a)"
            >
              ↺
            </el-button>
            <el-button
              v-else-if="!a.takedown_at && canRemoveArtwork"
              text size="small" type="danger"
              :aria-label="$t('common.delete')"
              :loading="removingArtworkId === a.id"
              :disabled="removingArtworkId !== null"
              @click="removeArtwork(a)"
            >
              ✕
            </el-button>
          </div>
        </div>
        <el-empty v-if="!artworksLoading && artworks.length === 0" :image-size="40" />
        <p class="hint">{{ $t('admin.artworkHint') }}</p>
      </el-tab-pane>

      <!-- 流程与比例 -->
      <el-tab-pane :label="$t('settings.tabWorkflow')" name="workflow" lazy>
        <WorkflowPaymentEditor :artist-id="artist.id" mode="admin" :readonly="!canManageArtist" />
      </el-tab-pane>

      <!-- 问候语（专属库） -->
      <el-tab-pane :label="$t('admin.greetingTab')" name="greetings" lazy>
        <GreetingTable :artist-id="artist.id" :preview-name="artist.name" :readonly="!canManageArtist" />
      </el-tab-pane>

      <!-- 约稿须知 -->
      <el-tab-pane :label="$t('menu.rules')" name="rules" lazy>
        <!-- P1-B：须知加载失败不再静默——错误横幅 + 重试 + 禁用保存 -->
        <div v-if="rulesLoadFailed" class="load-error-banner" role="alert">
          <span>{{ t('common.networkError') }}</span>
          <el-button size="small" @click="loadRules">{{ t('dashboard.retry') }}</el-button>
        </div>
        <!-- 819-I：一行一事——说明在左、正文编辑在右 -->
        <div class="group detail-group">
          <div class="row">
            <div class="field-text">
              <div class="lab">{{ $t('menu.rules') }}</div>
              <div class="desc">{{ $t('admin.detailRulesHint') }}</div>
            </div>
            <el-input v-model="rulesContent" type="textarea" :rows="10" :disabled="!canManageArtist" v-loading="rulesLoading" class="rules-input" />
          </div>
          <div v-if="canManageArtist" class="form-actions">
            <el-button type="primary" size="small" @click="saveRules" :loading="savingRules" :disabled="rulesLoadFailed">
              {{ $t('settings.save') }}
            </el-button>
          </div>
        </div>
      </el-tab-pane>

      <!-- 桌面端登录设备（管理端：后端要求 artists:manage，无权角色隐藏页签防 403） -->
      <el-tab-pane v-if="canManageArtist" :label="$t('admin.devicesTab')" name="devices" lazy>
        <div v-if="devicesError" class="load-error-banner" role="alert">
          <span>{{ devicesError }}</span>
          <el-button size="small" @click="loadDevices">{{ t('common.loadRetry') }}</el-button>
        </div>
        <div v-else v-loading="devicesLoading">
          <el-table v-if="devices.length > 0" :data="devices" size="small">
            <el-table-column :label="t('account.devicesName')" min-width="100">
              <template #default="{ row }">{{ row.device_name || '-' }}</template>
            </el-table-column>
            <el-table-column :label="t('account.devicesLastActive')" width="130">
              <template #default="{ row }">{{ formatDateTime(row.last_active_at) }}</template>
            </el-table-column>
            <el-table-column :label="t('account.devicesExpires')" width="130">
              <template #default="{ row }">{{ formatDateTime(row.expires_at) }}</template>
            </el-table-column>
            <el-table-column :label="t('account.devicesIp')" width="110">
              <template #default="{ row }">{{ row.last_login_ip || '-' }}</template>
            </el-table-column>
            <el-table-column :label="t('common.actions')" width="80">
              <template #default="{ row }">
                <el-popconfirm :title="t('account.devicesRemoveConfirm')" @confirm="removeDevice(row.id)">
                  <template #reference>
                    <el-button text size="small" type="danger" :loading="removingDeviceId === row.id" :disabled="removingDeviceId != null">{{ t('common.remove') }}</el-button>
                  </template>
                </el-popconfirm>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-else-if="!devicesLoading" :image-size="40" :description="t('account.devicesEmpty')" />
          <p class="hint">{{ t('admin.devicesHint') }}</p>
        </div>
      </el-tab-pane>
    </el-tabs>
  </el-drawer>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import type { PropType } from 'vue'
import { adminApi, complianceApi } from '../../api/index'
import type { AdminArtistItem, Artwork, ArtistPricingOverviewItem, AdminDesktopDevice } from '../../api/types'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import WorkflowPaymentEditor from '../../components/artist/WorkflowPaymentEditor.vue'
import GreetingTable from '../../components/admin/GreetingTable.vue'
import { formatYuanValue } from '../../utils/money'
import { formatDateTime } from '../../utils/datetime'
import { useAdminPerm } from '../../composables/useAdminPerm'

const { t } = useI18n()
const { can, canAny } = useAdminPerm()
const canManageArtist = computed(() => can('artists:manage'))
const canModerateContent = computed(() => can('content:moderate'))
const canRemoveArtwork = computed(() => canAny('artists:manage', 'content:moderate'))
const visible = defineModel({ type: Boolean, default: false })
const props = defineProps({ artist: { type: Object as PropType<AdminArtistItem | null>, default: null } })
const emit = defineEmits<{ (e: 'refresh'): void }>()

const tab = ref('profile')
const saving = ref(false)

// ─── 登录留痕批（v72）：上次登录时间+IP（数据源为列表行，管理端接口专属字段） ───
const lastLoginText = computed(() => {
  const a = props.artist
  if (!a?.last_login_at) return t('admin.lastLogin.detailNone')
  const parts = [formatDateTime(a.last_login_at)]
  if (a.last_login_ip) parts.push(`IP ${a.last_login_ip}`)
  return parts.join(' · ')
})

/** 资料表单状态 */
interface ProfileForm {
  name: string
  bio: string
  status: string
  artist_code: string
  contact_qq: string
}

// 资料
const profileLoading = ref(false)
const profileLoadFailed = ref(false)
const profile = ref(emptyProfile())
const originalProfile = ref(emptyProfile()) // M-2: 记录初始值，只发送有变化的字段
// 价格概览（SPEC-PRICE-2：画风/尺寸只读）
const pricingLoading = ref(false)
const stylesOverview = ref<ArtistPricingOverviewItem[]>([])
// 作品
const artworksLoading = ref(false)
const artworks = ref<Artwork[]>([])
const artworkUrls = computed(() => artworks.value.map(a => `/uploads/${a.image_path}`))
// 须知
const rulesLoading = ref(false)
const rulesLoadFailed = ref(false)
const rulesContent = ref('')
const savingRules = ref(false)
// P1-B：删除作品行级 loading/禁用（防连点）
const removingArtworkId = ref<number | null>(null)

// ─── 桌面端登录设备（管理端：查看 + 单台踢出；发布前待办清单第 8 项） ───
const devices = ref<AdminDesktopDevice[]>([])
const devicesLoading = ref(false)
const devicesError = ref('')
/** 在途锁：踢出按钮防双击重复请求（同账号安全页口径） */
const removingDeviceId = ref<number | null>(null)

async function loadDevices() {
  if (!props.artist) return
  // B7-F0286：捕获请求时的画师 id——响应落地前抽屉可能已切到另一位画师，
  // 旧画师的响应不得写进当前画师的面板（与 loadProfile 同款门闩）
  const artistId = props.artist.id
  devicesLoading.value = true
  devicesError.value = ''
  try {
    // 管理端 GET 返回裸数组（全列，按最近活跃倒序），非画师端的 {devices} 包裹
    const rows = await adminApi.getArtistDevices(artistId)
    if (props.artist?.id !== artistId) return
    devices.value = rows
  } catch {
    if (props.artist?.id !== artistId) return
    devicesError.value = t('account.devicesLoadFailed')
  } finally {
    // B7-F0286：旧画师的迟到响应不得提前熄灭新画师请求的 loading（对齐 QueueBoard/useOrderPayments 的 seq 范式）
    if (props.artist?.id === artistId) devicesLoading.value = false
  }
}

async function removeDevice(deviceId: number) {
  if (!props.artist || removingDeviceId.value != null) return
  removingDeviceId.value = deviceId
  try {
    await adminApi.revokeArtistDevice(props.artist.id, deviceId)
    ElMessage.success(t('common.deleted'))
    await loadDevices()
  } catch {
    ElMessage.error(t('account.devicesRemoveFailed'))
  } finally {
    removingDeviceId.value = null
  }
}

function emptyProfile(): ProfileForm {
  return { name: '', bio: '', status: '', artist_code: '', contact_qq: '' }
}

/** 切换画师前先清空上一位画师的各页签状态，防止加载失败时残影误改 */
function resetArtistState() {
  profile.value = emptyProfile()
  originalProfile.value = emptyProfile()
  profileLoadFailed.value = false
  stylesOverview.value = []
  artworks.value = []
  rulesContent.value = ''
  rulesLoadFailed.value = false
  devices.value = []
  devicesError.value = ''
}

watch(() => props.artist, async (a) => {
  resetArtistState()
  if (!a) return
  tab.value = 'profile'
  // 加载资料
  await Promise.all([loadProfile(), loadPricing()])
}, { immediate: true })

async function loadProfile() {
  if (!props.artist) return
  // B7-F0286：捕获请求时的画师 id——旧画师的迟到响应不得覆盖当前画师资料
  // （此前仅判 props.artist 非空，切人后旧响应照写，造成跨画师资料串显）
  const artistId = props.artist.id
  profileLoading.value = true
  profileLoadFailed.value = false
  try {
    const p = await adminApi.getArtistProfile(artistId)
    if (props.artist?.id !== artistId) return
    profile.value = { name: p.name, bio: p.bio || '', status: p.status, artist_code: p.artist_code || '', contact_qq: p.contact_qq || '' }
    originalProfile.value = { ...profile.value } // M-2: 快照初始值
  } catch {
    if (props.artist?.id !== artistId) return
    profileLoadFailed.value = true
  }
  // B7-F0286：旧画师的迟到响应不得提前熄灭新画师请求的 loading（对齐 seq 范式）
  finally { if (props.artist?.id === artistId) profileLoading.value = false }
}

watch(tab, (tabName) => {
  if (tabName === 'pricing') loadPricing()
  if (tabName === 'artworks') loadArtworks()
  if (tabName === 'rules') loadRules()
  if (tabName === 'devices') loadDevices()
})

async function loadPricing() {
  if (!props.artist) return
  // B7-F0286：同 loadProfile 的画师身份门闩——价格概览不得被旧画师响应覆盖
  const artistId = props.artist.id
  pricingLoading.value = true
  try {
    const rows = await adminApi.getArtistPricingOverview(artistId)
    if (props.artist?.id !== artistId) return
    stylesOverview.value = rows
  } catch (err) {
    if (props.artist?.id !== artistId) return
    ElMessage.error((err as Error).message)
  }
  // B7-F0286：旧画师的迟到响应不得提前熄灭新画师请求的 loading（对齐 seq 范式）
  finally { if (props.artist?.id === artistId) pricingLoading.value = false }
}

/** 尺寸三态展示（与后端 display_status 枚举对齐） */
function sizeStatusLabel(status: string) {
  if (status === 'showcase') return t('styleManage.sizeStatusShow')
  if (status === 'closed') return t('styleManage.sizeStatusClose')
  return t('styleManage.sizeStatusOpen')
}
function sizeStatusType(status: string) {
  return ({ available: 'success', showcase: 'warning', closed: 'danger' } as Record<string, string>)[status] || 'info'
}

async function loadArtworks() {
  if (!props.artist) return
  // B7-F0286：同 loadProfile 的画师身份门闩——作品列表不得被旧画师响应覆盖
  const artistId = props.artist.id
  artworksLoading.value = true
  try {
    const rows = await adminApi.getArtistArtworks(artistId)
    if (props.artist?.id !== artistId) return
    artworks.value = rows
  } catch (err) {
    if (props.artist?.id !== artistId) return
    ElMessage.error((err as Error).message)
  }
  // B7-F0286：旧画师的迟到响应不得提前熄灭新画师请求的 loading（对齐 seq 范式）
  finally { if (props.artist?.id === artistId) artworksLoading.value = false }
}

async function loadRules() {
  if (!props.artist) return
  // B7-F0286：同 loadProfile 的画师身份门闩——约稿须知不得被旧画师响应覆盖
  const artistId = props.artist.id
  rulesLoading.value = true
  rulesLoadFailed.value = false
  try {
    const r = await adminApi.getArtistRules(artistId)
    if (props.artist?.id !== artistId) return
    rulesContent.value = r?.content || ''
  } catch {
    if (props.artist?.id !== artistId) return
    rulesContent.value = ''
    rulesLoadFailed.value = true
  }
  // B7-F0286：旧画师的迟到响应不得提前熄灭新画师请求的 loading（对齐 seq 范式）
  finally { if (props.artist?.id === artistId) rulesLoading.value = false }
}

async function saveProfile() {
  // P1-B：未加载成功禁止保存（防止空表单覆盖现有资料）
  if (profileLoadFailed.value) {
    ElMessage.error(t('common.networkError'))
    return
  }
  saving.value = true
  try {
    // M-2 修复：只发送有变化的字段，避免未修改的 bio 被空字符串覆盖
    const artistId = props.artist!.id
    const snapshot = { ...profile.value }
    const changed: Partial<ProfileForm> = {}
    for (const key of Object.keys(snapshot) as Array<keyof ProfileForm>) {
      if (snapshot[key] !== originalProfile.value[key]) changed[key] = snapshot[key]
    }
    if (Object.keys(changed).length === 0) {
      ElMessage.info(t('settings.noChanges') || '没有修改')
      return
    }
    await adminApi.updateArtistProfile(artistId, changed)
    if (props.artist?.id === artistId) originalProfile.value = snapshot
    ElMessage.success(t('settings.saved'))
    emit('refresh')
  } catch (err) { ElMessage.error((err as Error).message) }
  finally { saving.value = false }
}

async function removeArtwork(a: Artwork) {
  const name = a.title?.trim() || a.description?.trim() || t('admin.artworkUntitled')
  try {
    await ElMessageBox.confirm(
      t('admin.artworkDeleteConfirm', { name }),
      t('common.confirmDeleteTitle'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') }
    )
  } catch { return } // 用户取消，非错误
  if (removingArtworkId.value === a.id) return
  removingArtworkId.value = a.id
  try {
    await adminApi.deleteArtistArtwork(props.artist!.id, a.id)
    ElMessage.success(t('common.deleted'))
    await loadArtworks()
  } catch (err) { ElMessage.error((err as Error).message) }
  finally { removingArtworkId.value = null }
}

/** v76：恢复已下架作品（管理员专属端点；与 removeArtwork 的下架语义成对） */
async function restoreArtwork(a: Artwork) {
  const name = a.title?.trim() || a.description?.trim() || t('admin.artworkUntitled')
  try {
    await ElMessageBox.confirm(
      t('compliance.admin.restoreArtworkConfirm', { name }),
      t('compliance.admin.restoreArtwork'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') }
    )
  } catch { return } // 用户取消，非错误
  if (removingArtworkId.value === a.id) return
  removingArtworkId.value = a.id
  try {
    await complianceApi.restoreArtwork(a.id)
    ElMessage.success(t('compliance.admin.restoredToast'))
    await loadArtworks()
  } catch (err) { ElMessage.error((err as Error).message) }
  finally { removingArtworkId.value = null }
}

async function saveRules() {
  // P1-B：未加载成功禁止保存（防止覆盖现有须知）
  if (rulesLoadFailed.value) {
    ElMessage.error(t('common.networkError'))
    return
  }
  savingRules.value = true
  try {
    await adminApi.updateArtistRules(props.artist!.id, rulesContent.value)
    ElMessage.success(t('settings.saved'))
  } catch (err) { ElMessage.error((err as Error).message) }
  finally { savingRules.value = false }
}
</script>

<style scoped>
/* ═══ v0.45: 管理后台重设计（02-派工-管理后台重设计-20260807）——抽屉统一纸墨样式 ═══ */
.detail-tabs :deep(.el-tabs__item) {
  color: var(--ink2);
}
.detail-tabs :deep(.el-tabs__item.is-active) {
  color: var(--hq);
  font-weight: 600;
}
.detail-tabs :deep(.el-tabs__active-bar) {
  background-color: var(--hq);
}

/* 819-I：分组卡片 + 一行一事（对齐 QuickNote 基准） */
.group {
  padding: 4px 16px 12px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  box-shadow: var(--sh-1);
}
.row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: center;
  padding: 12px 0; border-top: 1px solid var(--line);
}
.lab { font-size: 15px; color: var(--ink); }
.desc { font-size: 13px; color: var(--ink3); margin-top: 4px; max-width: 520px; }
.field-text { min-width: 0; }
.field-input { width: 240px; }
.field-textarea { width: 300px; }
.rules-input { width: 300px; }
.form-actions { display: flex; justify-content: flex-end; padding-top: 12px; }

.tier-row { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
.tier-name { font-weight: 600; }
.tier-price { margin-left: auto; font-weight: 700; }
.pricing-style { margin-bottom: 12px; }
.pricing-style-name { font-weight: 700; padding: 4px 0; }
.pricing-inactive { font-weight: 400; color: var(--el-text-color-secondary); margin-left: 4px; }
.pricing-empty { color: var(--el-text-color-secondary); font-size: 12px; padding: 4px 0; }
.artwork-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.artwork-item { position: relative; }
.artwork-img { width: 100%; height: 120px; border-radius: var(--r-m); }
.artwork-item .el-button { position: absolute; top: 4px; right: 4px; }
/* v76：已下架徽标（左上角，朱砂底提示不可对客户展示） */
.artwork-takedown-badge {
  position: absolute; top: 4px; left: 4px; z-index: 1;
  padding: 2px 6px; font-size: 12px; line-height: 1.4; color: var(--zs);
  background: var(--zs-t); border-radius: var(--r-s);
}
.hint { font-size: 12px; color: var(--ink2); margin-top: 8px; }

/* P1-B：加载失败横幅（复用公告页 P0 同款模式） */
.load-error-banner {
  padding: 12px 16px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  background: var(--zs-t); color: var(--zs); border-radius: var(--r-m); font-size: 13px;
  margin-bottom: 12px;
}

@media (max-width: 720px) {
  .row { grid-template-columns: 1fr; }
  .field-input, .field-textarea, .rules-input { width: 100%; }
}

/* P1-B：≤600px 抽屉占满宽度（左右各留 12px），防 390px 窄屏挤出视口 */
@media (max-width: 600px) {
  .detail-drawer {
    width: calc(100% - 24px) !important;
  }
}
</style>
