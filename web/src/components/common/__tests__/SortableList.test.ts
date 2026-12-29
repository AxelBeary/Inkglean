import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import Sortable from 'sortablejs'
import type { Options, SortableEvent } from 'sortablejs'
import SortableList from '../SortableList.vue'

interface Row {
  id: number
  label: string
}

let capturedOptions: Options | null = null
const mockOption = vi.fn()
const mockDestroy = vi.fn()

beforeEach(() => {
  capturedOptions = null
  mockOption.mockReset()
  mockDestroy.mockReset()
  vi.spyOn(Sortable, 'create').mockImplementation((_el: HTMLElement, options?: Options) => {
    capturedOptions = options ?? null
    return {
      option: mockOption,
      destroy: mockDestroy
    } as unknown as Sortable
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SortableList（替代 vuedraggable 的轻量 SortableJS 封装）', () => {
  it('渲染 #item 作用域插槽并透传 handle / ghostClass / disabled 配置', () => {
    const items: Row[] = [
      { id: 1, label: '头像' },
      { id: 2, label: '半身' },
      { id: 3, label: '全身' }
    ]
    const w = mount(SortableList, {
      props: { modelValue: items, itemKey: 'id', handle: '.drag-handle', ghostClass: 'ghost', disabled: false },
      slots: {
        item: '<span>{{ params.index }}:{{ params.element.label }}</span>'
      }
    })

    expect(w.text()).toContain('0:头像')
    expect(w.text()).toContain('2:全身')
    expect(capturedOptions?.handle).toBe('.drag-handle')
    expect(capturedOptions?.ghostClass).toBe('ghost')
    expect(capturedOptions?.disabled).toBe(false)
    w.unmount()
    expect(mockDestroy).toHaveBeenCalledTimes(1)
  })

  it('拖拽结束后先还原 DOM 节点位置，再按序发出 update:modelValue 与 end（与父级契约一致）', () => {
    const items: Row[] = [
      { id: 10, label: 'A' },
      { id: 20, label: 'B' },
      { id: 30, label: 'C' }
    ]
    const order: string[] = []
    const w = mount(SortableList, {
      props: {
        modelValue: items,
        itemKey: 'id',
        'onUpdate:modelValue': () => order.push('update'),
        onEnd: () => order.push('end')
      },
      slots: {
        item: '<div class="row" :data-id="params.element.id">{{ params.element.label }}</div>'
      }
    })

    const container = w.element as HTMLElement
    const firstChild = container.children[0] as HTMLElement
    // 模拟 SortableJS 已把第 0 项直接移到末尾（oldIndex=0 -> newIndex=2）
    container.appendChild(firstChild)
    expect(container.children[2]).toBe(firstChild)

    capturedOptions?.onEnd?.({
      from: container,
      item: firstChild,
      oldIndex: 0,
      newIndex: 2
    } as unknown as SortableEvent)

    // DOM 必须已先还原至 oldIndex，交还给 Vue patch
    expect(container.children[0]).toBe(firstChild)
    // 顺序契约：update:modelValue 必须在 end 之前发出
    expect(order).toEqual(['update', 'end'])
    const updated = w.emitted('update:modelValue')?.[0]?.[0] as Row[]
    expect(updated.map(r => r.id)).toEqual([20, 30, 10])
    expect(w.emitted('end')?.[0]?.[0]).toEqual({ oldIndex: 0, newIndex: 2 })
    w.unmount()
  })

  it('同位落放（oldIndex === newIndex）或越界索引不发出重排事件', () => {
    const items: Row[] = [
      { id: 1, label: 'A' },
      { id: 2, label: 'B' }
    ]
    const w = mount(SortableList, {
      props: { modelValue: items, itemKey: 'id' },
      slots: {
        item: '<div class="row">{{ params.element.label }}</div>'
      }
    })
    const container = w.element as HTMLElement
    capturedOptions?.onEnd?.({ from: container, item: container.children[0], oldIndex: 1, newIndex: 1 } as unknown as SortableEvent)
    capturedOptions?.onEnd?.({ from: container, item: container.children[0], oldIndex: 0, newIndex: 99 } as unknown as SortableEvent)

    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(w.emitted('end')).toBeUndefined()
    w.unmount()
  })

  it('disabled 属性变化时实时同步给 Sortable 实例', async () => {
    const w = mount(SortableList, {
      props: { modelValue: [{ id: 1, label: 'A' }], disabled: false },
      slots: { item: '<div>{{ params.element.label }}</div>' }
    })
    await w.setProps({ disabled: true })
    expect(mockOption).toHaveBeenCalledWith('disabled', true)
    w.unmount()
  })

  it('P0 回归：真实双向 v-model 下拖拽（0→1 / 1→2）与原地松手（0→0 / 2→2）后再删增条目，DOM 与 VDOM 保持严格同步', async () => {
    const makeHost = () => {
      const list = ref<Row[]>([
        { id: 1, label: 'A' },
        { id: 2, label: 'B' },
        { id: 3, label: 'C' }
      ])
      const Host = defineComponent({
        components: { SortableList },
        setup() {
          return { list }
        },
        template: `
          <SortableList v-model="list" item-key="id">
            <template #item="{ element }">
              <div class="row" :data-id="element.id">{{ element.label }}</div>
            </template>
          </SortableList>
        `
      })
      const w = mount(Host)
      const container = w.element as HTMLElement
      const labels = () => Array.from(container.children).map((el) => el.textContent?.trim())
      const simulateDrag = async (fromIdx: number, toIdx: number) => {
        const item = container.children[fromIdx] as HTMLElement
        capturedOptions?.onStart?.({ from: container, item, oldIndex: fromIdx } as unknown as SortableEvent)
        if (fromIdx !== toIdx) {
          // 模拟 SortableJS 在真实 DOM 中将 item 挪到 toIdx
          container.removeChild(item)
          const refEl = container.children[toIdx] ?? null
          container.insertBefore(item, refEl)
        }
        capturedOptions?.onEnd?.({ from: container, item, oldIndex: fromIdx, newIndex: toIdx } as unknown as SortableEvent)
        await nextTick()
      }
      return { w, list, labels, simulateDrag }
    }

    // 场景 1：0 → 1 后删除原第 0 项 A，不得残留僵尸节点
    {
      const { w, list, labels, simulateDrag } = makeHost()
      await simulateDrag(0, 1)
      expect(labels()).toEqual(['B', 'A', 'C'])
      list.value = list.value.filter((x) => x.id !== 1)
      await nextTick()
      expect(labels()).toEqual(['B', 'C'])
      w.unmount()
    }

    // 场景 2：1 → 2 后删除原第 1 项 B，不得残留僵尸节点
    {
      const { w, list, labels, simulateDrag } = makeHost()
      await simulateDrag(1, 2)
      expect(labels()).toEqual(['A', 'C', 'B'])
      list.value = list.value.filter((x) => x.id !== 2)
      await nextTick()
      expect(labels()).toEqual(['A', 'C'])
      w.unmount()
    }

    // 场景 3：原地松手（0 → 0）后删除邻项 B，不得连带误删 A
    {
      const { w, list, labels, simulateDrag } = makeHost()
      await simulateDrag(0, 0)
      expect(labels()).toEqual(['A', 'B', 'C'])
      list.value = list.value.filter((x) => x.id !== 2)
      await nextTick()
      expect(labels()).toEqual(['A', 'C'])
      w.unmount()
    }

    // 场景 4：末项原地松手（2 → 2）后新增 D 再删 C，位置与删除均须准确
    {
      const { w, list, labels, simulateDrag } = makeHost()
      await simulateDrag(2, 2)
      list.value = [...list.value, { id: 4, label: 'D' }]
      await nextTick()
      expect(labels()).toEqual(['A', 'B', 'C', 'D'])
      list.value = list.value.filter((x) => x.id !== 3)
      await nextTick()
      expect(labels()).toEqual(['A', 'B', 'D'])
      w.unmount()
    }
  })
})
