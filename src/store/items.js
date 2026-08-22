// store/items.js - 示例领域数据层：照着它加自己的领域，然后把本文件删掉。
//
// 约定：一个领域一个文件，只导出函数（不导出 db），SQL 全部写在这一层。
'use strict';

const { db } = require('./db');

function list(limit = 100) {
  return db.prepare('SELECT id, title, created_at FROM items ORDER BY created_at DESC LIMIT ?').all(limit);
}

function create(title) {
  const now = Date.now();
  const info = db.prepare('INSERT INTO items (title, created_at) VALUES (?, ?)').run(title, now);
  return { id: Number(info.lastInsertRowid), title, created_at: now };
}

function remove(id) {
  if (!Number.isInteger(id)) return 0;
  return Number(db.prepare('DELETE FROM items WHERE id = ?').run(id).changes);
}

module.exports = { list, create, remove };
