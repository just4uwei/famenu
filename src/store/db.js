// store/db.js - 数据库连接与建表。全库唯一一处 open。
//
// 单机多系统规范：
//   - 数据目录来自 config.DATA_DIR（生产 /var/lib/<name>，代码里不写死）
//   - 库文件名 = 项目名，与别的系统天然隔离
//   - 建表一律 IF NOT EXISTS（等幂）；给**已有表加列**必须走 addColumnIfMissing
'use strict';

const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR, NAME } = require('../config');

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---- 子目录：包文件（HTML 增量包 / APK / exe），与图片等分开 ----
const PACKAGES_DIR = path.join(DATA_DIR, 'packages');
fs.mkdirSync(PACKAGES_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, `${NAME}.db`);

// ---- token 签名密钥：持久化到数据目录，重启不丢登录态 ----
// 迁移数据目录时**必须带上 secret.key**，否则全体用户登录态失效。
const SECRET_PATH = path.join(DATA_DIR, 'secret.key');
let SECRET;
if (fs.existsSync(SECRET_PATH)) {
  SECRET = fs.readFileSync(SECRET_PATH);
} else {
  SECRET = crypto.randomBytes(32);
  fs.writeFileSync(SECRET_PATH, SECRET);
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

// ---- 建表（等幂）----
db.exec(`
CREATE TABLE IF NOT EXISTS items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_created ON items (created_at DESC);

-- ---- 客户端在线更新机制（三条线）----
-- 线 A：内嵌 HTML 增量更新（静默）。kind 区分移动端(index)/PC 端(index_pc)。
--   version 是语义版本 x.y.z；同 kind 内唯一，不同 kind 可同号。
CREATE TABLE IF NOT EXISTS app_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,               -- '1.2.3'（同 kind 内唯一）
  kind TEXT NOT NULL DEFAULT 'index',  -- 'index'=移动端网页 / 'index_pc'=PC 网页
  size INTEGER NOT NULL,               -- 全量包字节数
  sha256 TEXT NOT NULL,                -- 全量包 sha256
  patch_size INTEGER,                  -- 增量包字节数（无前序版本或 stub 时为 NULL）
  patch_sha256 TEXT,                   -- 增量包 sha256
  base_version TEXT,                   -- patch 基准版本
  status TEXT NOT NULL DEFAULT 'draft',-- 'draft' | 'released' | 'rolledback'
  forced INTEGER NOT NULL DEFAULT 0,   -- 1=强制更新（发布时自动清理历史包）
  note TEXT,                           -- 发布说明
  created_at INTEGER NOT NULL,
  released_at INTEGER,
  UNIQUE (kind, version)
);
CREATE INDEX IF NOT EXISTS idx_pkg_status ON app_packages(status, kind);

-- 线 B（Android）：APK 本体更新（弹窗确认）。versionCode 整数单调递增。
CREATE TABLE IF NOT EXISTS apk_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_code INTEGER NOT NULL UNIQUE,   -- 与 android/app/build.gradle versionCode 对齐
  version_name TEXT NOT NULL,             -- 展示用 '1.2.0'
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  forced INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at INTEGER NOT NULL,
  released_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_apk_status ON apk_packages(status);

-- 线 B（PC）：exe 本体更新（弹窗确认）。与 apk_packages 同构。
CREATE TABLE IF NOT EXISTS pc_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_code INTEGER NOT NULL UNIQUE,
  version_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  forced INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at INTEGER NOT NULL,
  released_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pc_status ON pc_packages(status);
`);

/**
 * 等幂加列。SQLite 没有 ADD COLUMN IF NOT EXISTS，重复 ALTER 会报错，
 * 而 CREATE TABLE IF NOT EXISTS 对已存在的表不生效——所以加字段必须走这里。
 */
function addColumnIfMissing(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

// 例：给已上线的 items 加字段（保留这行做样板，加完自己的可删）
// addColumnIfMissing('items', 'done', 'INTEGER DEFAULT 0');

function close() {
  try { db.close(); } catch (_) { /* 已关 */ }
}

module.exports = {
  db, SECRET,
  DATA_DIR, PACKAGES_DIR, DB_PATH, SECRET_PATH,
  addColumnIfMissing, close,
};
