import { computed, onMounted, ref } from 'vue'

/** 只在确认本机不可用时显示指引。探测未完成期间保留外部入口。 */
export function usePasskeySupport() {
  const passkeySupported = window.PublicKeyCredential !== undefined && window.isSecureContext === true
  const platformStatus = ref<'checking' | 'available' | 'unavailable' | 'unknown'>('checking')
  const canUsePlatform = computed(() => passkeySupported &&
    (platformStatus.value === 'available' || platformStatus.value === 'unknown'))

  onMounted(async () => {
    if (!passkeySupported) return
    try {
      const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.()
      platformStatus.value = available === undefined ? 'unknown' : available ? 'available' : 'unavailable'
    } catch {
      // 没有探测结果时仍允许用户通过浏览器尝试。
      platformStatus.value = 'unknown'
    }
  })

  return { passkeySupported, platformStatus, canUsePlatform }
}
