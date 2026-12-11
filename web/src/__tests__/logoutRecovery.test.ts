import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import App from '../App.vue'
import i18n from '../i18n'
import router from '../router'
import { useArtistStore } from '../stores/artist'

enableAutoUnmount(afterEach)
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('setup_initialized', '1')
})
afterEach(() => vi.unstubAllGlobals())

async function failLogout(mode: 'offline' | '503') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useArtistStore()
  store.applySession(null, true)
  await router.push('/account')
  const request = vi.fn(async (url: string) => {
    switch (url) {
      case '/api/auth/logout':
        if (mode === 'offline') throw new TypeError('Network unavailable')
        return Response.json({}, { status: 503 })
      case '/api/auth/me': // 旧 Cookie 仍有效，若探测会返回原管理员身份
        return Response.json({ isAdmin: true })
      case '/api/invite/status':
        return Response.json({ enabled: false })
      case '/api/auth/verify':
        return Response.json({ artist: { id: 2, name: 'B' }, isAdmin: false })
      default:
        throw new Error('Unexpected request ' + url)
    }
  })
  vi.stubGlobal('fetch', request)
  expect(await store.logout()).toBe(false)
  const wrapper = mount(App, {
    global: {
      plugins: [pinia, router, i18n],
      stubs: {
        ElConfigProvider: { props: ['locale'], template: '<slot />' },
        ElButton: { template: '<button><slot /></button>' },
        LoginBackdrop: true,
        LoginPrefs: true
      }
    }
  })
  expect(wrapper.find('#login-qq').exists()).toBe(false)
  return { store, wrapper, request }
}

describe('退出未确认后的登录入口', () => {
  it.each(['offline', '503'] as const)('%s 后可主动返回登录，只有重新验证才恢复会话', async mode => {
    const { wrapper, request, store } = await failLogout(mode)
    const back = wrapper.findAll('button').find(button => button.text().includes('返回登录'))
    expect(back, '未确认退出的提示上应有返回登录入口').toBeDefined()
    await back!.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('#login-qq').exists()).toBe(true))
    expect(router.currentRoute.value.name).toBe('ArtistLogin')
    await router.push('/admin')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('ArtistLogin')
    expect(request.mock.calls.map(([url]) => url)).not.toContain('/api/auth/me')
    expect(store.loggedIn).toBe(false)
    expect(store.isAdmin).toBe(false)
    expect(localStorage.getItem('artist_logout_unconfirmed')).toBe('1')
    await wrapper.get('#login-qq').setValue('10002')
    await wrapper.get('#login-code').setValue('123456')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.profile?.name).toBe('B')
    expect(store.isAdmin).toBe(false)
    expect(localStorage.getItem('artist_logout_unconfirmed')).toBeNull()
  })

  it('失败后仍可重试退出，服务端确认后回登录页', async () => {
    const { wrapper, request, store } = await failLogout('503')
    request.mockResolvedValueOnce(Response.json({ message: 'ok' }))
    const retry = wrapper.findAll('button').find(button => button.text() === '重试退出')
    await retry!.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('#login-qq').exists()).toBe(true))
    expect(request.mock.calls.filter(([url]) => url === '/api/auth/logout')).toHaveLength(2)
    expect(store.loggedIn).toBe(false)
    expect(localStorage.getItem('artist_logout_unconfirmed')).toBeNull()
  })
})
