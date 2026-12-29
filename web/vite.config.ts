import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  // 815 审计 P1-7：envDir 指向仓库根——原生部署时 VITE_SENTRY_DSN 写在根 .env，
  // 默认 envDir=web/ 导致构建读不到，前端报错监控静默关闭；仅 VITE_ 前缀变量会暴露，安全。
  envDir: resolve(__dirname, '..'),
  // v0.20: EP 按需引入 — el-* 组件自动解析注册，JS 从全量 1.29MB 降至按需
  // v0.22 A4: importStyle 'css' — el-* 组件样式随注册自动注入，去掉全量 index.css（470kB→按需）
  // base.css（:root 变量）经 JS API 组件的 css.mjs 依赖链自动引入，位于 theme.css 之前
  plugins: [
    vue(),
    Components({ resolvers: [ElementPlusResolver({ importStyle: 'css' })], dts: false })
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
      '/uploads': { target: 'http://localhost:3000', changeOrigin: true }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // 关掉「构建后统计每个 chunk 的 gzip 体积」：它对产物无影响，只是构建期额外压缩一遍
    // 所有产物（含数百个小 chunk），在小内存机器上是白花的峰值。
    reportCompressedSize: false,
    // Vite 8 (Rolldown)：改用原生 rolldownOptions + codeSplitting 替代 Rollup 的 rollupOptions/manualChunks，
    // 显著降低小内存机（1.6G 宿主机）前端构建峰值内存与耗时。
    rolldownOptions: {
      input: {
        main: resolve(__dirname, 'index.html')
      },
      output: {
        codeSplitting: {
          groups: [
            {
              // REQ-037 b5: 框架/监控供应商拆包，减小 main chunk 体积
              name: 'vendor-vue',
              test: /[\\/]node_modules[\\/](vue|@vue|vue-router|pinia|vue-i18n|@intlify)[\\/]/
            },
            {
              name: 'vendor-sentry',
              test: /[\\/]node_modules[\\/]@sentry[\\/]/
            }
          ]
        }
      }
    }
  }
})
