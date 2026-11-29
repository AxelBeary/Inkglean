/**
 * 图片加载失败兜底（P0-4，2026-11-29）
 *
 * 背景（MOBILE-AUDIT B2 实测）：首页画师卡只兜了「avatar 字段为 null」（首字母圆），
 * 没有兜「文件取不到」。把 /uploads/** 全部打 404 后实测 imgCount 3 / brokenCount 3，
 * naturalWidth 0、首字母兜底不出现 —— 头像位是浏览器原生破图图标。
 * 这不是假想场景：DB 里 avatar 有值但磁盘文件丢了（换机迁移漏 uploads/、备份只带 .db、
 * 路径前缀漂移）就会稳定复现。
 *
 * 为什么做成 composable 而不是全局指令：
 *   同一个仓库里已有的 @error 写法（TrackOrder/GalleryPanel/NotesPanel/Watermark）都是
 *   「坏图 → 走业务动作」，不是「坏图 → 显示统一占位」；这几处要的是换签名重取，不能用占位盖掉。
 *   所以这里只抽「失败了没有」这一个状态，占位长什么样由调用方决定（首页是首字母圆，
 *   列表页可以换别的），避免为了统一而统一，把已有的换签链路改坏。
 *
 * 用法：
 *   const { failed, onImgError, reset } = useImageFallback()
 *   <img v-if="src && !failed" :src="src" @error="onImgError" />
 *   <span v-else>…占位…</span>
 *   // 切换数据源（如换了画师/翻了页）时调 reset()，否则新图会被旧的失败态挡住
 */
import { ref } from 'vue'
import type { Ref } from 'vue'

export interface ImageFallback {
  /** 当前图是否已被判定加载失败 */
  failed: Ref<boolean>
  /** 直接绑到 <img @error>；同一张图重复 error 不重复计入 */
  onImgError: (event?: Event) => void
  /** 复位（数据源变了 / 手动重试） */
  reset: () => void
}

export function useImageFallback(): ImageFallback {
  const failed = ref(false)

  function onImgError(event?: Event): void {
    // 阻止浏览器把错误继续冒泡成 window error（那是 P0-1 chunk 兜底的检测面，
    // 一张图 404 不该触发全局错误面板）
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    failed.value = true
  }

  function reset(): void {
    failed.value = false
  }

  return { failed, onImgError, reset }
}
