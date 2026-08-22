// store/apk-packages.js - Android 客户端（APK）在线更新的包管理。
//
// 与 app-packages.js（内嵌 HTML）平行但独立：APK 用 versionCode（整数、单调递增）比较版本，
// 且 app_packages.version 是 TEXT UNIQUE，与之同号会撞键，故单独建表。
// 状态机与 forced 语义同 app-packages.js。APK 文件存 data/packages/apk-<id>.apk。
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, PACKAGES_DIR } = require('./db');

function apkFilePath(id) {
  return path.join(PACKAGES_DIR, `apk-$glm_5.2_ark_toC.apk`);
}

/** 列出全部 APK 包（id 降序） */
function apkListPackages() {
  return db.prepare(
    `SELECT id, version_code, version_name, size, sha256, status, forced, note, created_at, released_at
     FROM apk_packages ORDER BY id DESC`
  ).all();
}

/** 当前线上 APK 版本（released） */
function apkCurrentReleased() {
  return db.prepare(
    `SELECT id, version_code, version_name, size, sha256, status, forced, note, created_at, released_at
     FROM apk_packages WHERE status='released'`
  ).get() || null;
}

/** 检查 APK 更新：released.version_code > current 才算有更新 */
function apkCheckUpdate(current) {
  const cur = apkCurrentReleased();
  const currentCode = Number(current) || 0;
  if (!cur || cur.version_code <= currentCode) {
    return { hasUpdate: false, versionCode: cur ? cur.version_code : currentCode, versionName: cur ? cur.version_name : '', url: '', sha256: '', size: 0, forced: false, note: '' };
  }
  return {
    hasUpdate: true,
    versionCode: cur.version_code,
    versionName: cur.version_name,
    url: `/api/app/apk?id=${cur.id}`,
    sha256: cur.sha256,
    size: cur.size,
    forced: !!cur.forced,
    note: cur.note || '',
  };
}

/** 上传新 APK：写文件、算 sha256/size、入库 draft */
function apkCreatePackage(versionCode, versionName, apkBuf, note) {
  const code = Number(versionCode);
  if (!Number.isInteger(code) || code <= 0) throw new Error('versionCode 应为正整数');
  if (!/^\d+\.\d+\.\d+$/.test(String(versionName || ''))) throw new Error('versionName 格式应为 x.y.z');
  const sha = crypto.createHash('sha256').update(apkBuf).digest('hex');
  const r = db.prepare(
    `INSERT INTO apk_packages (version_code, version_name, size, sha256, status, note, created_at)
     VALUES (?, ?, ?, ?, 'draft', ?, ?)`
  ).run(code, versionName, apkBuf.length, sha, note, Date.now());
  const id = Number(r.lastInsertRowid);
  fs.writeFileSync(apkFilePath(id), apkBuf);
  return { id, versionCode: code, versionName, size: apkBuf.length, sha256: sha };
}

/** 清理除 keepId 外的全部 APK 包（DB 行 + 磁盘文件）。发布强制包后瘦身。 */
function apkCleanupOthers(keepId) {
  const others = db.prepare('SELECT id FROM apk_packages WHERE id<>?').all(keepId);
  for (const { id } of others) {
    db.prepare('DELETE FROM apk_packages WHERE id=?').run(id);
    try { fs.unlinkSync(apkFilePath(id)); } catch (e) { /* ignore */ }
  }
}

/** 发布：置 released，旧 released 置 rolledback；已 released 则仅切 forced。forced 时清理其它包。 */
function apkReleasePackage(id, forced) {
  const pkg = db.prepare('SELECT version_code, version_name, status FROM apk_packages WHERE id=?').get(id);
  if (!pkg) throw new Error('包不存在');
  if (pkg.status === 'released') {
    db.prepare(`UPDATE apk_packages SET forced=? WHERE id=?`).run(forced ? 1 : 0, id);
    if (forced) apkCleanupOthers(id);
    return { versionCode: pkg.version_code, versionName: pkg.version_name, forced };
  }
  db.prepare(`UPDATE apk_packages SET status='rolledback' WHERE status='released'`).run();
  db.prepare(`UPDATE apk_packages SET status='released', forced=?, released_at=? WHERE id=?`)
    .run(forced ? 1 : 0, Date.now(), id);
  if (forced) apkCleanupOthers(id);
  return { versionCode: pkg.version_code, versionName: pkg.version_name, forced };
}

/** 回滚：当前 released 置 rolledback，指定版本置 released */
function apkRollbackPackage(id) {
  const pkg = db.prepare('SELECT version_code, version_name, status FROM apk_packages WHERE id=?').get(id);
  if (!pkg) throw new Error('包不存在');
  db.prepare(`UPDATE apk_packages SET status='rolledback' WHERE status='released'`).run();
  db.prepare(`UPDATE apk_packages SET status='released', forced=0, released_at=? WHERE id=?`)
    .run(Date.now(), id);
  return { versionCode: pkg.version_code, versionName: pkg.version_name };
}

/** 读取 APK 文件 */
function apkReadFile(id) {
  const f = apkFilePath(id);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}

/** 删除草稿（含文件；仅 draft 可删） */
function apkDeleteDraft(id) {
  const pkg = db.prepare('SELECT status FROM apk_packages WHERE id=?').get(id);
  if (!pkg || pkg.status !== 'draft') throw new Error('仅草稿可删');
  db.prepare('DELETE FROM apk_packages WHERE id=?').run(id);
  try { fs.unlinkSync(apkFilePath(id)); } catch (e) { /* ignore */ }
}

module.exports = {
  apkListPackages,
  apkCurrentReleased,
  apkCheckUpdate,
  apkCreatePackage,
  apkReleasePackage,
  apkRollbackPackage,
  apkReadFile,
  apkDeleteDraft,
};
