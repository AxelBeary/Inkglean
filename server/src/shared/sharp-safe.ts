import sharp from 'sharp'

// ============================================
// sharp 统一安全出口（P0：图片像素炸弹 · wave-20261205b A1）
//
// 为什么必须收口：sharp 默认 limitInputPixels = 268,402,689（0x3FFF × 0x3FFF ≈ 2.68 亿像素）。
// 这个默认线挡不住攻击：一张几百 KB、文件头声明 15000×15000（2.25 亿像素）的 PNG 仍在默认线内，
// libvips 会按**声明尺寸**铺像素缓冲——RGBA 下约 900MB，1GB 上限的容器直接被内核 OOM Kill：
// 不是 500 报错，是进程没了，连日志都来不及写。攻击者只需要产出合法 PNG 头，不用真的带像素数据。
//
// 口径：全仓 sharp 调用一律走 safeSharp()，调用点不得自己写字面量。
// 目前三处：shared/image-metadata.ts 的 metadata 与重编码、artist-artwork.service.ts 读作品宽高；
// 以后新增调用也走这里，否则口径会重新分叉（一个漏掉的调用点等于没做）。
//
// 默认 40,000,000 像素（≈ 40MP）：够 4K 横图（8.3MP）的 4.8 倍，最坏解码内存 ~160MB（RGBA）。
// 可用 env UPLOAD_MAX_INPUT_PIXELS 调大，但这不是普通常量而是安全预算——调多大就等于允许
// 单张图吃多少内存（运维说明见 .env.example）。
//
// failOn: 'error'——sharp 默认 'warning' 是「尽力解出东西来」：截断/损坏的图会解出半张脏像素
// 继续往下走，甚至被重编码后当正常作品发布。上传与剥元数据场景宁可报错：
// 读不出完整像素就不处理（调用方各自决定是拒绝还是保留原图）。
// ============================================

/**
 * sharp/libvips 自身的默认像素上限（0x3FFF × 0x3FFF）。
 * 为什么要有这个常量：libvips 的 limitInputPixels 只接受 [0, MAX_SAFE_INTEGER] 的整数，
 * 超过 2.68 亿的配置等于「关掉这道闸」，不属于可调范围——脏值判定以它为界回落默认。
 */
export const SHARP_MAX_INPUT_PIXELS = 268_402_689

/** 默认像素上限（≈ 40MP）。见文件头注释：这是内存预算不是业务参数 */
export const SAFE_SHARP_INPUT_LIMIT = 40_000_000

/** sharp 实例类型（sharp 是 export= 的函数+命名空间，取返回值类型比 import 命名空间更稳） */
type SharpPipeline = ReturnType<typeof sharp>

/** env 名（读取口径唯一，DM 之外不要各写一份字符串） */
export const UPLOAD_MAX_INPUT_PIXELS_ENV = 'UPLOAD_MAX_INPUT_PIXELS'

// 「最多 warn 一次」：调度/上传是高频路径，脏配置每张图都喊一遍等于刷日志。
// 只记一次即可让运维在启动后第一张图时看到真实生效值。
let hasWarnedDirtyLimit = false

/** 测试用：重置「只警告一次」标记（生产代码不调用；导出是为了让用例可重复验证 warn 语义） */
export function resetPixelLimitWarnState(): void {
  hasWarnedDirtyLimit = false
}

/**
 * 解析像素上限配置。
 *
 * 为什么脏值一律回落默认而不是抛异常：这是启动/热路径上的读配置，一张图都还没进来就因为
 * 运维把 env 写错而让进程起不来（或让所有上传 500），比「多允许/少允许几百万像素」严重得多。
 * 回落后最多 warn 一次，运维能看见，用户无感。
 *
 * @param raw 原始值；不传则读 env（每次现读，改 env 不必重启即可生效，与既有配额 env 同口径）
 */
export function resolveInputPixelLimit(raw?: unknown): number {
  const source = raw === undefined ? process.env[UPLOAD_MAX_INPUT_PIXELS_ENV] : raw
  if (source === undefined || source === null) return SAFE_SHARP_INPUT_LIMIT
  const text = String(source).trim()
  // 空串（env 写了但没填值）视为未配置，不告警：这是部署模板里的常见占位，不是错误配置
  if (text === '') return SAFE_SHARP_INPUT_LIMIT

  const value = Number(text)
  const valid =
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= SHARP_MAX_INPUT_PIXELS
  if (valid) return value

  if (!hasWarnedDirtyLimit) {
    hasWarnedDirtyLimit = true
    console.warn(
      `[sharp-safe] ${UPLOAD_MAX_INPUT_PIXELS_ENV}="${text}" 不是合法像素上限` +
      `（需为 1..${SHARP_MAX_INPUT_PIXELS} 的整数），已回落默认 ${SAFE_SHARP_INPUT_LIMIT}`
    )
  }
  return SAFE_SHARP_INPUT_LIMIT
}

/**
 * 全仓唯一 sharp 入口：带像素上限 + 损坏即报错。
 *
 * 为什么不暴露 options 让调用方覆盖 limitInputPixels：那等于留一个「悄悄关掉安全阀」的旁路，
 * 三处调用迟早有人为了处理大图顺手传 0（0 = 不限制），事故面又回到起点。
 * 需要放宽就改 env，口径与审计点都只有这一处。
 */
export function safeSharp(input: string | Buffer): SharpPipeline {
  return sharp(input, {
    limitInputPixels: resolveInputPixelLimit(),
    failOn: 'error'
  })
}

/**
 * 入口断言：声明尺寸超预算（或文件头/内容损坏到 libvips 读不出）时抛错。
 *
 * 为什么只读 metadata：libvips 在 header 阶段就按 limitInputPixels 判定并拒绝，不需要铺像素，
 * 是代价最小的一道闸（毫秒级）。上传落盘后立刻过这一关，炸弹连留在磁盘上的机会都没有——
 * 否则它会被逐层下游（剥 EXIF、读宽高、以后的缩略图）反复按声明尺寸尝试，任何一处漏 catch 就是 OOM。
 *
 * 调用方负责清理半文件（upload.routes.ts 沿用既有 unlinkSync 兜底风格）。
 */
export async function assertImagePixelBudget(absPath: string): Promise<void> {
  await safeSharp(absPath).metadata()
}

/** 判断是否为「声明像素超过预算」而不是损坏/格式错误；调用方据此给准确文案。 */
export function isPixelLimitError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /pixel limit|exceeds.*pixel|too many pixels/i.test(message)
}
