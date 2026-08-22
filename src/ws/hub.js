// ws/hub.js - WebSocket 连接池与推送。
//
// 路径按无前缀写（/ws）。线上真实 URL 是 ws://<host>:8080/<name>/ws，
// nginx 会剥掉前缀；网关片段已配好 Upgrade 透传与 3600s 超时。
//
// 骨架里只按「连接 id」分组。接了鉴权后改成按 userId 分组即可。
'use strict';

const { WS } = require('./ws-min');
const { parseUrl } = require('../http/respond');

/** key -> Set<WS>。key 骨架里是连接序号，接鉴权后换成 userId */
const sockets = new Map();
let seq = 0;

function add(key, ws) {
  if (!sockets.has(key)) sockets.set(key, new Set());
  sockets.get(key).add(ws);
}

function remove(key, ws) {
  const set = sockets.get(key);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) sockets.delete(key);
}

/** 推给某个 key 的所有连接。返回实际送达的连接数 */
function pushTo(key, obj) {
  const set = sockets.get(key);
  if (!set) return 0;
  let n = 0;
  for (const ws of set) {
    try { ws.send(obj); n++; } catch (_) { /* 断了，close 事件会清理 */ }
  }
  return n;
}

/** 广播给所有连接 */
function broadcast(obj) {
  let n = 0;
  for (const key of sockets.keys()) n += pushTo(key, obj);
  return n;
}

function onlineCount() {
  let n = 0;
  for (const set of sockets.values()) n += set.size;
  return n;
}

/** http.Server 的 'upgrade' 处理入口 */
function handleUpgrade(req, socket) {
  const url = parseUrl(req);
  if (url.pathname !== '/ws') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }

  // TODO 接鉴权：从 url.query.token 校验身份，失败则 401 + destroy，
  //      并把 key 换成 userId，这样 pushTo(userId, ...) 就能定向推送。
  const key = `conn-${++seq}`;

  const ws = new WS(socket, req);
  add(key, ws);
  ws.send({ type: 'hello', key });

  ws.onmessage = (data, isBinary) => {
    if (isBinary) return;
    let msg;
    try { msg = JSON.parse(data); } catch (_) { return; }
    // TODO 业务帧分发。骨架只回显。
    ws.send({ type: 'echo', data: msg });
  };
  ws.onclose = () => remove(key, ws);
}

module.exports = { handleUpgrade, pushTo, broadcast, onlineCount, sockets };
