import { createApp, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import LedgerPanel from '../panels/LedgerPanel.vue'
import { useLocalLedgerStore } from '../stores/localLedger'
import { useLocalFilesStore } from '../stores/localFiles'
import { useLocalTemplatesStore } from '../stores/localTemplates'

const { invoke, select, execute } = vi.hoisted(() => ({ invoke: vi.fn(), select: vi.fn(), execute: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('../bridge/env', () => ({ isDesktop: () => true }))
vi.mock('../bridge/db', () => ({ openLocalDb: async () => ({ select, execute }) }))

let app: App
const path = 'D:/画材/封面.clip'
afterEach(() => { app.unmount(); vi.resetAllMocks() })

async function expandFiles(cancel = false) {
  const files = [path, 'C:/Documents/已删除.clip']
  select.mockResolvedValue(files.map((p, i) => ({ id: i + 1, order_id: 1, file_path: p, file_name: p.split('/').pop() })))
  let confirmed = false
  invoke.mockImplementation(async (cmd: string, args: { paths: string[] }) => {
    if (cmd === 'desktop_check_files') return args.paths.map(p => p === path ? (confirmed ? true : null) : false)
    if (cmd === 'desktop_pick_project_files') {
      confirmed = !cancel
      return confirmed ? [path] : []
    }
    if (cmd !== 'desktop_open_project_file') throw new Error(cmd)
  })
  const pinia = createPinia()
  const ledger = useLocalLedgerStore(pinia)
  ledger.loaded = true
  ledger.orders = [{ id: 1, client_name: '画师', title: '封面', price: 0, status: 'draft', created_at: '', updated_at: '', deadline: null }]
  useLocalTemplatesStore(pinia).loaded = true
  await useLocalFilesStore(pinia).loadAll()
  const node = document.createElement('div')
  app = createApp(LedgerPanel).use(pinia)
  app.mount(node)
  node.querySelector<HTMLButtonElement>('.files-tag')!.click()
  await nextTick()
  return node.querySelectorAll<HTMLElement>('.frow')
}

it('旧关联：根外稿件可确认并打开，同次运行再打开无需重选；已删除件提示重指路', async () => {
  const [art, deleted] = await expandFiles()
  expect(deleted.textContent).toContain('找不到了')
  expect(art.textContent).not.toContain('找不到了')
  const open = art.querySelector<HTMLButtonElement>('button')!
  expect(open.textContent).toContain('确认并打开')
  open.click()
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('desktop_open_project_file', { path }))
  expect(art.querySelector('button')?.textContent).toBe('打开')
  art.querySelector<HTMLButtonElement>('button')!.click()
  await vi.waitFor(() => expect(invoke.mock.calls.filter(([cmd]) => cmd === 'desktop_open_project_file')).toHaveLength(2))
  expect(invoke.mock.calls.filter(([cmd]) => cmd === 'desktop_pick_project_files')).toHaveLength(1)
})

it('取消重新确认保留旧关联，可稍后再试', async () => {
  const [art] = await expandFiles(true)
  art.querySelector<HTMLButtonElement>('button')!.click()
  await vi.waitFor(() => expect(invoke.mock.calls.some(([cmd]) => cmd === 'desktop_pick_project_files')).toBe(true))
  expect(execute).not.toHaveBeenCalled()
  expect(invoke.mock.calls.some(([cmd]) => cmd === 'desktop_open_project_file')).toBe(false)
  expect(art.textContent).toContain('确认并打开')
})
