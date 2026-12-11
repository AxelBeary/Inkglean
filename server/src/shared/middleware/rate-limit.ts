import { AppError, E } from '../errors.js'

// ============================================
// 共享速率限制器（per-IP，滑动日志）
// 所有公开接口统一使用，防止撞库/刷接口
// P2-1: 固定窗口→滑动日志，消除边界突发
// P1-2: LRU 化——访问即刷新顺序（delete+set 重插末尾），超限精确淘汰最久未访问，
//       消除 60s 定时全扫 O(n) 与超限 clear() 全清导致的误杀
// F0157（已知架构限制，low）: 桶存进程内 Map，重启清零、多实例各算各的，限流上限在
//   分布式部署下失效。真修需共享存储（Redis/DB 原子计数）或前置网关层限流；本模块保持
//   同步纯函数定位（每请求一次 DB 写会显著拖慢鉴权路径），生产以网关/WAF 限流兜底为准，
//   进程内限流仅作单机纵深防御。此限制已记录，不在本次分级修复范围内做架构改造。
// ============================================

/** 桶结构：时间戳列表 + 该桶最近一次调用使用的窗口时长（audit-a R-3） */
interface RateBucket {
  timestamps: number[]
  windowMs: number
}

const buckets = new Map<string, RateBucket>()

/**
 * @param {string} key - 限流键（如 `verify:1.2.3.4`）
 * @param {number} maxHits - 窗口内最大请求数
 * @param {number} windowMs - 窗口时长（毫秒）
 * @param {number} maxBuckets - 桶数量上限（默认 100_000；测试可传小值验证淘汰）
 * @returns {boolean} true=放行 false=限流
 */
export function rateLimit(
  key: string,
  maxHits: number,
  windowMs: number,
  maxBuckets: number = MAX_BUCKETS
): boolean {
  const now = Date.now()
  const cutoff = now - windowMs

  // LRU 刷新：取出的桶重插到 Map 末尾（最近访问）；新 key 直接插入
  let bucket = buckets.get(key)
  if (bucket) {
    buckets.delete(key)
    buckets.set(key, bucket)
  } else {
    bucket = { timestamps: [], windowMs }
    buckets.set(key, bucket)
    // 新增桶后若超上限，精确淘汰最久未访问（替代原 clear() 全清）
    evictOldest(maxBuckets)
  }

  // audit-a R-3: 每次调用刷新该桶的 windowMs——同一 key 若窗口变更，清理器按最新窗口清
  bucket.windowMs = windowMs

  // 清除窗口外的旧记录（行为不变——滑动日志语义）
  while (bucket.timestamps.length > 0 && bucket.timestamps[0] <= cutoff) {
    bucket.timestamps.shift()
  }

  // 判断是否超限（行为不变）
  if (bucket.timestamps.length >= maxHits) {
    return false
  }

  bucket.timestamps.push(now)
  return true
}

export function guardRateLimit(key: string, maxHits: number, windowMs: number): void {
  if (!rateLimit(key, maxHits, windowMs)) throw new AppError(E.RATE_LIMITED, 429)
}

// 桶数量上限：防止突发大量不同 key 导致内存膨胀
const MAX_BUCKETS = 100_000

// LRU 淘汰：超上限时从 Map 头部（最久未访问）逐个删，直到达标
function evictOldest(maxBuckets: number): void {
  while (buckets.size > maxBuckets) {
    const oldestKey = buckets.keys().next().value
    if (oldestKey === undefined) break
    buckets.delete(oldestKey)
  }
}

/**
 * audit-a R-3: 清理过期时间戳——按桶自身 windowMs 清，长窗口（5min/15min）不再被
 * 60s 硬编码误删历史计数。导出供测试确定性调用；定时器仅作生产兜底。
 */
export function cleanupExpiredBuckets(now: number = Date.now()): void {
  for (const [k, bucket] of buckets) {
    const cutoff = now - bucket.windowMs
    while (bucket.timestamps.length > 0 && bucket.timestamps[0] <= cutoff) {
      bucket.timestamps.shift()
    }
    // 空桶删除
    if (bucket.timestamps.length === 0) buckets.delete(k)
  }
  // 超限保护：超出上限时精确淘汰最久未访问（极端情况，正常不会触发）
  if (buckets.size > MAX_BUCKETS) evictOldest(MAX_BUCKETS)
}

/** 仅供测试：清空全部限流桶，避免同进程多用例共享窗口计数相互干扰（生产勿用） */
export function resetRateLimitBuckets(): void {
  buckets.clear()
}

// 定期清理过期桶（unref 避免阻止进程退出 / 测试挂起）
// 保留：LRU 只处理「超上限」；「不活跃但未超上限」的 key 仍靠定时清理空桶/过期桶
// d3 P2: 定时器回调包 try/catch——清理器异常不得变成 uncaughtException 杀死进程
const _cleanup = setInterval(() => {
  try {
    cleanupExpiredBuckets()
  } catch (err) {
    console.error('限流桶清理异常（已忽略，下一轮重试）', err)
  }
}, 60_000)
_cleanup.unref()
