// 路由（825 波0 地基批）：hash 模式（tauri file 协议友好）。
// 方向 A 落码批：双模式守卫（已登录 或 本地模式均可进首页/悬浮窗）+ 撕悬浮三件内容路由。
// 波12：首次启动引导守卫（未完成先进引导页，引导页无需登录态）。
import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { fetchDeadlineSoon, fetchTodos } from '../api/artist'
import { floatingKind, serveFloatingCards } from '../bridge/floatingProjection'
import { isOnboarded } from '../tools/onboarding'
import LoginView from '../views/Login.vue'
import HomeView from '../views/Home.vue'
import FloatView from '../components/home/FloatView.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/onboarding', name: 'onboarding', component: () => import('../views/OnboardingView.vue') },
    { path: '/login', name: 'login', component: LoginView },
    { path: '/', name: 'home', component: HomeView, meta: { requiresAuth: true } },
    // 独立排期页（9/4 主页重设计拍板：大件分流——长卷只摆近 7 天摘要签与卷心月历，
    // 三视图全景（列表/月历/时间条）走本页；波1 只读，拖拽改期属波2）
    { path: '/schedule', name: 'schedule', component: () => import('../views/ScheduleView.vue'), meta: { requiresAuth: true } },
    // 撕悬浮三件：壳层按 prefs.torn 拉起独立小窗指向这些路由（纸墨小卡，各自取数）
    { path: '/float/timer', name: 'float-timer', component: FloatView, props: { kind: 'timer' }, meta: { requiresAuth: true } },
    { path: '/float/today-todo', name: 'float-today-todo', component: FloatView, props: { kind: 'today-todo' }, meta: { requiresAuth: true } },
    { path: '/float/deadline', name: 'float-deadline', component: FloatView, props: { kind: 'deadline' }, meta: { requiresAuth: true } },
    // 工具箱（波2）：价目分享卡（F3）/ 小票打印机（F4）——shared 哑组件的桌面宿主壳，双模式均可用（纯离线工具）
    { path: '/tools/price-card', name: 'tool-price-card', component: () => import('../views/tools/PriceCardTool.vue'), meta: { requiresAuth: true } },
    { path: '/tools/receipt', name: 'tool-receipt', component: () => import('../views/tools/ReceiptTool.vue'), meta: { requiresAuth: true } },
    { path: '/tools/profile', name: 'tool-profile', component: () => import('../views/tools/ProfileTool.vue'), meta: { requiresAuth: true } },
    { path: '/tools/templates', name: 'tool-templates', component: () => import('../views/tools/TemplatesTool.vue'), meta: { requiresAuth: true } },
    { path: '/tools/export', name: 'tool-export', component: () => import('../views/tools/ExportTool.vue'), meta: { requiresAuth: true } },
    { path: '/tools/paint-time', name: 'tool-paint-time', component: () => import('../views/tools/PaintTimeTool.vue'), meta: { requiresAuth: true } },
    { path: '/tools/modules', name: 'tool-modules', component: () => import('../views/tools/ModulesTool.vue'), meta: { requiresAuth: true } },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

let restored = false
router.beforeEach(async (to) => {
  const auth = useAuthStore()
  const projection = floatingKind()
  if (projection) {
    const route = 'float-' + projection
    return to.name === route ? true : { name: route }
  }
  if (!restored) {
    restored = true
    await auth.restore()
    await serveFloatingCards({
      session: () => auth.token,
      todos: fetchTodos,
      deadlines: fetchDeadlineSoon
    }).catch(() => { /* 事件服务不可用时主窗仍可正常启动。 */ })
  }
  // 首次启动引导（波12）：未完成先进引导页（全可跳过，标记后不再拦）
  if (!isOnboarded() && to.name !== 'onboarding') return { name: 'onboarding' }
  // 双模式纪律：已登录（云端）或本地模式均可进首页与悬浮窗路由
  if (to.meta.requiresAuth && !auth.loggedIn && !auth.localMode) return { name: 'login' }
  if (to.name === 'login' && auth.loggedIn) return { name: 'home' }
  return true
})

export default router
