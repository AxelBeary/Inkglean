import { createApp } from 'vue'
import { createPinia } from 'pinia'
import * as Sentry from '@sentry/vue'
import { ElLoading, ElMessage } from 'element-plus'
// A4: EP CSS 按需引入 — el-* 组件样式由 resolver 随注册自动注入（vite.config.js）
// 以下三个走 JS API 调用（非模板 el-* 标签），resolver 不覆盖，需手动引入样式
import 'element-plus/theme-chalk/el-message.css'
import 'element-plus/theme-chalk/el-message-box.css'
import 'element-plus/theme-chalk/el-loading.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import './assets/fonts/wencai/font.css'
import './styles/palettes.css'
import './styles/templates.css'
// B2/B5：门户页 token（--portal-*，作用域 .portal-scope / [data-portal]）。B2 的 319 行版是权威实现。
import './styles/portal-tokens.css'
// B6: 画师介绍页的纸墨面别名（只新增 --portal-*，不改 theme.css/palettes.css 任何既有值）
import './styles/portal.css'
import App from './App.vue'
import router from './router/index'
import i18n from './i18n/index'
import { createGlobalErrorDedup } from './utils/globalErrorDedup'
import { redactUrlBreadcrumb } from './utils/sentryBreadcrumbs'
import { installGlobalLoadErrorHandler } from './utils/loadErrorFallback'

const app = createApp(App)

// A1: Sentry 前端错误监控（DSN 为空则不初始化，零开销）
const sentryDsn = import.meta.env.VITE_SENTRY_DSN
if (sentryDsn) {
  Sentry.init({
    app,
    dsn: sentryDsn,
    environment: import.meta.env.PROD ? 'production' : 'development',
    tracesSampleRate: 0,
    // Order lookup and file links carry credentials in their query strings.
    // Sentry 语义陷阱：只要显式传了 dataCollection，未列出的字段就回落到 DEFAULTS（全 true），
    // 反而比不传（userInfo/cookies/httpBodies 全关）采集得更多。故这里逐项显式关闭。
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0
    },
    beforeBreadcrumb: redactUrlBreadcrumb
  })
}

// S-10: 全局错误边界 — 防止组件抛错导致整页白屏
// P3-9: 同一错误消息 5 秒内只弹一次（兑现下方注释；console/Sentry 每次照常）
const shouldShowGlobalError = createGlobalErrorDedup()
app.config.errorHandler = (err, _instance, info) => {
  // eslint-disable-next-line no-console -- 全局错误边界日志：Sentry 上报之外保留本地可见性
  console.error('[Vue Error]', err, info)
  // A1: 上报 Sentry（Sentry.init 未调用时 captureException 静默无操作）
  Sentry.captureException(err, { extra: { vueInfo: info } })
  // 用户可见的友好提示（同一错误消息 5 秒内只弹一次）
  if (shouldShowGlobalError((err as { message?: string } | null | undefined)?.message || '')) {
    ElMessage.error(i18n.global.t('common.globalError'))
  }
}

app.use(createPinia())
app.use(router)
app.use(i18n)
// v0.20: EP 按需引入 — el-* 组件由 unplugin-vue-components 自动注册（见 vite.config.js）
// v-loading 是指令不是组件，需手动全局注册
app.directive('loading', ElLoading.directive)

/**
 * P0-1（2026-11-29）：非路由来源的 chunk 加载失败兜底。
 * 路由来源的那条在 router/index.ts 的 router.onError；这里补 window 级三条：
 * vite:preloadError / error / unhandledrejection（判别在 utils/loadErrorFallback.isChunkLoadError）。
 *
 * 放在 mount 之前装：mount 之后才装会漏掉「首屏渲染期间就失败」的那一类
 * （例如 ArtistHome 的 defineAsyncComponent 在挂载过程中抛错）。
 * 安装本身零请求、零渲染，不拖慢首屏。
 */
installGlobalLoadErrorHandler()

app.mount('#app')
