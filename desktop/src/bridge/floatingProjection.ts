import { getCurrentWindow } from '@tauri-apps/api/window'
import { emitTo, listen } from '@tauri-apps/api/event'
import type { TodoItem, DeadlineSoonItem } from '../api/types'
import { isDesktop } from './env'

function desktopWindowLabel(): string | null {
  if (!isDesktop()) return null
  try { return getCurrentWindow().label }
  catch { return null }
}

export function floatingKind() {
  switch (desktopWindowLabel()) {
    case 'floating-timer': return 'timer'
    case 'floating-today-todo': return 'today-todo'
    case 'floating-deadline': return 'deadline'
    default: return null
  }
}

const requestEvent = 'desktop-floating-request'
const responseEvent = 'desktop-floating-response'
type Rows = { 'today-todo': TodoItem[], deadline: DeadlineSoonItem[] }
type Card = keyof Rows
type Request = { card: Card, id: string }
type Response<C extends Card = Card> = Request & { items?: Rows[C] }

interface Provider {
  session: () => string | null
  todos: () => Promise<{ items: TodoItem[] }>
  deadlines: (days: number, limit: number) => Promise<{ items: DeadlineSoonItem[] }>
}

// 只接受固定卡片，回传目标由主窗决定。不接收 URL、请求参数、回调名或窗口名。
export async function serveFloatingCards(provider: Provider) {
  if (desktopWindowLabel() !== 'main') return
  return listen<Request>(requestEvent, async ({ payload }) => {
    if (typeof payload?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(payload.id)) return
    const { card, id } = payload
    if (card !== 'today-todo' && card !== 'deadline') return
    const reply: Response = { card, id }
    const session = provider.session()
    if (session) {
      try {
        if (card === 'today-todo') {
          const { items } = await provider.todos()
          reply.items = items.map(({ id, orderNo, clientName, stageName, tag }) =>
            ({ id, orderNo, clientName, stageName, tag, status: '', deadline: null }))
        } else {
          const { items } = await provider.deadlines(14, 6)
          reply.items = items.slice(0, 6).map(({ id, orderNo, clientName, daysLeft }) =>
            ({ id, orderNo, clientName, daysLeft, deadline: '' }))
        }
      } catch {
        // 错误详情可能含服务端数据，投影窗只需知道请求失败。
      }
      if (provider.session() !== session) delete reply.items
    }
    await emitTo('floating-' + card, responseEvent, reply).catch(() => {})
  }, { target: 'main' })
}

export async function requestFloatingCard<C extends Card>(card: C): Promise<{ items: Rows[C] }> {
  if (floatingKind() !== card) throw new Error('悬浮窗只能请求自身卡片')
  const id = crypto.randomUUID()
  const failed = new Error('悬浮卡片暂时不可用')
  let onReply: (payload: Response<C>) => void
  const stop = await listen<Response<C>>(responseEvent, ({ payload }) => {
    if (payload?.id === id && payload.card === card) onReply?.(payload)
  }, { target: 'floating-' + card })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<{ items: Rows[C] }>((resolve, reject) => {
      timer = setTimeout(() => reject(failed), 15000)
      onReply = payload => {
        if (Array.isArray(payload.items)) resolve({ items: payload.items })
        else reject(failed)
      }
      void emitTo('main', requestEvent, { id, card }).catch(() => reject(failed))
    })
  } finally {
    clearTimeout(timer)
    stop()
  }
}
