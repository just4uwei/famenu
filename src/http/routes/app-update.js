// routes/app-update.js - 客户端更新下发（公共，无鉴权）。
//
// 三条线：内嵌 HTML（?kind=index 移动 / index_pc PC）、Android APK、Windows exe。
// 为什么不鉴权：客户端冷启动时还没登录就要检查/下载，这些都是公共资源。
// 管理端的上传/发布/回滚在 routes/admin.js 的 /api/admin/{app,apk,pc}/*。
'use strict';

const { sendJson, sendStatus, sendBuffer } = require('../respond');
const store = require('../../store');

const prefix = '/api/app';

async function handle(req, res, url) {
  const p = url.pathname;

  // ---- 内嵌 HTML 增量更新（线 A，静默）----
  if (p === '/api/app/check-update' && req.method === 'GET') {
    const kind = String(url.query.kind || 'index');
    const current = String(url.query.current || '');
    return sendJson(res, 200, store.appCheckUpdate(kind, current));
  }

  if (p === '/api/app/patch' && req.method === 'GET') {
    const buf = store.appReadPatch(Number(url.query.id));
    if (!buf) return sendStatus(res, 404, 'not found');
    return sendBuffer(res, buf, 'application/octet-stream');
  }

  if (p === '/api/app/full' && req.method === 'GET') {
    const buf = store.appReadFull(Number(url.query.id));
    if (!buf) return sendStatus(res, 404, 'not found');
    return sendBuffer(res, buf, 'text/html; charset=utf-8');
  }

  // ---- APK 客户端更新（线 B·Android，弹窗确认）----
  if (p === '/api/app/apk-update' && req.method === 'GET') {
    return sendJson(res, 200, store.apkCheckUpdate(url.query.current));
  }

  if (p === '/api/app/apk' && req.method === 'GET') {
    const buf = store.apkReadFile(Number(url.query.id));
    if (!buf) return sendStatus(res, 404, 'not found');
    return sendBuffer(res, buf, 'application/vnd.android.package-archive');
  }

  // 通用下载地址（稳定、免 id）：实时解析当前线上 released 版本并直出。
  // 供浏览器/分享直下；客户端自更新仍走上面的 apk-update 两步流程（需 sha256/size 校验）。
  if (p === '/api/app/apk/latest' && req.method === 'GET') {
    const cur = store.apkCurrentReleased();
    if (!cur) return sendStatus(res, 404, 'no released apk');
    const buf = store.apkReadFile(cur.id);
    if (!buf) return sendStatus(res, 404, 'not found');
    return sendBuffer(res, buf, 'application/vnd.android.package-archive',
      { filename: `app-${cur.version_name}.apk` });
  }

  // ---- PC 客户端（exe）更新（线 B·Windows，弹窗确认）----
  if (p === '/api/app/pc-update' && req.method === 'GET') {
    return sendJson(res, 200, store.pcCheckUpdate(url.query.current));
  }

  if (p === '/api/app/pc' && req.method === 'GET') {
    const buf = store.pcReadFile(Number(url.query.id));
    if (!buf) return sendStatus(res, 404, 'not found');
    return sendBuffer(res, buf, 'application/octet-stream');
  }

  // 通用下载地址（稳定、免 id）：与 /api/app/apk/latest 对齐。
  if (p === '/api/app/pc/latest' && req.method === 'GET') {
    const cur = store.pcCurrentReleased();
    if (!cur) return sendStatus(res, 404, 'no released pc');
    const buf = store.pcReadFile(cur.id);
    if (!buf) return sendStatus(res, 404, 'not found');
    return sendBuffer(res, buf, 'application/octet-stream',
      { filename: `app-${cur.version_name}.exe` });
  }

  return false;
}

module.exports = { prefix, handle };
