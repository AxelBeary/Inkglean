// issue #145 条目 5：二维码生成失败只剩空框——账号已建、邀请码已消耗，用户却无绑定路径
// 覆盖：失败时给出可复制的 TOTP 密钥 + 重试按钮；重试成功后恢复正常二维码
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { INVITE_TOTP_PROGRESS_KEY } from '../../../../constants/auth'

const h = vi.hoisted(() => ({ toDataURL: vi.fn() }))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, tm: () => [], locale: { value: 'zh-CN' } })
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../../../../api/index.js', () => ({
  inviteApi: { register: vi.fn(), totpConfirm: vi.fn() }
}))
vi.mock('../../../../stores/artist.js', () => ({
  useArtistStore: () => ({ applySession: vi.fn() })
}))
vi.mock('../../../../composables/useLegalInfo.js', () => ({
  loadLegalInfo: () => Promise.resolve(null)
}))
vi.mock('qrcode', () => ({
  default: { toDataURL: (...args: unknown[]) => h.toDataURL(...args) }
}))

import InviteOverlay from '../InviteOverlay.vue'

const URI = 'otpauth://totp/Inkglean:12345678?secret=JBSWY3DPEHPK3PXP&issuer=Inkglean'

beforeEach(() => {
  sessionStorage.clear()
  h.toDataURL.mockReset()
})

describe('InviteOverlay 二维码失败兜底（#145 条目 5）', () => {
  it('生成失败：展示密钥与重试按钮，重试成功后恢复二维码', async () => {
    sessionStorage.setItem(INVITE_TOTP_PROGRESS_KEY, JSON.stringify({ qqNumber: '12345678', otpauthUri: URI }))
    h.toDataURL.mockRejectedValueOnce(new Error('canvas unavailable'))

    const wrapper = mount(InviteOverlay)
    await flushPromises()

    // 不再只剩空框：错误提示 + 手动密钥 + 重试入口
    expect(wrapper.find('.invite-qr').exists()).toBe(false)
    expect(wrapper.find('.invite-qr-fallback').exists()).toBe(true)
    expect(wrapper.find('.invite-qr-fallback .notice-error').text()).toContain('invite.qrFailed')
    expect(wrapper.find('.invite-qr-secret-code').text()).toBe('JBSWY3DPEHPK3PXP')

    // 重试：这次生成成功 → 二维码回来、兜底块消失
    h.toDataURL.mockResolvedValueOnce('data:image/png;base64,qr')
    await wrapper.find('.invite-qr-fallback .login-btn').trigger('click')
    await flushPromises()

    expect(wrapper.find('.invite-qr').exists()).toBe(true)
    expect(wrapper.find('.invite-qr-fallback').exists()).toBe(false)
  })
})
