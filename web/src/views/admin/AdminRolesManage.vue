<template>
  <section class="admin-roles-page">
    <header class="arm-header">
      <div>
        <h1 class="arm-title font-display">{{ $t('admin.roles.title') }}</h1>
        <p class="arm-subtitle">{{ $t('admin.roles.subtitle') }}</p>
      </div>
      <el-button
        type="primary"
        :disabled="loading || candidates.length === 0"
        data-testid="arm-add-btn"
        @click="openGrantDialog"
      >
        {{ $t('admin.roles.addMember') }}
      </el-button>
    </header>

    <aside class="arm-notice" role="note">
      {{ $t('admin.roles.boundaryNotice') }}
    </aside>

    <!-- 六类预设角色职责速览 -->
    <section class="arm-section" aria-labelledby="arm-presets-heading">
      <h2 id="arm-presets-heading" class="arm-section-title">{{ $t('admin.roles.presetCatalogTitle') }}</h2>
      <div class="arm-preset-grid">
        <article
          v-for="def in roleDefs"
          :key="def.role"
          class="arm-preset-card"
          :class="{ 'arm-preset-card--owner': def.role === 'owner' }"
          :data-role-card="def.role"
        >
          <div class="arm-preset-head">
            <span class="arm-role-name">{{ $t(`admin.roles.roleNames.${def.role}`) }}</span>
            <span class="arm-perm-count">{{ $t('admin.roles.permissionCount', { count: def.permissions.length }) }}</span>
          </div>
          <p class="arm-preset-desc">{{ $t(`admin.roles.roleDescs.${def.role}`) }}</p>
        </article>
      </div>
    </section>

    <!-- 当前授权成员清单 -->
    <section class="arm-section" aria-labelledby="arm-members-heading">
      <div class="arm-section-head">
        <h2 id="arm-members-heading" class="arm-section-title">{{ $t('admin.roles.membersTitle') }}</h2>
        <el-button size="small" :loading="loading" @click="loadSnapshot">{{ $t('admin.roles.refresh') }}</el-button>
      </div>

      <div v-if="loadError" class="arm-error" role="alert">
        <span>{{ loadError }}</span>
        <el-button size="small" @click="loadSnapshot">{{ $t('common.loadRetry') }}</el-button>
      </div>

      <el-skeleton v-else-if="loading && !owner" :rows="4" animated />

      <div v-else class="arm-member-list">
        <!-- 站点所有者（固定最高权，不可在此撤销） -->
        <article v-if="owner" class="arm-member-card arm-member-card--owner" data-testid="arm-owner-card">
          <div class="arm-member-main">
            <div class="arm-member-identity">
              <span class="arm-member-name">{{ owner.name }}</span>
              <span class="arm-member-sub">/{{ owner.subdomain }}</span>
              <span class="arm-badge arm-badge--owner">{{ $t('admin.roles.roleNames.owner') }}</span>
            </div>
            <p class="arm-member-meta">{{ $t('admin.roles.ownerPinnedHint') }}</p>
          </div>
          <div class="arm-privacy-chips">
            <span class="arm-chip arm-chip--on">{{ $t('admin.roles.privacy.privateOrders') }}</span>
            <span class="arm-chip arm-chip--on">{{ $t('admin.roles.privacy.contacts') }}</span>
            <span class="arm-chip arm-chip--on">{{ $t('admin.roles.privacy.files') }}</span>
          </div>
        </article>

        <TransitionGroup name="arm-row" tag="div" class="arm-assigned-group">
          <article
            v-for="member in members"
            :key="member.artistId"
            class="arm-member-card"
            :class="{ 'arm-member-card--inactive': Boolean(member.accountStatus) }"
            :data-member-id="member.artistId"
          >
            <div class="arm-member-main">
              <div class="arm-member-identity">
                <span class="arm-member-name">{{ member.name }}</span>
                <span class="arm-member-sub">/{{ member.subdomain }}</span>
                <span class="arm-badge">{{ $t(`admin.roles.roleNames.${member.role}`) }}</span>
                <span
                  v-if="member.accountStatus"
                  class="arm-badge arm-badge--inactive"
                  :data-account-status="member.accountStatus"
                >
                  {{ $t(`admin.roles.accountStatus.${member.accountStatus}`) }}
                </span>
              </div>
              <p v-if="member.accountStatus" class="arm-inactive-hint" role="note">
                {{ $t('admin.roles.inactiveEditHint', { status: $t(`admin.roles.accountStatus.${member.accountStatus}`) }) }}
              </p>
              <p v-if="member.note" class="arm-member-meta">{{ member.note }}</p>
              <div class="arm-privacy-chips">
                <span class="arm-chip" :class="{ 'arm-chip--on': member.privacy.privateOrders }">
                  {{ $t('admin.roles.privacy.privateOrders') }}
                </span>
                <span class="arm-chip" :class="{ 'arm-chip--on': member.privacy.contacts }">
                  {{ $t('admin.roles.privacy.contacts') }}
                </span>
                <span class="arm-chip" :class="{ 'arm-chip--on': member.privacy.files }">
                  {{ $t('admin.roles.privacy.files') }}
                </span>
              </div>
            </div>
            <div class="arm-member-actions">
              <el-button
                size="small"
                data-testid="arm-edit-btn"
                :disabled="Boolean(member.accountStatus)"
                :title="member.accountStatus ? $t('admin.roles.inactiveEditDisabledTitle') : undefined"
                @click="openEditDialog(member)"
              >
                {{ $t('common.edit') }}
              </el-button>
              <el-button
                size="small"
                type="danger"
                plain
                data-testid="arm-revoke-btn"
                @click="confirmRevoke(member)"
              >
                {{ $t('admin.roles.revoke') }}
              </el-button>
            </div>
          </article>
        </TransitionGroup>

        <p v-if="members.length === 0" class="arm-empty">{{ $t('admin.roles.emptyMembers') }}</p>
      </div>
    </section>

    <!-- 授权 / 调整角色弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingMember ? $t('admin.roles.editDialogTitle') : $t('admin.roles.addDialogTitle')"
      width="min(520px, 92vw)"
      destroy-on-close
    >
      <el-form label-position="top">
        <el-form-item :label="$t('admin.roles.memberLabel')">
          <el-select
            v-if="!editingMember"
            v-model="form.artistId"
            filterable
            style="width: 100%"
            :placeholder="$t('admin.roles.memberPlaceholder')"
          >
            <el-option
              v-for="c in candidates"
              :key="c.artistId"
              :label="`${c.name} (/${c.subdomain})`"
              :value="c.artistId"
            />
          </el-select>
          <div v-else class="arm-fixed-target">{{ editingMember.name }} (/{{ editingMember.subdomain }})</div>
        </el-form-item>

        <el-form-item :label="$t('admin.roles.roleLabel')">
          <el-select v-model="form.role" style="width: 100%">
            <el-option
              v-for="def in assignableRoleDefs"
              :key="def.role"
              :label="$t(`admin.roles.roleNames.${def.role}`)"
              :value="def.role"
            />
          </el-select>
          <p class="arm-field-hint">{{ $t(`admin.roles.roleDescs.${form.role}`) }}</p>
        </el-form-item>

        <el-form-item :label="$t('admin.roles.privacySectionTitle')">
          <div class="arm-privacy-toggles">
            <label class="arm-toggle-row">
              <div>
                <div class="arm-toggle-title">{{ $t('admin.roles.privacy.privateOrders') }}</div>
                <div class="arm-toggle-desc">{{ $t('admin.roles.privacyHints.privateOrders') }}</div>
              </div>
              <el-switch v-model="form.privacy.privateOrders" />
            </label>
            <label class="arm-toggle-row">
              <div>
                <div class="arm-toggle-title">{{ $t('admin.roles.privacy.contacts') }}</div>
                <div class="arm-toggle-desc">{{ $t('admin.roles.privacyHints.contacts') }}</div>
              </div>
              <el-switch v-model="form.privacy.contacts" />
            </label>
            <label class="arm-toggle-row">
              <div>
                <div class="arm-toggle-title">{{ $t('admin.roles.privacy.files') }}</div>
                <div class="arm-toggle-desc">{{ $t('admin.roles.privacyHints.files') }}</div>
              </div>
              <el-switch v-model="form.privacy.files" />
            </label>
          </div>
        </el-form-item>

        <el-form-item :label="$t('admin.roles.noteLabel')">
          <el-input
            v-model="form.note"
            maxlength="200"
            show-word-limit
            :placeholder="$t('admin.roles.notePlaceholder')"
          />
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="dialogVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="saving" :disabled="!form.artistId" @click="submitRole">
          {{ $t('common.save') }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 动作级 5 分钟二次验证对话框 -->
    <StepUpDialog
      v-model="reauthVisible"
      action-mode
      @verified="onReauthVerified"
      @cancel="pendingAction = null"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import { adminApi, type ApiError } from '../../api/index'
import type {
  AdminRoleCandidate,
  AdminRoleDefinition,
  AdminRoleMember,
  AssignableAdminRole
} from '../../api/types'
import StepUpDialog from '../../components/admin/StepUpDialog.vue'

const { t } = useI18n()

const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const roleDefs = ref<AdminRoleDefinition[]>([])
const owner = ref<AdminRoleMember | null>(null)
const members = ref<AdminRoleMember[]>([])
const candidates = ref<AdminRoleCandidate[]>([])

const dialogVisible = ref(false)
const editingMember = ref<AdminRoleMember | null>(null)
const reauthVisible = ref(false)
const pendingAction = ref<(() => Promise<void>) | null>(null)
let loadSeq = 0

const form = reactive<{
  artistId: number | null
  role: AssignableAdminRole
  privacy: { privateOrders: boolean; contacts: boolean; files: boolean }
  note: string
}>({
  artistId: null,
  role: 'observer',
  privacy: { privateOrders: false, contacts: false, files: false },
  note: ''
})

const assignableRoleDefs = computed(() => roleDefs.value.filter(d => d.assignable))

function applySnapshot(snap: {
  roles: AdminRoleDefinition[]
  owner: AdminRoleMember | null
  members: AdminRoleMember[]
  candidates: AdminRoleCandidate[]
}) {
  roleDefs.value = snap.roles
  owner.value = snap.owner
  members.value = snap.members
  candidates.value = snap.candidates
}

async function loadSnapshot() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  try {
    const snap = await adminApi.getRoles()
    if (seq !== loadSeq) return
    applySnapshot(snap)
  } catch (err) {
    if (seq !== loadSeq) return
    loadError.value = (err as { message?: string }).message || t('admin.roles.loadFailed')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function openGrantDialog() {
  editingMember.value = null
  form.artistId = candidates.value[0]?.artistId ?? null
  form.role = 'observer'
  form.privacy = { privateOrders: false, contacts: false, files: false }
  form.note = ''
  dialogVisible.value = true
}

function openEditDialog(member: AdminRoleMember) {
  if (member.role === 'owner' || member.accountStatus) return
  editingMember.value = member
  form.artistId = member.artistId
  form.role = member.role
  form.privacy = { ...member.privacy }
  form.note = member.note ?? ''
  dialogVisible.value = true
}

function isStepUpError(err: unknown): boolean {
  const apiErr = err as ApiError | undefined
  return apiErr?.status === 401 && apiErr?.code === 'STEP_UP_REQUIRED'
}

async function runWithReauth(action: () => Promise<void>, allowStepUp = true) {
  try {
    await action()
  } catch (err) {
    if (allowStepUp && isStepUpError(err)) {
      pendingAction.value = action
      reauthVisible.value = true
      return
    }
    ElMessage.error((err as { message?: string }).message || t('admin.roles.saveFailed'))
  }
}

async function onReauthVerified() {
  const action = pendingAction.value
  pendingAction.value = null
  if (action) await runWithReauth(action, false)
}

async function submitRole() {
  if (!form.artistId || saving.value || editingMember.value?.accountStatus) return
  const targetId = form.artistId
  const payload = {
    role: form.role,
    privacy: { ...form.privacy },
    note: form.note.trim() || null
  }
  await runWithReauth(async () => {
    saving.value = true
    try {
      const res = await adminApi.upsertRole(targetId, payload)
      applySnapshot(res.snapshot)
      dialogVisible.value = false
      ElMessage.success(t('admin.roles.savedSuccess'))
    } finally {
      saving.value = false
    }
  })
}

async function confirmRevoke(member: AdminRoleMember) {
  if (saving.value) return
  try {
    await ElMessageBox.confirm(
      t('admin.roles.revokeConfirm', { name: member.name }),
      t('admin.roles.revoke'),
      { type: 'warning', confirmButtonText: t('admin.roles.revoke'), cancelButtonText: t('common.cancel') }
    )
  } catch {
    return
  }
  await runWithReauth(async () => {
    saving.value = true
    try {
      const res = await adminApi.revokeRole(member.artistId)
      applySnapshot(res.snapshot)
      ElMessage.success(t('admin.roles.revokedSuccess'))
    } finally {
      saving.value = false
    }
  })
}

onMounted(() => {
  void loadSnapshot()
})
</script>

<style scoped>
.admin-roles-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 8px 0 32px;
}

.arm-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.arm-title {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 24px);
  color: var(--ink);
}

.arm-subtitle {
  margin: 4px 0 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  color: var(--ink2);
}

.arm-notice {
  padding: 12px 16px;
  border-radius: var(--r-m, 8px);
  border: 1px dashed var(--line);
  background: var(--paper2);
  color: var(--ink2);
  font-size: calc(var(--font-scale, 1) * 13px);
  line-height: 1.6;
}

.arm-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.arm-section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.arm-section-title {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 16px);
  color: var(--ink);
}

.arm-preset-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 900px) {
  .arm-preset-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .arm-preset-grid {
    grid-template-columns: 1fr;
  }
}

.arm-preset-card {
  padding: 16px;
  border-radius: var(--r-l, 12px);
  border: 1px solid var(--line);
  background: var(--card);
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.2s ease;
}

.arm-preset-card:hover {
  transform: translateY(-2px);
  border-color: var(--hq);
}

.arm-preset-card--owner {
  background: var(--paper2);
}

.arm-preset-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.arm-role-name {
  font-weight: 600;
  font-size: calc(var(--font-scale, 1) * 14px);
  color: var(--ink);
}

.arm-perm-count {
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink3);
}

.arm-preset-desc {
  margin: 8px 0 0;
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink2);
  line-height: 1.5;
}

.arm-member-list,
.arm-assigned-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.arm-member-card {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding: 16px;
  border-radius: var(--r-l, 12px);
  border: 1px solid var(--line);
  background: var(--card);
}

.arm-member-card--owner {
  border-color: var(--hq);
  background: var(--paper2);
}

.arm-member-card--inactive {
  border-style: dashed;
  background: var(--paper2);
}

.arm-badge--inactive {
  border-color: var(--zs);
  color: var(--zs);
  background: var(--paper2);
}

.arm-inactive-hint {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--zs);
  line-height: 1.5;
}

.arm-member-main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.arm-member-identity {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.arm-member-name {
  font-weight: 600;
  font-size: calc(var(--font-scale, 1) * 15px);
  color: var(--ink);
}

.arm-member-sub {
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink3);
}

.arm-badge {
  padding: 4px 8px;
  border-radius: var(--r-pill, 999px);
  font-size: calc(var(--font-scale, 1) * 12px);
  background: var(--paper2);
  border: 1px solid var(--line);
  color: var(--ink);
}

.arm-badge--owner {
  background: var(--hq);
  border-color: var(--hq);
  color: var(--paper);
}

.arm-member-meta {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink2);
}

.arm-privacy-chips {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.arm-chip {
  padding: 4px 8px;
  border-radius: var(--r-pill, 999px);
  font-size: calc(var(--font-scale, 1) * 12px);
  border: 1px solid var(--line);
  color: var(--ink3);
  background: transparent;
}

.arm-chip--on {
  border-color: var(--hq);
  color: var(--hq);
  background: var(--paper2);
}

.arm-member-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}

.arm-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-radius: var(--r-m, 8px);
  border: 1px solid var(--zs);
  color: var(--zs);
}

.arm-empty {
  margin: 0;
  padding: 24px 16px;
  text-align: center;
  color: var(--ink3);
  font-size: calc(var(--font-scale, 1) * 13px);
  border: 1px dashed var(--line);
  border-radius: var(--r-l, 12px);
}

.arm-fixed-target {
  font-weight: 600;
  color: var(--ink);
}

.arm-field-hint {
  margin: 8px 0 0;
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink2);
  line-height: 1.5;
}

.arm-privacy-toggles {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.arm-toggle-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: var(--r-m, 8px);
  border: 1px solid var(--line);
  background: var(--paper2);
}

.arm-toggle-title {
  font-size: calc(var(--font-scale, 1) * 13px);
  font-weight: 600;
  color: var(--ink);
}

.arm-toggle-desc {
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink2);
  margin-top: 4px;
}

.arm-row-move,
.arm-row-enter-active,
.arm-row-leave-active {
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}

.arm-row-enter-from,
.arm-row-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (prefers-reduced-motion: reduce) {
  .arm-preset-card,
  .arm-row-move,
  .arm-row-enter-active,
  .arm-row-leave-active {
    transition: none;
  }
  .arm-preset-card:hover {
    transform: none;
  }
}

:global(html[data-reduce-motion]) .arm-preset-card,
:global(html[data-reduce-motion]) .arm-row-move,
:global(html[data-reduce-motion]) .arm-row-enter-active,
:global(html[data-reduce-motion]) .arm-row-leave-active {
  transition: none;
}
:global(html[data-reduce-motion]) .arm-preset-card:hover {
  transform: none;
}
</style>
