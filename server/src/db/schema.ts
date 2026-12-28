// ============================================
// 数据库初始化 - 创建所有表 + 版本化迁移
// ============================================

export const schema = `
-- 画师表（含所有迁移后的完整结构）
CREATE TABLE IF NOT EXISTS artists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  qq_number TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  subdomain TEXT UNIQUE NOT NULL,
  artist_code TEXT UNIQUE,
  avatar TEXT,
  bio TEXT,
  status TEXT DEFAULT 'open' CHECK(status IN ('open', 'full', 'break', 'hidden')),
  contact_qq TEXT,
  token_version INTEGER DEFAULT 1,
  totp_secret TEXT,
  totp_verified INTEGER NOT NULL DEFAULT 0,
  totp_failed_attempts INTEGER NOT NULL DEFAULT 0,
  totp_locked_until INTEGER,
  -- REQ-042（v59）: 封禁独立态——1=封禁（主页下架+登录拒绝），不动 status 三态
  is_banned INTEGER NOT NULL DEFAULT 0,
  deleted_at DATETIME,
  weibo_url TEXT,
  bilibili_url TEXT,
  notify_enabled INTEGER DEFAULT 1,
  -- 820-L（v68）: 留言功能画师手动开关——1=开启（默认）0=关闭（客户主页隐藏留言板块+暂停接收）
  guestbook_enabled INTEGER NOT NULL DEFAULT 1,
  quick_actions TEXT DEFAULT NULL,
  template_id TEXT DEFAULT 'default',
  palette_id TEXT DEFAULT 'paper',
  custom_page_path TEXT,
  dashboard_default_panel TEXT,
  revision_note TEXT,
  custom_links TEXT,
  accent_color TEXT DEFAULT NULL,
  platform_urls TEXT DEFAULT NULL,
  inspiration_tags TEXT DEFAULT NULL,
  order_template_id TEXT DEFAULT 'default',
  batch_limit INTEGER DEFAULT NULL,
  buffer_limit INTEGER DEFAULT 0,
  auto_promote INTEGER DEFAULT 0,
  hide_queue_position INTEGER DEFAULT 0,
  hide_promote_notify INTEGER DEFAULT 0,
  buffer_short_form INTEGER DEFAULT 0,
  announcement TEXT DEFAULT NULL,
  announcement_expires_at DATETIME DEFAULT NULL,
  monthly_quota INTEGER DEFAULT NULL,
  discount_enabled INTEGER DEFAULT 0,
  multi_style_enabled INTEGER DEFAULT 0,
  -- REQ-043（v60）: 开张任务卡后端标记——自然达成/画师主动「不再提示」都写这里，前端不靠 localStorage
  onboarded_at TEXT NULL,
  onboarding_dismissed_at TEXT NULL,
  -- 视觉批备料（v61）: 登录时间/问候展示时间/仪表盘模块显隐（NULL=全部模块显示）
  last_login_at TEXT,
  -- 登录留痕批（v72）: 上次登录来源 IP（仅管理后台可见，DTO 默认剔除）
  last_login_ip TEXT,
  last_greeting_shown_at TEXT,
  dashboard_modules TEXT DEFAULT NULL,
  -- 自定义首页批一（v70）: 仪表盘布局偏好 JSON（schema v1；NULL=默认布局；吞并 dashboard_modules）
  dashboard_prefs TEXT DEFAULT NULL,
  -- oimimo 吸纳批一（v69）: 日历订阅（ICS）开关与私密令牌——令牌即凭证，可旋转
  calendar_feed_enabled INTEGER NOT NULL DEFAULT 0,
  calendar_feed_token TEXT DEFAULT NULL,
  -- 内容级下架（v76）：平台独占写入的主页下架态（REQ-042 §三 B 阶梯中间格）；
  -- 不复用 status='hidden'（画师自助态、可一键解除），不碰 token_version（不踢登录，画师要能进来整改）
  home_takedown_at TEXT,
  home_takedown_reason TEXT,
  -- 合规整改（v85）: 邀请入驻的同意记录——版本号 / 服务端同意时刻 /
  -- 信息出境单独同意时刻 / 展示语种（zh-CN|en）。四列全可空：管理员建号、开箱首装、
  -- 存量画师均不写 = 「未记录」，不伪造同意（迁移 v85 用 PRAGMA 守卫幂等补齐老库）。
  -- 注意：orders 的同名四列**故意不在本文件声明**，理由见 v85 迁移头注释（v50 重建雷）。
  agreement_version TEXT NULL,
  agreed_at TEXT NULL,
  cross_border_agreed_at TEXT NULL,
  consent_locale TEXT NULL,
  -- B7 画师「悄悄话」（v89）: 今天那句悄悄话是否已说过。
  -- 只存日期（'YYYY-MM-DD'，固定 Asia/Shanghai 自然日），不存说过什么——文案按当天数据现算。
  -- NULL = 从没说过（首次露出时走「你的主页已经出现在展示位里了」那一句）。
  quiet_note_day TEXT NULL,
  -- REQ-045 Wave 5（v91）: 画师门面草稿 / 已发布双态隔离 JSON
  showcase_published TEXT DEFAULT NULL,
  showcase_draft TEXT DEFAULT NULL,
  -- REQ-045 Wave 6（v92）: 画师门面发布历史快照 JSON（上限 10 条，用于恢复为新草稿）
  showcase_history TEXT DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- TOTP 已用动态码表（v48：重放防护，同一码只准成功一次）
CREATE TABLE IF NOT EXISTS totp_used_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  used_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (artist_id, code_hash)
);

-- 桌面端设备账本表（v73，REQ-014 安全口径一 方案 A 记账式会话）
-- 一张账本记全部：登录=记账 / 踢人=撕账 / 顺延=改账 / 设备清单=同账。
-- expires_at 为过期权威（90 天，活跃自动顺延）；桌面 token 自身不做 t 基 TTL
CREATE TABLE IF NOT EXISTS desktop_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  device_uuid TEXT NOT NULL,
  device_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_ip TEXT,
  UNIQUE(artist_id, device_uuid)
);

-- 价格档位表
-- 档位表（历史遗留：迁移 v1-v37 依赖此表存在；v50（SPEC-PRICE-2 价格模型统一）DROP 移除，
-- 此处保留仅维持迁移链完整——新库建了也会被 v50 删掉）
CREATE TABLE IF NOT EXISTS price_tiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  price REAL NOT NULL,
  description TEXT,
  example_image TEXT,
  work_days INTEGER,
  sort_order INTEGER DEFAULT 0,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 作品表
CREATE TABLE IF NOT EXISTS artworks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  image_path TEXT NOT NULL,
  title TEXT,
  sort_order INTEGER DEFAULT 0,
  like_count INTEGER DEFAULT 0,
  is_cover INTEGER DEFAULT 0,
  cover_order INTEGER DEFAULT 0,
  description TEXT DEFAULT NULL,
  width INTEGER DEFAULT NULL,
  height INTEGER DEFAULT NULL,
  -- 内容级下架（v76）：非空 = 被平台下架（行保留、可恢复）；
  -- 此前「下架」走物理 DELETE，标题/描述/点赞数/档位标注永久丢失，与下架语义不符
  takedown_at TEXT,
  takedown_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 约稿须知表
CREATE TABLE IF NOT EXISTS commission_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER UNIQUE NOT NULL,
  content TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 订单表（v50 重建前基线 + 迁移补充列：tier_id 仅维持迁移链完整，v50 按此触发重建清退；
-- 旧倍率列 usage/rush_multiplier_id 由 v9 补齐、v50 重建移除；version 由 v53 补充——
-- 最终结构与迁移链一致，见 F-6（P3-19）一致性测试）
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT UNIQUE NOT NULL,
  artist_id INTEGER NOT NULL,
  tier_id INTEGER,
  style_size_id INTEGER,
  client_qq TEXT NOT NULL,
  client_name TEXT,
  description TEXT,
  priority TEXT DEFAULT 'medium' CHECK(priority IN ('high', 'medium', 'low')),
  status TEXT DEFAULT 'pending' CHECK(status IN (
    'pending', 'confirmed', 'wip', 'revision', 'done', 'delivered', 'cancelled'
  )),
  source TEXT DEFAULT 'self' CHECK(source IN ('self', 'manual')),
  client_notify INTEGER DEFAULT 0,
  queue_position INTEGER,
  completed_at DATETIME,
  price_snapshot REAL,
  total_price_cents INTEGER,
  quote_snapshot TEXT,
  final_price_cents INTEGER,
  focus_image_path TEXT,
  focus_image_mode TEXT DEFAULT 'off',
  current_stage_id INTEGER,
  deadline DATETIME,
  start_date TEXT DEFAULT NULL,
  queue_zone TEXT DEFAULT 'formal',
  paid_total_cents INTEGER DEFAULT 0,
  discount_code_id INTEGER DEFAULT NULL,
  discount_amount_cents INTEGER DEFAULT 0,
  -- v81 的两列（preview_visible_to_client / free_revision_limit）故意不在此声明：
  -- v50 的 orders 重建按「当前列清单」抄进固定列定义的 orders_new，本表提前带新列会
  -- 在 v50 处报「orders_new has no column named ...」。与 download_fail_total 同轨——
  -- 新装库同样由 v81 迁移补齐（PRAGMA 守卫幂等），两路径结构仍一致。
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE,
  FOREIGN KEY (style_size_id) REFERENCES style_sizes(id) ON DELETE SET NULL
);

-- D-2（R-9）: 下单/收款幂等键表——scope+key 复合主键兜业务重复
-- （UNIQUE order_no 只兜单号不兜业务重复；错误响应不落缓存，允许重试）
CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  -- v78（审计 #21 条目 3, PR #27 重编号）: 请求载荷指纹；NULL = 写入时未提供载荷（存量行/无载荷调用），读侧按旧语义重放
  request_hash TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (scope, key)
);

-- 参考图归属登记表（v55，审计批 F-10/P2-13 后端侧）
-- 客户上传参考图时按匿名凭证登记 (anon_id, file_path)；下单校验归属后绑定 order_id，
-- 绑定后不可再被他人使用；画师可复用本画师订单已经授权的参考图
-- v77（GHSA-6pf3-g4xq-854w Wave1·磁盘耗尽）：补 ip + file_size 两列，承载「未绑定参考图的
-- 累计字节配额」——原表只有路径没有尺寸，配额只能靠逐行 stat 磁盘文件核算，等于把文件系统
-- 扫描成本挂在公开无鉴权接口上；ip 取 request.ip（口径同 v75 取证 IP，真实 IP 由反代换算）。
-- 两列均可空：v77 之前的存量行无从追溯，配额按单文件上限保守计入（见 upload.routes）。
-- 未绑定行的 TTL 在 app.ts gcDatabaseTtl（默认 3 天），删行后文件才会被孤儿 GC 回收。
CREATE TABLE IF NOT EXISTS reference_uploads (
  id INTEGER PRIMARY KEY,
  anon_id INTEGER NOT NULL,
  file_path TEXT NOT NULL UNIQUE,
  order_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ip TEXT,
  file_size INTEGER
);

-- 订单参考图表
CREATE TABLE IF NOT EXISTS order_references (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  original_name TEXT,
  file_size INTEGER,
  mime_type TEXT,
  source TEXT DEFAULT 'client',
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 订单备注表
CREATE TABLE IF NOT EXISTS order_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_by TEXT DEFAULT 'artist',
  image_path TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 交付文件表（一次性下载账本列由 v66 无守卫迁移在链上补齐，此处不重复声明——
-- 与 price_tiers/login_codes 同轨；download_nonce 为 260830 审计 H-4（v74）新增，
-- v74 迁移自带 PRAGMA 守卫，新库重复执行自动跳过，两处事实源收敛）
CREATE TABLE IF NOT EXISTS deliverables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  original_name TEXT,
  file_size INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  -- 260830 审计 H-4（v74）: 一次性下载签名 nonce——每次 download-start 签发换新、
  -- 画师再许可时清空；/uploads 钩子凭签名载荷与本列对账，令旧链接彻底失效
  download_nonce TEXT,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 订单过程稿表（v81）：画师边画边放的图，订单级开关（orders.preview_visible_to_client）
-- + 单图开关（visible）双层决定客户看不看得见；删单级联删行，磁盘文件由 GC 黑名单扫描回收
CREATE TABLE IF NOT EXISTS order_previews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  caption TEXT DEFAULT NULL,
  visible INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 过程稿上传台账（v82）：未挂单的过程稿在 order_previews 里没有行，配额与 TTL 此前无从算。
-- 本表按画师记落盘真实字节（10MB/张口径，非客户端声明）；绑定关系不在此复写——
-- 「已挂单」以 order_previews.file_path 的 EXISTS 为唯一事实源（删过程稿行即重新计入配额）。
-- 未绑定行由 app.ts gcDatabaseTtl 清理（默认 3 天）；删行后文件才失去 DB 引用、进入孤儿回收。
CREATE TABLE IF NOT EXISTS preview_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  file_path TEXT NOT NULL UNIQUE,
  file_size INTEGER NOT NULL,
  ip TEXT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 订单附加工作项表（SPEC-003）
CREATE TABLE IF NOT EXISTS order_extra_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  price_cents INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 画师工作流节点表（v5 + v20 speech_template）
CREATE TABLE IF NOT EXISTS artist_workflow_stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  takes_payment INTEGER NOT NULL DEFAULT 0,
  basis_points INTEGER,
  speech_template TEXT DEFAULT '{客户名}，你的订单已{节点名}。',
  random_template INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 默认工作流模板表（v5）
CREATE TABLE IF NOT EXISTS default_workflow_template (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  takes_payment INTEGER NOT NULL DEFAULT 0,
  basis_points INTEGER
);

-- 订单付款分期表（v5；v40 加锁价列；v52 退役 paid_cents/status/paid_at/requested_at
-- 用户拍板（批4B）：老数据库允许丢弃，不留僵尸列；节点已收一律由 orders.paid_total_cents 顺序推导）
CREATE TABLE IF NOT EXISTS order_payment_installments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  basis_points INTEGER NOT NULL,
  amount_cents INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  locked_reason TEXT CHECK(locked_reason IS NULL OR locked_reason IN ('completed','paidOff','prev')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 收款流水表（v24 额度池）
CREATE TABLE IF NOT EXISTS order_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  -- 0dd34d96 / SRV-02：v52 退役节点实收列后，本列已不参与节点已收/待收推导（额度池 R7）。
  -- 保留列定义仅为存量库/历史流水兼容（不新增迁移、不改额度池设计）；API 与前端的
  -- 「指定节点收款」误导入口已移除，新流水该列恒 NULL。
  installment_id INTEGER DEFAULT NULL,
  amount_cents INTEGER NOT NULL,
  note TEXT DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  created_by TEXT DEFAULT 'artist',
  -- v79（审计 #21 条目 4）: 负数撤销流水指向被撤的那笔正数收款 id（可空，不加 DEFAULT NULL
  -- 以便与 ALTER TABLE ADD COLUMN 的存量库形态完全一致）；
  -- NULL = 未关联（历史退款/手工负数），不计入某笔收款的已撤额度
  revoke_of_payment_id INTEGER,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 问候特别日表（v64；date_key 形如 'MM-DD' 年重复，artist_id NULL=全平台）
CREATE TABLE IF NOT EXISTS greeting_special_days (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  -- F0107: GLOB 只管形态会放行 '19-39' 等非法月日；补月份 1-12 / 日 1-31 的语义范围（服务层 isValidDateKey 负责真实历法）
  date_key   TEXT NOT NULL CHECK(date_key GLOB '[0-1][0-9]-[0-3][0-9]' AND CAST(substr(date_key,1,2) AS INTEGER) BETWEEN 1 AND 12 AND CAST(substr(date_key,4,2) AS INTEGER) BETWEEN 1 AND 31),
  artist_id  INTEGER,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 问候语模板表（v6；v67 重建后基线：7 档时段 CHECK（early/morning/noon/afternoon/evening/midnight/any）+ special_day_id 列与外键）
CREATE TABLE IF NOT EXISTS greeting_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER,
  text TEXT NOT NULL,
  time_slot TEXT NOT NULL DEFAULT 'any'
             CHECK(time_slot IN ('early','morning','noon','afternoon','evening','midnight','any')),
  is_enabled INTEGER NOT NULL DEFAULT 1,
  special_day_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE,
  FOREIGN KEY (special_day_id) REFERENCES greeting_special_days(id) ON DELETE CASCADE
);

-- 价格倍率表（历史遗留：迁移 v9-v49 依赖此表存在；v50（SPEC-PRICE-2）DROP 移除，
-- 用途/加急统一为 addon_templates category=usage/rush 增项；此处保留仅维持迁移链完整）
CREATE TABLE IF NOT EXISTS price_multipliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('usage','rush')),
  name TEXT NOT NULL,
  multiplier REAL NOT NULL DEFAULT 1.0,
  description TEXT,
  sort_order INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 订单价格明细快照表（v9；v50 SPEC-PRICE-2 新 item_type 口径）
CREATE TABLE IF NOT EXISTS order_price_breakdown (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  item_type TEXT NOT NULL CHECK(item_type IN ('base','addon_fixed','addon_percent','usage','rush','discount')),
  item_name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  multiplier REAL DEFAULT 1.0,
  quantity INTEGER DEFAULT 1,
  sort_order INTEGER DEFAULT 0,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 登录码表（历史遗留：迁移 v13 依赖此表存在；v41（REQ-027 R7）DROP 移除，此处保留仅维持迁移链完整）
CREATE TABLE IF NOT EXISTS login_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 平台配置表
CREATE TABLE IF NOT EXISTS platform_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 版本化迁移跟踪表
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 留言板表（v22）
CREATE TABLE IF NOT EXISTS guestbook_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  nickname TEXT NOT NULL,
  content TEXT NOT NULL,
  language TEXT DEFAULT 'zh-CN',
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
  artist_reply TEXT DEFAULT NULL,
  replied_at DATETIME DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  deleted_by_admin INTEGER DEFAULT 0,
  -- 留言来源 IP（v75）：公开发言的纠纷取证；仅管理端可读——
  -- 画师端/公开端 SQL 按构造不选本列（见 guestbook.service.ts SAFE_MESSAGE_COLS），画师不是执法者
  ip TEXT,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 举报表（REQ-042 v59：先发后审——匿名可提交，管理员处理）
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK(target_type IN ('artist_home', 'artwork', 'message', 'other')),
  target_id INTEGER NULL,
  description TEXT NOT NULL,
  contact TEXT NULL,
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'resolved')),
  resolved_by INTEGER NULL,
  resolved_at TEXT NULL,
  -- 举报来源 IP（v75）：纠纷取证与防恶意举报；实测本表只有 /api/admin/reports* 读取路径，天然不外泄
  report_ip TEXT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- 管理动作留痕表（REQ-042 v59：下架/封禁/举报处理全部登记）
CREATE TABLE IF NOT EXISTS admin_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id INTEGER NULL,
  reason TEXT NULL,
  -- 管理动作留痕补 IP（v75）：操作来源 IP，仅管理端可读（REQ-042 §七 验收 4 的欠账）
  admin_ip TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- 折扣码表（v32）
CREATE TABLE IF NOT EXISTS discount_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'percent' CHECK(discount_type IN ('percent', 'fixed')),
  -- B3-F0079（队长裁定）：保留 REAL 双语义（percent 1-100 / fixed 元），只补 CHECK 拦非法值；
  -- 与 v32-discount-codes.ts 双事实源同步。禁止转 cents（会破坏 discount.service.ts 双语义计价）。
  -- R3-① 收敛裁定（2026-11-24，见 docs/comms/STATUS.md「已拍板规则」）：这三条 CHECK 属本轮新增
  -- DDL 防御约束，仅新装库（本 schema）与 v32 首次建表的升级库具备；存量库已有 version=32 被
  -- migrate.ts 跳过、CREATE TABLE IF NOT EXISTS 不重建，故保持无 CHECK——不新增迁移号、不重建存量表。
  -- 服务层 discount.service.ts 已校验兜底，重建表（关 FK + 12 步搬运）风险高于收益。
  discount_value REAL NOT NULL CHECK(discount_value > 0),
  -- B3-F0080：与 v32 同步补 max_uses/used_count 的 CHECK 约束（存量口径见上 R3-① 裁定）。
  max_uses INTEGER DEFAULT NULL CHECK(max_uses IS NULL OR max_uses >= 0),
  used_count INTEGER DEFAULT 0 CHECK(used_count >= 0),
  expires_at DATETIME DEFAULT NULL,
  enabled INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE,
  UNIQUE(artist_id, code)
);

-- 操作日志表（v35，永久保留）
CREATE TABLE IF NOT EXISTS order_activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  action_type TEXT NOT NULL CHECK(action_type IN (
    'status_change', 'price_change', 'extra_item', 'payment', 'stage_advance', 'note_update'
  )),
  actor TEXT NOT NULL DEFAULT 'artist',
  detail_json TEXT DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 增项库表（v36 画师级；v50 SPEC-PRICE-2 统一价格模型：
--   control_type 仅 switch/quantity；price_mode fixed(¥)/percent(%)；category add/usage/rush）
CREATE TABLE IF NOT EXISTS addon_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- v49 (REQ-036): artist_id 可空——NULL = 系统预置模板（全画师共用，管理员可维护）
  artist_id INTEGER,
  name TEXT NOT NULL,
  control_type TEXT NOT NULL DEFAULT 'switch' CHECK(control_type IN ('switch','quantity')),
  price_mode TEXT NOT NULL DEFAULT 'fixed' CHECK(price_mode IN ('fixed','percent')),
  -- fixed: 元；percent: 整数百分比（50 = +50%）
  default_price REAL NOT NULL DEFAULT 0,
  unit_label TEXT,
  sort_order INTEGER DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'add' CHECK(category IN ('add','usage','rush')),
  max_quantity INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 画风表（v36）
CREATE TABLE IF NOT EXISTS art_styles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  cover_image TEXT,
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 尺寸表（v36，挂在画风下；v37 加图/描述/天数字段）
CREATE TABLE IF NOT EXISTS style_sizes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  art_style_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  base_price REAL NOT NULL,
  sort_order INTEGER DEFAULT 0,
  image TEXT DEFAULT NULL,
  image_artwork_id INTEGER DEFAULT NULL,
  description TEXT DEFAULT NULL,
  work_days INTEGER DEFAULT NULL,
  display_status TEXT NOT NULL DEFAULT 'available' CHECK(display_status IN ('available','showcase','closed')),
  -- v81: 该档位含 N 次免费修改（0=不限），下单时快照进 orders.free_revision_limit
  free_revisions INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (art_style_id) REFERENCES art_styles(id) ON DELETE CASCADE,
  FOREIGN KEY (image_artwork_id) REFERENCES artworks(id) ON DELETE SET NULL
);

-- 作品档位标注表（v37，F6：作品 ↔ 尺寸多对多，双向 CASCADE）
CREATE TABLE IF NOT EXISTS artwork_size_tags (
  artwork_id INTEGER NOT NULL,
  style_size_id INTEGER NOT NULL,
  PRIMARY KEY (artwork_id, style_size_id),
  FOREIGN KEY (artwork_id) REFERENCES artworks(id) ON DELETE CASCADE,
  FOREIGN KEY (style_size_id) REFERENCES style_sizes(id) ON DELETE CASCADE
);

-- 画风增项表（v36，从增项库导入，可改价/禁用；v50 SPEC-PRICE-2 快照列对齐新维度）
CREATE TABLE IF NOT EXISTS style_addons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  art_style_id INTEGER NOT NULL,
  -- v49 (REQ-036 C'): 可空 + ON DELETE SET NULL——删模板时解除引用、保留独立增项
  addon_template_id INTEGER,
  is_enabled INTEGER DEFAULT 1,
  price_override REAL,
  -- v49 (REQ-036 C') / v50: 模板快照列——解绑后独立增项的展示/计价数据（删除模板时从 addon_templates 拷入）
  tpl_name TEXT,
  tpl_control_type TEXT,
  tpl_price_mode TEXT,
  tpl_default_price REAL,
  tpl_unit_label TEXT,
  tpl_category TEXT,
  tpl_max_quantity INTEGER,
  FOREIGN KEY (art_style_id) REFERENCES art_styles(id) ON DELETE CASCADE,
  FOREIGN KEY (addon_template_id) REFERENCES addon_templates(id) ON DELETE SET NULL,
  UNIQUE(art_style_id, addon_template_id)
);

-- 尺寸覆盖表（v36，可选，不填沿用画风默认）
CREATE TABLE IF NOT EXISTS size_addon_overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  style_size_id INTEGER NOT NULL,
  style_addon_id INTEGER NOT NULL,
  price_override REAL,
  is_hidden INTEGER DEFAULT 0,
  FOREIGN KEY (style_size_id) REFERENCES style_sizes(id) ON DELETE CASCADE,
  FOREIGN KEY (style_addon_id) REFERENCES style_addons(id) ON DELETE CASCADE,
  UNIQUE(style_size_id, style_addon_id)
);

-- 订单价格条目账本表（v39，REQ-025 动态节点计价：总价 = Σ 条目 delta，只追加不删不改）
CREATE TABLE IF NOT EXISTS order_price_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK(type IN (
    'base', 'manual_adjust', 'extra_item', 'discount_item',
    'refund_item', 'extra_charge_after_close', 'extra_refund_after_close'
  )),
  delta_cents INTEGER NOT NULL,
  name TEXT,
  note TEXT,
  created_by TEXT NOT NULL DEFAULT 'artist',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- 管理员事件流水表（v86，「事件流水幕布」步 1 事实源）
-- 定位：**展示用流水**，不是处置事实源——管理动作的法定账本仍是 admin_actions（REQ-042 §七 验收 4），
-- 同一笔管理动作由写入侧同事务双写两表：admin_actions 保永久，本表按分级 TTL 滚动。
-- 隐私口径（2026-11-28 拍板）：D1=B 只收有后果的动作（不采集访客浏览）/ D2=A 管理员与认证事件记 IP
-- 原值（45 字符上限，与 admin_actions.admin_ip 同口径）/ D3=B 不记录未登录访客浏览。
-- 无外键：审计流水必须比被审计对象活得久（admin_actions 同样无 FK）。
-- at 为服务端写入的毫秒时间戳；meta_json ≤2KB（沿 tracking.service MAX_EVENT_PAYLOAD_BYTES）。
CREATE TABLE IF NOT EXISTS activity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor_kind TEXT NOT NULL CHECK(actor_kind IN ('admin', 'artist', 'client', 'anon')),
  actor_id INTEGER,
  ip TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id INTEGER,
  meta_json TEXT NOT NULL DEFAULT '{}',
  outcome TEXT NOT NULL DEFAULT 'ok' CHECK(outcome IN ('ok', 'fail'))
);

-- 门户展示位表（v88，编辑精选 + 管理员手工排序；2026-11-28 制作人拍板）
-- 定位：artists.status 是画师自述态（open/full/break/hidden），**不是运营展示位**，不复用；
--   顺序由管理员手工拖决定，故必须有独立 sort_order 列而非 artists 上的布尔位。
-- 边界：编辑精选、**不做付费**——无钱包/账单/到期列（不建 expires_at / paid_*）。
--   本表只是「愿意展示」的候选；真正能否出现在首页由读路径的三重过滤决定
--   （readyIds ∪ !is_banned ∪ !isArtistHomeHidden，与 GET /api/artists 同口径）。
-- 行数上限 12 由写路径强制（运营口径，版面桌面 3 列 / 手机 2 列），不写成 CHECK。
-- FK ON DELETE CASCADE：画师物理删时展示位一并消失（软删不触发，靠读路径过滤）。
-- 注：schema 是模板字符串，注释内一律不用反引号（会截断模板）。
CREATE TABLE IF NOT EXISTS artist_showcase (
  artist_id INTEGER PRIMARY KEY REFERENCES artists(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 展示位曝光按天聚合表（v89，B7「画师悄悄话」）
-- 只有五列：(画师, 日, 类型, 位置, 计数)——**没有 IP/UA/cookie/指纹/会话 id**，
-- 计数按天累加，无法回溯到任何访客（用户拍板「埋点无感」的落地形态）。
-- day 为 'YYYY-MM-DD' 文本，固定 Asia/Shanghai 自然日（服务端算好再写，不用 SQLite localtime）。
-- 带 ON DELETE CASCADE：本表是纯计数缓存，画师物理删除后计数无保留价值（对比 activity_events 审计语义相反）。
-- 保留期 90 天，接 db/gc-database-ttl.ts 统一 TTL。
CREATE TABLE IF NOT EXISTS artist_exposure_daily (
  artist_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('impression', 'peek', 'visit')),
  surface TEXT NOT NULL CHECK(surface IN ('hub', 'list', 'peek')),
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (artist_id, day, kind, surface),
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
);

-- 业务埋点表 + 匿名凭证表（v44；补齐进完整 schema 以便 schemaIndexes 归口建 created_at 索引且保持双事实源一致）
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ts INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  artist_id INTEGER,
  anon_id INTEGER,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS anon_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- v90（REQ-045）：订单日期变更留痕（与 v90 迁移同构，补齐外键级联与索引归口）
CREATE TABLE IF NOT EXISTS order_date_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  field TEXT NOT NULL CHECK(field IN ('start_date', 'deadline', 'buyer_expected_date', 'confirmed_delivery_date', 'order_timezone')),
  actor_role TEXT NOT NULL CHECK(actor_role IN ('artist', 'buyer', 'system')),
  old_value TEXT,
  new_value TEXT,
  note TEXT,
  order_timezone TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

-- v93（REQ-045 T16）：多管理员角色与三条独立隐私边界（owner 仍由 platform_config.admin_qq 唯一隐式决定）
CREATE TABLE IF NOT EXISTS admin_roles (
  artist_id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('sysadmin', 'operator', 'user_manager', 'support', 'observer')),
  can_view_private_orders INTEGER NOT NULL DEFAULT 0 CHECK(can_view_private_orders IN (0, 1)),
  can_view_contacts INTEGER NOT NULL DEFAULT 0 CHECK(can_view_contacts IN (0, 1)),
  can_access_files INTEGER NOT NULL DEFAULT 0 CHECK(can_access_files IN (0, 1)),
  note TEXT,
  granted_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE,
  FOREIGN KEY (granted_by) REFERENCES artists(id) ON DELETE SET NULL
);
`

/**
 * 索引单独存放 — 在迁移之后执行，避免老库升级时因列不存在而崩溃
 */
export const schemaIndexes = `
CREATE INDEX IF NOT EXISTS idx_orders_artist_status ON orders(artist_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_queue ON orders(artist_id, queue_position);
CREATE INDEX IF NOT EXISTS idx_orders_client_qq ON orders(client_qq);
CREATE INDEX IF NOT EXISTS idx_order_references_order ON order_references(order_id);
CREATE INDEX IF NOT EXISTS idx_deliverables_order ON deliverables(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_deadline ON orders(artist_id, deadline);
CREATE INDEX IF NOT EXISTS idx_order_notes_order ON order_notes(order_id);
CREATE INDEX IF NOT EXISTS idx_artworks_artist ON artworks(artist_id);
CREATE INDEX IF NOT EXISTS idx_artists_qq ON artists(qq_number);
CREATE INDEX IF NOT EXISTS idx_extra_items_order ON order_extra_items(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_queue_zone ON orders(artist_id, queue_zone);
CREATE INDEX IF NOT EXISTS idx_guestbook_artist ON guestbook_messages(artist_id, status);
-- B3-F0101：v64 在重建事务内建 greeting_templates(special_day_id) 索引，但新装库走 v64 守卫
-- （已含 special_day_id 列即跳过）不进重建分支 → 该索引在新装库缺失。归口 schemaIndexes 一处，
-- 老库升级（迁移已建、IF NOT EXISTS 幂等）与新装同径拿到，消除双事实源漂移。
CREATE INDEX IF NOT EXISTS idx_greeting_templates_special_day ON greeting_templates(special_day_id);
CREATE INDEX IF NOT EXISTS idx_order_payments_order ON order_payments(order_id);
CREATE INDEX IF NOT EXISTS idx_addon_templates_artist ON addon_templates(artist_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_art_styles_artist ON art_styles(artist_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_style_sizes_style ON style_sizes(art_style_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_style_addons_style ON style_addons(art_style_id);
CREATE INDEX IF NOT EXISTS idx_size_addon_overrides_size ON size_addon_overrides(style_size_id);
CREATE INDEX IF NOT EXISTS idx_artwork_size_tags_size ON artwork_size_tags(style_size_id);
CREATE INDEX IF NOT EXISTS idx_price_entries_order ON order_price_entries(order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_totp_used_artist ON totp_used_codes(artist_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_admin_actions_target ON admin_actions(target_type, target_id);
-- v77（GHSA-6pf3-g4xq-854w）：参考图上传配额核算的两个维度求和（anon_id / ip + order_id IS NULL）。
-- 索引只登记在 schemaIndexes 一处：initDatabase 每次启动都会在迁移之后 exec 本段，
-- 老库升级与新装同径拿到（对照 v44 把索引写进迁移的做法，此处按「索引属查询侧优化」归口本段）。
CREATE INDEX IF NOT EXISTS idx_reference_uploads_anon ON reference_uploads(anon_id);
CREATE INDEX IF NOT EXISTS idx_reference_uploads_ip ON reference_uploads(ip);
CREATE INDEX IF NOT EXISTS idx_reference_uploads_order ON reference_uploads(order_id);
-- v82：过程稿未绑定额度两条查询——按画师求和、按 created_at 做 TTL；
-- order_previews(file_path) 供「是否已挂单」的 EXISTS 反查走索引。
CREATE INDEX IF NOT EXISTS idx_preview_uploads_artist ON preview_uploads(artist_id);
CREATE INDEX IF NOT EXISTS idx_preview_uploads_created ON preview_uploads(created_at);
CREATE INDEX IF NOT EXISTS idx_order_previews_file ON order_previews(file_path);
-- v86：事件流水幕布的三条查询索引——时间倒序翻页、按 action 筛、按 actor 筛（actor 维度必带 kind）。
-- 索引只登记本段（F0101 归口口径）：initDatabase 每次启动在迁移之后 exec，老库升级与新装同径拿到。
CREATE INDEX IF NOT EXISTS idx_activity_events_at ON activity_events(at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_events_action_at ON activity_events(action, at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_events_actor_at ON activity_events(actor_kind, actor_id, at DESC);
-- v88：展示位排序位唯一索引（禁止并列——管理员手工拖出的次序必须是全序）。
-- 索引只登记本段（F0101 归口口径）：initDatabase 每次启动在迁移之后 exec，老库升级与新装同径拿到；
-- v88 迁移内也建一次同款 IF NOT EXISTS，照顾「只跑迁移、不跑本段」的历史库。
CREATE UNIQUE INDEX IF NOT EXISTS artist_showcase_sort_order_uniq ON artist_showcase(sort_order);
-- v89（B7 悄悄话）：两个查询面各一条索引——
--   ① 悄悄话按「画师 + 某一天」求和（PRIMARY KEY 首列 artist_id 已覆盖，day 紧随其后，无需另建）；
--   ② TTL 按 day 文本范围删 90 天前的行 → 需要以 day 打头的索引。
-- 索引只登记本段（F0101 归口口径）：initDatabase 每次启动在迁移之后 exec，老库升级与新装同径拿到。
CREATE INDEX IF NOT EXISTS idx_exposure_daily_day ON artist_exposure_daily(day);
-- F0101 归口补建查询与 TTL 清理索引（老库升级与新装同径拿到，避免全表扫描）：
--   ① order_payment_installments 按 order_id 频繁查询（富订单/分期校验）；
--   ② events / anon_tokens / reference_uploads 均在 gc-database-ttl.ts 按 created_at 做范围 DELETE。
CREATE INDEX IF NOT EXISTS idx_installments_order ON order_payment_installments(order_id);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);
CREATE INDEX IF NOT EXISTS idx_anon_tokens_created ON anon_tokens(created_at);
CREATE INDEX IF NOT EXISTS idx_reference_uploads_created ON reference_uploads(created_at);
CREATE INDEX IF NOT EXISTS idx_order_date_events_order ON order_date_events(order_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_roles_role ON admin_roles(role);
`
