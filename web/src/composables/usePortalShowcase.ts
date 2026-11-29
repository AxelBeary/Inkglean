// 门户下滑区数据层 · 展示位 + GitHub 版本号
//
// ⚠️ **接后端只改这一个文件。**
// B1（t-mwzxgd9c-6w0kr6）的 GET /api/public/showcase 与 GET /api/public/github-version
// 落地后：把 USE_MOCK 改成 false（或整个删掉 mock 分支）即可，调用方零改动。
// 端点 URL / 方法已由 api/modules/portal.ts 按卡面写定。
//
// 失败语义（决定空态与「—」的呈现）：
//   · 展示位失败 → error = true，列表保持空 → 组件渲染**断网态**（与「暂时还没有展示位」文案不同、出口不同）
//   · 版本号失败或 live:false → result = null 或 live:false → 组件显示「—」，绝不回落到硬编码版本
//   · 两路各自独立结算：版本号挂了不影响展示位，反之亦然

import { ref } from 'vue'
import { portalApi } from '../api/index'
import type { ShowcaseItem, ShowcaseResult, GithubVersionResult } from '../api/types'

/**
 * 后端端点是否已就绪。
 * B1 落地前 = true（走本地 mock，形状与卡面一致）；
 * B1 落地后改 false，portalApi 的两个真实端点即生效。
 */
const USE_MOCK = true

/**
 * mock 展示位：形状照卡面「② 公开接口」，9 条（桌面 3 列 ×3 行）。
 * rank 0..8 无并列；**故意打乱数组顺序**——组件必须自己按 rank 排，不能依赖后端返回序。
 */
const MOCK_SHOWCASE: ShowcaseItem[] = [
  { id: 4, subdomain: 'yanchi', name: '砚池', avatar: null, bio: '线稿 · 商用', status: 'open', customLinks: [], rank: 3 },
  { id: 1, subdomain: 'mobai', name: '墨白', avatar: null, bio: '厚涂 · 冷色', status: 'open', customLinks: [], rank: 0 },
  { id: 7, subdomain: 'qichi', name: '栖迟', avatar: null, bio: '赛璐璐 · 立绘', status: 'break', customLinks: [], rank: 6 },
  { id: 2, subdomain: 'qingzhi', name: '青栀', avatar: null, bio: '水彩 · 人物', status: 'open', customLinks: [], rank: 1 },
  { id: 9, subdomain: 'zhiqiu', name: '知秋', avatar: null, bio: '水彩 · 风景', status: 'open', customLinks: [], rank: 8 },
  { id: 3, subdomain: 'shiqi', name: '拾七', avatar: null, bio: '水墨 · 场景', status: 'full', customLinks: [], rank: 2 },
  { id: 8, subdomain: 'jiezi', name: '芥子', avatar: null, bio: '像素 · 场景', status: 'open', customLinks: [], rank: 7 },
  { id: 5, subdomain: 'baihe', name: '白鹤', avatar: null, bio: 'Q版 · 表情', status: 'open', customLinks: [], rank: 4 },
  { id: 6, subdomain: 'zhaoye', name: '照野', avatar: null, bio: '厚涂 · 氛围', status: 'open', customLinks: [], rank: 5 }
]

/** mock 版本号：live 给 true，让「有版本」这条路可测；「—」那条由渲染层用例覆盖 */
const MOCK_VERSION: GithubVersionResult = { live: true, tag: 'v1.2.0', publishedAt: null, url: null }

/** 数据源（可注入，便于单测覆盖失败路径；生产走默认实现） */
export interface PortalDataSource {
  getShowcase: () => Promise<ShowcaseResult>
  getGithubVersion: () => Promise<GithubVersionResult>
}

export const defaultPortalSource: PortalDataSource = {
  getShowcase: USE_MOCK
    ? () => Promise.resolve({ items: MOCK_SHOWCASE.map((it) => ({ ...it })) })
    : () => portalApi.getShowcase(),
  getGithubVersion: USE_MOCK
    ? () => Promise.resolve({ ...MOCK_VERSION })
    : () => portalApi.getGithubVersion()
}

/** 展示位：items 已按 rank 升序；loading / error 三态独立可判（空态 ≠ 断网态） */
export function usePortalShowcase(source: PortalDataSource = defaultPortalSource) {
  const items = ref<ShowcaseItem[]>([])
  const loading = ref(true)
  /** true = 请求失败（断网/5xx）。与「后端说没有展示位」是两种状态，文案与出口都不同 */
  const error = ref(false)

  async function load(): Promise<void> {
    loading.value = true
    error.value = false
    try {
      const res = await source.getShowcase()
      // 卡面验收：**按 rank 排序**。后端也会排，但前端不依赖返回序（mock 已故意打乱）
      items.value = [...(res?.items ?? [])].sort((a, b) => a.rank - b.rank)
    } catch {
      error.value = true
      items.value = []
    } finally {
      loading.value = false
    }
  }

  return { items, loading, error, load }
}

/**
 * GitHub 最新版本号。
 * result 原样透出服务端响应；渲染层据此判 live / tag，**任何分支都不写死版本号**
 * ——硬编码正是制作人要避免的维护负担。
 */
export function useGithubVersion(source: PortalDataSource = defaultPortalSource) {
  const result = ref<GithubVersionResult | null>(null)
  const loading = ref(true)

  async function load(): Promise<void> {
    loading.value = true
    try {
      result.value = await source.getGithubVersion()
    } catch {
      // 接口挂了也走「—」：置 null，不伪造 live:true
      result.value = null
    } finally {
      loading.value = false
    }
  }

  return { result, loading, load }
}
