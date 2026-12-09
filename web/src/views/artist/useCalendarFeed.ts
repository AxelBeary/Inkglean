import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { calendarFeedApi } from '../../api/index'
import { copyText as copyToClipboard } from '../../utils/clipboard'

/** 画师账号页「日历订阅（ICS）」状态与动作。 */
export function useCalendarFeed() {
  const { t } = useI18n()
  const feedEnabled = ref(false)
  const feedUrlPath = ref<string | null>(null)
  const feedSaving = ref(false)
  const feedRotating = ref(false)
  // 后端只回路径（含令牌），前端拼当前站点 origin 得完整链接（本机/公网自动适配）
  const feedFullUrl = computed(() => (feedUrlPath.value ? window.location.origin + feedUrlPath.value : ''))

  async function loadFeed() {
    try {
      const res = await calendarFeedApi.get()
      feedEnabled.value = res.enabled
      feedUrlPath.value = res.url
    } catch {
      ElMessage.error(t('account.feedLoadFailed'))
    }
  }

  async function onFeedToggle(value: boolean | string | number) {
    const next = value === true
    if (feedSaving.value) return
    feedSaving.value = true
    try {
      const res = await calendarFeedApi.setEnabled(next)
      feedEnabled.value = res.enabled
      feedUrlPath.value = res.url
    } catch {
      feedEnabled.value = !next // 失败回滚开关态
      ElMessage.error(t('account.feedToggleFailed'))
    } finally {
      feedSaving.value = false
    }
  }

  async function copyFeedUrl() {
    if (!feedFullUrl.value) return
    if (await copyToClipboard(feedFullUrl.value)) {
      ElMessage.success(t('account.feedCopied'))
    }
  }

  async function rotateFeed() {
    if (feedRotating.value) return
    feedRotating.value = true
    try {
      const res = await calendarFeedApi.rotate()
      feedEnabled.value = res.enabled
      feedUrlPath.value = res.url
      ElMessage.success(t('account.feedRotated'))
    } catch {
      ElMessage.error(t('account.feedToggleFailed'))
    } finally {
      feedRotating.value = false
    }
  }

  return { feedEnabled, feedFullUrl, feedSaving, feedRotating, loadFeed, onFeedToggle, copyFeedUrl, rotateFeed }
}
