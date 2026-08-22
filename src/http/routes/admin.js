// routes/admin.js - 管理台接口 /api/admin/*。
//
// 鉴权：/api/admin/login 公共（校验密码，优先 scrypt 哈希）；其余一律要 atoken。
// atoken 是**内存态**，进程重启即失效，需重新登录--管理台权限大，有意不持久化。
//
// 本路由只含客户端更新相关的包管理（三条线）。
// 加自己的管理业务时在这里追加，或另建 routes 文件。
'use strict';

const { sendJson, sendStatus, sendBuffer, readJson, readBinary } = require('../respond');
const { authAdmin, adminPasswordOk, newAdminToken } = require('../auth');
const store = require('../../store');

const prefix = '/api/admin';

// 内嵌 HTML 包的资源类型白名单。不带 kind 时默认 'index'（移动端）；
// 非法值返回 null 让调用处报 400。
const PKG_KINDS = ['index', 'index_pc'];
function pkgKind(url) {
  const k = String(url.query.kind || 'index');
  return PKG_KINDS.includes(k) ? k : null;
}

async function handle(req, res, url) {
  const p = url.pathname;

  // ---- 登录（公共）----
  if (p === '/api/admin/login' && req.method === 'POST') {
    const b = await readJson(req);
    if (!adminPasswordOk(b.password)) return sendJson(res, 401, { error: '密码错误' });
    return sendJson(res, 200, { atoken: newAdminToken() });
  }

  if (!p.startsWith('/api/admin/')) return false;

  // ---- 以下全部需要管理员 ----
  if (!authAdmin(req, url)) return sendJson(res, 401, { error: '管理员未登录' });

  // ==== 内嵌 HTML 更新（线 A，管理端）===
  // kind：'index'=移动端网页（默认） / 'index_pc'=PC 网页
  if (p === '/api/admin/app/packages' && req.method === 'GET') {
    const kind = pkgKind(url);
    if (!kind) return sendJson(res, 400, { error: 'kind 只能是 index 或 index_pc' });
    return sendJson(res, 200, {
      packages: store.appListPackages(kind),
      current: store.appCurrentReleased(kind),
    });
  }

  if (p === '/api/admin/app/upload' && req.method === 'POST') {
    const kind = pkgKind(url);
    if (!kind) return sendJson(res, 400, { error: 'kind 只能是 index 或 index_pc' });
    const version = String(url.query.version || '').trim();
    const note = String(url.query.note || '');
    if (!/^\d+\.\d+\.\d+$/.test(version)) return sendJson(res, 400, { error: '版本号格式应为 x.y.z' });
    const buf = await readBinary(req);
    if (!buf.length) return sendJson(res, 400, { error: 'HTML 内容为空' });
    try {
      return sendJson(res, 200, store.appCreatePackage(kind, version, buf, note));
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/app/release' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      const r = store.appReleasePackage(id, !!b.forced);
      return sendJson(res, 200, { ok: true, version: r.version, forced: r.forced });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/app/rollback' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      const r = store.appRollbackPackage(id);
      return sendJson(res, 200, { ok: true, version: r.version });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/app/current' && req.method === 'GET') {
    const kind = pkgKind(url);
    if (!kind) return sendJson(res, 400, { error: 'kind 只能是 index 或 index_pc' });
    const cur = store.appCurrentReleased(kind);
    return sendJson(res, 200, cur
      ? { version: cur.version, sha256: cur.sha256, forced: !!cur.forced, released_at: cur.released_at }
      : { version: null });
  }

  if (p === '/api/admin/app/preview' && req.method === 'GET') {
    const buf = store.appReadFull(Number(url.query.id));
    if (!buf) return sendStatus(res, 404, 'not found');
    return sendBuffer(res, buf, 'text/html; charset=utf-8');
  }

  if (p === '/api/admin/app/delete-draft' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      store.appDeleteDraft(id);
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // ==== APK 客户端更新（线 B·Android，管理端）===
  if (p === '/api/admin/apk/packages' && req.method === 'GET') {
    return sendJson(res, 200, {
      packages: store.apkListPackages(),
      current: store.apkCurrentReleased(),
    });
  }

  if (p === '/api/admin/apk/upload' && req.method === 'POST') {
    const versionCode = String(url.query.versionCode || '').trim();
    const versionName = String(url.query.versionName || '').trim();
    const note = String(url.query.note || '');
    if (!/^\d+$/.test(versionCode)) return sendJson(res, 400, { error: 'versionCode 应为正整数' });
    if (!/^\d+\.\d+\.\d+$/.test(versionName)) return sendJson(res, 400, { error: 'versionName 格式应为 x.y.z' });
    const buf = await readBinary(req);
    if (!buf.length) return sendJson(res, 400, { error: 'APK 内容为空' });
    try {
      return sendJson(res, 200, store.apkCreatePackage(versionCode, versionName, buf, note));
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/apk/release' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      const r = store.apkReleasePackage(id, !!b.forced);
      return sendJson(res, 200, { ok: true, versionCode: r.versionCode, versionName: r.versionName, forced: r.forced });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/apk/rollback' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      const r = store.apkRollbackPackage(id);
      return sendJson(res, 200, { ok: true, versionCode: r.versionCode, versionName: r.versionName });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/apk/delete-draft' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      store.apkDeleteDraft(id);
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // ==== PC 客户端（exe）更新（线 B·Windows，管理端）===
  // 与上面 APK 那组同构；PC 的**网页**更新走 /api/admin/app/*?kind=index_pc，不在这里。
  if (p === '/api/admin/pc/packages' && req.method === 'GET') {
    return sendJson(res, 200, {
      packages: store.pcListPackages(),
      current: store.pcCurrentReleased(),
    });
  }

  if (p === '/api/admin/pc/upload' && req.method === 'POST') {
    const versionCode = String(url.query.versionCode || '').trim();
    const versionName = String(url.query.versionName || '').trim();
    const note = String(url.query.note || '');
    if (!/^\d+$/.test(versionCode)) return sendJson(res, 400, { error: 'versionCode 应为正整数' });
    if (!/^\d+\.\d+\.\d+$/.test(versionName)) return sendJson(res, 400, { error: 'versionName 格式应为 x.y.z' });
    const buf = await readBinary(req);
    if (!buf.length) return sendJson(res, 400, { error: 'exe 内容为空' });
    try {
      return sendJson(res, 200, store.pcCreatePackage(versionCode, versionName, buf, note));
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/pc/release' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      const r = store.pcReleasePackage(id, !!b.forced);
      return sendJson(res, 200, { ok: true, versionCode: r.versionCode, versionName: r.versionName, forced: r.forced });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/pc/rollback' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      const r = store.pcRollbackPackage(id);
      return sendJson(res, 200, { ok: true, versionCode: r.versionCode, versionName: r.versionName });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (p === '/api/admin/pc/delete-draft' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!id) return sendJson(res, 400, { error: '缺少 id' });
    try {
      store.pcDeleteDraft(id);
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  return false; // 未知 /api/admin/* -> 由 router 兜底 404
}

module.exports = { prefix, handle };
