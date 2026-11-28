// 9/12 用户拍板（任务1·对外文书诚实度收尾）的防漂移断言 + 2026-11-29 合规整改（裁决书 T1–T19）锁句
// 覆盖：① 隐私政策与服务条款「最后更新」日期跟随正文实改（2026-11-29，与服务端 AGREEMENT_VERSION 一致）；
//       ② legal.* 15 个共享键中英成对非空（FE-flow 只读引用；地区/邮箱必须留插值，不得写死）；
//       ③ 裁决书 T1–T19 的结论句：第零条 / 订单含义 / 免责限缩 / 保存期限 / 删除的旧句不得回流；
//       ④ 两处通知开关文案不再承诺未接通的 QQ 通知能力，且与已提交的 common.notifyDevHint 同口径；
//       ⑤ 开箱向导「画师入驻方式」步词条（中英成对）。
import { describe, it, expect } from 'vitest'
import zhCN from '../zh-CN'
import en from '../en'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 拼接某份文书全部章节文本（title/paragraphs/items），用于整段锁句 */
function docText(locale: typeof zhCN | typeof en, doc: 'privacy' | 'terms'): string {
  const sections = locale.compliance[doc].sections as unknown as Array<{
    title: string
    paragraphs: string[]
    items?: string[]
  }>
  return sections.flatMap(sec => [sec.title, ...(sec.paragraphs || []), ...(sec.items || [])]).join('\n')
}

describe('2026-11-29 合规整改：更新日期与正文实改对齐', () => {
  it('zh-CN / en 的隐私政策与服务条款 updated 均为 2026-11-29 且格式合法', () => {
    for (const locale of [zhCN, en]) {
      expect(locale.compliance.privacy.updated).toBe('2026-11-29')
      expect(locale.compliance.terms.updated).toBe('2026-11-29')
      expect(locale.compliance.privacy.updated).toMatch(DATE_RE)
      expect(locale.compliance.terms.updated).toMatch(DATE_RE)
    }
  })

  it('两个日期一致，且不得只改日期不改正文（正文必须含本批新句）', () => {
    expect(Date.parse(zhCN.compliance.terms.updated)).toBe(Date.parse(zhCN.compliance.privacy.updated))
    expect(docText(zhCN, 'terms')).toContain('提交订单仅表示你向画师发出约稿请求')
    expect(docText(zhCN, 'privacy')).toContain('订单完成后 90 天内')
  })
})

describe('legal.* 共享键（FE-flow 只读引用）', () => {
  const keys = [
    'termsAdult', 'adultOnly',
    'crossBorder.checkbox', 'crossBorder.summary', 'crossBorder.expand', 'crossBorder.uploadLocked', 'crossBorder.regionUnknown',
    'inlineNotice', 'referenceHint', 'adultStatement', 'trackNotice',
    'stats.toggle', 'stats.body', 'stats.allow', 'stats.deny', 'stats.necessary'
  ] as const

  function at(obj: object, path: string): unknown {
    return path.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown>)?.[part], obj)
  }

  it('16 个键在 zh-CN 与 en 均已定义且非空', () => {
    for (const key of keys) {
      expect(at(zhCN.legal, key), `zh-CN legal.${key} 缺失`).toBeTruthy()
      expect(at(en.legal, key), `en legal.${key} 缺失`).toBeTruthy()
    }
  })

  it('地区/邮箱走插值：不得把「美国」或具体邮箱写死（站方信息由 /api/legal/info 注入）', () => {
    expect(zhCN.legal.crossBorder.checkbox).toContain('{region}')
    expect(zhCN.legal.crossBorder.summary).toContain('{region}')
    expect(zhCN.legal.crossBorder.expand).toContain('{email}')
    expect(zhCN.legal.trackNotice).toContain('{region}')
    expect(zhCN.legal.trackNotice).toContain('{email}')
    for (const text of [zhCN.legal.crossBorder.checkbox, zhCN.legal.crossBorder.summary, zhCN.legal.crossBorder.expand]) {
      expect(text).not.toContain('美国')
      expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/)
    }
    expect(en.legal.crossBorder.checkbox).toContain('{region}')
    expect(en.legal.crossBorder.expand).toContain('{email}')
  })
})

describe('裁决书 T1–T19：结论句锁死', () => {
  it('第零条：主要面向中国大陆 + 未在欧盟/英美设机构且未主动定向 + 当地强制法兜底 + 中文版为准', () => {
    const text = docText(zhCN, 'terms')
    expect(text).toContain('主要面向中国大陆用户')
    expect(text).toContain('未在欧盟、英国或美国设立机构')
    expect(text).toContain('未主动定向这些地区')
    expect(text).toContain('本条款与《隐私政策》以中文版为准')
    // 红队附录 B 第 3 条：不得写成可被英文界面/境外用户证伪的单句
    expect(text).not.toMatch(/本服务(仅|只)?面向中国大陆用户/)
    expect(text).not.toContain('内容一致')
    expect(text).not.toContain('无论你在哪里')
  })

  it('订单含义：提交仅表示约稿请求，成立/受理以画师确认为准', () => {
    const text = docText(zhCN, 'terms')
    expect(text).toContain('提交订单仅表示你向画师发出约稿请求')
    expect(text).toContain('以画师在平台内的确认为准')
    expect(text).not.toContain('提交订单表示画师受理')
  })

  it('免责：整段替换为「依法承担相应责任」+ 故意/重大过失/直接损失/可预见/法定例外；旧句不得回流', () => {
    const text = docText(zhCN, 'terms')
    expect(text).toContain('依法承担相应责任')
    expect(text).toContain('故意或重大过失')
    expect(text).toContain('直接损失')
    expect(text).toContain('合理可预见范围内')
    expect(text).toContain('法律强制性规定另有要求的')
    // 红队附录 B 第 2 条：「依法」之后不得再加限定词
    expect(text).not.toMatch(/依法(?:在)?(?:过错|直接损失|可预见)范围内承担/)
    expect(text).not.toContain('不对因交易产生的损失承担赔偿责任')
    expect(text).not.toContain('上一段不免除这一条')
    expect(text).not.toContain('以你向平台支付的费用为限')
  })

  it('保存期限：180 天 / 3 年 / 90 天 / 备份轮转覆盖，且不再写「账号存续期间」', () => {
    const text = docText(zhCN, 'privacy')
    expect(text).toContain('180 天')
    expect(text).toContain('3 年')
    expect(text).toContain('订单完成后 90 天内')
    expect(text).toContain('备份中的数据将在备份轮转周期内被覆盖')
    expect(text).not.toContain('账号存续期间')
  })

  it('运营者与联系方式、数据出境由接口注入：正文不得写死地区/邮箱，旧「已作知情声明」不得回流', () => {
    const text = docText(zhCN, 'privacy')
    expect(text).not.toContain('平台已作知情声明')
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/)
    expect(text).toContain('运营者与联系方式')
    expect(text).toContain('数据出境告知')
    expect(zhCN.compliance.siteInfo.operatorLine).toContain('{value}')
    expect(zhCN.compliance.crossBorder.paragraphs.join('\n')).toContain('{serverRegion}')
  })

  it('作品授权、退款边界、消费者权利、18+ 未成年人节齐备', () => {
    const text = docText(zhCN, 'terms')
    expect(text).toContain('作品著作权归画师所有')
    expect(text).toContain('非独占、免费')
    expect(text).toContain('平台不代收、不托管、不垫付')
    expect(text).toContain('法律强制赋予你的、不能被合同排除的权利')
    expect(text).toContain('本服务仅面向年满 18 周岁的成年人')
    expect(text).not.toContain('13 岁')
    expect(text).not.toContain('监护人同意')
  })

  it('删旧句：实名预留、匿名提交、标准版模板、仅协助核实身份、个人端关闭入口', () => {
    const all = docText(zhCN, 'privacy') + docText(zhCN, 'terms')
    expect(all).not.toContain('实名制')
    expect(all).not.toContain('标准版模板')
    expect(zhCN.compliance.report.hint).not.toContain('匿名')
    expect(zhCN.compliance.report.hint).toContain('180 天')
    expect(zhCN.disclaimer.text).not.toContain('核实')
    expect(zhCN.disclaimer.text).toContain('不保证')
    expect(zhCN.track.receiptSub).toBe('由画师登记，平台不经手款项')
  })

  it('埋点条目：默认关闭 + 页脚开关 + 数据范围 + 180 天，不再写「个人端暂不提供关闭入口」', () => {
    const items = (zhCN.compliance.privacy.sections as unknown as Array<{ items?: string[] }>)
      .flatMap(sec => sec.items || [])
    const item = items.find(line => line.startsWith('浏览行为'))
    expect(item).toBeTypeOf('string')
    expect(item).toContain('默认关闭')
    expect(item).toContain('页脚')
    expect(item).toContain('180 天')
    expect(item).toContain('不含')
    expect(item).not.toContain('个人端暂不提供关闭入口')
    expect(item).not.toContain('由平台管理员统一开关')
  })
})

describe('通知开关文案不再承诺未接通的能力（QQ 通道未接通）', () => {
  // 旧文案：「有新订单、留言或节点推进时提醒你。」/「允许客户接收排队/完成通知」
  it('preferences.notifyDesc：写明本开关实际控制什么，并点出通道开发中', () => {
    expect(zhCN.preferences.notifyDesc).not.toMatch(/提醒你|通知你|即时推送/)
    expect(zhCN.preferences.notifyDesc).toContain('开发中')
    expect(zhCN.preferences.notifyDesc).toMatch(/不会真的|还用不了/)
    expect(en.preferences.notifyDesc).not.toMatch(/alerts you|notifies you/i)
    expect(en.preferences.notifyDesc).toMatch(/in development/i)
    expect(en.preferences.notifyDesc).toMatch(/sends no|will not send/i)
  })

  it('settings.notify* 三键已作为死键退役（全仓零渲染，无渲染器不得加回）', () => {
    // 2026-09-12：画师侧通知开关实为 preferences.notifyLabel/notifyDesc，客户页为 orderForm.notifyLabel；
    // settings 段那三个键从来没有组件引用，曾误导台账对账把死键当活文案派工，故删并锁住。
    // 用 `in` 而非属性访问：断言的就是「键不存在」，属性访问在类型上会直接编译错。
    for (const settings of [zhCN.settings, en.settings]) {
      expect('notifyText' in settings).toBe(false)
      expect('notifyPanelTitle' in settings).toBe(false)
      expect('notifyLabel' in settings).toBe(false)
    }
    // 而真正在渲染的两处必须还活着（防止反向误删）
    expect(zhCN.preferences.notifyLabel).toBeTruthy()
    expect(zhCN.orderForm.notifyLabel).toBeTruthy()
  })

  it('活文案与 common.notifyDevHint 同口径：同一事实、各自精简，不复读整段也不互相矛盾', () => {
    for (const text of [zhCN.common.notifyDevHint, zhCN.preferences.notifyDesc]) {
      expect(text).toContain('开发中')
    }
    for (const text of [en.common.notifyDevHint, en.preferences.notifyDesc]) {
      expect(text).toMatch(/in development/i)
    }
    // notifyDevHint 描述的是「灰着、默认不勾」的客户侧勾选项；画师侧开关并未灰置，
    // 因此不得复读该描述，否则构成新的不实陈述（这里锁住这条边界）
    expect(zhCN.preferences.notifyDesc).not.toContain('先灰着')
    expect(en.preferences.notifyDesc).not.toMatch(/greyed out|grayed out/i)
  })
})

describe('开箱向导「画师入驻方式」步词条（中英成对）', () => {
  const keys = [
    'stepModeTitle', 'stepModeDesc', 'stepModeInviteLabel', 'stepModeInviteDesc',
    'stepModeManualLabel', 'stepModeManualDesc', 'stepModeNote', 'stepModeSubmit', 'stepModeFailed'
  ] as const

  it('9 个新键在 zh-CN 与 en 均已定义且非空', () => {
    for (const key of keys) {
      expect(zhCN.setup[key], `zh-CN setup.${key} 缺失`).toBeTruthy()
      expect(en.setup[key], `en setup.${key} 缺失`).toBeTruthy()
    }
  })

  it('两个选项的差别说人话：invite 提到邀请码，manual 提到登录页不显示入驻入口', () => {
    expect(zhCN.setup.stepModeInviteDesc).toContain('邀请码')
    expect(zhCN.setup.stepModeManualDesc).toContain('登录页')
    expect(en.setup.stepModeInviteDesc).toMatch(/invite code/i)
    expect(en.setup.stepModeManualDesc).toMatch(/login page/i)
  })

  it('插入新步后，创建管理员步的验证器预告不再把扫码说成紧邻的下一步', () => {
    expect(zhCN.setup.step2Prep).not.toContain('下一步要扫二维码')
    expect(en.setup.step2Prep).not.toMatch(/the next step binds/i)
  })
})
