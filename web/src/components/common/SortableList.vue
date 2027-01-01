<template>
  <component :is="tag" ref="containerRef">
    <RenderItems />
  </component>
</template>

<script setup lang="ts" generic="T extends object">
import { Comment, Fragment, cloneVNode, h, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { VNode } from 'vue'
import Sortable from 'sortablejs'
import type { SortableEvent } from 'sortablejs'

/**
 * 轻量单列表拖拽排序封装（替代已停更的 vuedraggable@4.1.0）。
 * 纪律：
 *  1) 直接将单根项克隆为带 key 的 Element VNode，避免 `<template v-for><slot />` 生成逐项 Fragment 锚点；
 *  2) SortableJS 落放后会直接改 DOM 节点顺序；`onStart` 记录 `evt.item.nextSibling` 原始锚点，
 *     `onEnd` 触发 Vue 响应更新前先同步把 DOM 节点还原到原锚点之前，彻底避免 DOM 与 VDOM 失步。
 *  3) 按既有契约：先同步 emit('update:modelValue', next)，再 emit('end', { oldIndex, newIndex })，
 *     保证父级在 @end 到达时数组已处于新顺序。
 *  4) 仅通过 handle 触发排序，不干扰行内原生 HTML5 拖放（如增项胶囊 / chip 拖回）。
 */
export interface SortableEndPayload {
  oldIndex: number
  newIndex: number
}

const props = withDefaults(
  defineProps<{
    modelValue: T[]
    itemKey?: string
    handle?: string
    ghostClass?: string
    disabled?: boolean
    tag?: string
  }>(),
  {
    itemKey: 'id',
    handle: undefined,
    ghostClass: undefined,
    disabled: false,
    tag: 'div'
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: T[]): void
  (e: 'end', payload: SortableEndPayload): void
}>()

const slots = defineSlots<{
  item?(props: { element: T; index: number }): VNode[]
}>()

const containerRef = ref<HTMLElement | null>(null)
let sortable: Sortable | null = null
let dragOriginNextSibling: ChildNode | null = null

function resolveItemKey(element: T, index: number): PropertyKey {
  const candidate = (element as Record<string, unknown>)[props.itemKey]
  if (typeof candidate === 'string' || typeof candidate === 'number' || typeof candidate === 'symbol') {
    return candidate
  }
  return index
}

function RenderItems(): VNode[] {
  return props.modelValue.flatMap((element, index) => {
    const key = resolveItemKey(element, index)
    const nodes = (slots.item?.({ element, index }) ?? []).filter((node) => node.type !== Comment)
    if (nodes.length === 1) {
      return [cloneVNode(nodes[0], { key })]
    }
    return [h(Fragment, { key }, nodes)]
  })
}

function handleSortStart(evt: SortableEvent): void {
  dragOriginNextSibling = evt.item?.nextSibling ?? null
}

/** 将 SortableJS 就地移动过的 DOM 节点复原回拖拽前的精确锚点，把实际重排交还给 Vue patch */
function revertDomMove(evt: SortableEvent): void {
  const { from, item, oldIndex, newIndex } = evt
  const anchor = dragOriginNextSibling
  dragOriginNextSibling = null
  if (!from || !item || oldIndex == null || oldIndex < 0) return

  // 优先插回 onStart 捕获的原始 nextSibling（含 Vue 外层 Fragment 闭合锚点），保证不越界
  if (anchor && anchor.parentNode === from) {
    if (item.nextSibling !== anchor) {
      from.insertBefore(item, anchor)
    }
    return
  }

  // 无 onStart 锚点时的兜底（如单测直调 onEnd）：原地松手不动 DOM；真移动时确保不越过外层闭合锚点
  if (newIndex != null && oldIndex === newIndex) return
  if (item.parentNode === from) {
    from.removeChild(item)
  }
  if (oldIndex < from.children.length) {
    from.insertBefore(item, from.children[oldIndex])
  } else {
    const lastEl = from.children[from.children.length - 1]
    from.insertBefore(item, lastEl ? lastEl.nextSibling : null)
  }
}

function handleSortEnd(evt: SortableEvent): void {
  const oldIndex = evt.oldIndex
  const newIndex = evt.newIndex
  revertDomMove(evt)
  if (
    oldIndex == null ||
    newIndex == null ||
    oldIndex === newIndex ||
    oldIndex < 0 ||
    newIndex < 0 ||
    oldIndex >= props.modelValue.length ||
    newIndex >= props.modelValue.length
  ) {
    return
  }
  const next = props.modelValue.slice()
  const [moved] = next.splice(oldIndex, 1)
  next.splice(newIndex, 0, moved)
  emit('update:modelValue', next)
  emit('end', { oldIndex, newIndex })
}

onMounted(() => {
  const el = containerRef.value
  if (!el) return
  sortable = Sortable.create(el, {
    animation: 150,
    handle: props.handle,
    ghostClass: props.ghostClass,
    disabled: props.disabled,
    onStart: handleSortStart,
    onEnd: handleSortEnd
  })
})

watch(
  () => props.disabled,
  (val) => {
    sortable?.option('disabled', val)
  }
)

onBeforeUnmount(() => {
  dragOriginNextSibling = null
  sortable?.destroy()
  sortable = null
})
</script>
