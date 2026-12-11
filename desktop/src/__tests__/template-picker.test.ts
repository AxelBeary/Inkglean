import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import TemplatesTool from '../views/tools/TemplatesTool.vue'
import { useLocalTemplatesStore } from '../stores/localTemplates'
import { useLocalLedgerStore } from '../stores/localLedger'

const { pick, execute } = vi.hoisted(() => ({ pick: vi.fn(), execute: vi.fn() }))
vi.mock('../bridge/env', () => ({ isDesktop: () => true }))
vi.mock('../bridge/db', () => ({ openLocalDb: async () => ({ execute }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({}) }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: pick }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: async () => 'D:/画材/默认.clip' }))

const master = 'C:/Documents/拾绘/templates/默认.clip'
const cleanups: Array<() => void> = []
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); vi.resetAllMocks() })

async function selectTemplate(selected: string | null) {
  pick.mockImplementation(async (command: string) => {
    if (command === 'desktop_pick_template') return selected
    if (command === 'desktop_shihui_home') return 'C:/Documents/拾绘'
    if (command === 'desktop_copy_file') throw new Error('路径超出应用允许目录')
    throw new Error(command)
  })
  const pinia = createPinia()
  const templates = useLocalTemplatesStore(pinia)
  templates.loaded = true
  templates.bindings = { '': 'C:/Documents/拾绘/templates/旧.clip' }
  useLocalLedgerStore(pinia).loaded = true
  const node = document.createElement('div')
  const app = createApp(TemplatesTool).use(pinia)
  app.mount(node)
  cleanups.push(() => app.unmount())
  node.querySelector<HTMLButtonElement>('.tpl-row--global button')!.click()
  await nextTick()
  await vi.waitFor(() => expect(node.querySelector<HTMLButtonElement>('.tpl-row--global button')!.disabled).toBe(false))
  await nextTick()
  return { templates, node }
}

it('从画材目录选择模板后，界面显示并持久保存库内母版', async () => {
  const { templates, node } = await selectTemplate(master)
  expect(node.querySelector('.tpl-file')?.textContent).toBe('默认.clip')
  expect(templates.bindings['']).toBe(master)
  expect(execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO local_templates'), ['', master, expect.any(String)])
})

it('取消原生选择保留旧绑定', async () => {
  const { templates } = await selectTemplate(null)
  expect(templates.bindings['']).toContain('旧.clip')
  expect(execute).not.toHaveBeenCalled()
  expect(pick).toHaveBeenCalledWith('desktop_pick_template', expect.anything())
})
