// /for-artists 实验室/桌面预览 #145-29：交互提示只存 i18n key，切语言后必须跟着变。
// 回归口径：把 t() 结果存进 state 的旧写法在 locale 切换后仍显示中文（三条用例都会转红）。
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import zhCN from '../../../../locales/zh-CN'
import en from '../../../../locales/en'
import ForArtistsHeroDesk from '../ForArtistsHeroDesk.vue'
import ForArtistsToolbox from '../ForArtistsToolbox.vue'
import LabSyncPanel from '../LabSyncPanel.vue'

function makeI18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}

async function toEnglish(i18n: ReturnType<typeof makeI18n>) {
  i18n.global.locale.value = 'en'
  await nextTick()
}

describe('ForArtistsHeroDesk 提示行随语言切换（#145-29）', () => {
  it('点排期条后的摘要：中文 → 英文（不再是旧语言的快照）', async () => {
    const i18n = makeI18n()
    const w = mount(ForArtistsHeroDesk, { global: { plugins: [i18n] } })
    await w.get('.scroll-bar-btn').trigger('click')

    const tip = () => w.get('.desk-sync-tip').text()
    expect(tip()).toContain(zhCN.forArtists.desk.order1)
    expect(tip()).toContain(zhCN.forArtists.desk.stepPolish)

    await toEnglish(i18n)
    expect(tip()).toContain(en.forArtists.desk.order1)
    expect(tip()).toContain(en.forArtists.desk.stepPolish)
    expect(tip()).not.toContain(zhCN.forArtists.desk.order1)
  })
})

describe('ForArtistsToolbox 彩蛋结果随语言切换（#145-29）', () => {
  it('抽一次「今天吃什么」：中文 → 英文', async () => {
    const i18n = makeI18n()
    const w = mount(ForArtistsToolbox, { global: { plugins: [i18n] } })
    await w.findAll('.tb-tag--play')[1].trigger('click')

    const easter = () => w.get('.tb-easter').text()
    expect(easter()).toContain(zhCN.forArtists.toolbox.food1)

    await toEnglish(i18n)
    expect(easter()).toContain(en.forArtists.toolbox.food1)
    expect(easter()).not.toContain(zhCN.forArtists.toolbox.food1)
  })
})

describe('LabSyncPanel 取消提示随语言切换（#145-29）', () => {
  it('滑块确认后提示：中文 → 英文', async () => {
    const i18n = makeI18n()
    const w = mount(LabSyncPanel, { global: { plugins: [i18n] } })
    await w.get('.od-btn--danger').trigger('click')
    await w.get('.slide-kb-btn').trigger('click')

    const notice = () => w.get('.sync-notice').text()
    expect(notice()).toBe(zhCN.forArtists.lab.slideConfirmed)

    await toEnglish(i18n)
    expect(notice()).toBe(en.forArtists.lab.slideConfirmed)
  })
})
