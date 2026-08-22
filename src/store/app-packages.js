// store/app-packages.js - 内嵌 HTML 包管理（增量更新，静默）。
//
// 三条更新线中的「线 A」：App/PC 内嵌的网页（index.html / index.pc.html）可在线增量更新。
// kind='index'=移动端网页 / 'index_pc'=PC 网页。version 是语义版本 x.y.z，同 kind 内唯一。
// patch 当前是 stub（返回 null -> 走全量 fullUrl），待客户端 patch applier 落地后启用。
//
// 状态机：draft -> released -> rolledback（回滚到旧版时旧 released 变 rolledback）。
// forced 发布会自动清理该 kind 下其它历史包（瘦身，代价是无法回滚到旧版）。
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, PACKAGES_DIR } = require('./db');

/** 生成增量 patch：返回 Buffer 或 null。首版 stub -> 走全量兜底。 */
function generatePatch(prevBuf, newBuf) {
  // TODO: 纯 Node Myers diff + gzip；当前客户端无 patch applier，返回 null 走全量
  return null;
}

/** 列出某 kind 的全部包（id 降序） */
function appListPackages(kind) {
  return db.prepare(
    `SELECT id, version, kind, size, sha256, patch_size, patch_sha256, base_version,
            status, forced, note, created_at, released_at
     FROM app_packages WHERE kind=? ORDER BY id DESC`
  ).all(kind);
}

/** 当前线上版本（released），返回完整行 */
function appCurrentReleased(kind) {
  return db.prepare(
    `SELECT id, version, kind, size, sha256, patch_size, patch_sha256, base_version,
            status, forced, note, created_at, released_at
     FROM app_packages WHERE kind=? AND status='released'`
  ).get(kind) || null;
}

/** 检查更新：返回最新 released 版本信息（含 patch/full URL 与校验值） */
function appCheckUpdate(kind, current) {
  const cur = appCurrentReleased(kind);
  if (!cur) return { latest: current || '0.0.0', patchUrl: '', fullUrl: '', fromVersion: '', patchSha256: '', fullSha256: '', size: 0, forced: false };
  if (cur.version === current) return { latest: cur.version, patchUrl: '', fullUrl: '', fromVersion: '', patchSha256: '', fullSha256: '', size: 0, forced: !!cur.forced };
  return {
    latest: cur.version,
    patchUrl: cur.patch_sha256 ? `/api/app/patch?id=${cur.id}` : '',
    fullUrl: `/api/app/full?id=${cur.id}`,
    fromVersion: cur.base_version || '',
    patchSha256: cur.patch_sha256 || '',
    fullSha256: cur.sha256,
    size: cur.patch_size || cur.size,
    forced: !!cur.forced,
  };
}

/** 上传新包：写全量文件、算 sha256/size、入库 draft、生成 patch（若有前序 released） */
function appCreatePackage(kind, version, htmlBuf, note) {
  const dup = db.prepare('SELECT id FROM app_packages WHERE kind=? AND version=?').get(kind, version);
  if (dup) throw new Error(`版本号 ${version} 在 ${kind} 下已存在（包 #${dup.id}）`);
  const sha = crypto.createHash('sha256').update(htmlBuf).digest('hex');
  const r = db.prepare(
    `INSERT INTO app_packages (version, kind, size, sha256, status, note, created_at)
     VALUES (?, ?, ?, ?, 'draft', ?, ?)`
  ).run(version, kind, htmlBuf.length, sha, note, Date.now());
  const id = Number(r.lastInsertRowid);
  fs.writeFileSync(path.join(PACKAGES_DIR, `${id}.full`), htmlBuf);
  // 生成 patch：基于当前 released 版本
  const prev = appCurrentReleased(kind);
  let patchSize = null, patchSha = null, baseVer = null;
  if (prev && prev.id !== id) {
    const prevBuf = fs.readFileSync(path.join(PACKAGES_DIR, `${prev.id}.full`));
    const patch = generatePatch(prevBuf, htmlBuf);
    if (patch) {
      fs.writeFileSync(path.join(PACKAGES_DIR, `${id}.patch`), patch);
      patchSize = patch.length;
      patchSha = crypto.createHash('sha256').update(patch).digest('hex');
      baseVer = prev.version;
    }
  }
  db.prepare(
    `UPDATE app_packages SET patch_size=?, patch_sha256=?, base_version=? WHERE id=?`
  ).run(patchSize, patchSha, baseVer, id);
  return { id, version, size: htmlBuf.length, sha256: sha, patchSize };
}

/** 清理某 kind 下除 keepId 外的全部包（DB 行 + 磁盘 .full/.patch）。用于发布强制包后瘦身。 */
function appCleanupOthers(kind, keepId) {
  const others = db.prepare('SELECT id FROM app_packages WHERE kind=? AND id<>?').all(kind, keepId);
  for (const { id } of others) {
    db.prepare('DELETE FROM app_packages WHERE id=?').run(id);
    for (const ext of ['.full', '.patch']) {
      try { fs.unlinkSync(path.join(PACKAGES_DIR, `${id}${ext}`)); } catch (e) { /* ignore */ }
    }
  }
}

/**
 * 发布：置 released，旧 released 置 rolledback；已 released 则仅切换 forced。
 * 当本次发布为 forced 时，自动清理该 kind 下其它历史包（只留当前线上包）。
 */
function appReleasePackage(id, forced) {
  const pkg = db.prepare('SELECT kind, version, status FROM app_packages WHERE id=?').get(id);
  if (!pkg) throw new Error('包不存在');
  if (pkg.status === 'released') {
    db.prepare(`UPDATE app_packages SET forced=? WHERE id=?`).run(forced ? 1 : 0, id);
    if (forced) appCleanupOthers(pkg.kind, id);
    return { version: pkg.version, forced };
  }
  db.prepare(`UPDATE app_packages SET status='rolledback' WHERE kind=? AND status='released'`).run(pkg.kind);
  db.prepare(`UPDATE app_packages SET status='released', forced=?, released_at=? WHERE id=?`)
    .run(forced ? 1 : 0, Date.now(), id);
  if (forced) appCleanupOthers(pkg.kind, id);
  return { version: pkg.version, forced };
}

/** 回滚：当前 released 置 rolledback，指定版本置 released */
function appRollbackPackage(id) {
  const pkg = db.prepare('SELECT kind, version, status FROM app_packages WHERE id=?').get(id);
  if (!pkg) throw new Error('包不存在');
  db.prepare(`UPDATE app_packages SET status='rolledback' WHERE kind=? AND status='released'`).run(pkg.kind);
  db.prepare(`UPDATE app_packages SET status='released', forced=0, released_at=? WHERE id=?`)
    .run(Date.now(), id);
  return { version: pkg.version };
}

/** 读取全量包文件 */
function appReadFull(id) {
  const f = path.join(PACKAGES_DIR, `${id}.full`);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}

/** 读取增量包文件 */
function appReadPatch(id) {
  const f = path.join(PACKAGES_DIR, `${id}.patch`);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}

/** 删除草稿（含文件；仅 draft 可删） */
function appDeleteDraft(id) {
  const pkg = db.prepare('SELECT status FROM app_packages WHERE id=?').get(id);
  if (!pkg || pkg.status !== 'draft') throw new Error('仅草稿可删');
  db.prepare('DELETE FROM app_packages WHERE id=?').run(id);
  for (const ext of ['.full', '.patch']) {
    try { fs.unlinkSync(path.join(PACKAGES_DIR, `${id}${ext}`)); } catch (e) { /* ignore */ }
  }
}

module.exports = {
  appListPackages,
  appCurrentReleased,
  appCheckUpdate,
  appCreatePackage,
  appReleasePackage,
  appRollbackPackage,
  appReadFull,
  appReadPatch,
  appDeleteDraft,
};
