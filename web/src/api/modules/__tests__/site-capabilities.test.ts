import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const http = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }))
vi.mock('../http', () => ({ getJson: http.get, putJson: http.put }))
const pause = () => new Promise(resolve => setTimeout(resolve, 5))
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
beforeEach(() => { vi.resetModules(); http.get.mockReset(); http.put.mockReset() })
afterEach(() => vi.restoreAllMocks())

describe('公开能力请求协调', () => {
  it('共享成功在途响应，同轮完成仍合并，下一轮重新查验且不读取管理员接口', async () => {
    const { siteCapabilitiesApi: api } = await import('../site-capabilities')
    const request = deferred<{ directoryEnabled: boolean }>()
    http.get.mockReturnValueOnce(request.promise).mockResolvedValueOnce({ directoryEnabled: false })
    const first = api.public()
    expect(api.public()).toBe(first)
    request.resolve({ directoryEnabled: true })
    await expect(first).resolves.toEqual({ directoryEnabled: true })
    expect(api.public()).toBe(first)
    await pause()
    await expect(api.public()).resolves.toEqual({ directoryEnabled: false })
    expect(http.get).toHaveBeenCalledTimes(2)
    expect(http.get).toHaveBeenCalledWith('/public/capabilities', { redirectOnUnauthorized: false })
  })

  it.each([{}, { directoryEnabled: 'true' }, null])('无效元数据 %j 不当作开放，错误后可立即重试', async value => {
    const { siteCapabilitiesApi: api } = await import('../site-capabilities')
    http.get.mockResolvedValueOnce(value).mockResolvedValueOnce({ directoryEnabled: false })
    await expect(api.public()).rejects.toThrow('Invalid site capabilities')
    await expect(api.public()).resolves.toEqual({ directoryEnabled: false })
    expect(http.get).toHaveBeenCalledTimes(2)
  })

  it('共享失败不会成为缓存，后续核验可以恢复', async () => {
    const { siteCapabilitiesApi: api } = await import('../site-capabilities')
    http.get.mockRejectedValueOnce(new Error('network failure')).mockResolvedValueOnce({ directoryEnabled: true })
    const first = api.public()
    expect(api.public()).toBe(first)
    await expect(first).rejects.toThrow('network failure')
    await expect(api.public()).resolves.toEqual({ directoryEnabled: true })
  })

  it.each([false, true])('旧请求晚到（失败=%s）采用保存后新核验的 false，且不清除新在途请求', async fails => {
    const { siteCapabilitiesApi: api } = await import('../site-capabilities')
    const old = deferred<{ directoryEnabled: boolean }>()
    const current = deferred<{ directoryEnabled: boolean }>()
    http.get.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const first = api.public()
    http.put.mockResolvedValueOnce({ directoryEnabled: false })
    await api.update(false)
    const second = api.public()
    if (fails) old.reject(new Error('old request failed'))
    else old.resolve({ directoryEnabled: true })
    await expect(first).resolves.toEqual({ directoryEnabled: false })
    await pause()
    expect(api.public()).toBe(second)
    current.resolve({ directoryEnabled: false })
    await expect(second).resolves.toEqual({ directoryEnabled: false })
    expect(http.get).toHaveBeenCalledTimes(2)
  })

  it('订阅只广播有效保存，退订后不再回调，失败保存不改变公开请求', async () => {
    const { siteCapabilitiesApi: api } = await import('../site-capabilities')
    const listener = vi.fn()
    const unsubscribe = api.subscribe(listener)
    http.put.mockResolvedValueOnce({ directoryEnabled: false }).mockRejectedValueOnce(new Error('save failed')).mockResolvedValueOnce({ directoryEnabled: true })
    await api.update(false)
    expect(listener).toHaveBeenLastCalledWith({ directoryEnabled: false })
    http.get.mockResolvedValue({ directoryEnabled: false })
    const pending = api.public()
    await expect(api.update(true)).rejects.toThrow('save failed')
    expect(api.public()).toBe(pending)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    await api.update(true)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
