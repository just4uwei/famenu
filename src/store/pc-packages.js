// store/pc-packages.js - PC 客户端（Windows exe）在线更新的包管理。
//
// 与 apk-packages.js 逐条对应（同一套 draft/released/rolledback + forced 语义），
// 只是产物换成 exe，文件存 data/packages/pc-<id>.exe。
// PC 内嵌**网页**的更新不在这里--那条线复用 app-packages.js 的 kind='index_pc'。
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, PACKAGES_DIR } = require('./db');

function pcFilePath(id) {
  return path.join(PACKAGES_DIR, `pc-$glm_5.2_ark_toC.exe`);
}

/** 列出全部 PC 包（id 降序） */
function pcListPackages() {
  return db.prepare(
    `SELECT id, version_code, version_name, size, sha256, status, forced, note, created_at, released_at
     FROM pc_packages ORDER BY id DESC`
  ).all();
}

/** 当前线上 PC 版本（released） */
function pcCurrentReleased() {
  return db.prepare(
    `SELECT id, version_code, version_name, size, sha256, status, forced, note, created_at, released_at
     FROM pc_packages WHERE status='released'`
  ).get() || null;
}

/** 检查 PC 更新：released.version_code > current 才算有更新 */
function pcCheckUpdate(current) {
  const cur = pcCurrentReleased();
  const currentCode = Number(current) || 0;
  if (!cur || cur.version_code <= currentCode) {
    return { hasUpdate: false, versionCode: cur ? cur.version_code : currentCode, versionName: cur ? cur.version_name : '', url: '', sha256: '', size: 0, forced: false, note: '' };
  }
  return {
    hasUpdate: true,
    versionCode: cur.version_code,
    versionName: cur.version_name,
    url: `/api/app/pc?id=${cur.id}`,
    sha256: cur.sha256,
    size: cur.size,
    forced: !!cur.forced,
    note: cur.note || '',
  };
}

/** 上传新 exe：写文件、算 sha256/size、入库 draft */
function pcCreatePackage(versionCode, versionName, exeBuf, note) {
  const code = Number(versionCode);
  if (!Number.isInteger(code) || code <= 0) throw new Error('versionCode 应为正整数');
  if (!/^\d+\.\d+\.\d+$/.test(String(versionName || ''))) throw new Error('versionName 格式应为 x.y.z');
  const dup = db.prepare('SELECT id FROM pc_packages WHERE version_code=?').get(code);
  if (dup) throw new Error(`versionCode ${code} 已存在（包 #${dup.id}）`);
  const sha = crypto.createHash('sha256').update(exeBuf).digest('hex');
  const r = db.prepare(
    `INSERT INTO pc_packages (version_code, version_name, size, sha256, status, note, created_at)
     VALUES (?, ?, ?, ?, 'draft', ?, ?)`
  ).run(code, versionName, exeBuf.length, sha, note, Date.now());
  const id = Number(r.lastInsertRowid);
  fs.writeFileSync(pcFilePath(id), exeBuf);
  return { id, versionCode: code, versionName, size: exeBuf.length, sha256: sha };
}

/** 清理除 keepId 外的全部 PC 包（DB 行 + 磁盘文件）。发布强制包后瘦身。 */
function pcCleanupOthers(keepId) {
  const others = db.prepare('SELECT id FROM pc_packages WHERE id<>?').all(keepId);
  for (const { id } of others) {
    db.prepare('DELETE FROM pc_packages WHERE id=?').run(id);
    try { fs.unlinkSync(pcFilePath(id)); } catch (e) { /* ignore */ }
  }
}

/** 发布：置 released，旧 released 置 rolledback；已 released 则仅切 forced。forced 时清理其它包。 */
function pcReleasePackage(id, forced) {
  const pkg = db.prepare('SELECT version_code, version_name, status FROM pc_packages WHERE id=?').get(id);
  if (!pkg) throw new Error('包不存在');
  if (pkg.status === 'released') {
    db.prepare(`UPDATE pc_packages SET forced=? WHERE id=?`).run(forced ? 1 : 0, id);
    if (forced) pcCleanupOthers(id);
    return { versionCode: pkg.version_code, versionName: pkg.version_name, forced };
  }
  db.prepare(`UPDATE pc_packages SET status='rolledback' WHERE status='released'`).run();
  db.prepare(`UPDATE pc_packages SET status='released', forced=?, released_at=? WHERE id=?`)
    .run(forced ? 1 : 0, Date.now(), id);
  if (forced) pcCleanupOthers(id);
  return { versionCode: pkg.version_code, versionName: pkg.version_name, forced };
}

/** 回滚：当前 released 置 rolledback，指定版本置 released */
function pcRollbackPackage(id) {
  const pkg = db.prepare('SELECT version_code, version_name, status FROM pc_packages WHERE id=?').get(id);
  if (!pkg) throw new Error('包不存在');
  db.prepare(`UPDATE pc_packages SET status='rolledback' WHERE status='released'`).run();
  db.prepare(`UPDATE pc_packages SET status='released', forced=0, released_at=? WHERE id=?`)
    .run(Date.now(), id);
  return { versionCode: pkg.version_code, versionName: pkg.version_name };
}

/** 读取 exe 文件 */
function pcReadFile(id) {
  const f = pcFilePath(id);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}

/** 删除草稿（含文件；仅 draft 可删） */
function pcDeleteDraft(id) {
  const pkg = db.prepare('SELECT status FROM pc_packages WHERE id=?').get(id);
  if (!pkg || pkg.status !== 'draft') throw new Error('仅草稿可删');
  db.prepare('DELETE FROM pc_packages WHERE id=?').run(id);
  try { fs.unlinkSync(pcFilePath(id)); } catch (e) { /* ignore */ }
}

module.exports = {
  pcListPackages,
  pcCurrentReleased,
  pcCheckUpdate,
  pcCreatePackage,
  pcReleasePackage,
  pcRollbackPackage,
  pcReadFile,
  pcDeleteDraft,
};
