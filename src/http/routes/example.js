// routes/example.js - 示例领域路由：照着它加自己的业务，然后把本文件删掉。
//
// 约定：
//   - 一个领域一个文件，导出 { prefix, handle }
//   - handle 返回 false 表示"这条路径不归我管"，router 会继续往后找
//   - 业务逻辑写在 store 层，路由层只做参数校验 + 调用 + 响应
'use strict';

const { sendJson, readJson } = require('../respond');
const store = require('../../store');

const prefix = '/api/items';

async function handle(req, res, url) {
  const p = url.pathname;

  // GET /api/items - 列表
  if (p === '/api/items' && req.method === 'GET') {
    return sendJson(res, 200, { items: store.items.list() });
  }

  // POST /api/items - 新建 { title }
  if (p === '/api/items' && req.method === 'POST') {
    const b = await readJson(req);
    const title = String(b.title || '').trim();
    if (!title) return sendJson(res, 400, { error: 'title 不能为空' });
    return sendJson(res, 200, { item: store.items.create(title) });
  }

  // DELETE 用 POST 表达，保持与 CORS 白名单一致
  // POST /api/items/delete - 删除 { id }
  if (p === '/api/items/delete' && req.method === 'POST') {
    const b = await readJson(req);
    const n = store.items.remove(Number(b.id));
    return sendJson(res, 200, { deleted: n });
  }

  return false;
}

module.exports = { prefix, handle };
