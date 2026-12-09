<template>
  <!-- A07-01: 微信 / QQ / 微博内置浏览器一次性下载防丢引导弹窗 -->
  <div
    v-if="modelValue"
    class="iab-backdrop"
    role="presentation"
    @click.self="close"
  >
    <div
      class="iab-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="iab-dialog-title"
    >
      <div class="iab-corner-hint" aria-hidden="true">
        <span class="iab-corner-dots">⋯</span>
        <span class="iab-corner-arrow">↗</span>
      </div>

      <h3 id="iab-dialog-title" class="iab-title">{{ $t('inAppBrowser.title') }}</h3>
      <p class="iab-desc">{{ $t('inAppBrowser.desc') }}</p>

      <ol class="iab-steps">
        <li>{{ $t('inAppBrowser.step1') }}</li>
        <li>{{ $t('inAppBrowser.step2') }}</li>
        <li>{{ $t('inAppBrowser.step3') }}</li>
      </ol>

      <div class="iab-actions">
        <button ref="primaryBtn" type="button" class="iab-btn iab-btn--primary" @click="copyCurrentUrl">
          {{ $t('inAppBrowser.copyLink') }}
        </button>
        <button type="button" class="iab-btn iab-btn--secondary" @click="close">
          {{ $t('inAppBrowser.close') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { copyText } from '../../utils/clipboard'

const props = defineProps<{
  modelValue: boolean
  url?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()

const { t } = useI18n()

const primaryBtn = ref<HTMLButtonElement | null>(null)
/** 打开前的焦点落点（触发元素），关闭时归还 */
let lastActive: HTMLElement | null = null

/**
 * #145-20: 焦点管理。打开时把焦点送进弹窗主按钮，否则键盘/读屏用户仍停在背后页面；
 * 关闭时归还给触发元素（仍在文档上才还，避免把焦点丢到 body）。
 */
watch(() => props.modelValue, async (open) => {
  if (open) {
    lastActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    primaryBtn.value?.focus()
  } else {
    const target = lastActive
    lastActive = null
    if (target?.isConnected) target.focus()
  }
}, { immediate: true })

function close() {
  emit('update:modelValue', false)
}

function onKeydown(e: KeyboardEvent) {
  if (props.modelValue && e.key === 'Escape') close()
}

async function copyCurrentUrl() {
  const target = props.url || (typeof window !== 'undefined' ? window.location.href : '')
  if (!target) {
    ElMessage.warning(t('inAppBrowser.copyFailed'))
    return
  }
  const ok = await copyText(target)
  if (ok) ElMessage.success(t('inAppBrowser.copied'))
  else ElMessage.warning(t('inAppBrowser.copyFailed'))
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.iab-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.56);
}

.iab-dialog {
  position: relative;
  width: 100%;
  max-width: 400px;
  padding: 24px;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--r-m,var(--el-border-radius-base));
  box-shadow: var(--shadow-pop);
  color: var(--text-primary);
}

.iab-corner-hint {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-bottom: 12px;
  color: var(--color-primary);
  font-weight: 700;
}

.iab-corner-dots {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 12px;
  background: var(--color-primary-soft);
  border: 1px solid var(--border-color);
  border-radius: var(--r-s,var(--el-border-radius-small));
  letter-spacing: 0.08em;
}

.iab-corner-arrow {
  font-size: var(--fs-section);
  line-height: 1;
}

.iab-title {
  margin: 0 0 8px;
  font-size: var(--fs-section);
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
}

.iab-desc {
  margin: 0 0 16px;
  font-size: var(--fs-body);
  color: var(--text-secondary);
  line-height: 1.6;
}

.iab-steps {
  margin: 0 0 20px;
  padding: 12px 16px 12px 32px;
  background: var(--bg-inset);
  border: 1px solid var(--border-color);
  border-radius: var(--r-s,var(--el-border-radius-small));
  color: var(--text-primary);
  font-size: var(--fs-body);
  line-height: 1.7;
}

.iab-steps li + li {
  margin-top: 4px;
}

.iab-actions {
  display: flex;
  gap: 12px;
}

.iab-btn {
  flex: 1;
  min-height: 44px;
  padding: 8px 16px;
  border-radius: var(--r-s,var(--el-border-radius-small));
  font-size: var(--fs-body);
  font-weight: 500;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
}

.iab-btn--primary {
  background: var(--color-primary);
  border: 1px solid var(--color-primary);
  color: var(--bg-page);
}

.iab-btn--primary:hover {
  background: var(--color-primary-hover);
  border-color: var(--color-primary-hover);
}

.iab-btn--secondary {
  background: var(--bg-card);
  border: 1px solid var(--border-color-strong);
  color: var(--text-primary);
}

.iab-btn--secondary:hover {
  background: var(--bg-hover);
}
</style>
