/* eslint-disable no-console -- 迁移脚本按约定豁免 */
import type { Migration } from './types.js'

/**
 * v93: 多管理员细粒度角色与隐私边界（REQ-045 §7 / T16）
 *
 * 新增 admin_roles 表：
 * - artist_id 主键关联 artists（删除画师级联清理）；
 * - role 限定为 5 类可授权角色（sysadmin / operator / user_manager / support / observer）；
 *   站点所有者（owner）永远由 platform_config.admin_qq 单一真值隐式决定，不可由表内行冒充或越权；
 * - 私稿 / 联系方式 / 交付文件三条敏感边界默认 0（显式单独授权才开启）。
 *
 * 幂等：CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS。
 */
export const migration: Migration = {
  version: 93,
  name: 'admin_roles',
  up(database) {
    database.exec(`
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
      CREATE INDEX IF NOT EXISTS idx_admin_roles_role ON admin_roles(role);
    `)
    console.log('📦 迁移 v93: admin_roles 已就绪（多管理员角色与隐私边界）')
  }
}
