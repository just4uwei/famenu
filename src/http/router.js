// router.js - 路由分发。
//
// 规范：路径**按无前缀写**（/api/xxx）。线上 nginx 的 proxy_pass 尾斜杠已经
// 把 /<name>/ 剥掉了，这里再加一层前缀就会 404。
//
// 加新领域：在 routes/ 下建文件，导出 { prefix, handle }，然后在 ROUTES 里挂上。
'use strict';

const { sendJson, sendStatus, cors, parseUrl } = require('./respond');

const ROUTES = [
  require('./routes/health'),
  require('./routes/example'),
  require('./routes/app-update'),   // 客户端更新下发（公共，无鉴权）
  require('./routes/admin'),        // 管理台包管理（吃整个 /api/admin/ 前缀，放后面）
  // 在这里追加：require('./routes/<领域>'),
];

async function handle(req, res) {
  const url = parseUrl(req);

  // CORS 预检
  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    for (const mod of ROUTES) {
      if (url.pathname.startsWith(mod.prefix)) {
        const handled = await mod.handle(req, res, url);
        if (handled !== false) return;
      }
    }
    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    console.error('[error]', e);
    try {
      sendJson(res, 500, { error: '服务器内部错误' });
    } catch (_) {
      /* 响应已发出 */
    }
  }
}

module.exports = { handle, sendStatus };
