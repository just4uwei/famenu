// store/index.js - 数据层门面。上层只 require('../store')，不直接碰 db.js。
'use strict';

const { DATA_DIR, DB_PATH, PACKAGES_DIR, close } = require('./db');

module.exports = {
  DATA_DIR,
  DB_PATH,
  PACKAGES_DIR,
  close,
  items: require('./items'),
  ...require('./auth'),           // hashPw / verifyPw（管理台密码校验）
  ...require('./app-packages'),   // 内嵌 HTML 包（kind='index' 移动 / 'index_pc' PC）
  ...require('./apk-packages'),   // Android 原生外壳（APK）包
  ...require('./pc-packages'),    // PC 原生外壳（exe）包
  // 在这里追加：<领域>: require('./<领域>'),
};
