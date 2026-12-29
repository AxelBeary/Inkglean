<template>
  <component :is="tag" ref="containerRef">
    <template v-for="(element, index) in modelValue" :key="resolveItemKey(element, index)">
      <slot name="item" :element="element" :index="index" />
    </template>
  </component>
</template>

<script setup lang="ts" generic="T extends object">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Sortable from 'sortablejs'
import type { SortableEvent } from 'sortablejs'

/**
 * 轻量单列表拖拽排序封装（替代已停更的 vuedraggable@4.1.0）。
 * 纪律：
 *  1) SortableJS 落放后会直接改 DOM 节点顺序；在触发 Vue 响应更新前先同步把 DOM 节点还原到 oldIndex，
 *     让 Vue VDOM 接管真实重排，彻底避免 DOM 与 VDOM 失步。
 *  2) 按既有契约：先同步 emit('update:modelValue', next)，再 emit('end', { oldIndex, newIndex })，
 *     保证父级在 @end 到达时数组已处于新顺序。
 *  3) 仅通过 handle 触发排序，不干扰行内原生 HTML5 拖放（如增项胶囊 / chip 拖回）。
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

const containerRef = ref<HTMLElement | null>(null)
let sortable: Sortable | null = null

function resolveItemKey(element: T, index: number): PropertyKey {
  const candidate = (element as Record<string, unknown>)[props.itemKey]
  if (typeof candidate === 'string' || typeof candidate === 'number' || typeof candidate === 'symbol') {
    return candidate
  }
  return index
}

/** 将 SortableJS 就地移动过的 DOM 节点复原回 oldIndex，把实际重排交还给 Vue patch */
function revertDomMove(evt: SortableEvent): void {
  const { from, item, oldIndex } = evt
  if (!from || !item || oldIndex == null || oldIndex < 0) return
  if (item.parentNode === from) {
    from.removeChild(item)
  }
  const referenceNode = from.children[oldIndex] ?? null
  from.insertBefore(item, referenceNode)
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
  sortable?.destroy()
  sortable = null
})
</script>
