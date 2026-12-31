import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { consumeQueryToken } from '../navigation'

describe('直达链接', () => {
  it.each([false, true])('保留其他参数和锚点，替换历史记录（守卫中断=%s）', async (abort) => {
    const history = createMemoryHistory()
    const router = createRouter({
      history,
      routes: [{ path: '/setup', component: { template: '<div />' } }]
    })
    await router.push('/setup?lang=zh&token=fixture#setup')
    if (abort) router.beforeEach(() => false)
    expect(await consumeQueryToken(router.currentRoute.value, router)).toBe('fixture')
    expect(history.location).toBe('/setup?lang=zh#setup')
    if (!abort) expect(router.currentRoute.value.query).toEqual({ lang: 'zh' })
    history.destroy()
  })
})
