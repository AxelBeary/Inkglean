import { createI18n } from 'vue-i18n'
import zhCN from '../locales/zh-CN'   // 默认 locale 同步（保首屏翻译）；en 懒加载
import { safeGetItem, safeSetItem } from '../utils/storage'

const STORAGE_KEY = 'huiyue-locale'
/** F0257: 合法 locale 白名单——存储可能被手工/旧版本写入非法值 */
const SUPPORTED_LOCALES = ['zh-CN', 'en'] as const

function detectLocale(): string {
  // G-5: 裸读换 safeGetItem（存储禁用时按浏览器语言降级，不抛错）
  // F0257: 存储值必须过白名单，否则 lang 与文案语言脱节（如存了 'jp' 却显示 zh-CN 文案）
  const saved = safeGetItem(STORAGE_KEY)
  if (saved && (SUPPORTED_LOCALES as readonly string[]).includes(saved)) return saved
  const nav = navigator.language.toLowerCase()
  return nav.startsWith('zh') ? 'zh-CN' : 'en'
}

/** 消息对象类型：以 zh-CN 为结构基准（en 与其中文键一一对应） */
type LocaleMessage = typeof zhCN

export const i18n = createI18n({
  legacy: false,
  locale: detectLocale(),
  fallbackLocale: 'zh-CN',
  // 断言为 string 键映射：避免 locale 被推断为 'zh-CN' 字面量（运行时可切 'en'，语义不变）
  messages: { 'zh-CN': zhCN } as Record<string, LocaleMessage>   // en 不预载
})

// 首访同步 <html lang>：setLocale 只在切换时写，首访英文用户此前始终是 index.html 的 zh-CN
// （读屏发音错误，且 html[lang='en'] 的排版覆盖不生效）
document.documentElement.lang = i18n.global.locale.value === 'zh-CN' ? 'zh-CN' : 'en'

// 懒加载 en（切英文时才 import；失败回落 zh-CN）
let enPromise: Promise<LocaleMessage | null> | null = null
function ensureEn(): Promise<LocaleMessage | null> {
  if (!enPromise) {
    enPromise = import('../locales/en')
      .then(m => {
        i18n.global.setLocaleMessage('en', m.default)
        return m.default
      })
      .catch(() => {
        // F0256: 加载失败不能永久缓存 null，否则整个标签页会话再也切不到英文；清空以便下次重试
        enPromise = null
        return null
      })
  }
  return enPromise
}

// async：切 'en' 时先确保消息载入再切 locale，调用点无需 await 也无竞态
export async function setLocale(locale: string): Promise<void> {
  // 英文词条加载失败（ensureEn 返回 null）时不切：否则 locale=en 却全走中文回退、html lang=en，
  // money.ts 还会按 lang 换成 CN¥；且失败态被持久化，刷新后仍是「假英文」。
  if (locale === 'en' && !(await ensureEn())) return
  i18n.global.locale.value = locale
  safeSetItem(STORAGE_KEY, locale)
  document.documentElement.lang = locale === 'zh-CN' ? 'zh-CN' : 'en'
}

// 英文用户首访：预载 en（不阻塞首屏，先中文回退再切英文）
// 预载失败（PR146 审计 M-C）：与 setLocale 同口径回落 zh-CN——否则 locale=en 却全走中文回退、html lang=en、
// 金额按 CN¥。只改运行态不改存储：存储里的 'en' 是用户选择，下次访问会重试加载。
// 仍停在 en 才回落：加载期间用户若已手动切走，不覆盖其选择。
if (i18n.global.locale.value === 'en') {
  void ensureEn().then((m) => {
    if (m || i18n.global.locale.value !== 'en') return
    i18n.global.locale.value = 'zh-CN'
    document.documentElement.lang = 'zh-CN'
  })
}

export default i18n
