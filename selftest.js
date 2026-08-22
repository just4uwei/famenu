#!/usr/bin/env node
//
// selftest.js - 零依赖端到端自检：起真服务、打真 HTTP/WS、用临时数据目录。
//
// 用法：npm run selftest
//
// 加业务时同步加断言——它同时是回归网（重构时靠它保命）和活文档。
//
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// 用临时数据目录，绝不碰开发/线上数据
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'famenu-selftest-'));
const project = JSON.parse(fs.readFileSync(path.join(__dirname, 'project.json'), 'utf8'));
const ENV_PREFIX = project.name.toUpperCase().replace(/-/g, '_');
process.env[`${ENV_PREFIX}_DATA`] = TMP;
process.env.PORT = '8199';
process.env.HOST = '127.0.0.1';

const server = require('./server');
const store = require('./src/store');
const BASE = 'http://127.0.0.1:8199';

function req(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const r = http.request(
      BASE + p,
      { method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {} },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const j = (s) =>
  JSON.parse(s);

/** 带 Authorization 头的 JSON 请求 */
function reqAuth(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {};
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request(BASE + p, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

/** 上传二进制（更新包） */
function reqBin(method, p, buf, token, contentType) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': contentType || 'application/octet-stream', 'Content-Length': buf.length };
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request(BASE + p, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.write(buf);
    r.end();
  });
}

/** 下载二进制 */
function reqDownload(p) {
  return new Promise((resolve, reject) => {
    const r = http.request(BASE + p, { method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end();
  });
}

/** 裸 WebSocket 客户端（只够自检用） */
function wsConnect(p) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const r = http.request(BASE + p, {
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' },
    });
    r.on('upgrade', (res, socket) => resolve({ status: res.statusCode, socket }));
    // 服务端拒绝升级时走普通响应，别让 Promise 悬着
    r.on('response', (res) => { res.resume(); resolve({ status: res.statusCode, socket: null }); });
    r.on('error', reject);
    r.end();
  });
}

let passed = 0;
function expect(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  passed++;
  console.log('  ok  - ' + msg);
}

(async () => {
  await new Promise((res) => (server.listening ? res() : server.on('listening', res)));
  console.log('selftest running on :8199 ...');

  // ---- 健康检查（规范要求，勿删）----
  let r = await req('GET', '/api/health');
  expect(r.status === 200, 'health -> 200');
  expect(j(r.body).ok === true, 'health.ok === true');
  expect(j(r.body).name === project.name, 'health.name 与 project.json 一致');
  expect(!!j(r.body).version, 'health 带 version');

  // ---- 示例领域（换成自己的业务后改这一段）----
  r = await req('GET', '/api/items');
  expect(r.status === 200 && j(r.body).items.length === 0, '空列表');

  r = await req('POST', '/api/items', { title: '第一条' });
  expect(r.status === 200, '新建 -> 200');
  const id = j(r.body).item.id;
  expect(Number.isInteger(id), '返回自增 id');

  r = await req('POST', '/api/items', { title: '  ' });
  expect(r.status === 400, '空标题 -> 400');

  r = await req('GET', '/api/items');
  expect(j(r.body).items.length === 1, '列表有 1 条');

  r = await req('POST', '/api/items/delete', { id });
  expect(j(r.body).deleted === 1, '删除 -> 1');
  r = await req('POST', '/api/items/delete', { id });
  expect(j(r.body).deleted === 0, '重复删除等幂 -> 0');

  // ---- 路由兜底与 CORS ----
  r = await req('GET', '/api/nope');
  expect(r.status === 404, '未知路径 -> 404');
  r = await req('OPTIONS', '/api/items');
  expect(r.status === 204, 'OPTIONS 预检 -> 204');

  // ---- WebSocket ----
  const ws = await wsConnect('/ws');
  expect(ws.status === 101, 'WS 握手 -> 101');
  ws.socket.destroy();
  const bad = await wsConnect('/nope').catch(() => ({ status: 0, socket: null }));
  expect(bad.status !== 101, 'WS 非 /ws 路径被拒（未升级）');
  if (bad.socket) bad.socket.destroy();

  // ---- 客户端更新机制：管理台登录 + 内嵌HTML包(APK/PC 同构) ----
  // 管理台登录
  r = await req('POST', '/api/admin/login', { password: 'admin' });
  expect(r.status === 200, 'admin 登录 -> 200');
  const atoken = j(r.body).atoken;
  expect(!!atoken, '返回 atoken');

  r = await req('POST', '/api/admin/login', { password: 'wrong' });
  expect(r.status === 401, 'admin 密码错误 -> 401');

  // 未登录访问管理端 -> 401
  r = await reqAuth('GET', '/api/admin/app/packages', null, null);
  expect(r.status === 401, '未登录访问管理端 -> 401');

  // 内嵌 HTML 包：上传 -> 发布 -> check-update -> 下载
  const html1 = Buffer.from('<html><body>v1.0.0</body></html>');
  r = await reqBin('POST', '/api/admin/app/upload?version=1.0.0&note=初始版本', html1, atoken, 'text/html');
  expect(r.status === 200, 'HTML 包上传 -> 200');
  const pkgId1 = j(r.body).id;
  expect(Number.isInteger(pkgId1), '返回包 id');
  expect(j(r.body).version === '1.0.0', '返回版本号');

  // 列表含草稿
  r = await reqAuth('GET', '/api/admin/app/packages', null, atoken);
  expect(j(r.body).packages.length === 1, '包列表 1 条');

  // check-update 无线上版本 -> latest=current
  r = await req('GET', '/api/app/check-update?kind=index&current=0.0.0');
  expect(j(r.body).latest === '0.0.0', '无线上版本 check-update -> latest=current');

  // 发布
  r = await reqAuth('POST', '/api/admin/app/release', { id: pkgId1 }, atoken);
  expect(r.status === 200 && j(r.body).ok === true, '发布 HTML 包 -> ok');

  // check-update 有更新
  r = await req('GET', '/api/app/check-update?kind=index&current=0.0.0');
  expect(j(r.body).latest === '1.0.0', 'check-update -> latest=1.0.0');
  expect(j(r.body).fullUrl !== '', 'check-update 返回 fullUrl');

  // 下载全量包
  const dl = await reqDownload(`/api/app/full?id=${pkgId1}`);
  expect(dl.status === 200, '下载全量包 -> 200');
  expect(dl.buf.equals(html1), '下载内容与上传一致');

  // check-update 版本相等 -> 无更新
  r = await req('GET', '/api/app/check-update?kind=index&current=1.0.0');
  expect(j(r.body).latest === '1.0.0' && j(r.body).fullUrl === '', '版本相等 -> 无更新');

  // 上传 v1.0.1 -> 发布 -> check-update 有更新
  const html2 = Buffer.from('<html><body>v1.0.1</body></html>');
  r = await reqBin('POST', '/api/admin/app/upload?version=1.0.1&note=修复', html2, atoken, 'text/html');
  const pkgId2 = j(r.body).id;
  r = await reqAuth('POST', '/api/admin/app/release', { id: pkgId2 }, atoken);
  r = await req('GET', '/api/app/check-update?kind=index&current=1.0.0');
  expect(j(r.body).latest === '1.0.1', '新版本 check-update -> latest=1.0.1');

  // 回滚到 v1.0.0
  r = await reqAuth('POST', '/api/admin/app/rollback', { id: pkgId1 }, atoken);
  expect(j(r.body).ok === true, '回滚 -> ok');
  r = await req('GET', '/api/app/check-update?kind=index&current=0.0.0');
  expect(j(r.body).latest === '1.0.0', '回滚后 check-update -> latest=1.0.0');

  // 重复版本号 -> 400
  r = await reqBin('POST', '/api/admin/app/upload?version=1.0.0&note=dup', html1, atoken, 'text/html');
  expect(r.status === 400, '重复版本号 -> 400');

  // 非法 kind -> 400
  r = await reqAuth('GET', '/api/admin/app/packages?kind=bad', null, atoken);
  expect(r.status === 400, '非法 kind -> 400');

  // index_pc kind 独立（可与 index 同号）
  r = await reqBin('POST', '/api/admin/app/upload?kind=index_pc&version=1.0.0&note=pc', html1, atoken, 'text/html');
  expect(r.status === 200, 'index_pc 上传同版本号 -> 200（不同 kind 不撞键）');

  // ---- APK 包：上传 -> 发布 -> check-update -> 下载 ----
  const apk1 = Buffer.from('FAKE-APK-CONTENT-v1');
  r = await reqBin('POST', '/api/admin/apk/upload?versionCode=1&versionName=1.0.0&note=初版', apk1, atoken, 'application/vnd.android.package-archive');
  expect(r.status === 200, 'APK 上传 -> 200');
  const apkId1 = j(r.body).id;

  r = await req('GET', '/api/app/apk-update?current=0');
  expect(j(r.body).hasUpdate === false, '无线上 APK -> hasUpdate=false');

  r = await reqAuth('POST', '/api/admin/apk/release', { id: apkId1 }, atoken);
  expect(j(r.body).ok === true, '发布 APK -> ok');

  r = await req('GET', '/api/app/apk-update?current=0');
  expect(j(r.body).hasUpdate === true, '有线上 APK -> hasUpdate=true');
  expect(j(r.body).versionCode === 1, 'APK versionCode=1');

  const apkDl = await reqDownload(`/api/app/apk?id=${apkId1}`);
  expect(apkDl.status === 200 && apkDl.buf.equals(apk1), '下载 APK 内容一致');

  // /apk/latest 通用下载
  const apkLatest = await reqDownload('/api/app/apk/latest');
  expect(apkLatest.status === 200, '/apk/latest -> 200');

  // 强制发布清理历史
  const apk2 = Buffer.from('FAKE-APK-v2');
  r = await reqBin('POST', '/api/admin/apk/upload?versionCode=2&versionName=1.0.1', apk2, atoken, 'application/vnd.android.package-archive');
  const apkId2 = j(r.body).id;
  r = await reqAuth('POST', '/api/admin/apk/release', { id: apkId2, forced: true }, atoken);
  r = await reqAuth('GET', '/api/admin/apk/packages', null, atoken);
  expect(j(r.body).packages.length === 1, 'APK 强制发布后只留 1 个包');

  // ---- PC exe 包：与 APK 同构 ----
  const exe1 = Buffer.from('FAKE-EXE-v1');
  r = await reqBin('POST', '/api/admin/pc/upload?versionCode=1&versionName=1.0.0', exe1, atoken);
  expect(r.status === 200, 'PC exe 上传 -> 200');
  const pcId1 = j(r.body).id;

  r = await req('GET', '/api/app/pc-update?current=0');
  expect(j(r.body).hasUpdate === false, '无线上 PC -> hasUpdate=false');

  r = await reqAuth('POST', '/api/admin/pc/release', { id: pcId1 }, atoken);
  r = await req('GET', '/api/app/pc-update?current=0');
  expect(j(r.body).hasUpdate === true, '有线上 PC -> hasUpdate=true');

  const pcDl = await reqDownload(`/api/app/pc?id=${pcId1}`);
  expect(pcDl.status === 200 && pcDl.buf.equals(exe1), '下载 PC exe 内容一致');

  const pcLatest = await reqDownload('/api/app/pc/latest');
  expect(pcLatest.status === 200, '/pc/latest -> 200');

  // ---- 管理台密码哈希（hash-admin.js / verifyPw 回环）----
  const hash = require('crypto').scryptSync('test-pw', Buffer.alloc(16), 64);
  const stored = Buffer.alloc(16).toString('hex') + ':' + hash.toString('hex');
  expect(store.verifyPw('test-pw', stored) === true, 'verifyPw 正确密码 -> true');
  expect(store.verifyPw('wrong-pw', stored) === false, 'verifyPw 错误密码 -> false');

  console.log(`\n✅ 全部通过（${passed} 项）`);
  server.close();
  setTimeout(() => {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* Windows 上 WAL 可能占用 */ }
    process.exit(0);
  }, 100);
})().catch((e) => {
  console.error('\n❌ ' + e.message);
  process.exit(1);
});
