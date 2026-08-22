# CLAUDE.md

本文件是本仓库的项目说明，每次会话自动加载。详细内容见 `doc/`，本文件只做索引与最关键的事实。

## 项目简介
「家庭菜单」（内部标识 `famenu`）—— 一句话说明这个系统是干什么的、给谁用、解决什么问题。

本工程由 `../platform/template` 脚手架生成，遵循**单机多系统**发布规范：
与其它系统共用一台云主机与 8080 网关，靠二级地址前缀 `/famenu/` 区分，代码/数据/用户/日志/端口全隔离。

## 最关键的事实
- 对外地址 `https://todoo.top/famenu/...`（**必带二级前缀**，无前缀一律 404）；明文兜底 `http://47.96.140.240:8080/famenu/...`
- 应用只绑 `127.0.0.1:8082`，不对外；整机对外放行 443（HTTPS 正式）/ 80（ACME+跳转）/ 8080（明文兜底）
- 线上：代码 `/opt/famenu`、数据 `/var/lib/famenu`、日志 `/var/log/famenu/app.log`、env `/etc/famenu/famenu.env`
- **`project.json` 的 `name` 是唯一真源**，派生二级地址名/服务名/用户名/目录名/库名。改名字要改它，不要各处硬编码

## 目录结构
```
project.json    工程配置：软件版本 + 项目名 name（派生一切隔离面）
server.js       入口：只做装配与监听
src/
  config.js     env + project.json，配置唯一真源
  http/
    router.js   路由分发（路径按无前缀写）
    respond.js  CORS/JSON/二进制 响应工具
    routes/     一个领域一个文件（health.js 必留）
  store/
    db.js       连接 + 建表（等幂）+ addColumnIfMissing
    index.js    数据层门面
    <领域>.js   SQL 只写在这一层
  ws/
    ws-min.js   零依赖 RFC6455 实现（平台通用件，一般不改）
    hub.js      连接池与推送
selftest.js     零依赖端到端自检，同时是回归网与活文档
deploy/         pack.sh（打包）/ server-setup.sh（一键部署）/ README.md
doc/            需求/架构/接口/开发 文档
```

## 关键命令
```bash
# 本地起服务（默认 8082）
npm start

# 自检（改业务后必跑；它是重构时的保命网）
npm run selftest

# 打包（产出 deploy/famenu-server.tar.gz，绝不含数据目录）
bash deploy/pack.sh
```

## 分层纪律（改代码前必读）
- 路由层只做参数校验 + 调 store + 响应；**业务与 SQL 写在 `src/store/`**，不要往路由里堆。
- 加一个领域 = `src/http/routes/<领域>.js` + `src/store/<领域>.js`，分别在 `router.js` 的 `ROUTES` 与 `store/index.js` 里挂上。
- 路径**按无前缀写**（`/api/xxx`）。网关已剥掉 `/famenu/`，代码里再加前缀就 404。
- 前端一律 `API_BASE + path` 拼接，**禁止 `fetch('/api/x')` 绝对路径**（会打到网关根上 404）。
- 数据只写 `config.DATA_DIR`（生产 `/var/lib/famenu`），路径不要硬编码。
- 改表结构必须等幂：新表用 `CREATE TABLE IF NOT EXISTS`，**给已有表加列必须用 `addColumnIfMissing`**（SQLite 没有 `ADD COLUMN IF NOT EXISTS`，重复 ALTER 会报错）。
- `server.js` 只装配不写业务；它超过 100 行说明有东西该下沉到 `src/`。

## 部署（详见 [deploy/README.md](deploy/README.md)）
- 一键部署：`sudo bash server-setup.sh`（幂等）
- **只改代码**：解包 + `systemctl restart famenu`
- **改了 `project.json`**：必须重跑 `register-app.sh`，否则端口/资源上限/env 不生效

## 安全约束（必守）
- 机密（密码/密钥）只存哈希或随机密钥到 `/etc/famenu/famenu.env`，**明文绝不落盘、绝不入库、绝不写进文档或记忆**
- `*.pem` 私钥勿泄露、勿入库
- 打包清单绝不含数据目录；部署脚本绝不删改 `/var/lib/famenu`

## Skill
- [multi-app-host](.claude/skills/multi-app-host/SKILL.md) - 单机多系统部署隔离规范（8080 统一入口 + 二级地址前缀、`project.json` 的 name 派生一切）。部署、改端口、上线新系统、改 deploy 脚本时使用。
