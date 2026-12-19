import type { InjectionKey, Ref } from 'vue'

/** 四个主页模板共用。null 表示没有请求或仍在加载，0 表示作品不可用。 */
export const linkedWorkKey: InjectionKey<Readonly<Ref<number | null>>> = Symbol('linkedWork')
